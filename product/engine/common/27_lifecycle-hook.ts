import      { spawnSync                                                    } from "node:child_process"                ;
import      { captureLifecycleBaseline, baselineHashes                     } from "@/common/32_lifecycle-baseline.ts" ;
import      { createHash, randomUUID                                       } from "node:crypto"                       ;
import      {
              closeSync                                                  ,
              existsSync                                                 ,
              lstatSync                                                  ,
              mkdirSync                                                  ,
              openSync                                                   ,
              readFileSync                                               ,
              realpathSync                                               ,
              statSync                                                   ,
              writeFileSync
                                                                           } from "node:fs"                           ;
import      { dirname, extname, isAbsolute, join, relative, resolve        } from "node:path"                         ;
import      { displayWidth                                                 } from "@/common/01_display-width.ts"      ;
import      { snapshot, changed, supported                                 } from "@/common/25_guarded-run.ts"        ;
import      { encodeLifecycleReceipt                                       } from "@/common/29_lifecycle-receipt.ts"  ;
import type { Inspection                                                   } from "@/common/25_guarded-run.ts"        ;
import type { LifecycleEvent, LifecycleReceiptV2                           } from "@/common/29_lifecycle-receipt.ts"  ;
import type { FileResult                                                   } from "@/common/24_result-json.ts"        ;
import      { resolveMode                                                  } from "@/common/35_mode.ts"               ;
import type { Mode                                                         } from "@/common/35_mode.ts"               ;
import      { updateNotice                                                 } from "@/common/37_update.ts"             ;

import      {
              inspectionCacheKey                                         ,
              inspectionDependenciesCurrent                              ,
              observeInspection                                          ,
              readInspectionCache                                        ,
              writeInspectionCache
                                                                           } from "@/common/39_lifecycle-cache.ts"    ;
import type { ObservedInspection                                           } from "@/common/39_lifecycle-cache.ts"    ;
import      { PipelineError, resultRecovery                                } from "@/common/38_recovery.ts"           ;
import type { RecoveryIssue                                                } from "@/common/38_recovery.ts"           ;

export interface LifecycleHookOptions {
	readonly version?: string;
	/** Complete engine/runtime/parser/config/proof identity; null or absence disables reuse for the file. */
	readonly inspectionContext?: (root: string) => string | null | Promise<string | null>;
	readonly align?: (root: string, file: string) => Promise<{ readonly written: boolean; readonly edits: number }>;
}

const MODE_LINES: Readonly<Record<Mode, string>> = {
	off      : "Mode off. The original session baseline is captured; automatic checks and alignment are disabled."                                                            ,
	check    : "Mode check. Session changes are checked after matched file-edit and shell tools and again on completion."                                                     ,
	align    : "Mode align. Matched tools are checked; approved horizontal whitespace may be aligned after tool completion. Session changes are checked again on completion." ,
	refactor : "Mode refactor. Hooks only inspect and guide; structural refactoring remains explicit agent work."                                                             ,
};

/** The host event each hook mode answers; one table so the dispatcher and the installer cannot disagree. */
const HOOK_EVENTS: readonly (readonly [event: string, mode: string])[] = [
	["SessionStart", "session"],
	["PostToolUse" , "post"   ],
	["Stop"        , "stop"   ],
];
const MUTATING_POST_TOOLS = new Set(["Write", "Edit", "MultiEdit", "apply_patch", "Bash"]);

function rootOf(args: readonly string[]): string {
	if (args.length !== 2 || args[0] !== "--root" || !isAbsolute(args[1] ?? "")) throw new Error("Expected --root <absolute-path>");
	return args[1]!;
}

/** Use host plugin data when provided; direct CLI hooks fall back to project-local receipts. */
function projectReceiptNamespace(root: string): string {
	const data = process.env.CLAUDE_PLUGIN_DATA || process.env.PLUGIN_DATA;
	if (!data) return join(root, ".boxbox/hooks");
	if (!isAbsolute(data)) throw new Error("Plugin data must be an absolute path");
	return resolve(data, "hooks", createHash("sha256").update(root).digest("hex").slice(0, 16));
}

function missingPath(error: unknown): boolean {
	return   typeof error === "object"
		  && error        !== null
		  && "code" in error
		  && error.code   === "ENOENT";
}

function existingPath(error: unknown): boolean {
	return   typeof error === "object"
		  && error        !== null
		  && "code" in error
		  && error.code   === "EEXIST";
}

function ensureRealDirectory(path: string, create: boolean): void {
	try {
		const status = lstatSync(path);
		if (!status.isDirectory() || status.isSymbolicLink()) throw new Error(`Unsafe receipt namespace: ${path}`);
		return;
	} catch (error) {
		if (!missingPath(error)) throw error;
	}
	if (!create) throw new Error(`Missing receipt namespace: ${path}`);
	try { mkdirSync(path, { mode: 0o700 }); }
	catch (error) { if (!existingPath(error)) throw error; }
	const status = lstatSync(path);
	if (!status.isDirectory() || status.isSymbolicLink()) throw new Error(`Unsafe receipt namespace: ${path}`);
}

function ensurePluginDataRoot(path: string): void {
	const missing: string[] = []   ;
	let current             = path ;
	for (;;) {
		try {
			const status = lstatSync(current);
			if (current === path) {
				if (!status.isDirectory() || status.isSymbolicLink()) throw new Error(`Unsafe receipt namespace: ${path}`);

				return;
			}
			if (!statSync(current).isDirectory()) throw new Error(`Plugin data ancestor must be a directory: ${current}`);
			break;
		} catch (error) {
			if (!missingPath(error)) throw error;
			missing.unshift(current);
			const parent = dirname(current);
			if (parent === current) throw new Error(`Missing plugin data ancestor: ${current}`);
			current = parent;
		}
	}
	for (const component of missing) ensureRealDirectory(component, true);
}

function stateDirectory(root: string, id: string): string {
	if (!statSync(root).isDirectory()) throw new Error(`Project root must be a directory: ${root}`);
	const data = process.env.CLAUDE_PLUGIN_DATA || process.env.PLUGIN_DATA ;
	if (data && !isAbsolute(data)) throw new Error("Plugin data must be an absolute path");
	const base = data ? resolve(data) : join(root, ".boxbox")              ;
	if (data) ensurePluginDataRoot(base);
	else ensureRealDirectory(base, true);
	const hooks = join(base, "hooks");
	ensureRealDirectory(hooks, true);
	if (data) {
		const project = join(hooks, createHash("sha256").update(root).digest("hex").slice(0, 16));
		ensureRealDirectory(project, true);
		const directory = join(project, id);
		ensureRealDirectory(directory, true);

		return directory;
	}
	const directory = join(hooks, id);
	ensureRealDirectory(directory, true);

	return directory;
}

function claimMarker(marker: string): boolean {
	let descriptor: number;
	try { descriptor = openSync(marker, "wx", 0o600); }
	catch (error) {
		if (existingPath(error)) return false;
		throw error;
	}
	closeSync(descriptor);

	return true;
}

const claimStopBlock = (directory: string): boolean => claimMarker(join(directory, "stop-blocked"));

export function lifecyclePostFingerprint(setting: string, source: Record<string, string>): string {
	const entries = Object.entries(source).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);

	return createHash("sha256").update(setting).update("\0").update(JSON.stringify(entries)).digest("hex");
}

function snapshotExclusions(root: string): ReadonlySet<string> {
	const projectRoot = realpathSync(root                                )                                                ;
	const namespace   = realpathSync(projectReceiptNamespace(projectRoot))                                                ;
	const exclusions  = new Set<string>()                                                                                 ;
	const repository  = spawnSync("git", ["-C", projectRoot, "rev-parse", "--is-inside-work-tree"], { encoding: "utf8" }) ;
	if (repository.status === 0 && repository.stdout.trim() === "true") {
		const ignored = spawnSync("git", ["-C", projectRoot, "ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"], { encoding: "utf8" });
		if (ignored.error) throw ignored.error;
		if (ignored.status !== 0) throw new Error("Cannot determine ignored lifecycle paths");
		for (const file of ignored.stdout.split("\0")) {
			if (file) exclusions.add(resolve(projectRoot, file));
		}
	}
	const path        = relative    (projectRoot, namespace              ) ;
	if (
		   path === ""
		|| path === ".."
		|| path.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`)
		|| isAbsolute(path)
	)
		return exclusions;
	exclusions.add(namespace);

	return exclusions;
}

function currentFileHash(root: string, file: string): string {
	const absolute = join     (root, file                  ) ;
	const status   = lstatSync(absolute                    ) ;
	const physical = relative (root, realpathSync(absolute)) ;
	if (!status.isFile() || status.isSymbolicLink() || physical === ".." || physical.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) || isAbsolute(physical)) throw new Error("Changed symlink or non-regular alignment target");

	return createHash("sha256").update(readFileSync(absolute)).digest("hex");
}

function fileNames(files: readonly string[]): string {
	const names = files.slice(0, 3).join(", ");
	return files.length > 3 ? `${names}, +${files.length - 3} more` : names;
}

/** Keep wrapped values in the same column. Receipt paths stay outside the report for copying. */
function diagnosticBox(fields: readonly (readonly [label: string, value: string])[]): string {
	const column         = Math.max(...fields.map(([label]) => label.length)) + 2 ;
	const rows: string[] = []                                                     ;
	for (const [label, value] of fields) {
		let prefix = label.padEnd(column);
		for (const line of value.replaceAll("\t", "    ").split(/\r\n?|\n/u)) {
			let row = "";
			for (const character of line) {
				if (column + displayWidth(row + character) > 80) {
					const space = row.lastIndexOf(" ");
					rows.push(prefix + (space > 0 ? row.slice(0, space) : row));
					row = space > 0 ? row.slice(space + 1) : "";
					prefix = " ".repeat(column);
				}
				row += character;
			}
			rows.push(prefix + row);
			prefix = " ".repeat(column);
		}
	}
	const width = rows.reduce((maximum, row) => Math.max(maximum, displayWidth(row)), 32);
	return ["-boxbox ".padEnd(width, "-"), ...rows, "-".repeat(width)].join("\n");
}

function alignmentMessage(aligned: LifecycleReceiptV2["aligned"]): string {
	return aligned.length ? ` Aligned ${aligned.map(item => `${item.file} (${item.edits} changed lines)`).join(", ")}; re-read before editing.` : "";
}

const blockingIssue = (issue: RecoveryIssue): boolean =>
	issue.category === "syntax" || issue.category === "safety" || issue.category === "tool";

/**
 * Findings remain FAIL evidence, but only source-safety failures require the host to continue authoring.
 *
 * FIXABLE groups report unresolved style. Approval recovery reports why automatic Align did not write. Both
 * remain advisory: neither proves invalid source nor authorizes the hook to force more work. REFUSE covers
 * syntax and preservation refusals from inspection. An attempted automatic alignment also blocks only when
 * its recovery records a syntax, preservation/safety, or tool failure; approval and style recovery stay advisory.
 */
function automaticContinuationRequired(
	checked         : readonly { readonly result: FileResult }[] ,
	alignmentIssues : readonly RecoveryIssue[]
): boolean {
	return checked.some(item => item.result.summary.refused > 0)
		|| alignmentIssues.some(blockingIssue);
}

export async function lifecycleHook(args: readonly string[], inspect: Inspection, options: LifecycleHookOptions = {}): Promise<number> {
	const mode  = args[0]                                            ;
	const event = HOOK_EVENTS.find(([, name]) => name === mode)?.[0] ;
	if (event === undefined) throw new Error("Expected session|post|stop");

	const given                                      = args.length > 1 ? rootOf(args.slice(1)) : undefined ;
	const aligned: { file: string; edits: number }[] = []                                                  ;

	try {
		const input = JSON.parse(readFileSync(0, "utf8"));
		if (!input.session_id) throw new Error("Missing session_id");

		// Claude keeps its session project fixed while payload cwd follows cd and worktree changes.
		const suppliedRoot = given ?? (process.env.CLAUDE_PROJECT_DIR || input.cwd);
		if (typeof suppliedRoot !== "string" || !isAbsolute(suppliedRoot)) throw new Error("Missing absolute cwd");

		const root    = realpathSync(resolve(suppliedRoot)) ;
		const setting = resolveMode (root                 ) ;
		if (mode !== "session" && setting === "off") {
			console.log("{}");

			return 0;
		}

		const id = createHash("sha256").update(String(input.session_id)).digest("hex");

		const directory  = stateDirectory    (root, id) ;

		// Refresh ignored paths so runtime files created during inspection stay outside the source comparison.
		const sourceSnapshot = () => snapshot(root, "", {}, [], snapshotExclusions(root));

		const baseline = join(directory, "baseline.json");
		if (mode === "session") {
			if (!existsSync(baseline)) writeFileSync(
				baseline                                                        ,
				JSON.stringify(captureLifecycleBaseline(root, sourceSnapshot())),
				{ flag: "wx", mode: 0o600 }
			);
			let update: ReturnType<typeof updateNotice> = undefined;
			try { update = options.version ? updateNotice(options.version) : undefined; }
			catch { /* Update advice never interrupts baseline capture or checking. */ }
			const lines = [
				`[boxbox] ${MODE_LINES[setting]}`,
				...(setting === "off" ? [] : [`Results are recorded in ${directory}.`]),
				...(update ? [update.context] : []),
			];

			console.log(JSON.stringify({
				...(update ? { systemMessage: update.user } : {}),
				hookSpecificOutput: {
					hookEventName     : event,
					additionalContext : lines.join(" ")
				}
			}));

			return 0;
		}

		if (!existsSync(baseline)) throw new Error("Missing SessionStart baseline; start a session in this project");

		const before = baselineHashes(JSON.parse(readFileSync(baseline, "utf8"))) ;
		const after  = sourceSnapshot()                                           ;

		const files = changed(before, after);

		const verifySnapshot = (phase: string) => {
			const differences = changed(after, sourceSnapshot());
			if (differences.length) throw new Error(`Source changed during ${phase}: ${fileNames(differences)}`);
		};

		const checked                           = []                                                                                        ;
		const unsupported                       = []                                                                                        ;
		const deleted                           = files.filter(file => !after[file])                                                        ;
		const started                           = performance.now()                                                                         ;
		const observations                      = new Map<string, { file: string; context: string | null; observed: ObservedInspection }>() ;
		const alignmentIssues : RecoveryIssue[] = []                                                                                        ;
		let cacheHits                           = 0                                                                                         ;
		let cacheMisses                         = 0                                                                                         ;
		let alignmentOmitted                    = 0                                                                                         ;
		let inspections                         = 0                                                                                         ;
		const contextOf = async (): Promise<string | null> => {
			try {
				const identity = await options.inspectionContext?.(root);
				return typeof identity === "string" && identity.length > 0 ? identity : null;
			} catch { return null; }
		};
		const cacheable      = (file: string): boolean => /\.(?:[cm]?tsx?|json|ya?ml)$/iu.test(file)                            ;
		const initialContext = mode === "post" && files.some(file => after[file] && cacheable(file)) ? await contextOf() : null ;
		const inspectCurrent = async (file: string, allowCache: boolean) => {
			const context = cacheable(file) ? initialContext : null                                                  ;
			const key     = context === null ? null : inspectionCacheKey(root, file, setting, after[file]!, context) ;
			const cached  = allowCache && key ? readInspectionCache(directory, file, key) : null                     ;
			if (allowCache && key && !cached) cacheMisses += 1;
			if (cached) cacheHits += 1;
			else inspections += 1;
			const observed = cached ?? (context === null ? { result: await inspect(root, file), dependencies: [], stable: false } : await observeInspection(() => inspect(root, file)));
			observations.set(file, { file, context, observed });
			return observed.result;
		};

		for (const file of files) {
			if (!after[file]) continue;
			if (
				after[file]?.startsWith("symlink:") || before[file]?.startsWith("symlink:")
			) throw new Error(`Changed symlink: ${file}`);
			if (!supported.has(extname(file).toLowerCase())) {
				unsupported.push(file);
				continue;
			}

			checked.push({ file, result: await inspectCurrent(file, mode === "post") });
		}

		verifySnapshot("check");
		if (setting === "align" && mode === "post" && options.align) {
			for (const item of checked) {
				if (!item.result.summary.misaligned) continue;
				if (currentFileHash(root, item.file) !== after[item.file]) throw new Error(`Source changed before alignment: ${item.file}`);
				let outcome: Awaited<ReturnType<NonNullable<LifecycleHookOptions["align"]>>>;
				try { outcome = await options.align(root, item.file); }
				catch (error) {
					if (error instanceof PipelineError) { alignmentIssues.push(...error.recovery.issues); alignmentOmitted += error.recovery.omitted; }
					else alignmentIssues.push({ file: item.file, startLine: 1, endLine: 1, kind: "alignment-pipeline", category: "tool", reason: String(error).slice(0, 500), owner: "maintainer", next: "Inspect the alignment failure without bypassing approval or safety; continue only independently authorized authoring." });
					// A refused public pipeline leaves bytes unchanged; the existing failed check remains the result.
					if (currentFileHash(root, item.file) !== after[item.file]) throw new Error(`Source changed during alignment: ${item.file}`);

					continue;
				}
				if (!outcome.written) continue;
				if (!Number.isSafeInteger(outcome.edits) || outcome.edits < 1) throw new Error(`Alignment callback reported a write without a positive changed-line count for ${item.file}; re-read it`);
				const fingerprint = currentFileHash(root, item.file);
				if (fingerprint === after[item.file]) throw new Error(`Alignment callback reported a write but bytes are unchanged: ${item.file}`);

				aligned.push({ file: item.file, edits: outcome.edits });
				// Accept only the file the approved callback wrote, never a whole fresh snapshot that could bless another writer.
				after[item.file] = fingerprint;
				item.result = await inspectCurrent(item.file, false);
			}
			verifySnapshot("alignment");
		}


		const ownedAlignmentPaths = new Set(aligned.map(item => realpathSync(resolve(root, item.file))));
		const invalidated = [...observations.values()].flatMap(item => item.observed.dependencies)
			.filter(dependency => !inspectionDependenciesCurrent([dependency]));
		// Earlier project AST reads can include a later file that this same approved operation aligned.
		// Refresh only those owned byte changes; unrelated dependency races retain their original refusal.
		if (aligned.length > 0 && invalidated.length > 0 && invalidated.every(dependency =>
			dependency.operation === "readFile" && ownedAlignmentPaths.has(realpathSync(dependency.path)))) {
			for (const item of checked) item.result = await inspectCurrent(item.file, false);
			verifySnapshot("alignment recheck");
		}

		for (const item of observations.values()) {
			if (!inspectionDependenciesCurrent(item.observed.dependencies)) throw new Error(`Inspection dependencies changed during check for ${item.file}`);
		}
		if (initialContext !== null && await contextOf() !== initialContext) throw new Error("Inspection context changed during check");
		if (mode === "post") for (const item of observations.values()) {
			if (item.context !== null && currentFileHash(root, item.file) === after[item.file]) {
				const key = inspectionCacheKey(root, item.file, setting, after[item.file]!, item.context);
				writeInspectionCache(directory, item.file, key, item.observed);
			}
		}

		verifySnapshot("check");

		// A FAIL receipt records any unresolved finding. Blocking is intentionally narrower: style and approval
		// findings are visible without converting a read-only inspection into a forced authoring continuation.
		const failed               = checked.some                 (item => item.result.summary.misaligned || item.result.summary.refused) ;
		const continuationRequired = automaticContinuationRequired(checked, alignmentIssues                                             ) ;

		const groups          = checked.reduce((total, item) => total + item.result.summary.groups, 0)    ;
		const suggested       = checked.reduce((total, item) => total + item.result.summary.suggested, 0) ;
		const filesWithGroups = checked.filter(item => item.result.summary.groups > 0).length             ;
		const state =
			  failed             ? "FAIL"
			: unsupported.length ? "UNSUPPORTED"
			: suggested          ? "SUGGEST"
			: groups             ? "PASS"
			: checked.length     ? "NO_GROUPS"
			: deleted.length     ? "DELETED_ONLY"
			: "NO_CHANGES";

		const record: LifecycleReceiptV2 = {
			schemaVersion : 2                       ,
			event         : event as LifecycleEvent ,
			state                                   ,

			files       ,
			checked     ,
			unsupported ,
			deleted     ,
			coverage: {
				changedFiles     : files.length       ,
				checkedFiles     : checked.length     ,
				unsupportedFiles : unsupported.length ,
				deletedFiles     : deleted.length     ,
				filesWithGroups ,
				groups          ,
			},

			tool : input.tool_name ?? null  ,
			at   : new Date().toISOString() ,

			mode                  : setting ,
			aligned                         ,
			automaticFixPerformed : aligned.length > 0
		};

		const receipt = join(directory, `${Date.now()}-${randomUUID()}.json`);

		writeFileSync(receipt, encodeLifecycleReceipt(record), { flag: "wx", mode: 0o600 });
		try {
			writeFileSync(`${receipt}.inspection`, JSON.stringify({ schemaVersion: 1, event, cacheHits, cacheMisses, inspections, elapsedMs: performance.now() - started }), { flag: "wx", mode: 0o600 });
		} catch { /* Optional performance evidence never changes the hook decision. */ }
		const edited   = input.tool_input?.file_path                                               ;
		const editBase = typeof input.cwd === "string" && isAbsolute(input.cwd) ? input.cwd : root ;
		let editPath   = typeof edited === "string" ? resolve(editBase, edited) : root             ;
		try { editPath = realpathSync(editPath); }
		catch { /* Deleted or unavailable edit targets retain their lexical scope; inspection is unchanged. */ }
		const editRelative = relative(root, editPath)                                                                                                       ;
		const outside      = editRelative === ".." || editRelative.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) || isAbsolute(editRelative) ;
		const attention    = checked.filter(item => item.result.summary.misaligned || item.result.summary.refused).map(item => item.file)                   ;
		const reports = checked.map(({ result, file }) => {
			if (!result.summary.refused) return resultRecovery(result, file);
			// Keep a refusal visible even when the per-file recovery limit is reached.
			const groups = result.groups.toSorted((a, b) => Number(b.state === "REFUSE") - Number(a.state === "REFUSE"));
			return resultRecovery({ ...result, groups }, file);
		});
		const displayPriority = (issue: RecoveryIssue): number => Number(blockingIssue(issue)) + Number(issue.category === "syntax")     ;
		const issues          = [...alignmentIssues, ...reports.flatMap(report => report.issues)]                                        ;
		const visible         = issues.sort((a, b) => displayPriority(b) - displayPriority(a)).slice(0, 3)                               ;
		const omitted         = alignmentOmitted + reports.reduce((n, report) => n + report.omitted, 0) + issues.length - visible.length ;

		const findings = visible.map(issue => {
			const range = issue.startLine === issue.endLine ? issue.startLine : `${issue.startLine}-${issue.endLine}`                 ;
			const file  = issue.kind === "syntax" || issue.kind === "syntax-validation-error" ? issue.file : `${issue.file}:${range}` ;
			return { file, cause: `[${issue.category}] ${issue.reason.slice(0, 500)}` };
		});
		const others = attention.filter(file => !visible.some(issue => issue.file === file));
		const summary = state === "FAIL" ? diagnosticBox([
			["Hook", `${event}: ${state}`],
			...findings.flatMap(({ file, cause }) => [["File", file], ["Cause", cause]] as const),
			...(others.length ? [["Files", fileNames(others)] as const] : []),
		]) : [
			`[boxbox] ${event}: ${state}`,
			...findings.map(({ file, cause }) => `${file} ${cause}`),
		].join("\n");

		const reason = [
			summary,
			...new Set(visible.map(issue => `Next (${issue.owner}): ${issue.next}`)),
			omitted ? `${omitted} further findings omitted.` : "",
			alignmentMessage(aligned).trim(),
			outside ? "Edited file is outside the session project; only session changes were checked." : "",
			`Checked ${checked.length} file${checked.length === 1 ? "" : "s"} in ${setting} mode. Groups: ${groups}.`,
			`Receipt: ${receipt}`,
		].filter(Boolean).join("\n");

		// Unsupported, style and approval findings are reported only. Safety continuations block at most once per
		// session, including hosts or inputs without stop_hook_active, to break endless continuation.
		let blocked = false;
		if (mode === "post" && failed) {
			const feedbackIdentity = createHash("sha256").update(JSON.stringify({ checked, alignmentIssues })).digest("hex")        ;
			const fingerprint      = lifecyclePostFingerprint(`${setting}:${feedbackIdentity}`, after)                              ;
			const report           = join(directory, `post-reported-${fingerprint}`)                                                ;
			const mayBlock         = continuationRequired && input.tool_name !== "Bash" && MUTATING_POST_TOOLS.has(input.tool_name) ;
			if (mayBlock) {
				blocked = claimMarker(join(directory, `post-blocked-${fingerprint}`));
				if (blocked) claimMarker(report);
			}
			const reportFresh = mayBlock ? blocked : claimMarker(report);
			if (!reportFresh) {
				console.log("{}");

				return 0;
			}
		} else if (mode === "stop" && continuationRequired)
			blocked = input.stop_hook_active !== true && claimStopBlock(directory);

		console.log(JSON.stringify(
			mode === "stop"
				? (blocked
					? { decision: "block", reason }
					: { systemMessage: reason })
				: {
					...(blocked ? { decision: "block", reason } : {}),
					hookSpecificOutput: {
						hookEventName     : event,
						additionalContext : reason
					}
				}
		));
	} catch (error) {
		const cause  = error instanceof Error ? error.message : String(error)                                                                            ;
		const reason = [diagnosticBox([["Hook", `${event} hook error`], ["Cause", cause]]), alignmentMessage(aligned).trim()].filter(Boolean).join("\n") ;
		// Errors stay advisory; any completed approved alignments are reported rather than described as a no-write refusal.
		console.log(JSON.stringify(
			mode === "stop"
				? { systemMessage: reason }
				: {
					hookSpecificOutput: {
						hookEventName     : event,
						additionalContext : reason
					}
				}
		));
	}

	return 0;
}

export function installHooks(args: readonly string[]): number {
	if (args[0] !== "install" || !["codex", "claude"].includes(args[1] ?? "")) throw new Error("Expected hooks install codex|claude --root <absolute-path>");
	const root = rootOf(args.slice(2)) ;
	const host = args[1]               ;

	const folder = join(root  , host === "codex" ? ".codex"     : ".claude"      ) ;
	const path   = join(folder, host === "codex" ? "hooks.json" : "settings.json") ;

	const document = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};

	const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";

	const entry = process.argv[1]!;

	const prefix = `${quote(process.execPath)} ${quote(entry)}`;
	document.hooks ??= {};
	for (const [event, mode] of HOOK_EVENTS) {
		const list    = document.hooks[event] ?? []                    ;
		const command = `${prefix} hook ${mode} --root ${quote(root)}` ;

		if (!list.some((item: any) =>
			item.hooks?.some((hook: any) => hook.command === command)
		)) list.push({
			...(event === "PostToolUse" ? { matcher: "^(Write|Edit|MultiEdit|apply_patch|Bash)$" } : {}),
			hooks: [{
				type    : "command" ,
				command             ,
				timeout : 120
			}]
		});

		document.hooks[event] = list;
	}
	mkdirSync(folder, { recursive: true });
	writeFileSync(path, JSON.stringify(document, null, 2) + "\n");
	console.log(JSON.stringify({ path, host, registered: true, trusted: false, nativeVerified: false, restartRequired: true }));
	return 0;
}
