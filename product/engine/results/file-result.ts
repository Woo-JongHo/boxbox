/**
 * Versioned machine-readable result shared by every aligner (`--json`, design §3.3). The TypeScript aligner and all
 * line-engine aligners emit the same envelope, so agents, CI and the corpus tools read one format.
 */
export const RESULT_SCHEMA_VERSION = 1;

/** PASS aligned · FIXABLE whitespace edits pending · SUGGEST needs a person (pairs, compressed rows) · REFUSE unsafe. */
export type GroupState = "PASS" | "FIXABLE" | "SUGGEST" | "REFUSE";

export interface ResultGroup {
	readonly kind      : string ;
	readonly startLine : number ;
	readonly endLine   : number ;
	readonly rows      : number ;
	/** Exact 1-based row lines for noncontiguous tables; absent means the inclusive start/end span. */
	readonly rowLines? : readonly number[] ;
	/** Original 1-based declaration lines and separator columns when provided by the adapter. */
	readonly separators? : readonly { readonly line: number; readonly column: number }[] ;
	readonly axes        : readonly string[]                                             ;
	readonly state       : GroupState                                                    ;
	readonly edits       : number                                                        ;
	/** The immediate container of the table (TypeScript: the AST container kind); omitted where unknowable. */
	readonly context?  : string            ;
	/** Descriptive family only; never used in a lookup or approval key. */
	readonly semanticKind?: string;
	/** Descriptive source owner only; does not replace the legacy context field. */
	readonly sourceContext?: string;
	/** How deeply nested the table's container is (0 = top level). */
	readonly depth?    : number            ;
	/** Reason for a refusal or suggested structural change. */
	readonly reason?   : string            ;
}

export interface ResultParse {
	/** `not-run` in check mode; the re-parse gate runs only when writing. */
	readonly status  : "ok" | "changed" | "skipped" | "not-run" ;
	readonly tool    : string                                   ;
	readonly passes? : number                                   ;
}

export interface ResultSummary {
	readonly groups     : number ;
	readonly misaligned : number ;
	readonly edits      : number ;
	readonly refused    : number ;
	readonly suggested  : number ;
}

export interface FileResult {
	readonly file     : string                 ;
	readonly language : string                 ;
	readonly mode     : "check" | "write"      ;
	readonly summary  : ResultSummary          ;
	readonly groups   : readonly ResultGroup[] ;
	readonly parse    : ResultParse            ;
	/** Valid syntax outside automatic layout coverage; these rows remain unchanged. */
	readonly unsupported?: readonly { readonly line: number; readonly reason: string }[];
	/** Python assignment census; grouped includes advisory and refused groups, not just writable rows. */
	readonly assignmentCoverage?: AssignmentCoverage;
}

export interface AssignmentCoverage {
	readonly statements  : number ;
	readonly grouped     : number ;
	readonly single      : number ;
	readonly unsupported : number ;
}

/** Optional additive metadata still needs exact, non-negative partition counts at storage boundaries. */
export function isAssignmentCoverage(value: unknown): value is AssignmentCoverage {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const coverage = value as AssignmentCoverage                                 ;
	const keys     = ["statements", "grouped", "single", "unsupported"] as const ;
	return   Object.keys(value).length === keys.length
		  && keys.every(key => Number.isSafeInteger(coverage[key]) && coverage[key] >= 0)
		  && coverage.statements       === coverage.grouped + coverage.single + coverage.unsupported;
}

export interface ResultEnvelope {
	readonly schemaVersion : number                ;
	readonly tool          : "boxbox"              ;
	readonly results       : readonly FileResult[] ;
}

/** Builds the summary from the groups so the two can never disagree. */
export function summarize(groups: readonly ResultGroup[]): ResultSummary {
	const withState = (state: GroupState): readonly ResultGroup[] => groups.filter(group => group.state === state);
	return {
		groups     : groups.length                                                         ,
		misaligned : withState("FIXABLE").length                                           ,
		edits      : withState("FIXABLE").reduce((count, group) => count + group.edits, 0) ,
		refused    : withState("REFUSE" ).length                                           ,
		suggested  : withState("SUGGEST").length                                           ,
	};
}

export const envelope = (results: readonly FileResult[]): ResultEnvelope => ({ schemaVersion: RESULT_SCHEMA_VERSION, tool: "boxbox", results });
