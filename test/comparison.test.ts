import { expect, test } from "bun:test";
import { alignmentComparisons, representative } from "@/engine/results/comparison.ts";

test("requested scope wins, then frequency, complete span, path and line", () => {
	const first    = { actor: "BoxBox" as const, file: "b.ts", kind: "assignments", startLine: 4, endLine: 6, before: "a=1", after: "a = 1" } ;
	const other    = { ...first, kind: "members", file: "a.ts", startLine: 1, endLine: 2 }                                                    ;
	const earlier  = { ...first, file: "a.ts" }                                                                                               ;
	const longer   = { ...earlier, startLine: 1, endLine: 5 }                                                                                 ;
	const examples = [first, other, longer, earlier]                                                                                          ;

	expect(representative(examples)                     ).toEqual(earlier) ;
	expect(representative([...examples].reverse())      ).toEqual(earlier) ;
	expect(representative(examples, { kind: "members" })).toEqual(other  ) ;
	expect(representative(examples, { file: "b.ts" })   ).toEqual(first  ) ;
	expect(representative([])).toBeUndefined();
});

test("verified excerpts retain tabs and reference rows but exclude unrelated spans", () => {
	const before = "\ta=1\r\n\tlong = 2\r\n\tb=3\r\n"                                                                        ;
	const after  = "\ta    = 1\r\n\tlong = 2\r\n\tb    = 3\r\n"                                                              ;
	const group  = { kind: "assignments", startLine: 1, endLine: 3, rows: 3, state: "FIXABLE" as const, axes: [], edits: 2 } ;

	expect(alignmentComparisons("input.py", before, after, [group])[0]).toMatchObject({
		before: before.trimEnd().replaceAll("\r\n", "\n"),
		after: after.trimEnd().replaceAll("\r\n", "\n"),
	});
	expect(alignmentComparisons("input.py", before, before, [group])                        ).toEqual([]) ;
	expect(alignmentComparisons("input.py", before, after, [{ ...group, rowLines: [1, 3] }])).toEqual([]) ;
	expect(alignmentComparisons("input.py", before, after + "new\n", [group])               ).toEqual([]) ;
});
