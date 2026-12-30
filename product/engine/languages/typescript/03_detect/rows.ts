import type { Node } from "typescript/unstable/ast"        ;
import type { Edit } from "@/engine/contracts/language.ts" ;

export interface RowBoundary {
	readonly axis : string ;
	readonly from : number ;
	readonly at   : number ;
	/** true for an insert axis with no minimum gap (`(`, `)`, `):`, `":`, `//`, layer `,`); false for a gap axis that keeps at least one space. */
	readonly insert? : boolean;
	/** Align the token currently at `at`, while replacing the whitespace interval from `from` (used by physical-line prefixes). */
	readonly alignAt?: boolean;
	/** Virtual display column used by an absent fixed-width slot such as unary `!`. */
	readonly alignColumn?: number;
	/** Contributes a virtual anchor to the target column without owning an editable whitespace interval. */
	readonly measureOnly?: boolean;
	/** Removes whitespace at this boundary without adding an alignment column to the group. */
	readonly compact?: boolean;
	/** Per-boundary minimum display-width gap; defaults to zero for insert axes and one for ordinary gap axes. */
	readonly minimumGap?: number;
	/** The nested cell this boundary belongs to: `"call"`, or a named literal list (`list:value`, `list:arg2`, `list:matcher-arg1`). A layer is kept only when every row of the run has it in the same shape. */
	readonly layer?  : LayerTag;
}

/** Which nested cell a boundary belongs to: the compatible call layer, an outer call envelope, a subscript, or a named list slot. */
export type LayerTag = "call" | "call-envelope" | "nested-expression" | "subscript" | `list:${string}`;

export interface DetectedRow {
	readonly node       : Node;
	readonly boundaries : readonly RowBoundary[];
	/** The nested call to render as the vertical form (declaration outlier rows). Such rows leave the horizontal column math. */
	readonly vertical?  : Node;
}

export interface TableGroup {
	readonly kind      : string ;
	readonly startLine : number ;
	readonly endLine   : number ;
	readonly rowCount  : number ;
	/** Exact row membership for noncontiguous guard regions. */
	readonly rowLines? : readonly number[];
	/** Rows rendered as the declaration vertical form; their edits replace the whole row and may insert line breaks. */
	readonly vertical  : number            ;
	readonly axes      : readonly string[] ;
	readonly skipped   : readonly string[] ;
	readonly edits     : readonly Edit[]   ;
	readonly conflict? : string            ;
	/** The immediate AST container of the table (SourceFile, Block, InterfaceDeclaration, …) and its nesting depth. */
	readonly context   : string            ;
	readonly depth     : number            ;
}
