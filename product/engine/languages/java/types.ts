/** @file Define the Java approval vocabulary and the source ranges used to build alignment tables. */

import type { CstNode } from "java-parser";

/** Each context has a distinct approval key, even when two contexts share a kind and axis. */
export const JAVA_SHAPES = {
	field       : { kind: "java-declaration", axis: "equals"     } ,
	local       : { kind: "java-declaration", axis: "equals"     } ,
	method      : { kind: "java-parameter",   axis: "name"       } ,
	constructor : { kind: "java-parameter",   axis: "name"       } ,
	record      : { kind: "java-component",   axis: "name"       } ,
	annotation  : { kind: "java-annotation",  axis: "equals"     } ,
	enum        : { kind: "java-enum",        axis: "open-paren" } ,
	statement   : { kind: "java-call",        axis: "open-paren" } ,
	chain       : { kind: "java-call",        axis: "open-paren" } ,
	switch      : { kind: "java-switch",      axis: "arrow"      } ,
	assignment  : { kind: "java-assignment",  axis: "equals"     } ,
	signature   : { kind: "java-method",      axis: "name"       } ,
} as const;

/** Parser offsets include both endpoints. The editable gap is half-open and excludes both tokens. */
export interface Candidate {
	readonly context  : keyof typeof JAVA_SHAPES ;
	readonly owner    : CstNode                  ;
	/** Further splits peers by receiver or declaration form. Omit when owner and context suffice. */
	readonly family?  : string                   ;
	readonly start    : number                   ;
	readonly end      : number                   ;
	readonly gapStart : number                   ;
	readonly gapEnd   : number                   ;
}

/** A single physical line split into two unchanged slices around the verified gap. */
export interface Row extends Candidate {
	readonly line   : number ;
	readonly column : number ;
	readonly indent : string ;
	readonly left   : string ;
	readonly right  : string ;
}
