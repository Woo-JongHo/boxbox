import      { isAbsolute    } from "node:path"                         ;
import      { emitJson      } from "./output.ts"                       ;
import      { CommandError  } from "@/engine/workflow/file-request.ts" ;
import      { doctorReport  } from "@/engine/operations/doctor.ts"     ;
import      { inspectCodexHooks             } from "@/engine/operations/codex-hooks.ts"                              ;
import      {
              buildMonitorReport          ,
              writeMonitorReport
                                            } from "@/engine/operations/monitor/report.ts"                           ;
import      {
              initializeUserDatabase      ,
              userDatabaseStatus
                                            } from "@/engine/operations/database.ts"                                 ;

export function assertSimpleFlags(args: readonly string[], allowed: readonly string[]): void {
	for (const argument of args) if (!allowed.includes(argument)) throw new CommandError("UNKNOWN_OPTION", `unknown option: ${argument}`);
}

export function monitor(args: readonly string[], root: string): number {
	const seen = new Set<string>()     ;
	let sessionId : string | undefined ;
	let htmlPath  : string | undefined ;
	let host   = "auto"                ;
	for (let index = 0; index < args.length; index += 1) {
		const argument = args[index]!;
		if (!["--project", "--session", "--host", "--json", "--no-paths", "--html"].includes(argument)) throw new CommandError("UNKNOWN_OPTION", `unknown option: ${argument}`);
		if (seen.has(argument)) throw new CommandError("DUPLICATE_OPTION", `${argument} may be provided only once`);
		seen.add(argument);
		if (["--session", "--host", "--html"].includes(argument)) {
			const value = args[index + 1];
			if (!value || value.startsWith("--")) throw new CommandError("MISSING_VALUE", `${argument} requires a value`);
			if (argument === "--session") sessionId = value;
			if (argument === "--host") host = value;
			if (argument === "--html") htmlPath = value;
			index += 1;
		}
	}
	if (seen.has("--project") && sessionId !== undefined) throw new CommandError("CONFLICTING_OPTIONS", "--project and --session are mutually exclusive");
	if (host !== "auto" && host !== "claude" && host !== "codex") throw new CommandError("INVALID_HOST", "--host must be auto, claude or codex");
	if (htmlPath !== undefined && !isAbsolute(htmlPath)) throw new CommandError("INVALID_PATH", "--html requires an absolute path inside plugin data");
	const data = process.env.CLAUDE_PLUGIN_DATA || process.env.PLUGIN_DATA;
	if (!data || !isAbsolute(data)) throw new CommandError("MISSING_PLUGIN_DATA", "monitor requires absolute CLAUDE_PLUGIN_DATA or PLUGIN_DATA; use the installed host launcher or set the host-owned plugin-data path");
	const selectedHost = host === "auto" ? process.env.CODEX_THREAD_ID || process.env.CODEX_SESSION_ID ? "codex" : "claude" : host                                              ;
	const report       = buildMonitorReport({ root, host: selectedHost, pluginData: data, ...(sessionId !== undefined ? { sessionId } : {}), noPaths: seen.has("--no-paths") }) ;
	const html         = writeMonitorReport(report, { root, pluginData: data, ...(htmlPath !== undefined ? { path: htmlPath } : {}) })                                          ;
	if (seen.has("--json")) emitJson({ ...report, html });
	else {
		console.log(`monitor host=${report.host} sessions=${report.sessions.length} input=${report.totals.input} cache-read=${report.totals.cacheRead} cache-write=${report.totals.cacheWrite} output=${report.totals.output}`);
		console.log(`HTML: ${html}`);
		for (const note of report.notes) console.log(`limitation: ${note}`);
	}
	return 0;
}

export async function doctor(root: string, json: boolean, codex: boolean, version: string): Promise<number> {
	const result = doctorReport(root);
	if (codex) {
		const hooks = await inspectCodexHooks(root, undefined, undefined, version);
		Object.assign(result.checks, { codexHooks: hooks });
		result.ok = result.ok && hooks.ok;
	}
	if (json) emitJson(result);
	else {
		for (const [name, check] of Object.entries(result.checks)) {
			const partial = name === "codexHooks" && "status" in check && check.status === "partial" ;
			const label   = check.ok ? "ok" : partial ? "partial" : "not-ready"                      ;
			console.log(`${label} ${name}: ${check.detail}`);
		}
		for (const warning of result.warnings) console.log(`warning: ${warning}`);
		for (const limitation of result.limitations) console.log(`limitation: ${limitation}`);
	}
	return result.ok ? 0 : 1;
}

export function database(args: readonly string[], json: boolean): number {
	const action = args[0]       ;
	const tail   = args.slice(1) ;
	if (action === "init") {
		assertSimpleFlags(tail, ["--json"]);
		const result = initializeUserDatabase();
		const output = {
			schemaVersion : 1                  ,
			tool          : "boxbox"           ,
			command       : "db init"          ,
			ok            : true               ,
			root          : result.root        ,
			createdRoot   : result.createdRoot ,
			files         : result.files       ,
		};
		if (json) emitJson(output);
		else {
			console.log(`${result.createdRoot ? "created" : "kept"} user database directory ${result.root}`);
			for (const file of result.files) console.log(`${file.created ? "created" : "kept"} ${file.path}`);
		}
		return 0;
	}
	if (action === "status") {
		assertSimpleFlags(tail, ["--json"]);
		const result = { schemaVersion: 1, tool: "boxbox", command: "db status", ok: true, ...userDatabaseStatus() };
		if (json) emitJson(result);
		else {
			console.log(`user database ${result.exists ? "present" : "absent"}: ${result.root}`);
			console.log(`total: rows=${result.files.reduce((count, file) => count + file.rows, 0)}; bytes=${result.bytes}`);
			for (const file of result.files) console.log(`${file.name}: ${file.exists ? "present" : "absent"}; rows=${file.rows}; bytes=${file.bytes}; ${file.path}`);
		}
		return 0;
	}
	if (action === undefined) throw new CommandError("MISSING_DB_COMMAND", "db requires init or status");
	throw new CommandError("UNKNOWN_DB_COMMAND", `unknown db command: ${action}`);
}
