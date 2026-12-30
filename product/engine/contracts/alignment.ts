export interface ApprovalSelection {
	readonly key           : string ;
	readonly sourceHash    : string ;
	readonly candidateHash : string ;
}

type SkipCategory = "approval" | "structural" | "safety" | "overlap" | "outside-request";

export interface SkippedAlignmentGroup {
	readonly kind      : string            ;
	readonly startLine : number            ;
	readonly endLine   : number            ;
	readonly key       : string            ;
	readonly category  : SkipCategory      ;
	readonly reasons   : readonly string[] ;
}
