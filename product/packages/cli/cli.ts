import      {
              emitJson                    ,
              fail                        ,
              printCheck                  ,
              printFormat                 ,
              printGuide
                                            } from "./output.ts"                                                     ;
import      { installHooks, lifecycleHook   } from "./hooks.ts"                                                      ;
import      { activeApprovalSession         } from "@/engine/workflow/session/state.ts"                              ;
import      {
              conversationApprovalChoice  ,
              setSessionWorkflow
                                            } from "@/engine/workflow/conversation/request.ts"                       ;
import      { alignApprovedHook, formatFile, previewApprovedHook } from "@/engine/changes/format-file.ts"            ;
import      {
              alignmentRequest            ,
              nativeApprovalChoice        ,
              nativeApprovalRequest
                                            } from "@/engine/changes/preview.ts"                                     ;
import      { ruleApprovalHandlers          } from "@/engine/changes/rule-approval.ts"                               ;
import      {
              assertRoot                  ,
              insideRoot                  ,
              projectForFile              ,
              resolveFileTarget
                                            } from "@/engine/workflow/targets.ts"                                    ;
import      {
              checkReport                 ,
              projectCommandReport
                                            } from "@/engine/workflow/check.ts"                                      ;
import      { CommandError                  } from "@/engine/workflow/file-request.ts"                               ;
import      { doctorReport                  } from "@/engine/operations/doctor.ts"                                   ;
import      { guideFile                     } from "@/engine/workflow/guide.ts"                                      ;
import      {
              hookInspectionContext       ,
              inspectGuardedFile          ,
              inspectSessionFile
                                            } from "@/engine/workflow/inspect-target.ts"                             ;
import type { CheckReport                   } from "@/engine/workflow/check.ts"                                      ;
import type { FileWorkflowRequest           } from "@/engine/workflow/file-request.ts"                               ;

import      { realpathSync                  } from "node:fs"                                                         ;
import      { isAbsolute, join, relative    } from "node:path"                                                       ;
import      {
              detectFormatters            ,
              formatterWarning
                                            } from "@/engine/operations/formatter-detection.ts"                      ;
import type { FormatPipelineResult          } from "@/engine/changes/apply.ts"                                       ;
import      {
              approvalDelivery            ,
              registerApproval
                                            } from "@/engine/workflow/conversation/approval.ts"                      ;
import      { runApprovalMcp                } from "./approval-mcp.ts"                                               ;
import      { selectProjectTargets          } from "@/engine/workflow/project-files.ts"                              ;
import      {
              buildMonitorReport          ,
              writeMonitorReport
                                            } from "@/engine/operations/monitor/report.ts"                           ;
import      { runMode                       } from "@/engine/operations/mode.ts"                                     ;
import      { runStatusline                 } from "@/engine/operations/statusline.ts"                               ;
import      { runUpdate                     } from "@/engine/operations/update.ts"                                   ;
import      {
              initializeProjectConfig     ,
              resolveConfig
                                            } from "@/engine/operations/config.ts"                                   ;
import      {
              initializeUserDatabase      ,
              userDatabaseStatus
                                            } from "@/engine/operations/database.ts"                                 ;
import type { PublicLanguage                } from "@/engine/operations/config.ts"                                   ;
import      { PYTHON_AXIS_NOTES             } from "@/engine/inspection/languages/python/core/08_kind-vocabulary.ts" ;
import      { guardedRun, guardStatus       } from "@/engine/workflow/guarded-run.ts"                                ;

export const CLI_VERSION = "0.2.14";

const HELP = `Usage: boxbox <command> [options]

Commands:
  check   (--file <path> | --directory <path>)... [--source [--authoring]] [--language typescript|python|json|yaml|css] [--expect-axis <axis>]... [--json]
  align   --file <path> [--language typescript|python|json|yaml|css] [--dry-run] [--json]
  format  (--file <path> | --directory <path>)... [--language typescript|python|json|yaml|css] [--dry-run] [--json]
  guide   --file <path> [--language typescript|python|json|yaml|css] [--authoring [--brief]] [--json]
  approve --file <path> --key <exact-rule-key> (request in the BoxBox host conversation; CLI does not approve)
  approval-preview --file <path> --key <exact-rule-key> [--session <session-key>] [--language typescript|python|json|yaml|css] [--json]
  init    [--json]
  doctor  [--json]
  mode [auto|off|check|align|refactor] [--global] [--json]
  update [--check | --snooze [days] | --source <absolute-checkout>] [--host claude|codex] [--json]
  statusline [--no-color] [--left] [--wrap <command>] | --install-shim
  monitor [--project | --session <id>] [--host auto|claude|codex] [--no-paths] [--html <absolute-path>] [--json]
  run --root <path> [--json] -- <command> [args...]
  status --root <path> [--json]
  hook session|post|stop --root <path>
  hooks install codex|claude --root <path>
  hooks workflow <session-key> author|align|quiet
  db init [--json]
  db status [--json]

Options:
  --help       Show this help
  --version    Show the development metadata version

align and guide accept exactly one TypeScript, Python, JSON, YAML or CSS file. check and format also accept
repeated --file selections and bounded --directory traversal. Batch formats are atomic per file, and
report completed writes when another file fails. format writes only when
complete human-approval proof passes the fixed-point safety pipeline. An optional configured
formatter runs before BoxBox; without it BoxBox aligns approved tables directly.
With a configured formatter, check verifies the complete formatter-then-BoxBox canonical output without replacing the source.
check --source inspects source syntax and tables without a formatter, working copy or write attempt; it does not grant write approval.
align preserves line breaks and indentation and never runs the configured formatter.
guide --authoring provides scoped approved guidance before a file exists; it does not write or verify code.
Add --brief for a compact guide with approved axes. For TypeScript the full guide also lists
the registered column sets and what each axis means, as row-design vocabulary, not approval.
Ordinary check --expect-axis reports which requested axes the detected groups cover, miss, or do not recognize without changing the exit code.
Python check --source --authoring exits 1 for unresolved source findings, missing axes or unverified coverage; it never grants write approval or verifies behavior.
monitor always writes one local HTML page inside absolute CLAUDE_PLUGIN_DATA or PLUGIN_DATA, including with --json.
Write and Refactor are agent skill workflows, not automatic CLI rewrites.`;
export async function runCli(args: readonly string[], root = process.cwd()): Promise<number> {
	const command = args[0] ?? "help"   ;
	const tail    = args.slice(1)       ;
	const json    = jsonRequested(tail) ;
	try {
		if (command === "help" || command === "--help" || command === "-h") {
			assertSimpleFlags(tail, []);
			console.log(HELP);
			return 0;
		}
		if (command === "--version" || command === "-V" || command === "version") {
			assertSimpleFlags(tail, []);
			console.log(CLI_VERSION);
			return 0;
		}
		if ((tail.at(-1) === "--help" || tail.at(-1) === "-h") && !tail.includes("--")
			&& (tail.length === 1 || command === "hooks" || command === "db")) {
			const topic = [command, ...tail.slice(0, -1)].join(" ")                       ;
			const usage = HELP.split("\n").filter(line => line.startsWith(`  ${topic} `)) ;
			if (usage.length) {
				for (const line of usage) console.log(`Usage: boxbox ${line.trim()}`);

				return 0;
			}
		}
		if (command === "run") return await guardedRun(tail, doctorReport, inspectGuardedFile, CLI_VERSION);
		if (command === "approval-mcp") {
			assertSimpleFlags(tail, []);
			return await runApprovalMcp(nativeApprovalRequest, nativeApprovalChoice, CLI_VERSION, undefined, ruleApprovalHandlers());
		}
		if (command === "approve") throw new CommandError("HOST_APPROVAL_REQUIRED", "Enter boxbox approve --file <path> --key <exact-rule-key> in the active BoxBox host conversation. The standalone CLI never approves rules.");
		if (command === "hook"  ) return await lifecycleHook(tail, inspectSessionFile, {
			approvalReply     : conversationApprovalChoice ,
			version           : CLI_VERSION                ,
			align             : alignApprovedHook          ,
			previewAlignment  : previewApprovedHook        ,
			inspectionContext : hookInspectionContext      ,
		});
		if (command === "hooks" && tail[0] === "workflow") {
			const project = assertRoot(root);
			const [, key, workflow] = tail;
			if (tail.length !== 3 || !key || (workflow !== "author" && workflow !== "align" && workflow !== "quiet")) {
				throw new Error("Expected hooks workflow <session-key> author|align|quiet");
			}
			setSessionWorkflow(project, key, workflow);
			return 0;
		}
		if (command === "hooks" ) return installHooks(tail);
		if (command === "status") return guardStatus(tail);
		if (command === "db"    ) return database(tail, json);
		if (command === "mode" || command === "update" || command === "statusline") {
			assertControlOptions(command, tail);
			if (command === "mode") return runMode(tail, assertRoot(root));
			return command === "update" ? runUpdate(tail, CLI_VERSION) : runStatusline(tail, CLI_VERSION);
		}
		if (command === "monitor") return monitor(tail, assertRoot(root));
		if (command === "init") {
			const project = assertRoot(root) ;
			assertSimpleFlags(tail, ["--json"]);
			const result   = initializeProjectConfig(project) ;
			const resolved = resolveConfig          (project) ;
			const detected = detectFormatters       (project) ;
			const output = {
				schemaVersion      : 1                              ,
				tool               : "boxbox"                       ,
				command            : "init"                         ,
				ok                 : true                           ,
				created            : result.created                 ,
				config             : relative(project, result.path) ,
				languages          : resolved.effective.languages   ,
				fingerprint        : resolved.fingerprint           ,
				detectedFormatters : detected                       ,
				warnings           : detected.map(formatterWarning)
			} ;
			if (json) emitJson(output);
			else {
				console.log(result.created ? `created ${output.config}` : `kept existing ${output.config}`);
				for (const warning of output.warnings) console.log(`warning: ${warning}`);
			}
			return 0;
		}
		if (command === "doctor") {
			const project = assertRoot(root);
			assertSimpleFlags(tail, ["--json"]);
			return doctor(project, json);
		}
		if (command === "approval-preview") return await approvalPreview(tail, assertRoot(root));
		const { root: project, args: options } = fileProjectScope(assertRoot(root), tail);
		if (command === "check" || command === "format") {
			const parsed = parseProjectCommand(options, command, project);
			if (parsed.batch) return await projectCommand(parsed.files, command, project);
			return command === "check" ? await check(parsed.files[0]!, project) : await format(parsed.files[0]!, project);
		}
		if (command === "guide" ) return await guide(parseFileCommand(options, false, project, true), project);
		if (command === "align" ) return await format(parseFileCommand(options, true, project), project, true);
		throw new CommandError("UNKNOWN_COMMAND", `unknown command: ${command}`);
	} catch (error) {
		return fail(command, json, error);
	}
}

async function approvalPreview(args: readonly string[], root: string): Promise<number> {
	const options = [...args];
	const take = (name: string): string | undefined => {
		const at = options.indexOf(name);
		if (at < 0) return undefined;
		const value = options[at + 1];
		if (!value || value.startsWith("--") || options.lastIndexOf(name) !== at) throw new CommandError("APPROVAL_REQUEST_INVALID", `Expected one ${name} value`);
		options.splice(at, 2);
		return value;
	};
	const key     = take("--key"    ) ;
	const session = take("--session") ;
	if (!key) throw new CommandError("APPROVAL_REQUEST_INVALID", "approval-preview requires --key <exact-rule-key>");
	const active = session ? activeApprovalSession(root, session) : undefined ;
	const base   = active?.root ?? realpathSync(root)                         ;
	const at     = options.indexOf("--file")                                  ;
	if (active && at >= 0 && options[at + 1]) options[at + 1] = relative(base, insideRoot(root, options[at + 1]!));
	const scope  = fileProjectScope(base, options                ) ;
	const parsed = parseFileCommand(scope.args, false, scope.root) ;
	const { request } = await alignmentRequest(scope.root, parsed, key, Boolean(session));
	if (active) registerApproval(active.directory, request);
	const delivery = approvalDelivery(request, { interactiveControls: false, requestAccepted: false, visibleConfirmed: false });
	emitJson({ schemaVersion: 1, tool: "boxbox", command: "approval-preview", ok: true, delivery, authorization: false, pending: Boolean(session), limitation: session ? "Only the corresponding host user response can consume the pending request. Existing rule proof is required." : "Read-only preview. Use an active BoxBox session to request a host decision." });
	return 0;
}

interface ParsedFileCommand extends FileWorkflowRequest {
	readonly json: boolean;
}

function fileProjectScope(root: string, args: readonly string[]): { root: string; args: readonly string[] } {
	const positions = args.flatMap((argument, index) => argument === "--file" ? [index] : []);
	if (positions.length !== 1 || args.includes("--directory")) return { root, args };
	const value = args[positions[0]! + 1];
	if (!value || value.startsWith("--"))                       return { root, args };
	const project = projectForFile(root, value);
	if (project.root === root)                                  return { root, args };
	return { root: project.root, args: args.map((argument, index) => index === positions[0]! + 1 ? project.file : argument) };
}

function parseFileCommand(args: readonly string[], allowDryRun: boolean, root: string, allowAuthoring = false, allowExpect = false): ParsedFileCommand {
	let file         : string | undefined         ;
	let language     : PublicLanguage | undefined ;
	let json                    = false           ;
	let dryRun                  = false           ;
	let authoring               = false           ;
	let brief                   = false           ;
	let sourceOnly              = false           ;
	const expectAxes : string[] = []              ;
	for (let index = 0; index < args.length; index += 1) {
		const argument = args[index]!;
		if (argument === "--json"                                        ) { json = true; continue; }
		if (argument === "--dry-run" && allowDryRun                      ) { dryRun = true; continue; }
		if (argument === "--source" && allowExpect                       ) {
			if (sourceOnly) throw new CommandError("DUPLICATE_OPTION", "--source may be provided only once");
			sourceOnly = true;
			continue;
		}
		if (argument === "--brief" && allowAuthoring                     ) {
			if (brief) throw new CommandError("DUPLICATE_OPTION", "--brief may be provided only once");
			brief = true;
			continue;
		}
		if (argument === "--authoring" && (allowAuthoring || allowExpect)) {
			if (authoring) throw new CommandError("DUPLICATE_OPTION", "--authoring may be provided only once");
			authoring = true;
			continue;
		}
		if (argument === "--expect-axis" && allowExpect                  ) {
			const value = args[index + 1];
			if (!value || (!/^[a-z][a-z0-9{}-]*(=\d+)?$/u.test(value) && !Object.hasOwn(PYTHON_AXIS_NOTES, value))) throw new CommandError("MISSING_VALUE", "--expect-axis requires an axis name such as call-open-paren");
			index += 1;
			expectAxes.push(value);
			continue;
		}
		if (argument === "--file" || argument === "--language"           ) {
			const value = args[index + 1];
			if (!value || value.startsWith("--")) throw new CommandError("MISSING_VALUE", `${argument} requires a value`);
			index += 1;
			if (argument === "--file"                                    ) {
				if (file !== undefined) throw new CommandError("DUPLICATE_OPTION", "--file may be provided only once");
				file = value;
			} else {
				if (language !== undefined) throw new CommandError("DUPLICATE_OPTION", "--language may be provided only once");
				if (
					   value !== "typescript"
					&& value !== "python"
					&& value !== "json"
					&& value !== "yaml"
					&& value !== "css"
				)
					throw new CommandError("UNSUPPORTED_LANGUAGE", `unsupported language: ${value}`);
				language = value;
			}
			continue;
		}
		throw new CommandError("UNKNOWN_OPTION", `unknown option: ${argument}`);
	}
	if (brief && !authoring) throw new CommandError("UNKNOWN_OPTION", "--brief requires --authoring");
	if (authoring && allowExpect && !sourceOnly) throw new CommandError("INVALID_AUTHORING_CHECK", "check --authoring requires --source");
	if (!file) throw new CommandError("MISSING_FILE", "one --file <path> is required");
	const target = resolveFileTarget(root, file, language, authoring && allowAuthoring);
	if (authoring && allowExpect && target.language !== "python") throw new CommandError("INVALID_AUTHORING_CHECK", "authoring Check currently supports Python targets");
	return { ...target, json, dryRun, authoring, brief, sourceOnly, expectAxes };
}

function parseProjectCommand(args: readonly string[], command: "check" | "format", root: string) {
	const batch = args.includes("--directory") || args.filter(argument => argument === "--file").length > 1;
	if (!batch) return { batch, files: [parseFileCommand(args, command === "format", root, false, command === "check")] };
	const inputs : string[] = [] ;
	const shared : string[] = [] ;
	for (let index = 0; index < args.length; index += 1) {
		const argument = args[index]!;
		if (argument === "--file" || argument === "--directory") {
			const value = args[index + 1];
			if (!value || value.startsWith("--")) throw new CommandError("MISSING_VALUE", `${argument} requires a value`);
			inputs.push(value);
			index += 1;
		} else shared.push(argument);
	}
	const targets = selectProjectTargets(root, inputs                                                                                                          ) ;
	const files   = targets.map         (target => parseFileCommand(["--file", target.file, ...shared], command === "format", root, false, command === "check")) ;
	return { batch, files };
}

function jsonRequested(args: readonly string[]): boolean {
	return args.includes("--json");
}

function assertSimpleFlags(args: readonly string[], allowed: readonly string[]): void {
	for (const argument of args) if (!allowed.includes(argument)) throw new CommandError("UNKNOWN_OPTION", `unknown option: ${argument}`);
}

function assertControlOptions(command: "mode" | "update" | "statusline", args: readonly string[]): void {
	const allowed = command === "mode" ? ["--global", "--json"]
		: command === "update" ? ["--check", "--snooze", "--source", "--host", "--json"]
		: ["--install-shim", "--no-color", "--left", "--wrap"];
	const seen = new Set<string>();
	for (let index = 0; index < args.length; index += 1) {
		const argument = args[index]!;
		if (command === "mode" && !argument.startsWith("--")) continue;
		if (!allowed.includes(argument)) throw new CommandError("UNKNOWN_OPTION", `unknown option: ${argument}`);
		if (seen.has(argument)) throw new CommandError("DUPLICATE_OPTION", `${argument} may be provided only once`);
		seen.add(argument);
		if (["--source", "--host", "--wrap"].includes(argument)) {
			const value = args[index + 1];
			if (!value || value.startsWith("--")) throw new CommandError("MISSING_VALUE", `${argument} requires a value`);
			if (argument === "--host" && value !== "claude" && value !== "codex") throw new CommandError("INVALID_HOST", "--host must be claude or codex");
			index += 1;
		} else if (argument === "--snooze" && args[index + 1] !== undefined && !args[index + 1]!.startsWith("--")) {
			const days = Number(args[index + 1]);
			if (!Number.isFinite(days) || days <= 0) throw new CommandError("INVALID_VALUE", "--snooze days must be a positive number");
			index += 1;
		}
	}
	if (seen.has("--install-shim") && seen.size > 1) throw new CommandError("CONFLICTING_OPTIONS", "--install-shim cannot be combined with statusline display options");
	if (seen.has("--snooze") && ["--check", "--source", "--host"].some(flag => seen.has(flag))) throw new CommandError("CONFLICTING_OPTIONS", "--snooze cannot be combined with update check or installation options");
}

function monitor(args: readonly string[], root: string): number {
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

function doctor(root: string, json: boolean): number {
	const result = doctorReport(root);
	if (json) emitJson(result);
	else {
		for (const [name, check] of Object.entries(result.checks)) console.log(`${check.ok ? "ok" : "not-ready"} ${name}: ${check.detail}`);
		for (const warning of result.warnings) console.log(`warning: ${warning}`);
		for (const limitation of result.limitations) console.log(`limitation: ${limitation}`);
	}
	return result.ok ? 0 : 1;
}

function database(args: readonly string[], json: boolean): number {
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

async function check(parsed: ParsedFileCommand, root: string): Promise<number> {
	const computed = await checkReport(parsed, root);
	if (parsed.json) emitJson(computed.report);
	else printCheck(computed.report);
	return computed.exitCode;
}

async function projectCommand(files: readonly ParsedFileCommand[], command: "check" | "format", root: string): Promise<number> {
	const output = await projectCommandReport(files, command, root);
	const { results, warnings, exitCode } = output;
	if (files[0]!.json) emitJson(output);
	else {
		for (const entry of results) {
			console.log(`${command} file=${entry.file} exit=${entry.exitCode}${entry.error ? ` error=${entry.error}` : ""}`);
			if (command === "check" && entry.result) printCheck(entry.result as CheckReport);
			if (command === "format" && entry.result) {
				const result = entry.result as FormatPipelineResult;
				console.log(`format mode=${result.formatMode} written=${result.written} canonical-changed=${result.canonicalChanged} fixed-point=${result.fixedPoint}`);
			}
		}
		console.log(`${command} files=${results.length} exit=${exitCode} atomicity=per-file`);
		for (const warning of warnings) console.log(`warning: ${warning}`);
	}
	return exitCode;
}

async function guide(parsed: ParsedFileCommand, root: string): Promise<number> {
	const output = await guideFile(parsed, root);
	if (parsed.json) emitJson(output);
	else printGuide(output, parsed.file);
	return output.ok ? 0 : 1;
}

async function format(parsed: ParsedFileCommand, root: string, alignmentOnly = false): Promise<number> {
	const output = await formatFile(parsed, root, alignmentOnly);
	if (parsed.json) emitJson(output);
	else printFormat(output, parsed.dryRun);
	return 0;
}
