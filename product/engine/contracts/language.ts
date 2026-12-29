import type { FileResult } from "@/engine/contracts/file-result.ts" ;
import type { TablePlan  } from "@/engine/contracts/plan.ts"        ;

export interface LanguageAdapter {
	inspect(root: string, file: string): FileResult | Promise<FileResult>;
	plan(root: string, file: string, source: string): readonly TablePlan[] | Promise<readonly TablePlan[]>;
}
