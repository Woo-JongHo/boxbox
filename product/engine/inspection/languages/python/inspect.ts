import      { inspectLineFile   } from "@/engine/changes/line-aligner.ts"                        ;
import      { PYTHON_ALIGNER    } from "@/engine/inspection/languages/python/core/03_profile.ts" ;
import      { structuredOptions } from "@/engine/operations/config.ts"                           ;
import type { FileResult        } from "@/engine/results/file-result.ts"                         ;

/** Inspect a syntax-validated file with the Python analysis and line planner. */
export function inspectPythonFile(root: string, file: string): FileResult {
	return inspectLineFile(PYTHON_ALIGNER, root, file, { minRows: 3, ...structuredOptions(root) });
}
