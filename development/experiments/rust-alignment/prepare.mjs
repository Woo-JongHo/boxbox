/** @file Capture actual planner inputs and expose the current planning kernel only in a temporary bundle. */
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { PYTHON_ALIGNER } from "../../../product/engine/languages/python/04_plan/profile.ts";
import { hasWideCharacters } from "../../../product/engine/core/measurement/display-width.ts";

const out = process.argv[2];
const engine = resolve("product/engine/inspection/planning/table-engine.ts");
const contents = readFileSync(engine, "utf8");
const call = /const \{ widths, alignedCodes \} = planRun\s*\(aligner, run, terminalAxes, measure\s*\);/g;
if (contents.match(call)?.length !== 1) throw Error("Check the current planRun call before replaying it.");

const build = await Bun.build({
	entrypoints: [engine],
	outdir: out,
	naming: "engine.mjs",
	target: "node",
	plugins: [{
		name: "benchmark-only",
		setup(builder) {
			builder.onLoad({ filter: /table-engine\.ts$/ }, () => ({
				loader: "ts",
				contents: contents.replace(call, `
					const { widths, alignedCodes } = strategy
						? replay(aligner, run, terminalAxes, measure)
						: planRun(aligner, run, terminalAxes, measure);
					capture(run, measure, alignedCodes);
				`) + `
					export { alignRun, columnWidths } from "@/engine/core/planning/plan-run.ts";
					import { columnWidths as measureColumns } from "@/engine/core/planning/plan-run.ts";
					let capture, strategy;
					export function observe(fn) { capture = fn; }
					export function use(fn) { strategy = fn; }
					function replay(aligner, run, terminalAxes, measure) {
						const widths = measureColumns(aligner, measure);
						const alignedCodes = strategy(aligner, run, terminalAxes, measure, widths);
						return { widths, alignedCodes };
					}
				`,
			}));
		},
	}],
});
if (!build.success) throw new AggregateError(build.logs);
const { alignSource, observe } = await import(join(out, "engine.mjs"));
const { columnAxes, canonicalGaps, terminalAxes } = PYTHON_ALIGNER;
const policy = { columnAxes, canonicalGaps, terminalAxes };
const wide = [];
for (let cp = 0; cp <= 0x10ffff; cp++) {
	if (!hasWideCharacters(String.fromCodePoint(cp))) continue;
	if (wide.at(-1)?.[1] === cp - 1) wide.at(-1)[1] = cp;
	else wide.push([cp, cp]);
}

const real = [], original = [];
function profile({ profile: { indent, slots } }) {
	return { indent, slots: slots.map(({ axis, text }) => ({ axis, text })) };
}
observe((run, measure, codes) => {
	const rows = run.map(profile);
	const same = measure.length === run.length && measure.every((row, i) => row === run[i]);
	real.push(same ? { rows } : { rows, measure: measure.map(profile) });
	original.push(codes);
});
const fixtures = ["tables", "kinds", "tricky", "column-layout-playground", "bounded-import-guards", "coverage-gaps", "review-visibility"];
for (const name of fixtures) {
	const source = readFileSync("test/fixtures/python/" + name + ".py", "utf8");
	alignSource(source, PYTHON_ALIGNER, { minRows: 3, apply: false });
}
if (!real.length) throw Error("No fixture rows reached the planner.");
writeFileSync(join(out, "original.json"), JSON.stringify(original));

let seed = 37;
function random(limit) {
	seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
	return seed % limit;
}
const names = ["key", "long_column", "a\tb", "한글", "項目", "かな", "カナ", "𠀀", "🙂", "é", "z"];
function group(index) {
	const indent = ["", "    ", "\t"][random(3)];
	const row = () => {
		const slots = [{ axis: "name", text: names[random(names.length)] + random(500) }];
		if (index % 3 === 0 || (index % 3 === 1 && random(2))) {
			slots.push({ axis: "colon", text: ":" }, { axis: "type", text: random(2) ? "int" : "list[str]" });
		}
		if (index % 3 !== 1) slots.push({ axis: "equal", text: "=" }, { axis: "value", text: names[random(names.length)] });
		if (index % 2 === 0) slots.push({ axis: "comma", text: "," });
		return { indent, slots };
	};
	const rows = Array.from({ length: 3 + random(15) }, row);
	return index % 5 ? { rows } : { rows, measure: [...rows, row(), row()] };
}
function save(label, groups) {
	writeFileSync(join(out, label + ".json"), JSON.stringify({ policy, wide, groups }));
	console.log(label, groups.length, "groups,", groups.reduce((n, g) => n + g.rows.length, 0), "rows");
}
save("fixtures", real);
save("stress", Array.from({ length: 1000 }, (_, i) => group(i)));
