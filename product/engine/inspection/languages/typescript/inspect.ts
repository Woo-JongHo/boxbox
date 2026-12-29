import      {
              collectFileGroups      ,
              fileResult
                                       } from "@/engine/inspection/languages/typescript/core/12_align.ts"            ;
import      { loadSourceFile           } from "@/engine/inspection/languages/typescript/core/15_load-source-file.ts" ;
import type { FileResult               } from "@/engine/results/file-result.ts"                                      ;

/** Reuse the validated AST, collect all supported tables, and retain structural findings. */
export async function inspectTypeScriptFile(root: string, file: string): Promise<FileResult> {
	const { source, relative } = await loadSourceFile(root, file);

	const grid = collectFileGroups(source, 3);
	return fileResult(relative, grid, "check", { status: "not-run", tool: "typescript" });
}
