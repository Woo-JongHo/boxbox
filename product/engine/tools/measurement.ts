import type { Measurement, MeasurementGroup, MeasurementState } from "@/engine/contracts/measurement.ts";
export type { Measurement, MeasurementAxis, MeasurementGroup, MeasurementPoint, MeasurementState } from "@/engine/contracts/measurement.ts";

/** A known file type outside a measurement command's supported language. */
export class UnsupportedMeasurementError extends Error {}

export function measurement(file: string, language: Measurement["language"], groups: readonly MeasurementGroup[], reason?: string): Measurement {
	const counts = {
		groups       : groups.length                                                 ,
		match        : groups.filter(group => group.state === "MATCH").length        ,
		mismatch     : groups.filter(group => group.state === "MISMATCH").length     ,
		unmeasurable : groups.filter(group => group.state === "UNMEASURABLE").length ,
	};

	const state: MeasurementState =
		reason              ? "ERROR"        :
		counts.unmeasurable ? "UNMEASURABLE" :
		counts.mismatch     ? "MISMATCH"     :
		counts.match        ? "MATCH"        :
		                      "NO_GROUPS";

	return { file, language, state, groups, counts, ...(reason ? { reason } : {}) };
}
export function measurementArguments(args: readonly string[]): { file: string; json: boolean } {
	const [flag, file, format] = args;

	if (
		    (args.length !== 2 && args.length !== 3)
		||  flag !== "--file"
		|| !file
		||  file.startsWith("--")
		||  (args.length === 3 && format !== "--json")
	) {
		throw new Error("usage: --file <path> [--json]");
	}

	return { file, json: args.length === 3 };
}
export function reportMeasurement(value: Measurement, json: boolean): number {
	if (json) console.log(JSON.stringify(value));
	else {
		console.log(`${value.language} ${value.file}: ${value.state}${value.reason ? ` — ${value.reason}` : ""}`);
		console.log(`groups=${value.counts.groups} match=${value.counts.match} mismatch=${value.counts.mismatch} unmeasurable=${value.counts.unmeasurable}`);
		for (const group of value.groups) {
			console.log(`  ${group.kind} lines=${group.rowLines.join(",")} ${group.state}${group.reason ? ` — ${group.reason}` : ""}`);
			for (const axis of group.axes) for (const point of axis.points) console.log(`    ${axis.axis} line=${point.rowLine} current=${point.currentColumn ?? "-"} target=${point.targetColumn ?? "-"} ${point.anchor}${point.editable ? "" : " measure-only"}${point.reason ? ` — ${point.reason}` : ""}`);
		}
	}
	return value.state === "ERROR" ? 2 : value.state === "MISMATCH" || value.state === "UNMEASURABLE" ? 1 : 0;
}
