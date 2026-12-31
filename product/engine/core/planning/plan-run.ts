/** @file Return report widths and aligned lines from the same accepted rows. */
import type { AcceptedRow, PlanPolicy, PlanResult } from "@/engine/contracts/plan.ts"                 ;
import      { longestProfile, withoutTerminal     } from "@/engine/core/grouping/runs.ts"             ;
import      { displayWidth, displayWidthAt        } from "@/engine/core/measurement/display-width.ts" ;
import      { canonicalGap, rebuildCode           } from "@/engine/core/rendering/line.ts"            ;

/** A column is as wide as its longest cell among rows that continue past it; a row's last cell is never padded. */
export function columnWidths(aligner: PlanPolicy, run: readonly AcceptedRow[]): number[] {
	const columns = run.map(row => displayWidth(row.profile.indent));
	return longestProfile(run).slots.map((_, position) => {
		const cellWidths = run.map((row, index) => {
			const slot = row.profile.slots[position];
			if (!slot) return 0;
			if (position > 0) columns[index] += displayWidthAt(canonicalGap(aligner, slot.axis), columns[index]);
			return displayWidthAt(slot.text, columns[index]);
		});
		const continuing = run.some(row => position < row.profile.slots.length - 1                                                                ) ;
		const width      = Math.max(...cellWidths.map((value, index) => continuing && position >= run[index].profile.slots.length - 1 ? 0 : value)) ;
		run.forEach((row, index) => {
			const slot = row.profile.slots[position];
			if (!slot) return;
			columns[index] += aligner.columnAxes.includes(slot.axis) && position < row.profile.slots.length - 1
				? Math.max(width, cellWidths[index])
				: cellWidths[index];
		});
		return width;
	});
}

/**
 * Rebuilds a run's code. Rows of one length align cell by cell. A prefix run whose rows all end with the same terminal
 * cell aligns without it and places it in its own column after the longest row (the canonical gap attaches it there).
 */
export function alignRun(aligner: PlanPolicy, run: readonly AcceptedRow[], terminalAxes: readonly string[], measure: readonly AcceptedRow[] = run, known?: readonly number[]): string[] {
	if (!splitTerminal(run, terminalAxes)) {
		const widths = known ?? columnWidths(aligner, measure);
		return run.map(row => rebuildCode(aligner, row.profile, widths));
	}
	const strip    = (row: AcceptedRow): AcceptedRow => ({ ...row, profile: withoutTerminal(row.profile, terminalAxes) });
	const widths   = columnWidths(aligner, measure.map(strip));
	const codes    = run.map     (row => rebuildCode(aligner, strip(row).profile, widths));
	const measured = measure.map (row => displayWidth(rebuildCode(aligner, strip(row).profile, widths)));
	const column   = Math.max    (...measured);
	return codes.map((code, position) => {
		const cell = run[position].profile.slots.at(-1)!;
		return code + " ".repeat(column - displayWidth(code)) + canonicalGap(aligner, cell.axis) + cell.text;
	});
}

/** A closing token needs its own column only when all rows share it and their lengths differ. */
function splitTerminal(run: readonly AcceptedRow[], terminalAxes: readonly string[]): boolean {
	const slots = run[0].profile.slots     ;
	const last  = slots.at(-1)?.axis ?? "" ;

	return   terminalAxes.includes(last)
		  && run.some(row => row.profile.slots.length !== slots.length)
		  && run.every(row => row.profile.slots.at(-1)?.axis === last);
}

/**
 * Plan a nonempty group. Shared regions may measure earlier rows before the ones being edited.
 * Only a matching prefix lets the column loop write to the output at the measurement index.
 */
export function planRun(aligner: PlanPolicy, run: readonly AcceptedRow[], terminalAxes: readonly string[], measure: readonly AcceptedRow[] = run): PlanResult {
	if (!run.every((row, index) => row === measure[index]) || splitTerminal(run, terminalAxes)) {
		const widths = columnWidths(aligner, measure);
		return { widths, alignedCodes: alignRun(aligner, run, terminalAxes, measure, widths) };
	}

	const alignedCodes      = run.map(row => row.profile.indent);
	const columns           = measure.map(row => displayWidth(row.profile.indent));
	const count             = longestProfile(measure).slots.length;
	const widths : number[] = [];
	const sizes  : number[] = [];
	const gaps   : string[] = [];

	for (let position = 0; position < count; position++) {
		let target = 0;
		for (let i = 0; i < measure.length; i++) {
			const slots = measure[i].profile.slots ;
			const slot  = slots[position]          ;
			if (!slot) continue;

			const gap = position === 0 ? "" : canonicalGap(aligner, slot.axis);
			gaps[i] = gap;
			columns[i] += displayWidthAt(gap, columns[i]);
			sizes[i] = displayWidthAt(slot.text, columns[i]);

			// The last column is reported, even though its cells never receive padding.
			if (position + 1 === count || position + 1 < slots.length) target = Math.max(target, sizes[i]);
		}
		widths.push(target);

		for (let i = 0; i < measure.length; i++) {
			const slots = measure[i].profile.slots ;
			const slot  = slots[position]          ;
			if (!slot) continue;

			const pad = position + 1 < slots.length && aligner.columnAxes.includes(slot.axis) ? target - sizes[i] : 0;
			columns[i] += sizes[i] + pad;
			if (i < run.length) alignedCodes[i] += gaps[i] + slot.text + " ".repeat(pad);
		}
	}
	return { widths, alignedCodes };
}
