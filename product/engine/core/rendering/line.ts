/** @file Rebuild one row for shared-column and terminal plans. */
import type { PlanPolicy, RowProfile       } from "@/engine/contracts/plan.ts"                 ;
import      { displayWidth, displayWidthAt } from "@/engine/core/measurement/display-width.ts" ;

/** Unspecified axes use one space. An explicit empty gap remains empty. */
export const canonicalGap = (aligner: PlanPolicy, axis: string): string => aligner.canonicalGaps[axis] ?? " ";

/** Reassemble a line without padding its last cell. */
export function rebuildCode(aligner: PlanPolicy, profile: RowProfile, widths: readonly number[] | null): string {
	const parts: string[] = [profile.indent]             ;
	const lastIndex       = profile.slots.length - 1     ;
	let column            = displayWidth(profile.indent) ;
	profile.slots.forEach((slot, position) => {
		if (position > 0) {
			const gap = canonicalGap(aligner, slot.axis);
			parts.push(gap);
			column += displayWidthAt(gap, column);
		}
		const width = displayWidthAt(slot.text, column);
		// The last cell of a row has nothing after it to align, so it is not padded — never create trailing whitespace.
		if (widths !== null && aligner.columnAxes.includes(slot.axis) && position !== lastIndex) {
			const pad = widths[position] - width;
			parts.push(pad > 0 ? slot.text + " ".repeat(pad) : slot.text);
			column += Math.max(0, pad);
		} else {
			parts.push(slot.text);
		}
		column += width;
	});
	return parts.join("");
}
