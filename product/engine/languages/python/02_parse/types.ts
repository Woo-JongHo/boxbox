import type { ResultGroup } from "@/engine/contracts/file-result.ts";

/** Source syntax could not be parsed; no string boundary was guessed. */
export class PythonSourceSyntaxError extends SyntaxError {}

/** Existing row categories recognized from actual Python containers. */
export const PYTHON_ROW_KINDS = ["statement", "parameter", "keyword", "dictionary", "bundle", "positional", "import-from", "return-guard"] as const;

export type PythonRowKind = typeof PYTHON_ROW_KINDS[number];

/** Physical source row tied to an internal owner. */
export interface PythonRow {
	/** Zero-based physical line. */
	readonly line      : number       ;
	/** Internal AST container identity. */
	readonly owner     : number       ;
	/** Validated CPython container type; descriptive, not a lookup-key context. */
	readonly ownerType : string       ;
	/** Row's existing grammar category. */
	readonly kind      : PythonRowKind;
	/** Start offset in original UTF-16 source. */
	readonly start     : number       ;
	/** Exclusive end offset in original UTF-16 source. */
	readonly end       : number       ;
	/** Validated source intervals for bounded AST/token-backed statement profiles. */
	readonly slots?: readonly { readonly axis: string; readonly start: number; readonly end: number }[];
	/** AST-confirmed bounded mixed plain/annotated initialization envelope. */
	readonly initialization?: {
		readonly style  : "plain" | "annotated"                            ;
		readonly target : { readonly start: number; readonly end: number } ;
		readonly equal  : { readonly start: number; readonly end: number } ;
		readonly value  : { readonly start: number; readonly end: number } ;
	};
}
/** Original-source UTF-16 token interval. */
export interface PythonToken {
	/** CPython token type. */
	readonly type  : number;
	/** Start offset in original UTF-16 source. */
	readonly start : number;
	/** Exclusive end offset in original UTF-16 source. */
	readonly end   : number;
}
/** Document-local AST, token and preservation evidence. */
export interface PythonAnalysis {
	readonly layout: PythonLayout;
	/** Source-confirmed candidate row owners. */
	readonly rows: PythonRow[];
	/** Token ranges sliced from the unmodified source. */
	readonly tokens: PythonToken[];
	/** Whole formatted strings, including nested replacement fields. */
	readonly formatted: { start: number; end: number }[];
	/** Return line indexes whose proposed edits fail original-token preservation. */
	unsafeEditLines(edits: readonly { index: number; after: string }[]): number[];
}

/** Outer assignment statements, including candidates outside horizontal layout support. */
export interface PythonAssignment {
	readonly line    : number                   ;
	readonly endLine : number                   ;
	readonly owner   : number                   ;
	readonly start   : number                   ;
	readonly end     : number                   ;
	readonly reason  : string                   ;
	readonly slots   : readonly number[] | null ;
}

export interface PythonLayout {
	readonly assignments : readonly PythonAssignment[];
	readonly suggestions : readonly ResultGroup[];
}
