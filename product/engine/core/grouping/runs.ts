/** @file Group adjacent accepted rows without crossing ownership or terminal boundaries. */
import type { AcceptedRow, RowProfile } from "@/engine/contracts/plan.ts";

/** Strict groups share their indentation and complete axis sequence. */
export function signatureOf(profile: RowProfile): string {
	return `${profile.indent}|${profile.slots.map(slot => slot.axis).join(">")}`;
}

/** The row without its terminal cell when that cell's axis is listed as terminal. */
export function withoutTerminal(profile: RowProfile, terminalAxes: readonly string[]): RowProfile {
	const last = profile.slots.at(-1);
	return last && terminalAxes.includes(last.axis) ? { indent: profile.indent, slots: profile.slots.slice(0, -1) } : profile;
}

/** A terminal cell matches on both rows unless both explicitly admit that axis as optional. */
function prefixRelated(left: RowProfile, right: RowProfile, terminalAxes: readonly string[]): boolean {
	if (left.indent !== right.indent) return false;
	const leftEnd  = left.slots.at(-1)?.axis ?? "";
	const rightEnd = right.slots.at(-1)?.axis ?? "";
	const terminal = terminalAxes.includes(leftEnd) || terminalAxes.includes(rightEnd);
	if (terminal && leftEnd !== rightEnd) {
		const optional = left.optionalTerminalAxis;
		if (optional === undefined || optional !== right.optionalTerminalAxis) return false;
		if (!terminalAxes.includes(optional)                                 ) return false;
		if (leftEnd !== optional && rightEnd !== optional                    ) return false;
		if (terminalAxes.includes(leftEnd) && terminalAxes.includes(rightEnd)) return false;
	}
	const bodies         = [withoutTerminal(left, terminalAxes), withoutTerminal(right, terminalAxes)] ;
	const [short, long]  = bodies[0].slots.length <= bodies[1].slots.length ? bodies : [bodies[1], bodies[0]] ;
	return short.slots.every((slot, position) => slot.axis === long.slots[position].axis);
}

/** True when only transparent marker lines sit between two rows. */
function adjacent(previous: AcceptedRow, next: AcceptedRow, transparent: ReadonlyMap<number, string | null>): boolean {
	for (let index = previous.index + 1; index < next.index; index += 1) if (!transparent.has(index) || transparent.get(index) !== previous.region) return false;
	return true;
}

/** The row with the most slots; a prefix run is judged and reported by it. */
export function longestProfile(run: readonly AcceptedRow[]): RowProfile {
	return run.reduce((longest, row) => row.profile.slots.length > longest.slots.length ? row.profile : longest, run[0].profile);
}

/** Keep only groups of at least two rows, including pairs used for measurement. */
export function contiguousRuns(rows: readonly AcceptedRow[], prefixRuns: boolean, terminalAxes: readonly string[], transparent: ReadonlyMap<number, string | null>): AcceptedRow[][] {
	const runs  : AcceptedRow[][] = [] ;
	let current : AcceptedRow[]   = [] ;
	const flush = (): void => {
		if (current.length >= 2) runs.push(current);
		current = [];
	};

	for (const row of rows) {
		const previous   = current.at(-1);
		const contiguous = !previous || adjacent(previous, row, transparent) && previous.region === row.region;
		const sameShape  = previous && (prefixRuns
			? prefixRelated(longestProfile(current), row.profile, terminalAxes)
			: signatureOf(previous.profile) === signatureOf(row.profile));
		if (contiguous && sameShape) current.push(row);
		else { flush(); current = [row]; }
	}
	flush();

	return runs;
}
