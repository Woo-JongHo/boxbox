import type { Comparison                               } from "@/engine/results/comparison.ts"               ;
import type { ResultGroup                              } from "@/engine/contracts/file-result.ts"              ;
import type { Mode                                     } from "@/engine/operations/mode.ts"                  ;
import      { sessionExtensions                        } from "@/engine/inspection/context/session-extensions.ts"    ;
import      { captureLifecycleBaseline, baselineHashes } from "@/engine/workflow/session/baseline-hashes.ts" ;
import      { spawnSync                                } from "node:child_process"                           ;
import      { createHash                               } from "node:crypto"                                  ;
import      {
              existsSync                             ,
              lstatSync                              ,
              readFileSync                           ,
              realpathSync                           ,
              writeFileSync
                                                       } from "node:fs"                                      ;
import      { extname, isAbsolute, join, relative      } from "node:path"                                    ;
import      { snapshot, changed                        } from "@/engine/workflow/guarded-run.ts"             ;
import type { Snapshot                                 } from "@/engine/workflow/guarded-run.ts"             ;
import      { resolveMode                              } from "@/engine/operations/mode.ts"                  ;
import      { readProjectConfig                        } from "@/engine/operations/config.ts"                ;
import type { SessionInput                             } from "@/engine/workflow/session/state.ts"           ;
import      {
              projectReceiptNamespace                ,
              missingPath                            ,
              existingPath                           ,
              stateDirectory                         ,
              isExternalApprovalData                 ,
              pluginData                             ,
              sessionKey                             ,
              sessionIdentity                        ,
              registerSessionScope
                                                       } from "@/engine/workflow/session/state.ts"           ;

export interface ActiveSession {
	readonly mode      : Mode   ;
	readonly directory : string ;
	readonly key       : string ;
	/** Available for approval handoff when host data resides outside the workspace. */
	readonly approvalKey?: string;
}

/** Start a session once and retain its initial baseline when the host repeats SessionStart. */
export function openSession(given: string | undefined, input: SessionInput, options: { lightweight?: boolean } = {}): ActiveSession | { mode: "off" } {
	const { root, id } = sessionIdentity(given, input) ;
	const mode         = resolveMode(root)                            ;
	if (mode === "off" && !options.lightweight) return { mode };

	const directory  = stateDirectory    (root, id                  ) ;
	if (options.lightweight) registerSessionScope(root, id);
	if (!options.lightweight) {
		const exclusions = snapshotExclusions(root                      ) ;
		const baseline   = join              (directory, "baseline.json") ;
		if (!existsSync(baseline)) {
			const sources = snapshot(root, "", {}, [], exclusions);
			if (mode === "auto") captureSourceBaselines(root, directory, sources);
			const captured = JSON.stringify(captureLifecycleBaseline(root, sources));
			try { writeFileSync(baseline, captured, { flag: "wx", mode: 0o600 }); }
			catch (error) { if (!existingPath(error)) throw error; }
		}
	}

	const key = sessionKey(id);
	return { mode, directory, key, ...(isExternalApprovalData(root, pluginData()) ? { approvalKey: key } : {}) };
}

export function snapshotExclusions(root: string): ReadonlySet<string> {
	const projectRoot = realpathSync(root                                )                                                      ;
	const exclusions  = new Set((readProjectConfig(projectRoot)?.dynamicExclusions ?? []).map(path => join(projectRoot, path))) ;
	const namespace   = realpathSync(projectReceiptNamespace(projectRoot))                                                      ;
	const path        = relative    (projectRoot, namespace              )                                                      ;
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

export const digest     = (value: string | Buffer): string => createHash("sha256").update(value).digest("hex") ;

export function captureSourceBaselines(root: string, directory: string, before: Snapshot, deadline = Infinity): void {
	const files = Object.keys(before);
	if (!files.length) return;
	// Direct edits normally name one file. Avoid enumerating a large index for that case.
	const paths = files.length <= 32 && files.every(file => file.length <= 256) ? files : ["."];
	const listed = spawnSync("git", ["--literal-pathspecs", "ls-files", "--cached", "-z", "--", ...paths], {
		cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: 5_000,
	});
	if (listed.status !== 0) return;
	const tracked = new Set(listed.stdout.split("\0"));
	for (const file of tracked) {
		if (Date.now() >= deadline) break;
		const hash = before[file];
		if (!hash || !/^[a-f0-9]{64}$/u.test(hash) || !sessionExtensions.has(extname(file).toLowerCase())) continue;
		try {
			const path = join(root, file);
			if (!lstatSync(path).isFile()) continue;
			const bytes = readFileSync(path);
			if (digest(bytes) !== hash) continue;
			writeFileSync(join(directory, `source-${digest(file)}-${hash}`), bytes, { flag: "wx", mode: 0o600 });
		} catch (error) {
			// A missing or changed source has no trustworthy line baseline; still capture the session receipt baseline.
			if (!missingPath(error) && !existingPath(error)) throw error;
		}
	}
}

export interface Range {
	readonly start: number;
	readonly end: number;
}

function sourceDiff(root: string, directory: string, file: string, before: string) {
	if (!/^[a-f0-9]{64}$/u.test(before))                                                           return undefined;

	const original = join     (directory, `source-${digest(file)}-${before}`) ;
	const status   = lstatSync(original, { throwIfNoEntry: false }          ) ;
	if (!status?.isFile() || status.isSymbolicLink() || digest(readFileSync(original)) !== before) return undefined;

	const diff = spawnSync("git", [
		"diff", "--no-index", "--no-ext-diff", "--no-textconv", "--no-color", "--text", "--unified=0",
		"--diff-algorithm=myers", "--no-indent-heuristic", "--", original, join(root, file),
	], { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: 5_000 });
	if (diff.status !== 1)                                                                         return undefined;

	return { original, diff: diff.stdout };
}

export function sessionRanges(root: string, directory: string, file: string, before: string | undefined): Range[] {
	if (before === undefined) return [{ start: 1, end: Number.MAX_SAFE_INTEGER }];
	const change = sourceDiff(root, directory, file, before);
	if (!change) return [];

	const ranges: Range[] = [];
	for (const match of change.diff.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@(?: |$)/gmu)) {
		const start = Number(match[1]       ) ;
		const count = Number(match[2] ?? "1") ;
		if (count > 0) ranges.push({ start, end: start + count - 1 });
	}
	return ranges;
}

/** The caller has matched the direct edit's pre-tool hash to the original session baseline. */
export function authorComparisons(root: string, directory: string, file: string, before: string | undefined, after: string, groups: readonly ResultGroup[]): Comparison[] {
	const path   = join     (root, file                     ) ;
	const status = lstatSync(path, { throwIfNoEntry: false }) ;
	if (!status?.isFile() || status.size > 1024 * 1024) return [];

	const bytes = readFileSync(path);
	if (digest(bytes) !== after)                        return [];
	const text = bytes.toString("utf8");
	if (!Buffer.from(text).equals(bytes))               return [];
	const lines = text.split(/\r\n|[\r\n]/u);
	if (lines.at(-1) === "") lines.pop();

	const examples: Comparison[] = [];
	const add = (startLine: number, endLine: number, oldText: string | null) => {
		const newText = lines.slice(startLine - 1, endLine).join("\n");
		if (!newText || oldText === newText || (oldText?.length ?? 0) + newText.length > 1600) return;
		if (/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test((oldText ?? "") + newText)) return;
		const kind = groups.find(group => group.startLine === startLine && group.endLine === endLine)?.kind ?? "edit";
		examples.push({ actor: "agent", file, kind, startLine, endLine, before: oldText, after: newText });
	};
	if (before === undefined) {
		const group = groups.find(item => item.endLine - item.startLine < 12);
		if (group) add(group.startLine, group.endLine, null);
		else if (lines.length <= 12) add(1, lines.length, null);
		return examples;
	}

	const change = sourceDiff(root, directory, file, before);
	if (!change)                                                             return [];
	const original = readFileSync(change.original);
	if (digest(original) !== before || digest(readFileSync(path)) !== after) return [];
	if (!Buffer.from(original.toString("utf8")).equals(original))            return [];
	const oldLines = original.toString("utf8").split(/\r\n|[\r\n]/u);
	for (const match of change.diff.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: |$)/gmu)) {
		const oldStart  = Number(match[1]     ) ;
		const oldCount  = Number(match[2] ?? 1) ;
		const startLine = Number(match[3]     ) ;
		const count     = Number(match[4] ?? 1) ;
		if (count > 12 || oldCount > 12) continue;
		if (count === 0) {
			// Deletions have no surviving rows. The range refers to the original file.
			const removed = oldLines.slice(oldStart - 1, oldStart - 1 + oldCount).join("\n");
			if (removed && removed.length <= 1600 && !/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(removed)) {
				examples.push({ actor: "agent", file, kind: "deletion", startLine: oldStart, endLine: oldStart + oldCount - 1, before: removed, after: "" });
			}
			continue;
		}
		const endLine = startLine + count - 1;
		const group = groups.find(item => item.startLine <= startLine && item.endLine >= endLine
			&& item.endLine - item.startLine < 12 && !item.rowLines);
		if (group && oldCount === count) {
			const offset = oldStart - startLine;
			add(group.startLine, group.endLine, oldLines.slice(group.startLine - 1 + offset, group.endLine + offset).join("\n"));
		} else {
			add(startLine, endLine, oldLines.slice(oldStart - 1, oldStart - 1 + oldCount).join("\n"));
		}
	}
	return examples;
}

export function sessionChanges(root: string, baseline: string, exclusions: ReadonlySet<string>, current = () => snapshot(root, "", {}, [], exclusions), selected?: readonly string[]) {
	const hashes = baselineHashes(JSON.parse(readFileSync(baseline, "utf8")))                                                                     ;
	const before = selected ? Object.fromEntries(selected.filter(file => Object.hasOwn(hashes, file)).map(file => [file, hashes[file]])) : hashes ;
	const after  = current       ()                                                                                                               ;
	return { before, after, files: changed(before, after) };
}
