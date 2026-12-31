import      { expect, test             } from "bun:test"                           ;

import      { analyzeJava, javaAdapter } from "@/engine/languages/java/adapter.ts" ;

const examples = [
	{
		kind: "java-switch", context: "switch", axis: "arrow",
		open: "class A { int f(int n) { return switch (n) {", close: "}; } }",
		before: ["case 1-> 1;", "case 200 -> 2;", "default  -> 3;"],
		after:  ["case 1   -> 1;", "case 200 -> 2;", "default  -> 3;"],
	},
	{
		kind: "java-assignment", context: "assignment", axis: "equals",
		open: "class A { int a, longName, c; A() {", close: "} }",
		before: ["this.a=1;", "this.longName   = 2;", "this.c= a == 1 ? 3 : 4;"],
		after:  ["this.a        =1;", "this.longName = 2;", "this.c        = a == 1 ? 3 : 4;"],
	},
	{
		kind: "java-assignment", context: "assignment", axis: "equals",
		open: "class A { void f(int x, int longer, int z) {", close: "} }",
		before: ["x = 1;", "longer= 2;", "z = 3;"],
		after:  ["x      = 1;", "longer = 2;", "z      = 3;"],
	},
	{
		kind: "java-method", context: "signature", axis: "name",
		open: "interface Access {", close: "}",
		before: ["int id();", "String name();", "long   size();"],
		after:  ["int    id();", "String name();", "long   size();"],
	},
	{
		kind: "java-method", context: "signature", axis: "name",
		open: "class A {", close: "}",
		before: ["int id() { return 1; }", "String name() { return \"a  b\"; }", "long size() { return 3L; }"],
		after:  ["int    id() { return 1; }", "String name() { return \"a  b\"; }", "long   size() { return 3L; }"],
	},
];

for (const { kind, context, axis, open, close, before, after } of examples) {
	test(`Java ${context} aligns only ${axis} in ${open}`, () => {
		const program = (rows: string[]) => [open, ...rows.map(row => "  " + row), close].join("\r\n");
		const source  = program(before);
		const target  = program(after);
		const { result, output } = analyzeJava(source);

		expect(result.groups                                        ).toMatchObject([{ kind, context, axes: [axis], state: "FIXABLE", startLine: 2, endLine: 4 }]) ;
		expect(output                                               ).toBe         (target                                                                       ) ;
		expect(javaAdapter.verify(source, output)                   ).toBe         (true                                                                         ) ;
		expect(javaAdapter.verify(source, output.replace("  ", " "))).toBe         (false                                                                        ) ;
		expect(analyzeJava(output).output                           ).toBe         (target                                                                       ) ;
		expect(analyzeJava(output).result.groups[0]?.state          ).toBe         ("PASS"                                                                       ) ;
	});
}

test("Java assignments cannot bridge different receivers, operators, control flow or multiline expressions", () => {
	for (const middle of [
		"this.b=2;", "obj.b=2;", "list[1]=2;", "b += 2;", "if (ready)\n  b=2;", "b=\n    2;", "b /* gap */ =2;", "b=2; c=3;",
	]) {
		const source = ["class A { void f() {", "  a=1;", "  longer=2;", "  " + middle, "  c=3;", "  more=4;", "} }"].join("\n");
		const { result, output } = analyzeJava(source);

		expect(result.summary.refused).toBe   (0     ) ;
		expect(result.groups         ).toEqual([]    ) ;
		expect(output                ).toBe   (source) ;
	}
});

test("Java method signatures separate static, instance, abstract and annotated members", () => {
	for (const middle of ["static int x() { return 0; }", "abstract int x();", "@Deprecated int x() { return 0; }"]) {
		const source = ["abstract class A {", "  int a() { return 1; }", "  String b() { return null; }", "  " + middle, "  long z() { return 3L; }", "}"].join("\n");
		const { result, output } = analyzeJava(source);

		expect(result.summary.refused).toBe   (0     ) ;
		expect(result.groups         ).toEqual([]    ) ;
		expect(output                ).toBe   (source) ;
	}
});

test("Java switch ignores colon labels, multiline arms and arrows inside strings", () => {
	const source = [
		"class A { String f(int n) { return switch (n) {",
		'  case 1 -> "->";', "  case 20 -> {", '    yield "->";', "  }", '  default -> "abc";', "}; }",
		"void g(int n) { switch(n) {", "  case 1: break;", "  case 20: break;", "  default: break;", "} } }",
	].join("\n");
	const { result, output } = analyzeJava(source);

	expect(result.summary.refused).toBe   (0     ) ;
	expect(result.groups         ).toEqual([]    ) ;
	expect(output                ).toBe   (source) ;
});
