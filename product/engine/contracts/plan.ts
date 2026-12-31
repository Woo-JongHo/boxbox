/** @file Data consumed and produced by the language-independent table planner. */

/** Padding rules supplied by the adapter. */
export interface PlanPolicy {
	/** Cells on these axes are right-padded to the column width (compared columns). */
	readonly columnAxes: readonly string[];
	/** Canonical gap per axis used for reassembly. Axes not listed use " ". */
	readonly canonicalGaps: Readonly<Record<string, string>>;
}

/** One original token and the horizontal space that preceded it. */
export interface Slot {
	/** Cell role, defined per language by the profiler (name, type, value, colon, equal, semicolon, comma, ...). */
	readonly axis      : string;
	/** Cell content sliced verbatim from the source (no surrounding spaces). */
	readonly text      : string;
	/** The actual gap before this cell in the source. Used only for lossless verification; reassembly uses the canonical gap. */
	readonly gapBefore : string;
}

/** A line decomposed by its language adapter. */
export interface RowProfile {
	/** This terminal may be absent only when both profiles declare it. Omit this property for strict terminal matching. */
	readonly optionalTerminalAxis?: string;

	readonly indent : string;
	readonly slots  : readonly Slot[];
}

/** A row admitted by source analysis, before the planner groups it. */
export interface AcceptedRow {
	readonly index   : number        ;
	readonly profile : RowProfile    ;
	readonly comment : string | null ;
	readonly region  : string | null ;
}

/** Widths describe the complete group. Only output rows receive rendered lines. */
export interface PlanResult {
	readonly widths       : readonly number[] ;
	readonly alignedCodes : readonly string[] ;
}

/** Additional column peers declared by a language adapter, without transferring edit ownership. */
export interface LeadingColumns {
	/** Extra rows for measuring shared leading columns. */
	readonly measures : ReadonlyMap<readonly AcceptedRow[], readonly AcceptedRow[]> ;
	/** Envelope rows outside every table, aligned on the outer projection, with the envelope's leading rows. */
	readonly leftovers : readonly { readonly rows: readonly AcceptedRow[]; readonly lead: readonly AcceptedRow[] }[] ;
	/** Rows an envelope owns, so their pair suggestions are not reported twice. */
	readonly claimed  : ReadonlySet<number>                                         ;
}
