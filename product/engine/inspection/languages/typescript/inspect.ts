import      {
              collectFileGroups      ,
              fileResult
                                       } from "@/engine/inspection/languages/typescript/core/12_align.ts"            ;
import      { loadSourceFile           } from "@/engine/inspection/languages/typescript/core/15_load-source-file.ts" ;
import      { inspectTypeScriptImports } from "@/engine/inspection/languages/typescript/imports/declarations.ts"     ;
import type { FileResult               } from "@/engine/results/file-result.ts"                                      ;

/** Reuse the validated AST, run the table checks from check-order.ts, then attach import findings. */
export async function inspectTypeScriptFile(root: string, file: string): Promise<FileResult> {
	const { source, relative } = await loadSourceFile(root, file);

	const grid    = collectFileGroups       (source, 3) ;
	const imports = inspectTypeScriptImports(source   ) ;
	return fileResult(relative, grid, "check", { status: "not-run", tool: "typescript" }, imports);
}
