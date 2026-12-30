import type { AcceptedRow, LeadingColumns } from "@/engine/inspection/planning/table-engine.ts";

/**
 * Consecutive call-valued assignments of one block share their `name =` columns although their callees differ
 * (readability contract, "Different callees"); rows calling the same callee keep their own inner argument table.
 * An envelope needs at least `minRows` rows and at least one table, and rows outside every table are aligned on the
 * outer projection. Leading columns only: callee and argument columns stay per table.
 */
export function callEnvelopes(tables: readonly AcceptedRow[][], projected: readonly AcceptedRow[], minRows: number): LeadingColumns {
	const owner  = new Map(tables.flatMap(run => run.map(row => [row.index, run] as const)));

	const lead = (row: AcceptedRow): AcceptedRow => ({ ...row, profile: { ...row.profile, slots: row.profile.slots.slice(0, 2) } });

	const blocks: AcceptedRow[][] = [];
	for (const row of projected.filter(entry => entry.comment === null)) {
		const previous = blocks.at(-1)?.at(-1);
		const adjacent = previous !== undefined && row.index === previous.index + 1;
		if (adjacent && row.region === previous.region && row.profile.indent === previous.profile.indent) blocks.at(-1)!.push(row);
		else blocks.push([row]);
	}

	const measures  = new Map<readonly AcceptedRow[], readonly AcceptedRow[]>();
	const leftovers = new Array<{ rows: readonly AcceptedRow[]; lead: readonly AcceptedRow[] }>();
	const claimed   = new Set<number>();
	for (const block of blocks) {
		const lines   = new Set(block.map(row => row.index));
		const owned   = [...new Set(block.flatMap(row => owner.has(row.index) ? [owner.get(row.index)!] : []))];
		const rest    = block.filter(row => !owner.has(row.index));
		const inside  = owned.every(run => run.every(row => lines.has(row.index)));
		const leading = owned.every(opensWithNameEqual);
		if (
		        block.length < minRows
		    ||  owned.length === 0
		    ||  owned.length + rest.length < 2
		    || !inside
		    || !leading
		) continue;
		for (const run of owned) measures.set(run, block.map(lead));
		if (rest.length > 0) leftovers.push({ rows: rest, lead: block.map(lead) });
		for (const row of block) claimed.add(row.index);
	}
	return { measures, leftovers, claimed };
}

function opensWithNameEqual(run: readonly AcceptedRow[]): boolean {
	return run[0]!.profile.slots[0]?.axis === "name" && run[0]!.profile.slots[1]?.axis === "equal";
}
