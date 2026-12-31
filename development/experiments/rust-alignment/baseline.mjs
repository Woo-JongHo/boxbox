/** @file Run the unmodified TypeScript alignRun body on the same prepared groups as Rust. */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
const [path, count] = process.argv.slice(2);
const { alignRun } = await import(join(dirname(path), "engine.mjs"));
const { policy, groups } = JSON.parse(readFileSync(path, "utf8"));
const accepted = profile => ({ profile });
const input = groups.map(group => {
	const rows = group.rows.map(accepted);
	return { rows, measure: group.measure?.map(accepted) ?? rows };
});
function run() {
	return input.map(({ rows, measure }) => alignRun(policy, rows, policy.terminalAxes, measure));
}
const iterations = Number(count);
if (!iterations) {
	writeFileSync(1, JSON.stringify(run()));
} else {
	for (let i = 0; i < 10; i++) run();
	const start = performance.now();
	let result;
	for (let i = 0; i < iterations; i++) result = run();
	const elapsed = performance.now() - start;
	if (result.length !== input.length) throw Error("Missing output");
	console.log(elapsed / iterations);
}
