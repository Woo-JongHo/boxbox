import      { analyzeCss } from "@/engine/languages/css/04_layout.ts"  ;
import      { linePlans  } from "@/engine/inspection/planning/plan.ts" ;
import type { TablePlan  } from "@/engine/contracts/language.ts"       ;

export function planCssAlignment(_root: string, file: string, source: string): readonly TablePlan[] {
	return linePlans(source, analyzeCss(source, file));
}
