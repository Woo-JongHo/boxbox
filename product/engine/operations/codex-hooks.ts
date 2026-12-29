import      { spawn                       } from "node:child_process"                      ;
import      { existsSync                  } from "node:fs"                                 ;
import      { delimiter, isAbsolute, join } from "node:path"                               ;
import      { resolveMode                 } from "@/engine/operations/mode.ts"             ;
import      { codexDelivery               } from "@/engine/operations/session-evidence.ts" ;

const EVENTS = ["sessionStart", "userPromptSubmit", "preToolUse", "postToolUse", "stop"] as const;

type RecordValue = Record<string, unknown>;
type Status      = "trusted" | "managed" | "modified" | "untrusted" | "disabled" | "missing" | "unknown";

function record(value: unknown): value is RecordValue {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function eventStatus(rows: RecordValue[] | undefined, event: string): Status {
	if (!rows)                                                                              return "unknown";
	const matches = rows.filter(row => row.pluginId === "boxbox@boxbox-plugins" && row.eventName === event);
	if (!matches.length)                                                                    return "missing";
	const [hook] = matches;
	if (matches.length !== 1 || hook.source !== "plugin" || hook.handlerType !== "command") return "unknown";

	if (hook.enabled === false)                                                             return "disabled";
	if (hook.enabled !== true)                                                              return "unknown";
	switch (hook.trustStatus) {
		case "trusted": case "managed": case "modified": case "untrusted": return hook.trustStatus;
		default: return "unknown";
	}
}

export function codexHookReport(root: string, response: unknown, failure?: string, delivery = codexDelivery(root), accessDenied = false) {
	const data  = record(response) && Array.isArray(response.data) ? response.data : [] ;
	const entry = data.length === 1 && record(data[0]) ? data[0] : undefined            ;
	const valid = entry?.cwd === root && Array.isArray(entry.errors) && !entry.errors.length
		&& Array.isArray(entry.warnings) && !entry.warnings.length && Array.isArray(entry.hooks) && entry.hooks.every(record);

	const rows   = valid && entry ? entry.hooks as RecordValue[] : undefined          ;
	const events = EVENTS.map(event => ({ event, status: eventStatus(rows, event) })) ;
	const mode   = resolveMode(root)                                                  ;

	const registrationOk = events.every(({ status }) => status === "trusted" || status === "managed") ;
	const summary        = events.map(({ event, status }) => event + "=" + status).join(", ")         ;

	const notes: string[] = [];
	if (!valid) notes.push(failure ?? "Codex returned an incomplete hooks/list result.");
	if (accessDenied) notes.push("Access denied while checking registration. Review BoxBox in /hooks.");
	if (mode === "off") notes.push("Inspection is off for this project.");
	if (events.some(row => row.status === "missing")) notes.push("Check BoxBox installation and restart Codex.");
	if (events.some(row => ["modified", "untrusted", "disabled"].includes(row.status))) notes.push("Review BoxBox in /hooks and start a fresh session.");
	notes.push("Registration and trust do not prove delivery to a live session.");
	const ok = mode !== "off" && registrationOk && delivery.status === "observed" && !delivery.incomplete;
	notes.push(delivery.detail);
	const unknown      = events.every(row => row.status === "unknown")                                  ;
	const activity     = delivery.status === "observed" && !delivery.incomplete                         ;
	const status       = ok ? "ready" : unknown && activity && mode !== "off" ? "partial" : "not-ready" ;
	const registration = unknown ? "Hook registration unverified." : summary + "."                      ;
	const detail = status === "partial"
		? "Hook activity confirmed. " + delivery.detail + " " + registration + " " + (accessDenied ? "Access denied. " : failure ? failure + " " : "") + "Review BoxBox in /hooks."
		: "mode=" + mode + ", " + registration + " " + notes.join(" ");
	return { ok, status, registrationOk, registrationAccessDenied: accessDenied, mode, events, delivery, detail };
}

/** Resolve native and npm Windows installs without running a shell or searching a relative PATH entry. */
function codexCommand() {
	for (const dir of (process.env.PATH ?? "").split(delimiter).filter(isAbsolute)) {
		const windows = process.platform === "win32"                         ;
		const binary  = join(dir, windows ? "codex.exe" : "codex")           ;
		const script  = join(dir, "node_modules/@openai/codex/bin/codex.js") ;
		if (windows && existsSync(script)) return [process.execPath, script];
		if (existsSync(binary)) return [binary];
	}
	return undefined;
}

/** Explicit diagnostic only. The event path never spawns Codex or changes host trust. */
export async function inspectCodexHooks(root: string, command = codexCommand(), timeoutMs = 5_000, version?: string) {
	const delivery    = codexDelivery(root, process.env, version)                                                      ;
	const unavailable = (reason: string, denied = false) => codexHookReport(root, undefined, reason, delivery, denied) ;
	if (!command?.length) return unavailable("Codex CLI unavailable on PATH.");
	return new Promise<ReturnType<typeof codexHookReport>>(resolve => {
		const [executable, ...args] = command;
		const child = spawn     (executable, [...args, "app-server"], { cwd: root, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] }) ;
		const timer = setTimeout(() => finish(unavailable("Codex hooks/list timed out.")), timeoutMs                                   ) ;

		let received = 0     ;
		let buffer   = ""    ;
		let ready    = false ;
		let done     = false ;

		function finish(report: ReturnType<typeof codexHookReport>) {
			if (done) return;
			done = true;
			clearTimeout(timer);
			child.stdin.destroy();
			child.stdout.destroy();
			child.stderr.destroy();
			child.kill("SIGKILL");
			resolve(report);
		}
		// Inspect only a bounded prefix. Diagnostics must never copy host logs into the report.
		let diagnostic = "";
		child.stderr.on("data", (chunk: Buffer) => {
			if (diagnostic.length < 4096) diagnostic += chunk.subarray(0, 4096 - diagnostic.length).toString("utf8");
		});
		const fail = (error?: unknown) => {
			const code   = record(error) ? error.code : undefined                                                                                                        ;
			const denied = code === "EPERM" || code === "EACCES" || /(?:^|\n)Error: (?:Operation not permitted|Permission denied|Access is denied)\b/iu.test(diagnostic) ;
			finish(unavailable("Codex app-server could not provide hooks/list.", denied));
		};
		const send = (message: RecordValue) => child.stdin.write(JSON.stringify(message) + "\n") ;
		child.once("error", fail);
		child.once("close", fail);
		child.stderr.once("error", fail);
		child.stdin.once("error", fail);
		child.stdout.once("error", fail);
		child.stdout.setEncoding("utf8");
		child.stdout.on("data", (chunk: string) => {
			received += Buffer.byteLength(chunk);
			if (received > 2 * 1024 * 1024) return fail();
			buffer += chunk;
			let end: number;
			while (!done && (end = buffer.indexOf("\n")) >= 0) {
				const line = buffer.slice(0, end);
				buffer = buffer.slice(end + 1);
				let message: unknown;
				try { message = JSON.parse(line); } catch { return fail(); }
				if (!record(message) || message.method !== undefined || message.id !== (ready ? 2 : 1)) continue;
				if (message.error || !record(message.result)) return fail();
				if (ready) return finish(codexHookReport(root, message.result, undefined, delivery));
				ready = true;
				send({ method: "initialized", params: {} });
				send({ id: 2, method: "hooks/list", params: { cwds: [root] } });
			}
		});
		send({ id: 1, method: "initialize", params: {
			clientInfo   : { name: "boxbox_doctor", version: "1" } ,
			capabilities : { experimentalApi: true }
		} });
	});
}
