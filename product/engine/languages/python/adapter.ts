import      { comparePythonStructure                      } from "@/engine/languages/python/06_verify/structure.ts"  ;
import      { relative, resolve                           } from "node:path"                                         ;
import type { LanguageAdapter, Analysis, TablePlan        } from "@/engine/contracts/language.ts"                    ;
import      { syntaxDiagnostics                           } from "@/engine/languages/python/02_parse/diagnostics.ts" ;
import      { changedLines                                } from "@/engine/changes/preservation/preservation.ts"     ;
import      { inspectLineFile, toTableGroup, toFileResult } from "@/engine/languages/python/03_detect/inspection.ts" ;
import      { alignSource, materializeLines               } from "@/engine/inspection/planning/table-engine.ts"      ;
import      { lineEditor                                  } from "@/engine/languages/shared/plan.ts"                 ;
import      { structuredOptions                           } from "@/engine/operations/config.ts"                     ;
import      { PYTHON_ALIGNER, PYTHON_SYNTAX               } from "@/engine/languages/python/04_plan/profile.ts"      ;
import type { FileResult                                  } from "@/engine/contracts/file-result.ts"                 ;

/** Inspect a syntax-validated file with the Python analysis and line planner. */
export function inspectPythonFile(root: string, file: string): FileResult {
	return inspectLineFile(PYTHON_ALIGNER, root, file, { minRows: 3, ...structuredOptions(root) });
}

function detectPython(root: string, file: string, source: string): Analysis {
	const config  = structuredOptions(root);
	const aligned = alignSource(source, PYTHON_ALIGNER, { minRows: 3, apply: false, ...config });
	const label   = relative(root, resolve(root, file)).replaceAll("\\", "/");
	return {
		result: toFileResult(PYTHON_ALIGNER, label, false, aligned, { status: "not-run", tool: "" }),
		plan: () => planTables(source, aligned),
		format() {
			if (structuredOptions(root).wideCharacters !== config.wideCharacters) throw new Error("Python layout configuration changed during approval");
			return materializeLines(source.split("\n"), aligned.details);
		},
	};
}

function planTables(source: string, aligned: ReturnType<typeof alignSource>): readonly TablePlan[] {
	const editAt = lineEditor(source.split("\n"));
	return [
		...aligned.details.map(table => ({
			group    : toTableGroup(table, table.edits.length ? "FIXABLE" : "PASS") ,
			edits    : table.edits.map(({ index, after }) => editAt(index, after))  ,
			vertical : false                                                        ,
		})),
		...aligned.refused.map(table => ({ group: toTableGroup(table, "REFUSE"), edits: [], vertical: false })),
	].sort((left, right) => left.group.startLine - right.group.startLine);
}

export const pythonAdapter = {
	tool            : "python3"                                                                  ,
	detect          : detectPython                                                               ,
	parse           : (_root, _file, source) => syntaxDiagnostics("python", source).diagnostics  ,
	verify          : (before, after) => changedLines(before, after, PYTHON_SYNTAX).length === 0 ,
	invalidEncoding : "Unsupported Python source encoding or line endings"                       ,
	acceptsSource   : source => !source.startsWith("\uFEFF") && !/\r(?!\n)/u.test(source)        ,
	async verifyStructure(_root, _file, before, after) {
		const structure = comparePythonStructure(before, after);
		if (structure.status !== "ok") return `Python AST preservation failed: ${structure.delta.join(", ")}`;
	},
} satisfies LanguageAdapter;
