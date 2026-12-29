import      { PYTHON_ALIGNER    } from "@/engine/languages/python/core/03_profile.ts"    ;
import      { toTableGroup      } from "@/engine/inspection/grouping/line-inspection.ts" ;
import      { lineEditor        } from "@/engine/inspection/planning/plan.ts"            ;
import type { TablePlan         } from "@/engine/contracts/plan.ts"                      ;
import      { alignSource       } from "@/engine/inspection/planning/table-engine.ts"    ;
import      { structuredOptions } from "@/engine/operations/config.ts"                   ;

export function planPythonAlignment(root: string, _file: string, source: string): readonly TablePlan[] {
	const editAt  = lineEditor       (source.split("\n")                                             ) ;
	const config  = structuredOptions(root                                                           ) ;
	const aligned = alignSource      (source, PYTHON_ALIGNER, { minRows: 3, apply: false, ...config }) ;
	return [
		...aligned.details.map(table => ({
			group    : toTableGroup(table, table.edits.length ? "FIXABLE" : "PASS") ,
			edits    : table.edits.map(({ index, after }) => editAt(index, after))  ,
			vertical : false                                                        ,
		})),
		...aligned.refused.map(table => ({ group: toTableGroup(table, "REFUSE"), edits: [], vertical: false })),
	].sort((left, right) => left.group.startLine - right.group.startLine);
}
