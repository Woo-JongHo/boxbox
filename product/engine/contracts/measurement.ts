/** Overall measurement result, including the distinct no-groups outcome. */
export type MeasurementState = "MATCH" | "MISMATCH" | "UNMEASURABLE" | "NO_GROUPS" | "ERROR";
/** One original-source boundary and its planner target, in zero-based display columns. */
export interface MeasurementPoint {
	readonly rowLine       : number                 ;
	readonly currentColumn : number | null          ;
	readonly targetColumn  : number | null          ;
	readonly anchor        : "physical" | "virtual" ;
	readonly editable      : boolean                ;
	/** Explains an unavailable or special boundary when present. */
	readonly reason?       : string                 ;
}
/** Points that share one detected axis. */
export interface MeasurementAxis {
	readonly axis: string;
	readonly points: readonly MeasurementPoint[];
}
/** One detected row group and its measurement status. */
export interface MeasurementGroup {
	readonly kind     : string                                ;
	readonly rowLines : readonly number[]                     ;
	readonly axes     : readonly MeasurementAxis[]            ;
	readonly state    : "MATCH" | "MISMATCH" | "UNMEASURABLE" ;
	/** Explains why the group cannot be measured, when applicable. */
	readonly reason?  : string                                ;
}
/** Complete read-only measurement for one source file. */
export interface Measurement {
	readonly file     : string                      ;
	readonly language : "typescript" | "python"     ;
	readonly state    : MeasurementState            ;
	readonly groups   : readonly MeasurementGroup[] ;

	readonly counts: {
		readonly groups       : number ;
		readonly match        : number ;
		readonly mismatch     : number ;
		readonly unmeasurable : number ;
	};

	/** Describes a usage, parser, or tool failure when present. */
	readonly reason?: string;
}
