import type { ResultGroup } from "@/engine/contracts/file-result.ts";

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
