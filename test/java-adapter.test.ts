import      { describe, expect, test   } from "bun:test"                           ;

import      { analyzeJava, javaAdapter } from "@/engine/languages/java/adapter.ts" ;

const fields = [
	'class Demo {',
	'\tString a="a = b";',
	'\tString longer = "/* literal */";',
	'\tString key\t= String.valueOf(1 == 2);',
	'\tvoid run() {',
	'\t\tint x= 1;',
	'\t\tint medium  = 2;',
	'\t\tint last = 3;',
	'\t}',
	'}',
].join("\r\n");

const expected = [
	'class Demo {',
	'\tString a      ="a = b";',
	'\tString longer = "/* literal */";',
	'\tString key    = String.valueOf(1 == 2);',
	'\tvoid run() {',
	'\t\tint x      = 1;',
	'\t\tint medium = 2;',
	'\t\tint last   = 3;',
	'\t}',
	'}',
].join("\r\n");

describe("Java declaration adapter", () => {
	test("aligns field and local declaration gaps independently with exact source ranges", async () => {
		const analysis = await javaAdapter.detect(".", "Demo.java", fields);
		const plans    = analysis.plan();

		expect(analysis.format?.()).toBe(expected);
		expect(plans.map(plan => plan.group.context)).toEqual(["field", "local"]);
		expect(plans[0]?.group).toMatchObject({
			kind: "java-declaration", axes: ["equals"], rows: 3, state: "FIXABLE", edits: 2,
			separators: [{ line: 2, column: 10 }, { line: 3, column: 16 }, { line: 4, column: 13 }],
		});
		expect(plans[1]?.group                                                                                   ).toMatchObject({ startLine: 6, endLine: 8, edits: 3 }) ;
		expect(plans.flatMap(plan => plan.edits).every(edit => fields.slice(edit.start, edit.end).endsWith("\r"))).toBe         (true                                  ) ;
		expect(javaAdapter.verify(fields, expected)                                                              ).toBe         (true                                  ) ;
		expect(javaAdapter.verify(fields, expected.replace("int last   =", "int last ="))                        ).toBe         (true                                  ) ;
		expect(analyzeJava(expected).output                                                                      ).toBe         (expected                              ) ;
		expect(analyzeJava(expected).result.groups.map(group => group.state)                                     ).toEqual      (["PASS", "PASS"]                      ) ;
	});

	test("excludes comments, packed or multiline declarations, annotations and uneven indentation", () => {
		for (const middle of [
			"", "  // break", "  int b=2; // break", "  int /* note */ b=2;", "  int b=2, c=3;",
			"  int b=\n    2;", "   int b=2;", "  int b;", "  @Deprecated int b=2;", "  int b=2; int c=3;",
		]) {
			const source = ["class A {", "  int a=1;", "  int size=2;", middle, "  int d=4;", "  int end=5;", "}"].join("\n");
			const { result, output } = analyzeJava(source);

			expect(result.summary.refused                                 ).toBe   (0     ) ;
			expect(result.groups                                          ).toEqual([]    ) ;
			expect(output                                                 ).toBe   (source) ;
			expect(javaAdapter.verify(source, source.replace("a=", "a ="))).toBe   (false ) ;
		}
	});

	test("separates reassignment statements from text block contents", () => {
		const source = [
			"class A {", '  String code = """', "  int a=1;", "  int longName=2;", "  int c=3;", '  """;',
			"  void f() {", "    a=1;", "    longName=2;", "    c=3;", "  }", "}",
		].join("\n");
		const { result, output } = analyzeJava(source);

		expect(result.groups                  ).toMatchObject([{ kind: "java-assignment", startLine: 8, endLine: 10 }]) ;
		expect(result.unsupported?.[0]?.reason).toContain    ("multiline"                                             ) ;
		expect(output.split("\n").slice(0, 7) ).toEqual      (source.split("\n").slice(0, 7)                          ) ;
	});

	test("preserves everything outside eligible pre-equals gaps", () => {
		for (const changed of [
			expected.replace("a = b", "a  = b"),
			expected.replace("= 2;", "=   2;"),
			expected.replace("\tString", " String"),
			expected.replaceAll("\r\n", "\n"),
			expected.replace("longer", "renamed"),
			expected.replace("1 == 2", "1 != 2"),
			expected + "\n",
		]) expect(javaAdapter.verify(fields, changed)).toBe(false);
	});

	test("refuses malformed or unsupported input without emitting edits", async () => {
		for (const source of ["class Invalid { int x = ; }", "class A {} trailing"]) {
			expect((await javaAdapter.parse(".", "A.java", source)).length).toBeGreaterThan(0);
		}
		for (const source of ["class A { // \\u000a\n}", fields.replaceAll("\r\n", "\r")]) {
			expect(() => javaAdapter.parse(".", "A.java", source)).toThrow();
		}
		for (const source of ["class Invalid { int x = ; }", "class A { // \\u000a\n}", fields.replaceAll("\r\n", "\r")]) {
			const analysis = await javaAdapter.detect(".", "A.java", source);

			expect(analysis.result.summary.refused            ).toBe   (1     ) ;
			expect(analysis.plan().flatMap(plan => plan.edits)).toEqual([]    ) ;
			expect(analysis.format?.()                        ).toBe   (source) ;
			expect(javaAdapter.verify(source, source)         ).toBe   (false ) ;
		}
	});
});

for (const declaration of ["interface", "@interface"]) {
	test(`${declaration} constants use the enclosing field context and preserve initializers`, () => {
		const open   = `${declaration} Limits {\n`;
		const before = open + "  int x=1;\n  int longer=2;\n  int z=x + longer;\n}";
		const after  = open + "  int x      =1;\n  int longer =2;\n  int z      =x + longer;\n}";

		const { result, output } = analyzeJava(before);
		expect(result.groups                    ).toMatchObject([{ kind: "java-declaration", context: "field", rows: 3, axes: ["equals"] }]) ;
		expect(output                           ).toBe         (after                                                                      ) ;
		expect(javaAdapter.verify(before, after)).toBe         (true                                                                       ) ;
		expect(analyzeJava(after).output        ).toBe         (after                                                                      ) ;

		const packed = before.replace("int longer=2;", "int longer=2, second=3;");
		expect(analyzeJava(packed).result.unsupported).toMatchObject([{ line: 3 }]);
		expect(analyzeJava(packed).output).toBe(packed);
	});
}
