import      { describe, expect, test } from "bun:test"                                                 ;
import      { readFileSync           } from "node:fs"                                                  ;

import      {
              analyzeCss           ,
              cssDiagnostics       ,
              preservesCss
                                     } from "@/engine/inspection/languages/css/declarations/layout.ts" ;

const fixture = (name: string): string => readFileSync(new URL(`fixtures/css/${name}`, import.meta.url), "utf8");

describe("CSS declaration adapter", () => {
	test("aligns ordinary declarations and descriptors exactly and idempotently", () => {
		const before   = fixture   ("tables.css"        ) ;
		const expected = fixture   ("tables.aligned.css") ;
		const analyzed = analyzeCss(before, "tables.css") ;

		expect(analyzed.output                                    ).toBe        (expected                                                                                        ) ;
		expect(analyzed.result.groups                             ).toHaveLength(2                                                                                               ) ;
		expect(analyzed.result.groups[0]                          ).toEqual     (expect.objectContaining({ kind: "css-declaration", axes: ["colon"], rows: 3, state: "FIXABLE" })) ;
		expect(analyzed.result.groups[0]?.separators              ).toEqual     ([{ line: 2, column: 10 }, { line: 3, column: 7 }, { line: 4, column: 12 }]                      ) ;
		expect(analyzeCss(analyzed.output).result.groups[0]?.state).toBe        ("PASS"                                                                                          ) ;
		expect(analyzeCss(analyzed.output).output                 ).toBe        (analyzed.output                                                                                 ) ;
		expect(preservesCss(before, analyzed.output)              ).toBe        (true                                                                                            ) ;
	});

	test("breaks groups at comments, blank lines, nested nodes, and reports refused declarations", () => {
		const source = fixture("mixed.css"), analyzed = analyzeCss(source, "mixed.css");

		expect(analyzed.result.groups).toEqual([
			expect.objectContaining({ startLine: 4, endLine: 6, rows: 3 }),
			expect.objectContaining({ startLine: 12, endLine: 14, rows: 3 }),
		]);
		expect(analyzed.result.unsupported?.map(item => item.reason).join("\n")).toContain("custom properties"                               ) ;
		expect(analyzed.result.unsupported?.map(item => item.reason).join("\n")).toContain("multiline"                                       ) ;
		expect(analyzed.output                                                 ).toContain("  /* boundary */\n"                              ) ;
		expect(analyzed.output                                                 ).toContain("  --custom: keep  exact;\n"                      ) ;
		expect(analyzed.output                                                 ).toContain("  background:\n    linear-gradient(red, blue);\n") ;
	});

	test("preserves duplicate fallbacks, shorthand order, values, comments, nesting, and CRLF", () => {
		const source = [
			".production {",
			"  display: -webkit-box;",
			"  display : flex;",
			"  margin: 0  auto;",
			"  margin-left: 1rem;",
			"  color: rgb(1  2  3 / 50%);",
			"  /* keep */",
			"  @media (width > 20rem) {",
			"    inset: 0;",
			"    inset-inline : 1rem;",
			"    inset-block: 2rem;",
			"  }",
			"}",
			"",
		].join("\r\n");
		const analyzed = analyzeCss(source, "production.css");

		expect(analyzed.output.replaceAll("\r\n", "")).not.toContain("\n"                                                                               ) ;
		expect(analyzed.output                       )    .toContain("  display     : -webkit-box;\r\n  display     : flex;\r\n"                        ) ;
		expect(analyzed.output                       )    .toContain("  margin      : 0  auto;\r\n  margin-left : 1rem;\r\n"                            ) ;
		expect(analyzed.output                       )    .toContain("    inset        : 0;\r\n    inset-inline : 1rem;\r\n    inset-block  : 2rem;\r\n") ;
		expect(preservesCss(source, analyzed.output) )    .toBe     (true                                                                               ) ;
	});

	test("leaves invalid input byte-identical and returns parser diagnostics", () => {
		const source   = ".broken {\n  color: red;\n"     ;
		const analyzed = analyzeCss(source, "broken.css") ;

		expect(analyzed.output                )    .toBe        (source   ) ;
		expect(analyzed.result.summary.refused)    .toBe        (1        ) ;
		expect(analyzed.result.parse.status   )    .toBe        ("skipped") ;
		expect(cssDiagnostics(source)         ).not.toHaveLength(0        ) ;
	});

	test("refuses non-gap mutations while accepting verified pre-colon whitespace", () => {
		const source  = ".x {\n  a: one;\n  bb: two;\n  ccc: three;\n}\n" ;
		const aligned = analyzeCss(source).output                         ;

		expect(preservesCss(source                        , aligned                          )).toBe(true ) ;
		expect(preservesCss(source                        , aligned.replace("one", "changed"))).toBe(false) ;
		expect(preservesCss(source                        , aligned.replace("  a", "   a")   )).toBe(false) ;
		expect(preservesCss(source                        , aligned.replaceAll("\n", "\r\n") )).toBe(false) ;
		expect(preservesCss(".x {\n  a: 1;\n  bb: 2;\n}\n", ".x {\n  a : 1;\n  bb: 2;\n}\n"  )).toBe(false) ;
		expect(preservesCss("a: 1;\nbb: 2;\nccc: 3;\n"    , "a  : 1;\nbb: 2;\nccc: 3;\n"     )).toBe(false) ;
	});

	test("refuses preprocessor declarations, values, selectors, and ambiguous at-rule blocks", () => {
		const source   = "\uFEFF.pre {\r\n  $gap: 1;\r\n  color: $value;\r\n  margin: 0;\r\n  padding: 0;\r\n}\r\n@future {\r\n  one: 1;\r\n  longer: 2;\r\n  three: 3;\r\n}\r\n" ;
		const analyzed = analyzeCss(source)                                                                                                                                       ;

		expect(analyzed.result.unsupported?.map(item => item.reason).join("\n")).toContain   ("ordinary static CSS"                                              ) ;
		expect(analyzed.result.unsupported?.map(item => item.reason).join("\n")).toContain   ("preprocessor values"                                              ) ;
		expect(analyzed.result.unsupported?.map(item => item.reason).join("\n")).toContain   ("unknown or preprocessor CSS at-rule"                              ) ;
		expect(analyzed.result.groups                                          ).toHaveLength(0                                                                  ) ;
		expect(analyzed.output.startsWith("\uFEFF")                            ).toBe        (true                                                               ) ;
		expect(analyzed.output                                                 ).toBe        (source                                                             ) ;

		for (const unsafe of [
			"@mixin foo { .rule { a: 1; bb: 2; ccc: 3; } }",
			".mixin(@some) {\n  a: 1;\n  bb: 2;\n  ccc: 3;\n}",
			".x {\n  a: @some;\n  bb: 2;\n  ccc: 3;\n}",
		]) expect(analyzeCss(unsafe).output).toBe(unsafe) ;
	});

	test("treats inline sibling nodes and declarations sharing a line as group boundaries", () => {
		const comment = analyzeCss(".x {\n  a: 1; /* boundary */\n  bb: 2;\n  ccc: 3;\n  dddd: 4;\n}\n") ;
		const shared  = analyzeCss(".x {\n  a: 1; bb: 2;\n  ccc: 3;\n  dddd: 4;\n  eeeee: 5;\n}\n"     ) ;

		expect(comment.result.groups).toEqual  ([expect.objectContaining({ startLine: 3, endLine: 5 })]) ;
		expect(shared.result.groups ).toEqual  ([expect.objectContaining({ startLine: 3, endLine: 5 })]) ;
		expect(comment.output       ).toContain("  a: 1; /* boundary */\n"                             ) ;
		expect(shared.output        ).toContain("  a: 1; bb: 2;\n"                                     ) ;
	});

	test("reports unsupported at-rule statements once without blocking adjacent safe groups", () => {
		const source   = ".x {\n  a: 1;\n  bb: 2;\n  ccc: 3;\n  @include mixin;\n  d: 4;\n  ee: 5;\n  fff: 6;\n}\n@unknown-widget x {\n  one: 1;\n  two: 2;\n  three: 3;\n}\n" ;
		const analyzed = analyzeCss(source)                                                                                                                                    ;

		expect(analyzed.result.groups).toHaveLength(2) ;
		expect(analyzed.result.unsupported).toEqual([
			{ line: 5, reason: "unknown or preprocessor CSS at-rule @include is not alignable" },
			{ line: 10, reason: "unknown or preprocessor CSS at-rule @unknown-widget is not alignable" },
		]);
		expect(analyzed.output).toContain("  a   : 1;\n  bb  : 2;\n  ccc : 3;\n  @include mixin;\n  d   : 4;\n  ee  : 5;\n  fff : 6;\n") ;
	});
});
