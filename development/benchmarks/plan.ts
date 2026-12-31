/** @file Compare complete, materialized plans on captured Python groups and seeded stress inputs. */
import      { deepStrictEqual                     } from "node:assert/strict"                 ;
import type { AcceptedRow, PlanPolicy, RowProfile } from "@/engine/contracts/plan.ts"         ;
import      { alignRun, columnWidths, planRun     } from "@/engine/core/planning/plan-run.ts" ;

interface Group {
	rows     : RowProfile[];
	measure? : RowProfile[];
}

const { policy, groups }: { policy: PlanPolicy & { terminalAxes: string[] }; groups: Group[] } =
	await Bun.file(process.argv[2]).json();

const cases = groups.map(({ rows, measure }) => {
	const accept = (profile: RowProfile, index: number): AcceptedRow => ({ profile, index, comment: null, region: null });

	const run   = rows.map(accept);
	const peers = measure?.map((profile, index) =>
		JSON.stringify(profile) === JSON.stringify(rows[index]) ? run[index] : accept(profile, index)) ?? run;

	return [policy, run, policy.terminalAxes, peers] as const;
});

function reference(...[aligner, run, terminals, measure]: typeof cases[number]) {
	return { widths: columnWidths(aligner, measure), alignedCodes: alignRun(aligner, run, terminals, measure) };
}

function size(plan: ReturnType<typeof planRun>) {
	let total = plan.widths.length;
	for (const line of plan.alignedCodes) total += line.length + line.charCodeAt(line.length - 1);
	return total;
}

const iterations = Number(process.argv[3]);
const methods    = { reference, core: planRun };
const results    = { reference: [] as number[], core: [] as number[] };
const expected   = cases.map(args => reference(...args));

deepStrictEqual(cases.map(args => planRun(...args)), expected);

for (let round = 0; round < 10; round++) {
	const order = ["reference", "core"] as const;
	for (const name of round % 2 ? order.toReversed() : order) {
		const plan  = methods[name]     ;
		const start = performance.now() ;

		let bytes = 0;
		for (let i = 0; i < iterations; i++) {
			for (const args of cases) bytes += size(plan(...args));
		}

		const elapsed = performance.now() - start;
		if (bytes !== expected.reduce((sum, item) => sum + size(item), 0) * iterations) throw Error("Output changed");
		if (round >= 2) results[name].push(elapsed / iterations);
	}
}

for (const [name, values] of Object.entries(results)) {
	const sorted = values.toSorted((a, b) => a - b);

	console.log(process.argv[2], name, "ms/pass median", (sorted[3] + sorted[4]) / 2, "samples", values);
}
