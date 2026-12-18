import type { Mode                                     } from "@/engine/operations/mode.ts"                  ;
import      { sessionExtensions                        } from "@/engine/inspection/session-extensions.ts"    ;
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
import      { extname, isAbsolute, join, relative, sep } from "node:path"                                    ;
import      { snapshot, changed                        } from "@/engine/workflow/guarded-run.ts"             ;
import type { Snapshot                                 } from "@/engine/workflow/guarded-run.ts"             ;
import      { resolveMode                              } from "@/engine/operations/mode.ts"                  ;
import type { SessionInput                             } from "@/engine/workflow/session/state.ts"           ;
import      {
              projectReceiptNamespace                ,
              missingPath                            ,
              existingPath                           ,
              stateDirectory                         ,
              isExternalApprovalData                 ,
              pluginData                             ,
              sessionKey                             ,
              sessionIdentity                     ,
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
	const projectRoot = realpathSync(root                                ) ;
	const namespace   = realpathSync(projectReceiptNamespace(projectRoot)) ;
	const path        = relative    (projectRoot, namespace              ) ;
	if (
		   path === ""
		|| path === ".."
		|| path.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`)
		|| isAbsolute(path)
	)
		return new Set();
	return new Set([namespace]);
}

export const digest     = (value: string | Buffer): string => createHash("sha256").update(value).digest("hex") ;

export function captureSourceBaselines(root: string, directory: string, before: Snapshot, deadline = Infinity): void {
	const listed = spawnSync("git", ["ls-files", "--cached", "-z", "--", "."], {
		cwd: root, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: 5_000,
	});
	if (listed.status !== 0) return;
	const tracked = new Set(listed.stdout.split("\0").map(file => file.replaceAll("/", sep)));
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

export function sessionRanges(root: string, directory: string, file: string, before: string | undefined): Range[] {
	if (before === undefined)                                                                      return [{ start: 1, end: Number.MAX_SAFE_INTEGER }];
	if (!/^[a-f0-9]{64}$/u.test(before))                                                           return [];

	const original = join     (directory, `source-${digest(file)}-${before}`) ;
	const status   = lstatSync(original, { throwIfNoEntry: false }          ) ;
	if (!status?.isFile() || status.isSymbolicLink() || digest(readFileSync(original)) !== before) return [];

	const diff = spawnSync("git", [
		"diff", "--no-index", "--no-ext-diff", "--no-textconv", "--no-color", "--text", "--unified=0",
		"--diff-algorithm=myers", "--no-indent-heuristic", "--", original, join(root, file),
	], { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: 5_000 });
	if (diff.status !== 1)                                                                         return [];

	const ranges: Range[] = [];
	for (const match of diff.stdout.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@(?: |$)/gmu)) {
		const start = Number(match[1]       ) ;
		const count = Number(match[2] ?? "1") ;
		if (count > 0) ranges.push({ start, end: start + count - 1 });
	}
	return ranges;
}

export function sessionChanges(root: string, baseline: string, exclusions: ReadonlySet<string>, current = () => snapshot(root, "", {}, [], exclusions)) {
	const before = baselineHashes(JSON.parse(readFileSync(baseline, "utf8"))) ;
	const after  = current       ()                                           ;
	return { before, after, files: changed(before, after) };
}
