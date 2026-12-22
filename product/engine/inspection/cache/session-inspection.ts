import      { sessionExtensions                            } from "@/engine/inspection/session-extensions.ts"     ;
import      { createHash                                   } from "node:crypto"                                   ;
import      { lstatSync, readFileSync, realpathSync        } from "node:fs"                                       ;
import      { extname, isAbsolute, join, relative, resolve } from "node:path"                                     ;
import type { FileResult                                   } from "@/engine/results/file-result.ts"               ;
import type { SyntaxValidation                             } from "@/engine/inspection/syntax.ts"                 ;
import type { LifecycleReceiptV2                           } from "@/engine/results/receipts.ts"                  ;
import type { Mode                                         } from "@/engine/operations/mode.ts"                   ;
import      {
              inspectionCacheKey                         ,
              inspectionDependenciesCurrent              ,
              observeInspection                          ,
              readInspectionCache                        ,
              writeInspectionCache
                                                           } from "@/engine/inspection/cache/inspection-cache.ts" ;
import type { ObservedInspection                           } from "@/engine/inspection/cache/inspection-cache.ts" ;

export type Inspection = (root: string, file: string) => Promise<FileResult | { readonly result: FileResult; readonly syntax: SyntaxValidation }>;

export function currentFileHash(root: string, file: string): string {
	const absolute = join     (root, file                  ) ;
	const status   = lstatSync(absolute                    ) ;
	const physical = relative (root, realpathSync(absolute)) ;
	if (!status.isFile() || status.isSymbolicLink() || physical === ".." || physical.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) || isAbsolute(physical)) throw new Error("Changed symlink or non-regular alignment target");

	return createHash("sha256").update(readFileSync(absolute)).digest("hex");
}

export async function inspectSessionFiles(
	root: string, directory: string, mode: "post" | "stop", setting: Mode,
	before: Readonly<Record<string, string>>, after: Readonly<Record<string, string>>, files: readonly string[], inspect: Inspection,
	inspectionContext?: (root: string, files: readonly string[]) => string | null | Promise<string | null>
) {
	const checked     : { file: string; result: FileResult }[] = []                                                                                           ;
	const unsupported : string[]                               = []                                                                                           ;
	const deleted                                              = files.filter(file => !after[file])                                                           ;
	const syntaxByFile                                         = new Map<string, SyntaxValidation>()                                                          ;
	const observations                                         = new Map<string, { context: string | null; observed: ObservedInspection; cached: boolean }>() ;
	const inspectionStarted                                    = performance.now()                                                                            ;
	let inspected                                              = 0                                                                                            ;
	let reused                                                 = 0                                                                                            ;
	let cacheMisses                                            = 0                                                                                            ;
	const cacheable                                            = (file: string): boolean => /\.(?:[cm]?tsx?|json|ya?ml)$/iu.test(file)                        ;
	const cacheFiles                                           = mode === "post" ? files.filter(file => after[file] && cacheable(file)) : []                  ;
	const contextOf = async (): Promise<string | null> => {
		try {
			const identity = await inspectionContext?.(root, cacheFiles);
			return typeof identity === "string" && identity.length > 0 ? identity : null;
		} catch { return null; }
	};
	const initialContext = cacheFiles.length ? await contextOf() : null ;

	const inspectResult = async (file: string): Promise<FileResult> => {
		inspected++;
		const reported = await inspect(root, file);
		if ("result" in reported) syntaxByFile.set(file, reported.syntax);
		const result = "result" in reported ? reported.result : reported;
		if (process.platform === "win32" && result.file.replaceAll("\\", "/") === file) return { ...result, file };
		return result;
	};
	const inspectCurrent = async (file: string, allowCache: boolean): Promise<FileResult> => {
		const context = cacheable(file) ? initialContext : null                                                  ;
		const key     = context === null ? null : inspectionCacheKey(root, file, setting, after[file]!, context) ;
		const cached  = allowCache && key ? readInspectionCache(directory, file, key) : null                     ;
		if (allowCache && key && !cached) cacheMisses++;
		if (cached) reused++;
		const observed = cached ?? (context === null
			? { result: await inspectResult(file), dependencies: [], stable: false }
			: await observeInspection(() => inspectResult(file)));
		observations.set(file, { context, observed, cached: cached !== null });
		return observed.result;
	};

	for (const file of files) {
		if (!after[file]) continue;
		if (
			after[file]?.startsWith("symlink:") || before[file]?.startsWith("symlink:")
		) throw new Error("Changed symlink");
		if (!sessionExtensions.has(extname(file).toLowerCase())) {
			unsupported.push(file);
			continue;
		}

		checked.push({ file, result: await inspectCurrent(file, mode === "post") });
	}
	async function refreshAlignedDependencies(aligned: LifecycleReceiptV2["aligned"]): Promise<boolean> {
		// TypeScript can lowercase the Windows drive letter. Preserve case-sensitive path components.
		const physical            = (file: string) => realpathSync(file).replace(/^[a-z]:/u, drive => drive.toUpperCase()) ;
		const ownedAlignmentPaths = new Set(aligned.map(item => physical(resolve(root, item.file))))                       ;
		const invalidated = [...observations.values()].flatMap(item => item.observed.dependencies)
			.filter(dependency => !inspectionDependenciesCurrent([dependency]));
		if (invalidated.length > 0 && invalidated.every(dependency =>
			dependency.operation === "readFile" && ownedAlignmentPaths.has(physical(dependency.path)))) {
			for (const item of checked) item.result = await inspectCurrent(item.file, false);
			return true;
		}
		return false;
	}
	async function finish() {
		for (const item of observations.values()) {
			if (!inspectionDependenciesCurrent(item.observed.dependencies)) throw new Error("Inspection dependencies changed during check");
		}
		if (initialContext !== null && await contextOf() !== initialContext) throw new Error("Inspection context changed during check");
		if (mode === "post") for (const [file, item] of observations) {
			if (!item.cached && item.context !== null && currentFileHash(root, file) === after[file]) {
				const key = inspectionCacheKey(root, file, setting, after[file]!, item.context);
				writeInspectionCache(directory, file, key, item.observed);
			}
		}
		return { reused, cacheMisses, inspected, inspectionStarted };
	}
	return { checked, unsupported, deleted, syntaxByFile, inspectCurrent, refreshAlignedDependencies, finish };
}
