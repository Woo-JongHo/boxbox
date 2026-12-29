export type StructuredLanguage = "json" | "yaml";

export interface StructuredRefusal {
	readonly line   : number;
	readonly reason : string;
}

export interface Row {
	readonly line        : number ;
	readonly parent      : string ;
	readonly indent      : string ;
	readonly key         : string ;
	readonly beforeColon : string ;
	readonly afterColon  : string ;
	readonly tail        : string ;
	readonly suffix      : string ;
	readonly eol         : string ;
}

export interface Parsed {
	readonly rows     : readonly Row[];
	readonly refusals : readonly StructuredRefusal[];
}
