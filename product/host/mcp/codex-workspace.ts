import      { lstatSync, realpathSync   } from "node:fs"     ;
import      { dirname, isAbsolute, join } from "node:path"   ;
import      { randomUUID                } from "node:crypto" ;
import WebSocket from "ws";

type RecordValue = Record<string, unknown>;
const record = (value: unknown): value is RecordValue => !!value && typeof value === "object" && !Array.isArray(value);

export interface WorkspaceBinding {
	read(): Promise<string | undefined>;
	close(): void;
}

export function localRoot(response: unknown, threadId: string): string | undefined {
	if (!record(response) || !record(response.thread))                                              return;
	const { id, status, environments, cwd } = response.thread;
	if (id !== threadId || !record(status) || (status.type !== "active" && status.type !== "idle")) return;
	if (!Array.isArray(environments) || environments.length !== 1)                                  return;
	const env = environments[0];
	if (!record(env) || env.environmentId !== "local" || env.cwd !== cwd)                           return;
	const roots = env.runtimeWorkspaceRoots;
	if (!Array.isArray(roots) || roots.length !== 1 || roots[0] !== cwd)                            return;
	if (typeof cwd !== "string" || !isAbsolute(cwd) || dirname(cwd) === cwd)                        return;
	return cwd;
}

// Only the installer supplies this profile. Never discover a daemon from the project or a tool argument.
function controlSocket(home: string): string | undefined {
	const uid = process.getuid?.();
	if (process.platform !== "darwin" || uid === undefined || !isAbsolute(home))               return;
	const control = join        (home, "app-server-control"              ) ;
	const socket  = realpathSync(join(control, "app-server-control.sock")) ;
	if (realpathSync(control) !== control)                                                     return;
	if (dirname(socket) !== control && dirname(socket) !== `/private/tmp/codex-daemon-${uid}`) return;
	for (const path of [home, control, dirname(socket), socket]) {
		const stat = lstatSync(path);
		if (stat.uid !== uid || (stat.mode & 0o022) || !(path === socket ? stat.isSocket() : stat.isDirectory())) return;
	}
	return /^[a-zA-Z0-9/_.-]+$/u.test(socket) ? socket : undefined;
}

/** Read only a loaded thread on one continuous local Codex connection. */
export async function codexWorkspace(meta: unknown, signal: AbortSignal): Promise<WorkspaceBinding | undefined> {
	const home = process.env.BOXBOX_CODEX_PROFILE;
	if (!home || !record(meta) || signal.aborted)                                                                                 return;
	const threadId = meta.threadId;
	if (typeof threadId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(threadId)) return;
	const socket = controlSocket(home);
	if (!socket)                                                                                                                  return;
	const endpoint = lstatSync(socket, { bigint: true });
	const ws = new WebSocket("ws+unix:" + socket + ":/", {
		handshakeTimeout  : 2000    ,
		maxPayload        : 1048576 ,
		perMessageDeflate : false   ,
		followRedirects   : false   ,
	});

	let pending: { id: string; finish(value?: unknown): void } | undefined;
	let closed = false;
	function close() {
		if (closed) return;
		closed = true;
		signal.removeEventListener("abort", close);
		pending?.finish();
		ws.terminate();
	}
	ws.on("error", close);
	ws.on("close", close);
	signal.addEventListener("abort", close, { once: true });
	ws.on("message", bytes => {
		try {
			const message = JSON.parse(bytes.toString());
			if (pending && message.id === pending.id) pending.finish(message.error ? undefined : message.result);
		} catch { close(); }
	});
	function request(method: string, params: object): Promise<unknown> {
		if (closed || pending) return Promise.resolve(undefined);
		return new Promise(resolve => {
			const id    = randomUUID()            ;
			const timer = setTimeout(close, 3000) ;
			pending = { id, finish(value) { clearTimeout(timer); pending = undefined; resolve(value); } };
			const send = () => { if (!closed) ws.send(JSON.stringify({ id, method, params })); };
			if (ws.readyState === WebSocket.OPEN) send();
			else ws.once("open", send);
		});
	}
	const hello = await request("initialize", { clientInfo: { name: "boxbox", version: "1" }, capabilities: { experimentalApi: true } });
	if (!record(hello) || closed) { close(); return; }
	ws.send(JSON.stringify({ method: "initialized", params: {} }));
	let identity: string | undefined;
	return {
		close,
		async read() {
			const root = localRoot(await request("thread/read", { threadId, includeTurns: false }), threadId);
			if (!root || closed || process.cwd() !== root || realpathSync(root) !== root || controlSocket(home) !== socket) return;
			const live = lstatSync(socket, { bigint: true });
			if (live.dev !== endpoint.dev || live.ino !== endpoint.ino) return;
			const stat    = lstatSync     (root, { bigint: true }                    ) ;
			const current = JSON.stringify([root, String(stat.dev), String(stat.ino)]) ;
			identity ??= current;
			return stat.isDirectory() && identity === current ? root : undefined;
		},
	};
}
