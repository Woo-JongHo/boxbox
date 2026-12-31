import      { describe, expect, test   } from "bun:test"                           ;

import      { analyzeJava, javaAdapter } from "@/engine/languages/java/adapter.ts" ;

const examples = [
	{
		context: "enum", kind: "java-enum",
		before: ["enum Number {", "  ONE(1),", "  FOUR  (4),", "  TEN(10);", "  Number(int value) {}", "}"],
		after:  ["enum Number {", "  ONE (1),", "  FOUR(4),", "  TEN (10);", "  Number(int value) {}", "}"],
	},
	{
		context: "statement", kind: "java-call",
		before: ["class A { void f(StringBuilder b) {", "  b.append(1);", "  b.insert (0, \"(\");", "  b.reverse ();", "} }"],
		after:  ["class A { void f(StringBuilder b) {", "  b.append (1);", "  b.insert (0, \"(\");", "  b.reverse();", "} }"],
	},
	{
		context: "chain", kind: "java-call",
		before: ["class A { void f(StringBuilder b) {", "  b", "    .append(1)", "    .insert(0, \" ) \")", "    .reverse ();", "} }"],
		after:  ["class A { void f(StringBuilder b) {", "  b", "    .append (1)", "    .insert (0, \" ) \")", "    .reverse();", "} }"],
	},
];

describe("Java calls", () => {
	for (const { context, kind, before, after } of examples) test(`${context} aligns only the open parenthesis and reaches a fixed point`, () => {
		const source   = before.join("\r\n") ;
		const expected = after.join ("\r\n") ;
		const { result, output } = analyzeJava(source);

		expect(result.groups                                              ).toMatchObject([{ kind, context, axes: ["open-paren"], rows: 3, state: "FIXABLE" }]) ;
		expect(output                                                     ).toBe         (expected                                                            ) ;
		expect(javaAdapter.verify(source, output)                         ).toBe         (true                                                                ) ;
		expect(javaAdapter.verify(source, output.replace("(1)", "( 1)"))  ).toBe         (false                                                               ) ;
		expect(analyzeJava(output).result.groups.map(group => group.state)).toEqual      (["PASS"]                                                            ) ;
		expect(analyzeJava(output).output                                 ).toBe         (output                                                              ) ;
	});

	test("nested argument calls keep their bytes and do not supply extra rows", () => {
		const source = ["class A { void f() {", "  a(x());", "  longer(foo(1, 2));", "  c(x ());", "} }"].join("\n");
		const { result, output } = analyzeJava(source);

		expect(result.groups).toHaveLength(1);
		expect(output).toContain("  a     (x());\n  longer(foo(1, 2));\n  c     (x ());");
	});

	test("different receivers, comments, packed rows and independent chains break groups", () => {
		for (const rows of [
			["a.x();", "b.longer();", "a.y();"],
			["a.x();", "a.longer(/* note */ 1);", "a.y();"],
			["a.x();", "a.longer(); a.y();", "a.z();"],
			["a.x();", "a.longer()", ".y();"],
			["a()", ".x()", ".longer();", "b()", ".z()", ".last();"],
			["a.x();", "if (ok)", "a.longer();", "a.y();", "a.z();"],
		]) {
			const source = ["class A { void f() {", ...rows, "} }"].join("\n");
			const { result, output } = analyzeJava(source);

			expect(result.summary.refused).toBe   (0     ) ;
			expect(result.groups         ).toEqual([]    ) ;
			expect(output                ).toBe   (source) ;
		}
	});

	test("enum entries with class bodies, annotations or no parentheses stay untouched", () => {
		for (const middle of ["B", "B(2) {}", "@Deprecated B(2)"]) {
			const source = ["enum E {", "  A(1),", "  LONG_NAME(3),", `  ${middle},`, "  C(4),", "  D(5);", "}"].join("\n");
			const { result, output } = analyzeJava(source);

			expect(result.summary.refused).toBe   (0     ) ;
			expect(result.groups         ).toEqual([]    ) ;
			expect(output                ).toBe   (source) ;
		}
	});
});
