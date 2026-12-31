import      { expect, test                    } from "bun:test"                           ;
import type { AcceptedRow, PlanPolicy         } from "@/engine/contracts/plan.ts"         ;
import      { alignRun, columnWidths, planRun } from "@/engine/core/planning/plan-run.ts" ;

const policy: PlanPolicy = {
	columnAxes    : ["name", "value"],
	canonicalGaps : { end: "" },
};

function row(index: number, cells: [string, string][], indent = ""): AcceptedRow {
	const slots = cells.map(([axis, text], position) => ({ axis, text, gapBefore: position ? "  " : "" }));

	return { index, profile: { indent, slots }, comment: null, region: null };
}

function check(run: AcceptedRow[], widths: number[], alignedCodes: string[], measure = run, aligner = policy) {
	const before = structuredClone({ run, measure, aligner }     ) ;
	const plan   = planRun        (aligner, run, ["end"], measure) ;

	expect(plan                     ).toEqual({ widths, alignedCodes }                ) ;
	expect(plan.widths              ).toEqual(columnWidths(aligner, measure)          ) ;
	expect(plan.alignedCodes        ).toEqual(alignRun(aligner, run, ["end"], measure)) ;
	expect({ run, measure, aligner }).toEqual(before                                  ) ;

	return plan;
}

test("split terminals use the widest rebuilt body across peers and preserve run order", () => {
	const short = row(1, [["name", "a"], ["end", ";"]]                                   ) ;
	const long  = row(2, [["name", "bb"], ["op", "="], ["value", "x"], ["end", ";"]]     ) ;
	const peer  = row(3, [["name", "wide"], ["op", "="], ["value", "long"], ["end", ";"]]) ;

	check([long, short], [4, 1, 4, 1], ["bb   = x   ;", "a          ;"], [short, peer, long]);
});

test("a final cell contributes only when no row continues past its position", () => {
	const run = [
		row(1, [["name", "longest"]]),
		row(2, [["name", "a"], ["op", "="], ["value", "word"]]),
		row(3, [["name", "bb"], ["op", "=="], ["value", "x"]]),
	];

	check(run, [2, 2, 4], ["longest", "a  = word", "bb == x"]);
});

test("measurement peers outside the run contribute widths without producing lines", () => {
	const first = row(1, [["name", "a"], ["value", "x"]]         ) ;
	const peer  = row(2, [["name", "wide"], ["value", "longest"]]) ;
	const last  = row(3, [["name", "bb"], ["value", "y"]]        ) ;

	check([last, first], [4, 7], ["bb   y", "a    x"], [peer, first, last]);
});

test("tab stops use each row's indentation, padded cells and canonical gaps", () => {
	const run = [
		row(1, [["name", "a"], ["value", "x\ty"], ["end", ";"]], " "),
		row(2, [["name", "abc"], ["value", "four"], ["end", ";"]], "  "),
	];
	const aligner = { ...policy, canonicalGaps: { value: "\t", end: "" } };

	check(run, [3, 5, 1], [" a  \tx\ty;", "  abc\tfour ;"], run, aligner);
});

test("wide characters use display columns and repeated plans own their results", () => {
	const run = [
		row(1, [["name", "한"], ["end", ";"]]), // cjk-test-data
		row(2, [["name", "abc"], ["end", ";"]]),
	];
	const first = check(run, [3, 1], ["한 ;", "abc;"]); // cjk-test-data

	expect(planRun(policy, [run[0]], ["end"])).toEqual({ widths: [2, 1], alignedCodes: ["한;"] }); // cjk-test-data

	const again = planRun(policy, run, ["end"]);

	expect(first).toEqual({ widths: [3, 1], alignedCodes: ["한 ;", "abc;"] }); // cjk-test-data
	expect(again             )    .toEqual(first             ) ;
	expect(again.widths      ).not.toBe   (first.widths      ) ;
	expect(again.alignedCodes).not.toBe   (first.alignedCodes) ;
});

test("seeded ragged groups agree with separate measurement and rendering", () => {
	let seed = 2701;
	function sample(limit: number): number {
		seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
		return Math.floor(seed / 2 ** 32 * limit);
	}
	const pick  = (items: string[]) => items[sample(items.length)]!;
	const texts = ["", "x", "x\ty", "\t\t", "\u{20000}", "\u1100", "\uac00", "\u{1f600}", "x\u0301", "\u200d", "long_identifier"];
	const axes  = ["name", "value", "op", "arg", "close", "colon"];

	for (let trial = 0; trial < 500; trial++) {
		const aligner = {
			columnAxes: axes.filter(() => sample(2)),
			canonicalGaps: { op: pick([" ", "   ", "\t", ""]), close: "", end: "", name: "  " },
		};
		const terminals = trial % 3 ? ["end"] : ["end", "close"];
		function generate(index: number) {
			const cells = Array.from({ length: sample(13) + 1 }, (): [string, string] => [pick(axes), pick(texts)]);
			if (trial % 2) cells.push(["end", ","]);
			return row(index, cells, pick(["\t", " ", "    ", ""]));
		}
		const run     = Array.from({ length: 1 + sample(22) }, (_, i) => generate(i));
		const extra   = Array.from({ length: sample(4) }, (_, i) => generate(i + 30));
		const measure = trial % 4 === 0 ? [...extra, ...run] : trial % 4 === 1 ? run.toReversed() : [...run, ...extra];

		const result = planRun(aligner, run, terminals, measure);
		expect({ trial, result }).toEqual({
			trial,
			result: {
				widths: columnWidths(aligner, measure),
				alignedCodes: alignRun(aligner, run, terminals, measure),
			},
		});
	}
});
