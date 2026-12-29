import      { analyzeStructured } from "@/engine/inspection/planning/structured.ts" ;
import      { structuredOptions } from "@/engine/operations/config.ts"              ;
import      { linePlans         } from "@/engine/inspection/planning/plan.ts"       ;
import type { TablePlan         } from "@/engine/contracts/language.ts"             ;

export function planJsonAlignment(root: string, file: string, source: string): readonly TablePlan[] {
	return linePlans(source, analyzeStructured(source, "json", file, structuredOptions(root)));
}
