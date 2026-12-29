import type { FileResult, ResultGroup } from "@/engine/contracts/file-result.ts";

export interface Edit {
	readonly start : number ;
	readonly end   : number ;
	readonly text  : string ;
}

export interface TablePlan {
	readonly group    : ResultGroup     ;
	readonly edits    : readonly Edit[] ;
	readonly vertical : boolean         ;
}

export interface LanguageAdapter {
	inspect(root: string, file: string): FileResult | Promise<FileResult>;
	plan(root: string, file: string, source: string): readonly TablePlan[] | Promise<readonly TablePlan[]>;
}
