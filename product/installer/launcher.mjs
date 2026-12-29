import      { spawnSync                } from "node:child_process" ;
import      { existsSync, readFileSync, readSync } from "node:fs"            ;
import      { isAbsolute, resolve      } from "node:path"          ;
import      { fileURLToPath            } from "node:url"           ;

const root = fileURLToPath(new URL("../", import.meta.url));
const configuration = resolve(root, "runtime.json");

function runtimeFailure(reason) {
	const codex  = existsSync(resolve(root, ".codex-plugin/plugin.json" )) ;
	const claude = existsSync(resolve(root, ".claude-plugin/plugin.json")) ;
	const host   = codex === claude ? "" : codex ? " --codex" : " --claude" ;
	const message = `[BoxBox] ${reason} No checks ran. Rerun the original BoxBox installer${host} and restart the host.`;
	if (process.argv[2] === "hook") {
		if (process.argv[3] === "session") console.log(message);
		process.exitCode = 0;
	} else {
		console.error(message);
		process.exitCode = 1;
	}
}

function loadRuntime() {
	if (!existsSync(configuration)) return runtimeFailure("Local runtime is missing.");
	let runtime;
	try {
		runtime = JSON.parse(readFileSync(configuration, "utf8"));
	} catch {
		return runtimeFailure("Cannot read runtime.json.");
	}
	for (const key of ["node", "cli"]) {
		if (typeof runtime?.[key] !== "string" || !isAbsolute(runtime[key]) || !existsSync(runtime[key])) {
			return runtimeFailure(`Local runtime ${key} is missing.`);
		}
	}
	return runtime;
}

function launch(runtime) {
	const env = { ...process.env };
	let input;
	let data;
	if (process.argv[2] === "hook") {
		data = env.PLUGIN_DATA || env.CLAUDE_PLUGIN_DATA;
		if (!data || !isAbsolute(data)) throw new Error("Hook requires an absolute PLUGIN_DATA or CLAUDE_PLUGIN_DATA directory from the host; no project files were written.");
		env.CLAUDE_PLUGIN_DATA = data;
		env.CLAUDE_PLUGIN_ROOT = env.PLUGIN_ROOT || env.CLAUDE_PLUGIN_ROOT || root;
		const chunks = [];
		const buffer = Buffer.alloc(65536);
		let size = 0;
		for (;;) {
			const count = readSync(0, buffer, 0, buffer.length, null);
			if (!count) break;
			size += count;
			if (size > 1024 * 1024) throw new Error("Hook input exceeds the 1 MiB limit.");
			chunks.push(Buffer.from(buffer.subarray(0, count)));
		}
		input = Buffer.concat(chunks);
	}
	const child = spawnSync(runtime.node, [runtime.cli, ...process.argv.slice(2)], { stdio: input ? ["pipe", "inherit", "inherit"] : "inherit", input, env });
	if (child.error) throw child.error;
	if (child.signal) throw new Error(`Engine terminated by ${child.signal}`);
	process.exitCode = child.status ?? 1;
}

try {
	const runtime = loadRuntime();
	if (runtime) launch(runtime);
} catch (error) {
	console.error(`[BoxBox] ${error instanceof Error ? error.message : String(error)}`);
	process.exitCode = 1;
}
