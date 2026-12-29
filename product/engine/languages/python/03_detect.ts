import      { inspectLineFile   } from "@/engine/inspection/grouping/line-inspection.ts" ;
import      { PYTHON_ALIGNER    } from "@/engine/languages/python/core/03_profile.ts"    ;
import      { structuredOptions } from "@/engine/operations/config.ts"                   ;
import type { FileResult        } from "@/engine/contracts/file-result.ts"               ;

/** Inspect a syntax-validated file with the Python analysis and line planner. */
export function inspectPythonFile(root: string, file: string): FileResult {
	return inspectLineFile(PYTHON_ALIGNER, root, file, { minRows: 3, ...structuredOptions(root) });
}
