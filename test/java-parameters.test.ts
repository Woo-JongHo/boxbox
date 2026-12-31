import      { describe, expect, test   } from "bun:test"                           ;

import      { analyzeJava, javaAdapter } from "@/engine/languages/java/adapter.ts" ;

const cases = [
	{
		context: "method", kind: "java-parameter", axis: "name",
		open: "interface Api {\n  void send(", close: "  );\n}",
		before: ["int id,", "String  path,", "byte[]\tbody"],
		after:  ["int    id,", "String path,", "byte[] body"],
	},
	{
		context: "constructor", kind: "java-parameter", axis: "name",
		open: "class Point {\n  Point(", close: "  ) {}\n}",
		before: ["final int x,", "int y[],", "String...labels"],
		after:  ["final int x,", "int       y[],", "String... labels"],
	},
	{
		context: "record", kind: "java-component", axis: "name",
		open: "import java.util.List;\nrecord Item<T>(", close: ") {}",
		before: ["long key,", "List<T> items,", "int... ids"],
		after:  ["long    key,", "List<T> items,", "int...  ids"],
	},
	{
		context: "annotation", kind: "java-annotation", axis: "equals",
		open: "@interface Config { String id(); int[] options(); boolean ok(); }\n@Config(", close: ")\nclass Service {}",
		before: ['id= "x=y",', "options  = {1, 2},", "ok=1 == 1"],
		after:  ['id      = "x=y",', "options = {1, 2},", "ok      =1 == 1"],
	},
];

describe("Java list boundaries", () => {
	for (const { context, kind, axis, open, close, before, after } of cases) {
		const wrap = (rows: string[]) => [open, ...rows.map(row => "    " + row), close].join("\r\n");

		test(`${context} rows use exact parser boundaries and preserve all other bytes`, () => {
			const source   = wrap       (before) ;
			const expected = wrap       (after ) ;
			const analysis = analyzeJava(source) ;

			expect(analysis.result.groups                                                             ).toMatchObject([{ kind, context, axes: [axis], state: "FIXABLE", rows: 3 }]) ;
			expect(analysis.output                                                                    ).toBe         (expected                                                    ) ;
			expect(javaAdapter.verify(source, expected)                                               ).toBe         (true                                                        ) ;
			expect(javaAdapter.verify(source, expected.replace(after[1], after[1].replace(",", " ,")))).toBe         (false                                                       ) ;
			expect(analyzeJava(expected).output                                                       ).toBe         (expected                                                    ) ;
			expect(analyzeJava(expected).result.groups.map(group => group.state)                      ).toEqual      (["PASS"]                                                    ) ;
		});

		test(`${context} refuses split, packed and comment-bearing lists`, () => {
			for (const rows of [
				[before[0], "", before[1], before[2]],
				[before[0] + " " + before[1], before[2]],
				[before[0], before[1] + " // keep", before[2]],
			]) {
				const source = wrap(rows);
				const { result, output } = analyzeJava(source);
				expect(result.groups).toEqual([]);
				expect(output).toBe(source);
			}
		});
	}
});
