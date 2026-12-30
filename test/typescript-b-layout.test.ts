import      { afterEach, describe, expect, test } from "bun:test"                                                      ;
import      {
              mkdtempSync                     ,
              readFileSync                    ,
              rmSync                          ,
              writeFileSync
                                                } from "node:fs"                                                     ;
import      { tmpdir                            } from "node:os"                                                       ;
import      { join, relative, resolve           } from "node:path"                                                     ;

import type { ResultEnvelope, ResultGroup       } from "@/engine/contracts/file-result.ts"                             ;
import      { displayWidth                      } from "@/engine/inspection/measurement/display-width.ts"              ;
import      { alignRows                         } from "@/engine/languages/typescript/04_plan/align.ts"                ;
import type { DetectedRow                       } from "@/engine/languages/typescript/03_detect/grid-kinds.ts"         ;
import      { loadSourceFile                    } from "@/engine/languages/typescript/02_parse/load-source-file.ts"    ;
import      { preservesTokensWithBreaks         } from "@/engine/languages/typescript/06_verify/token-preservation.ts" ;

const ROOT                  = resolve(import.meta.dir, "..");
const SCRIPT                = resolve(ROOT, "product/engine/tools/typescript/07_align-tables.ts");
const workspaces : string[] = [];

interface Aligned {
	readonly before       : string                 ;
	readonly text         : string                 ;
	readonly groups       : readonly ResultGroup[] ;
	readonly beforeGroups : readonly ResultGroup[] ;
	readonly passes       : number                 ;
}

afterEach(() => {
	for (const workspace of workspaces.splice(0)) rmSync(workspace, { recursive: true, force: true });
});

function run(source: string): Aligned {
	const workspace = mkdtempSync(join(tmpdir(), "boxbox-b-layout-")) ;
	const file      = join       (workspace, "sample.ts"            ) ;
	workspaces.push(workspace);
	writeFileSync(file, source);

	const first = Bun.spawnSync(["bun", SCRIPT, "--file", "sample.ts", "--write", "--json"], { cwd: workspace, stderr: "pipe", stdout: "pipe" });
	if (first.exitCode !== 0) throw new Error(first.stderr.toString());
	expect(first.exitCode).toBe(0);
	const text   = readFileSync (file, "utf8"                                                                                        ) ;
	const second = Bun.spawnSync(["bun", SCRIPT, "--file", "sample.ts", "--json"], { cwd: workspace, stderr: "pipe", stdout: "pipe" }) ;
	if (second.exitCode !== 0) throw new Error(second.stdout.toString() || second.stderr.toString());
	expect(second.exitCode).toBe(0);
	const report      = JSON.parse(second.stdout.toString()) as ResultEnvelope ;
	const firstReport = JSON.parse(first.stdout.toString()) as ResultEnvelope  ;
	return {
		before : source ,
		text            ,
		beforeGroups : firstReport.results[0]!.groups                                                                  ,
		groups       : report.results[0]!.groups                                                                       ,
		passes       : firstReport.results[0]!.parse.status === "ok" ? (firstReport.results[0]!.parse.passes ?? 0) : 0 ,
	};
}

function group(result: Aligned, kind: string): ResultGroup {
	const match = result.groups.find(candidate => candidate.kind === kind);
	expect(match).toBeDefined();
	return match!;
}

function axisNames(value: ResultGroup): readonly string[] {
	return value.axes.map(axis => axis.replace(/=.*/u, ""));
}

describe("TypeScript B-layout regions", () => {
	test("suggests only wide single-line shorthand objects without writing their members", () => {
		const names = Array.from({ length: 20 }, (_, index) => `observed${index}`);

		const packed = names.join(", ");
		const source = [
			`const result = { ${packed} };`,
			"consume({ a, b, c });",
			`consume({ ${packed}, other: true });`,
			`consume({ ${names.slice(0, 2).join(", ")},`,
			`  ${names.slice(2).join(", ")} });`,
			`({ ${packed} } = input);`,
			`consume({ a, ${"b".repeat(120)} });`,
			"",
		].join("\n");

		const result = run(source);

		const hints = result.groups.filter(candidate => candidate.kind === "object-shorthand-compressed");

		expect(hints).toHaveLength(1);
		expect(hints[0]).toMatchObject({ state: "SUGGEST", startLine: 1, endLine: 1, rows: 20, edits: 0 });

		expect(result.text).toBe(source);
	}, 60_000);

	test("measures the closing brace at 120 and 121 display columns", () => {
		const name = "가".repeat(51); // cjk-test-data
		const source = `consume({ a, b, ${name} });\nconsume({ a, b, ${name}x });\n`;

		const result = run(source);
		expect(result.groups.filter(candidate => candidate.kind === "object-shorthand-compressed").map(group => group.startLine)).toEqual([2]);
		expect(result.text).toBe(source);
	}, 60_000);

	test.each([
		["LF", "\n"],
		["CRLF", "\r\n"],
	])("aligns documented DATA members with %s without changing their documentation", (_name, newline) => {
		const source = [
			"interface Slot {",
			"\t/** Comparison axis. */",
			"\treadonly axis:string;",
			"\t/**",
			"\t * Original cell text.",
			"\t */",
			"\treadonly text:    string;",
			"\t/** Required padding before the cell. */",
			"\treadonly gapBefore: string;",
			"}",
			"",
		].join(newline);
		const result = run(source);
		const fields = result.text.split(newline).filter(line => line.startsWith("\treadonly"));

		expect(group(result, "documented-data-members").rows).toBe(3);
		expect(axisNames(group(result, "documented-data-members"))).toEqual(["colon", "member-type", "semicolon"]);
		expect(result.text).toBe([
			"interface Slot {",
			"\t/** Comparison axis. */",
			"\treadonly axis      : string;",
			"\t/**",
			"\t * Original cell text.",
			"\t */",
			"\treadonly text      : string;",
			"\t/** Required padding before the cell. */",
			"\treadonly gapBefore : string;",
			"}",
			"",
		].join(newline));
		expect(fields.map(line => displayWidth(line.slice(0, line.indexOf(":"))))).toEqual     ([23, 23, 23]                                                ) ;
		expect(fields.map(line => displayWidth(/^[^:]+:[ \t]*/u.exec(line)![0])) ).toEqual     ([25, 25, 25]                                                ) ;
		expect(fields.map(line => displayWidth(line.slice(0, line.indexOf(";"))))).toEqual     ([31, 31, 31]                                                ) ;
		expect(result.text.match(/\/\*\*[\s\S]*?\*\//gu)                         ).toEqual     (source.match(/\/\*\*[\s\S]*?\*\//gu)                        ) ;
		expect(result.text.split(newline).map(line => /^[ \t]*/u.exec(line)![0]) ).toEqual     (source.split(newline).map(line => /^[ \t]*/u.exec(line)![0])) ;
		expect(result.text.split(newline)                                        ).toHaveLength(source.split(newline).length                                ) ;
		expect(preservesTokensWithBreaks(source, result.text)                    ).toBe        (true                                                        ) ;
		expect(group(result, "documented-data-members").state                    ).toBe        ("PASS"                                                      ) ;

		const fixed = run(result.text);

		expect(fixed.text).toBe(result.text);
		expect(group(fixed, "documented-data-members").state).toBe("PASS");
	}, 60_000);

	test("claims a mixed plain and documented DATA run without a legacy member overlap", () => {
		const source = [
			"interface Slot {",
			"\treadonly axis: string;",
			"\treadonly text: string;",
			"\treadonly gapBefore: boolean;",
			"\t/** Original source. */",
			"\treadonly source: string;",
			"\t/** Source line. */",
			"\treadonly line: number;",
			"\t/** Whether the cell is enabled. */",
			"\treadonly enabled: boolean;",
			"}",
			"",
		].join("\n");
		const result = run(source);
		const fields = result.text.split("\n").filter(line => line.startsWith("\treadonly"));

		expect(group(result, "documented-data-members").rows                          ).toBe   (6                ) ;
		expect(group(result, "documented-data-members").state                         ).toBe   ("PASS"           ) ;
		expect(result.groups.some(candidate => candidate.kind === "interface-members")).toBe   (false            ) ;
		expect(fields.map(line => displayWidth(line.slice(0, line.indexOf(":"))))     ).toEqual(Array(6).fill(23)) ;
		expect(fields.map(line => displayWidth(line.slice(0, line.indexOf(";"))))     ).toEqual(Array(6).fill(32)) ;
		expect(preservesTokensWithBreaks(source, result.text)                         ).toBe   (true             ) ;
	}, 60_000);

	test("sizes readonly and mutable documented DATA runs independently", () => {
		const source = [
			"interface Slots {",
			"\t/** Comparison axis. */",
			"\treadonly axis:string;",
			"\t/** Original cell text. */",
			"\treadonly text:string;",
			"\t/** Padding before the cell. */",
			"\treadonly gapBefore:string;",
			"\t/** First mutable flag. */",
			"\tx:boolean;",
			"\t/** Second mutable flag. */",
			"\tcount:boolean;",
			"\t/** Third mutable flag. */",
			"\tenabled:boolean;",
			"}",
			"",
		].join("\n");
		const result = run(source);
		const runs   = result.groups.filter(candidate => candidate.kind === "documented-data-members");
		const fields = result.text.split("\n").filter(line => /^\t(?:readonly |x |count |enabled )/u.test(line));

		expect(runs.map(candidate => candidate.rows)                                  ).toEqual     ([3, 3]            ) ;
		expect(runs.map(candidate => candidate.state)                                 ).toEqual     (["PASS", "PASS"]  ) ;
		expect(runs[0]!.endLine                                                       ).toBeLessThan(runs[1]!.startLine) ;
		expect(result.groups.some(candidate => candidate.kind === "interface-members")).toBe        (false             ) ;
		expect(fields).toEqual([
			"\treadonly axis      : string;",
			"\treadonly text      : string;",
			"\treadonly gapBefore : string;",
			"\tx       : boolean;",
			"\tcount   : boolean;",
			"\tenabled : boolean;",
		]);
		expect(fields.map(line => displayWidth(line.slice(0, line.indexOf(":"))))).toEqual     ([23, 23, 23, 12, 12, 12]                                 ) ;
		expect(fields.map(line => displayWidth(/^[^:]+:[ \t]*/u.exec(line)![0])) ).toEqual     ([25, 25, 25, 14, 14, 14]                                 ) ;
		expect(fields.map(line => displayWidth(line.slice(0, line.indexOf(";"))))).toEqual     ([31, 31, 31, 21, 21, 21]                                 ) ;
		expect(result.text.match(/\/\*\*[\s\S]*?\*\//gu)                         ).toEqual     (source.match(/\/\*\*[\s\S]*?\*\//gu)                     ) ;
		expect(result.text.split("\n").map(line => /^[ \t]*/u.exec(line)![0])    ).toEqual     (source.split("\n").map(line => /^[ \t]*/u.exec(line)![0])) ;
		expect(result.text.split("\n")                                           ).toHaveLength(source.split("\n").length                                ) ;
		expect(preservesTokensWithBreaks(source, result.text)                    ).toBe        (true                                                     ) ;

		const fixed = run(result.text);

		expect(fixed.text).toBe(result.text);
		expect(fixed.groups.filter(candidate => candidate.kind === "documented-data-members").map(candidate => candidate.state)).toEqual(["PASS", "PASS"]);
	}, 60_000);

	test("retains a plain member run after a documented paragraph", () => {
		const source = [
			"interface Slots {",
			"\t/** Comparison axis. */",
			"\treadonly axis:string;",
			"\t/** Original cell text. */",
			"\treadonly text:string;",
			"\t/** Padding before the cell. */",
			"\treadonly gapBefore:string;",
			"",
			"\treadonly a: string;",
			"\treadonly bigger: number;",
			"\treadonly largestName: boolean;",
			"}",
			"",
		].join("\n");
		const result     = run(source);
		const documented = result.groups.filter(candidate => candidate.kind === "documented-data-members");
		const ordinary   = result.groups.filter(candidate => candidate.kind === "interface-members"      );
		const fields     = result.text.split("\n").filter(line => line.startsWith("\treadonly"));

		expect(documented.map(candidate => candidate.rows)).toEqual     ([3]                   ) ;
		expect(ordinary.map(candidate => candidate.rows)  ).toEqual     ([3]                   ) ;
		expect(documented[0]!.endLine                     ).toBeLessThan(ordinary[0]!.startLine) ;
		expect(documented[0]!.state                       ).toBe        ("PASS"                ) ;
		expect(ordinary[0]!.state                         ).toBe        ("PASS"                ) ;
		expect(fields).toEqual([
			"\treadonly axis      : string;",
			"\treadonly text      : string;",
			"\treadonly gapBefore : string;",
			"\treadonly a           : string  ;",
			"\treadonly bigger      : number  ;",
			"\treadonly largestName : boolean ;",
		]);
		expect(fields.map(line => displayWidth(line.slice(0, line.indexOf(":"))))).toEqual     ([23, 23, 23, 25, 25, 25]                                 ) ;
		expect(fields.map(line => displayWidth(line.slice(0, line.indexOf(";"))))).toEqual     ([31, 31, 31, 35, 35, 35]                                 ) ;
		expect(result.text.match(/\/\*\*[\s\S]*?\*\//gu)                         ).toEqual     (source.match(/\/\*\*[\s\S]*?\*\//gu)                     ) ;
		expect(result.text.split("\n").map(line => /^[ \t]*/u.exec(line)![0])    ).toEqual     (source.split("\n").map(line => /^[ \t]*/u.exec(line)![0])) ;
		expect(result.text.split("\n")                                           ).toHaveLength(source.split("\n").length                                ) ;
		expect(preservesTokensWithBreaks(source, result.text)                    ).toBe        (true                                                     ) ;

		const fixed = run(result.text);

		expect(fixed.text                                   ).toBe(result.text) ;
		expect(group(fixed, "documented-data-members").state).toBe("PASS"     ) ;
		expect(group(fixed, "interface-members").state      ).toBe("PASS"     ) ;
	}, 60_000);

	test("preserves the legacy identity of ordinary interface data members", () => {
		const result = run([
			"interface Slot {",
			"\treadonly axis: string;",
			"\treadonly text: string;",
			"\treadonly gapBefore: boolean;",
			"}",
			"",
		].join("\n"));

		expect(group(result, "interface-members").rows                                      ).toBe(3     ) ;
		expect(group(result, "interface-members").state                                     ).toBe("PASS") ;
		expect(result.groups.some(candidate => candidate.kind === "documented-data-members")).toBe(false ) ;
	}, 60_000);

	test.each([
		["methods", "interface Example {", ["run(): void;", "list(): string[];", "select(value: string): void;"]],
		["optional properties", "interface Example {", ["axis?: string;", "text?: string;", "gapBefore?: boolean;"]],
		["optional capabilities", "interface Example {", ["label?: string;", "readonly axis: string;", "readonly text: string;", "readonly gapBefore: boolean;"]],
		["function properties", "interface Example {", ["axis: () => string;", "text: string;", "gapBefore: boolean;", "source: string;"]],
		["constructor properties", "interface Example {", ["axis: new () => Example;", "text: string;", "gapBefore: boolean;", "source: string;"]],
		["callable unions", "interface Example {", ["axis: string | (() => string);", "text: string;", "gapBefore: boolean;", "source: string;"]],
		["nested callable types", "interface Example {", ["axis: ReadonlyArray<() => string>;", "text: string;", "gapBefore: boolean;", "source: string;"]],
		["mapped types", "interface Example {", ['axis: Readonly<{ [Key in "value"]: string }>;', "text: string;", "gapBefore: boolean;", "source: string;"]],
		["nested object types", "interface Example {", ["axis: Promise<{ value: string }>;", "text: string;", "gapBefore: boolean;", "source: string;"]],
		["mixed Port and data members", "interface Example {", ["run(): void;", "readonly axis: string;", "readonly text: string;", "readonly gapBefore: boolean;"]],
		["call signatures", "interface Example {", ["(): string;", "readonly axis: string;", "readonly text: string;", "readonly gapBefore: boolean;"]],
		["construct signatures", "interface Example {", ["new (): Example;", "readonly axis: string;", "readonly text: string;", "readonly gapBefore: boolean;"]],
		["index signatures", "interface Example {", ["[key: string]: unknown;", "readonly axis: string;", "readonly text: string;", "readonly gapBefore: boolean;"]],
		["missing property types", "interface Example {", ["axis;", "text;", "gapBefore;"]],
		["quoted property names", "interface Example {", ['"axis": string;', '"text": string;', '"gapBefore": boolean;']],
		["different readonly states", "interface Example {", ["readonly axis: string;", "text: string;", "readonly gapBefore: boolean;"]],
		["class members", "class Example {", ["readonly axis: string;", "readonly text: string;", "readonly gapBefore: boolean;"]],
		["type-literal members", "type Example = {", ["readonly axis: string;", "readonly text: string;", "readonly gapBefore: boolean;"]],
		["two data rows", "interface Example {", ["readonly axis: string;", "readonly gapBefore: boolean;"]],
		["multiline properties", "interface Example {", ["readonly axis:\n\tstring;", "readonly text: string;", "readonly gapBefore: boolean;"]],
	])("keeps documented %s outside DATA member alignment", (_name, header, members) => {
		const source = [
			header,
			...members.flatMap(member => ["\t/** Member documentation. */", ...member.split("\n").map(line => `\t${line}`)]),
			"}",
			"",
		].join("\n");
		const result = run(source);

		expect(result.groups.some(candidate => candidate.kind === "documented-data-members")).toBe(false ) ;
		expect(result.text                                                                  ).toBe(source) ;
		expect(preservesTokensWithBreaks(source, result.text)                               ).toBe(true  ) ;
	}, 60_000);

	test.each([
		["blank paragraphs", [""], ""],
		["ordinary block comments", ["\t/* Section boundary. */"], ""],
		["line comments", ["\t// Section boundary."], ""],
		["trailing notes", [], " // Field note."],
		["separated JSDoc blocks", ["\t/** Section documentation. */", ""], ""],
		["ordinary comments between JSDoc blocks", ["\t/** Section documentation. */", "\t/* Section boundary. */"], ""],
	])("keeps %s as boundaries between documented DATA members", (_name, separator, suffix) => {
		const source = [
			"interface Slot {",
			"\t/** Comparison axis. */",
			`\treadonly axis: string;${suffix}`,
			...separator,
			"\t/** Original cell text. */",
			`\treadonly text: string;${suffix}`,
			...separator,
			"\t/** Required padding before the cell. */",
			`\treadonly gapBefore: boolean;${suffix}`,
			"}",
			"",
		].join("\n");
		const result = run(source);

		expect(result.groups.some(candidate => candidate.kind === "documented-data-members")).toBe(false ) ;
		expect(result.text                                                                  ).toBe(source) ;
		expect(preservesTokensWithBreaks(source, result.text)                               ).toBe(true  ) ;
	}, 60_000);

	test("aligns the fields of a multiline singleton object array", () => {
		const result = run([
			"function refusal(language: string) {",
			"\tconst groups = [{",
			'\t\tkind: "mapping",',
			"\t\tstartLine: 1,",
			"\t\tendLine: 1,",
			"\t\trows: 0,",
			'\t\taxes: ["key-colon", "value"],',
			'\t\tstate: "REFUSE",',
			"\t\tedits: 0,",
			'\t\tcontext: language === "json" ? "object" : "block-map",',
			"\t\tdepth: 0",
			"\t}];",
			"\treturn groups;",
			"}",
			"",
		].join("\n"));
		const fields = result.text.split("\n").slice(2, 11);

		expect(group(result, "registration").rows                                                                       ).toBe   (9                ) ;
		expect(fields.map(line => displayWidth(line.slice(0, line.indexOf(":"))))                                       ).toEqual(Array(9).fill(18)) ;
		expect(fields.map(line => displayWidth(/^[^:]+:[ \t]*/u.exec(line)![0]))                                        ).toEqual(Array(9).fill(20)) ;
		expect(fields.filter(line => line.endsWith(",")).map(line => displayWidth(line.slice(0, line.lastIndexOf(","))))).toEqual(Array(8).fill(65)) ;
		expect(result.groups.some(candidate => candidate.kind === "object-rows")                                        ).toBe   (false            ) ;
		expect(preservesTokensWithBreaks(result.before, result.text)                                                    ).toBe   (true             ) ;
	}, 60_000);

	test("removes excess padding from existing header and case axes", () => {
		const source = [
			"function headers(a: boolean, bbbbbbb: boolean, ccc: boolean, x: string) {",
			"\tif (a         ) { one(); }",
			"\tif (bbbbbbb   ) { two(); }",
			"\tif (ccc       ) { three(); }",
			"",
			"\tif (a         ) return 1;",
			"\tif (bbbbbbb   ) return 2;",
			"\tif (ccc       ) return 3;",
			"",
			"\tswitch (x) {",
			"\t\tcase 'a'       : return 1;",
			"\t\tcase 'bbb'     : return 2;",
			"\t\tcase 'cc'      : return 3;",
			"\t}",
			"}",
			"",
		].join("\r\n");
		const result = run(source);

		expect(result.text).toBe([
			"function headers(a: boolean, bbbbbbb: boolean, ccc: boolean, x: string) {",
			"\tif (a      ) { one(); }",
			"\tif (bbbbbbb) { two(); }",
			"\tif (ccc    ) { three(); }",
			"",
			"\tif (a      ) return 1;",
			"\tif (bbbbbbb) return 2;",
			"\tif (ccc    ) return 3;",
			"",
			"\tswitch (x) {",
			"\t\tcase 'a'  : return 1;",
			"\t\tcase 'bbb': return 2;",
			"\t\tcase 'cc' : return 3;",
			"\t}",
			"}",
			"",
		].join("\r\n"));
		expect(result.groups.filter(candidate => candidate.kind.startsWith("if-headers-")).map(candidate => candidate.state)).toEqual(["PASS", "PASS"]) ;
		expect(group(result, "case-clause").state                                                                           ).toBe   ("PASS"          ) ;
		expect(preservesTokensWithBreaks(source, result.text)                                                               ).toBe   (true            ) ;

		expect(result.passes).toBeGreaterThan(0);
	}, 60_000);

	test("minimizes method parentheses without detaching empty parameter lists", () => {
		const source = [
			"interface Example {",
			"\tshort        (a: string      ): void;",
			"\tlongerName   (b: number      ): void;",
			"\tthird        (c: boolean     ): void;",
			"\tempty        ()               : void;",
			"}",
			"",
		].join("\n");
		const result = run(source);

		expect(result.text).toBe([
			"interface Example {",
			"\tshort     (a: string ): void;",
			"\tlongerName(b: number ): void;",
			"\tthird     (c: boolean): void;",
			"\tempty     ()          : void;",
			"}",
			"",
		].join("\n"));
		expect(group(result, "method-signature").state).toBe("PASS");
		expect(preservesTokensWithBreaks(source, result.text)).toBe(true);

		expect(result.passes).toBeGreaterThan(0);
	}, 60_000);

	test("preserves comments and unsupported optional or trailing-comma method boundaries", () => {
		const source = [
			"interface Example {",
			"\tfirst? (value: string): void;",
			"\tsecond?(value: string): void;",
			"\tthird? (value: string): void;",
			"\tone(value: string, ): void;",
			"\ttwo(value: number, ): void;",
			"\tthree(value: boolean, ): void;",
			"}",
			"function guards(a: boolean, b: boolean, c: boolean) {",
			"\tif (a /* keep */ ) { one(); }",
			"\tif (b /* keep */ ) { two(); }",
			"\tif (c /* keep */ ) { three(); }",
			"}",
			"",
		].join("\n");
		const result = run(source);

		expect(result.text                                                                                                     ).toBe(source) ;
		expect(result.groups.some(candidate => candidate.kind === "method-signature" || candidate.kind === "if-headers-braced")).toBe(false ) ;
		expect(preservesTokensWithBreaks(source, result.text)                                                                  ).toBe(true  ) ;
	}, 60_000);

	test("keeps rest parameters intact while minimizing method axes", () => {
		const source = [
			"interface Example {",
			"\tone     (...values: string[]   ): void;",
			"\ttwo     (...items: number[]    ): void;",
			"\tthree   (...flags: boolean[]   ): void;",
			"}",
			"",
		].join("\n");
		const result = run(source);

		expect(result.text).toBe([
			"interface Example {",
			"\tone  (...values: string[]): void;",
			"\ttwo  (...items: number[] ): void;",
			"\tthree(...flags: boolean[]): void;",
			"}",
			"",
		].join("\n"));
		expect(group(result, "method-signature").state).toBe("PASS");
		expect(preservesTokensWithBreaks(source, result.text)).toBe(true);
	}, 60_000);

	test("aligns extended object headers without inventing shorthand or multiline punctuation", () => {
		const result = run([
			"const formatters = [];",
			"const value = {",
			"\tstatus: 'error',",
			"\t상태:true,", // cjk-test-data
			"\tnoGroups:false,",
			"\tunsupported : [],",
			"\tdetail:",
			"\t\t`긴 상세 값`,", // cjk-test-data
			"\tfingerprint: sourceFingerprint,",
			"\tlayers: names,",
			"\tformatters,",
			"\tlanguages: names,",
			"\tmetadata",
			"};",
			"",
		].join("\n"));
		const object  = group(result, "object-properties");
		const lines   = result.text.split("\n");
		const headers = lines.slice(2, 13).filter(line => line.includes(":"));

		expect(object.rows                                                                 ).toBe        (10                                                                                          ) ;
		expect(result.groups.some(candidate => candidate.kind === "registration")          ).toBe        (false                                                                                       ) ;
		expect(axisNames(object)                                                           ).toEqual     (["property-colon", "property-colon2", "property-comma2", "property-value", "property-comma"]) ;
		expect(new Set(headers.map(line => displayWidth(line.slice(0, line.indexOf(":")))))).toHaveLength(1                                                                                           ) ;
		expect(result.text                                                                 ).toContain   ("\tdetail      :\n\t\t`긴 상세 값`,"                                                        ) ; // cjk-test-data
		expect(result.text                                          )    .toContain("\tformatters"         ) ;
		expect(result.text                                          ).not.toContain("formatters :"         ) ;
		expect(result.text                                          )    .toContain("\tlanguages   : names") ;
		expect(result.text                                          )    .toContain("\tmetadata"           ) ;
		expect(result.text                                          ).not.toContain("metadata,"            ) ;
		expect(preservesTokensWithBreaks(result.before, result.text))    .toBe     (true                   ) ;
	}, 60_000);

	test("keeps legacy ordinary-property minima inside one extended object region", () => {
		const result = run([
			"const shorthand = false;",
			"const value = {",
			"\talpha:1,",
			"\tbeta:22,",
			"\tgamma:333,",
			"\tshorthand,",
			"\tformatterExecuted:'a much wider terminal',",
			"\tformatMode:'standalone',",
			"\tmetadata",
			"};",
			"",
		].join("\n"));
		const object = group            (result, "object-properties") ;
		const lines  = result.text.split("\n"                       ) ;

		expect(result.groups.some(candidate => candidate.kind === "registration")).toBe(false);
		expect(axisNames(object)).toEqual([
			"property-colon",
			"property-value",
			"property-comma",
			"property-colon2",
			"property-comma2",
		]);
		expect(lines.slice(2, 5)).toEqual([
			"\talpha : 1   ,",
			"\tbeta  : 22  ,",
			"\tgamma : 333 ,",
		]);
		expect(displayWidth(lines[5]!.slice(0, lines[5]!.indexOf(","))))    .toBe     (displayWidth(lines[6]!.slice(0, lines[6]!.indexOf(",")))) ;
		expect(result.text                                             ).not.toContain("shorthand :"                                           ) ;
		expect(preservesTokensWithBreaks(result.before, result.text)   )    .toBe     (true                                                    ) ;
	}, 60_000);

	test("aligns homogeneous leading logical slots and keeps equality operators indivisible", () => {
		const result = run([
			"function changed(checked: any, file: any, language: any, ready: any) {",
			"\tif (",
			"\t\tchecked.file !== file",
			"\t || checked.language != language",
			"\t\t|| !ready",
			"\t) return true;",
			"\treturn false;",
			"}",
			"",
		].join("\n"));
		const logical = group(result, "logical-chains")     ;
		const lines   = result.text.split("\n").slice(2, 5) ;

		expect(logical.rows                                         )    .toBe     (3                                                                                                      ) ;
		expect(axisNames(logical)                                   )    .toEqual  (["logical-operator", "logical-not", "logical-operand", "comparison-operator1-1", "comparison-right1-1"]) ;
		expect(lines[0]                                             )    .toContain("!=="                                                                                                  ) ;
		expect(lines[1]                                             )    .toContain("!="                                                                                                   ) ;
		expect(lines[2]                                             )    .toContain("!ready"                                                                                               ) ;
		expect(lines[2]                                             ).not.toContain("! ready"                                                                                              ) ;
		expect(preservesTokensWithBreaks(result.before, result.text))    .toBe     (true                                                                                                   ) ;
	}, 60_000);

	test("measures five guard alternatives and realigns a shifted leading operator", () => {
		const source = [
			"function parse(args: string[]) {",
			"\tconst [flag, file, format] = args;",
			"\tif (",
			"\t\t    (args.length !== 2 && args.length !== 3)",
			"\t\t||  flag !== '--file'",
			"\t\t|| !file",
			"\t\t||  file.startsWith('--')",
			"\t\t||  (args.length === 3 && format !== '--json')",
			"\t) throw Error();",
			"}",
			"",
		].join("\n");
		const aligned = run  (source                   ) ;
		const guard   = group(aligned, "logical-chains") ;

		expect(guard.rows      ).toBe   (5                                                     ) ;
		expect(guard.state     ).toBe   ("PASS"                                                ) ;
		expect(axisNames(guard)).toEqual(["logical-operator", "logical-not", "logical-operand"]) ;
		expect(aligned.text    ).toBe   (source                                                ) ;

		const shifted   = source.replace("|| !file", " || !file") ;
		const corrected = run           (shifted                ) ;

		const before = corrected.beforeGroups.find(candidate => candidate.kind === "logical-chains");
		expect(before?.state).toBe("FIXABLE");

		expect(corrected.text                                   ).not.toBe(shifted) ;
		expect(preservesTokensWithBreaks(source, corrected.text))    .toBe(true   ) ;
		expect(group(corrected, "logical-chains").state         )    .toBe("PASS" ) ;
	}, 60_000);

	test("counts an ungrouped conjunction, a call and an explicit subexpression as three guard rows", () => {
		const source = [
			"if (",
			"\t   a !== b && c === d",
			"\t|| accepts(e || f, '||')",
			"\t|| (g || h)",
			") issue();",
			"",
		].join("\n");
		const result = run  (source                  ) ;
		const guard  = group(result, "logical-chains") ;

		expect(guard.rows      ).toBe   (3                                                     ) ;
		expect(axisNames(guard)).toEqual(["logical-operator", "logical-not", "logical-operand"]) ;
		expect(result.text     ).toBe   (source                                                ) ;
	}, 60_000);

	test("aligns leading && chains whose first operand stays on a return or declaration line", () => {
		const result = run([
			"function enabled(first: boolean, second: boolean, third: boolean) {",
			"\tconst local = first",
			"\t\t&& second",
			"\t && !third;",
			"\treturn first",
			"\t\t&& !second",
			"\t && third;",
			"}",
			"function literal(name: string) {",
			"\treturn name === 'a'",
			"\t\t|| name === 'bb'",
			"\t || name === 'ccc';",
			"}",
			"",
		].join("\n"));
		const logical = result.groups.filter(candidate => candidate.kind === "logical-chains") ;
		const lines   = result.text  .split ("\n"                                            ) ;

		expect(logical                                                                                      )    .toHaveLength   (3              ) ;
		expect(logical.every(candidate => candidate.axes.some(axis => axis.startsWith("logical-operator="))))    .toBe           (true           ) ;
		expect(result.text                                                                                  )    .toContain      ("&& !third"    ) ;
		expect(result.text                                                                                  )    .toContain      ("&& !second"   ) ;
		expect(result.text                                                                                  ).not.toContain      ("! third"      ) ;
		expect(result.text                                                                                  ).not.toContain      ("! second"     ) ;
		expect(result.text                                                                                  )    .toContain      ("return   name") ;
		expect(result.text                                                                                  ).not.toContain      ("returnname"   ) ;
		expect([lines[2], lines[3], lines[5], lines[6]].every(line => line?.startsWith("\t"))               )    .toBe           (true           ) ;
	}, 60_000);

	test("keeps first-row and continuation unary-not slots in one logical axis order", () => {
		const result = run([
			"function enabled(first: boolean, second: boolean, third: boolean) {",
			"\treturn !first",
			"\t\t&& second",
			"\t && !third;",
			"}",
			"function guarded(first: boolean, second: boolean, third: boolean) {",
			"\tif (",
			"\t\t!first",
			"\t\t&& second",
			"\t && !third",
			"\t) return true;",
			"\treturn false;",
			"}",
			"",
		].join("\r\n"));
		const logical = result.groups.filter(candidate => candidate.kind === "logical-chains") ;
		const lines   = result.text  .split ("\r\n"                                          ) ;

		expect(logical                                              )    .toHaveLength(2                                                          ) ;
		expect(logical.map(axisNames)                               )    .toEqual  ([
			["logical-operator", "logical-not", "logical-operand"],
			["logical-operator", "logical-not", "logical-operand"],
		]) ;
		expect(result.text                                                                             )    .toContain("return   !first"                                          ) ;
		expect(result.text                                                                             )    .toContain("&& !third"                                                ) ;
		expect(result.text                                                                             ).not.toContain("! first"                                                  ) ;
		expect(result.text                                                                             ).not.toContain("! third"                                                  ) ;
		expect([lines[2], lines[3], lines[7], lines[8], lines[9]].every(line => line?.startsWith("\t")))    .toBe     (true                                                       ) ;
		expect(result.text.replaceAll("\r\n", "")                                                      ).not.toContain("\n"                                                       ) ;
		expect(preservesTokensWithBreaks(result.before, result.text)                                   )    .toBe     (true                                                       ) ;
	}, 60_000);

	test("keeps mixed, grouped and double-negated logical expressions opaque", () => {
		const source = [
			"function mixed(a: any, b: any, c: any) {",
			"\tif (",
			"\t\ta",
			"\t\t|| b",
			"\t\t&& c",
			"\t\t&& a",
			"\t\t|| c",
			"\t) return;",
			"\tif (",
			"\t\ta",
			"\t\t|| (b || c)",
			"\t\t|| !!c",
			"\t) return;",
			"}",
			"",
		].join("\n");
		const result = run(source);

		expect(result.text).toBe(source);
		expect(result.groups.some(candidate => candidate.kind === "logical-chains")).toBe(false);
	}, 60_000);

	test("requires three ordinary rows and does not read operators from strings or comments", () => {
		const source = [
			"const detail = {",
			"\tshort: '||',",
			"\tshorthand,",
			"};",
			"function two(a: any, b: any) {",
			"\tif (",
			"\t\ta === '||'",
			"\t\t|| b === '&&'",
			"\t) return;",
			"\tif (",
			"\t\ta",
			"\t\t|| !!b",
			"\t\t|| a",
			"\t) return;",
			"}",
			"",
		].join("\n");
		const result = run(source);

		expect(result.text                                                            ).toBe(source) ;
		expect(result.groups.some(candidate => candidate.kind === "object-properties")).toBe(false ) ;
		expect(result.groups.some(candidate => candidate.kind === "logical-chains")   ).toBe(false ) ;
	}, 60_000);

	test("aligns braced and immediate-return if-header families separately", () => {
		const result = run([
			"function check(a: any, longer: any, c: any) {",
			"\tif (a) {",
			"\t\twork();",
			"\t}",
			"\tif (longer) {",
			"\t\tother();",
			"\t}",
			"\tif (c) {",
			"\t\tlast();",
			"\t}",
			"\tif (a) return false;",
			"\tif (longer) return false;",
			"\tif (c) return false;",
			"\treturn true;",
			"}",
			"",
		].join("\n"));
		const braced   = group(result, "if-headers-braced") ;
		const returned = group(result, "if-headers-return") ;

		expect(axisNames(braced)                                                  ).toEqual(["if-close-paren", "if-open-brace"]) ;
		expect(axisNames(returned)                                                ).toEqual(["if-close-paren", "if-return"]    ) ;
		expect(result.groups.some(candidate => candidate.kind === "return-guards")).toBe   (false                              ) ;
	}, 60_000);

	test("lets a two-row guard prefix inherit a mixed braced-header family", () => {
		const result = run([
			"function parse(argument: string, allow: boolean) {",
			"\twhile (true) {",
			"\t\tif (argument === '--json') { useJson(); continue; }",
			"\t\tif (argument === '--dry-run' && allow) { useDryRun(); continue; }",
			"\t\tif (argument === '--authoring' && allow) {",
			"\t\t\tuseAuthoring();",
			"\t\t}",
			"\t\tif (argument === '--expect-axis' && allow) {",
			"\t\t\tuseAxis();",
			"\t\t}",
			"\t\tif (argument === '--file' || argument === '--language') {",
			"\t\t\tuseFile();",
			"\t\t}",
			"\t}",
			"}",
			"function scan(value: string) {",
			"\twhile (true) {",
			"\t\tif (value === 'a') { first(); continue; }",
			"\t\tif (value === 'bb') { second(); continue; }",
			"\t\tif (value === 'ccc') { third(); continue; }",
			"\t}",
			"}",
			"",
		].join("\n"));
		const braced = group(result, "if-headers-braced");
		const guards = group(result, "guard-statements");
		const braces = result.text.split("\n").slice(2, 13).filter(line => line.trimStart().startsWith("if (")).map(line => displayWidth(line.slice(0, line.indexOf("{"))));

		expect(braced.rows                                          ).toBe        (5                                                      ) ;
		expect(axisNames(braced)                                    ).toEqual     (["if-close-paren", "if-open-brace"]                    ) ;
		expect(new Set(braces)                                      ).toHaveLength(1                                                      ) ;
		expect(guards.rows                                          ).toBe        (3                                                      ) ;
		expect(axisNames(guards)                                    ).toEqual     (["guard-close-paren", "guard-semi1", "guard-continue"] ) ;
		expect(preservesTokensWithBreaks(result.before, result.text)).toBe        (true                                                   ) ;
	}, 60_000);

	test("blank lines and interstitial comments split if-header families", () => {
		const source = [
			"function split(a: any, longer: any, c: any, d: any) {",
			"\tif (a) {",
			"\t\tfirst();",
			"\t}",
			"\tif (longer) {",
			"\t\tsecond();",
			"\t}",
			"",
			"\tif (c) {",
			"\t\tthird();",
			"\t}",
			"\t// separate family",
			"\tif (d) {",
			"\t\tfourth();",
			"\t}",
			"}",
			"",
		].join("\n");
		const result = run(source);

		expect(result.text).toBe(source);
		expect(result.groups.some(candidate => candidate.kind === "if-headers-braced")).toBe(false);
	}, 60_000);

	test("aligns existing vertical-call commas and preserves an absent last comma with CRLF", () => {
		const result = run([
			"consumeString(",
			"\tsource,",
			"\tmasked,",
			"\tindex,",
			"\tindex + openToken.length,",
			"\tspec0.close,",
			"\tspec0.escape",
			");",
			"",
		].join("\r\n"));
		const call  = group(result, "vertical-call-arguments") ;
		const lines = result.text.split("\r\n").slice(1, 7)    ;

		expect(axisNames(call)                                           )    .toEqual     (["vertical-call-comma"]) ;
		expect(new Set(lines.slice(0, -1).map(line => line.indexOf(","))))    .toHaveLength(1                      ) ;
		expect(lines.at(-1)                                              ).not.toContain   (","                    ) ;
		expect(result.text                                               )    .toContain   ("\r\n"                 ) ;
		expect(result.text.replaceAll("\r\n", "")                        ).not.toContain   ("\n"                   ) ;
	}, 60_000);

	test("aligns recursive comparison and conditional axes in a two-row declaration table", () => {
		const result = run([
			"const folder=join(root, host === 'codex' ? '.codex' : '.claude');",
			"const path=join(folder, host === 'codex' ? 'hooks.json' : 'settings.json');",
			"",
		].join("\n"));
		const declarations = group(result, "declaration-call-expressions");

		expect(declarations.rows).toBe(2);
		expect(axisNames(declarations)).toEqual([
			"equals",
			"call-open-paren",
			"call-comma1",
			"call-arg2",
			"comparison-operator2-1",
			"comparison-right2-1",
			"conditional-question2-1",
			"conditional-true2-1",
			"conditional-colon2-1",
			"conditional-false2-1",
			"call-close-paren",
			"semicolon",
		]);
		expect(result.passes).toBeGreaterThan(0);
		expect(preservesTokensWithBreaks(result.before, result.text)).toBe(true);
	}, 60_000);

	test("inherits a two-row call-expression subgroup inside a heterogeneous declaration table", () => {
		const result = run([
			"function install(args: readonly string[]) {",
			"\tconst root=rootOf(args.slice(2));",
			"\tconst host=args[1];",
			"\tconst folder=join(root,host === 'codex' ? '.codex' : '.claude');",
			"\tconst path=join(folder,host === 'codex' ? 'hooks.json' : 'settings.json');",
			"\tconst document=existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};",
			"\tconst quote=(value: string) => value;",
			"\tconst entry=process.argv[1]!;",
			"\tconst prefix=`${entry}`;",
			"\treturn { root, host, folder, path, document, quote, entry, prefix };",
			"}",
			"",
		].join("\n"));
		const outer = group(result, "declaration-equals")           ;
		const inner = group(result, "declaration-call-expressions") ;
		const lines = result.text.split("\n").slice(3, 5)           ;

		expect(outer.rows      ).toBe   (8                              ) ;
		expect(axisNames(outer)).toEqual(["equals", "semicolon"]        ) ;
		expect(inner.rows      ).toBe   (2                              ) ;
		expect(axisNames(inner)).toEqual([
			"call-open-paren",
			"call-comma1",
			"call-arg2",
			"comparison-operator2-1",
			"comparison-right2-1",
			"conditional-question2-1",
			"conditional-true2-1",
			"conditional-colon2-1",
			"conditional-false2-1",
			"call-close-paren",
		]);
		expect(lines.map(line => displayWidth(line.slice(0, line.indexOf("==="))))).toEqual([40, 40]) ;
		expect(lines.map(line => displayWidth(line.slice(0, line.indexOf("?"))))  ).toEqual([52, 52]) ;
		expect(preservesTokensWithBreaks(result.before, result.text)              ).toBe   (true    ) ;
	}, 60_000);

	test("does not admit a non-declaration pair into declaration call-expression subgroups", () => {
		const source = [
			"function invoke(root: string, folder: string, host: string) {",
			"\tjoin(root, host === 'codex' ? '.codex' : '.claude');",
			"\tjoin(folder, host === 'codex' ? 'hooks.json' : 'settings.json');",
			"}",
			"",
		].join("\n");
		const result = run(source);

		expect(result.groups.some(candidate => candidate.kind === "declaration-call-expressions")).toBe(false);
		expect(result.text).toBe(source);
	}, 60_000);
});

describe("physical-line alignment conflicts", () => {
	test("refuses cyclic axis dependencies and overlapping whitespace ownership", async () => {
		const workspace = mkdtempSync(join(ROOT, "test", "boxbox-b-solver-")) ;
		const target    = join       (workspace, "sample.ts"                ) ;
		workspaces.push(workspace);
		writeFileSync(target, "a   b\nc   d\n");
		const loaded = await loadSourceFile(ROOT, relative(ROOT, target));
		const node   = loaded.source;
		const row    = (boundaries: DetectedRow["boundaries"]): DetectedRow => ({ node, boundaries });
		const cycle = alignRows(loaded.source, [
			row([{ axis: "a", from: 1, at: 4 }, { axis: "b", from: 5, at: 5, insert: true }]),
			row([{ axis: "b", from: 7, at: 10 }, { axis: "a", from: 11, at: 11, insert: true }]),
		]);
		const overlap = alignRows(loaded.source, [
			row([{ axis: "a", from: 1, at: 4 }, { axis: "b", from: 1, at: 4 }]),
			row([{ axis: "a", from: 7, at: 10 }, { axis: "b", from: 7, at: 10 }]),
		]);

		expect(cycle.conflict              ).toContain("cycle"         ) ;
		expect(cycle.edits                 ).toEqual  ([]              ) ;
		expect(overlap.conflict            ).toContain("overlap"       ) ;
		expect(overlap.edits               ).toEqual  ([]              ) ;
		expect(readFileSync(target, "utf8")).toBe     ("a   b\nc   d\n") ;
	}, 60_000);
});

describe("object binding declarations", () => {
	test("shares braces, equals and semicolon without padding an adjacent calculation", () => {
		const result = run([
			"const { projection, currentKey, visibleTurnId, agentOverview } = rows;",
			"const {blocks, terminalTurns} = projection;",
			"const anchors = useMemo(compute, deps);",
		].join("\n"));
		const [first, second, third] = result.text.split("\n");
		for (const mark of ["{", "}", "=", ";"]) expect(first!.indexOf(mark)).toBe(second!.indexOf(mark));
		expect(second                                           ).toContain("{ blocks, terminalTurns "               ) ;
		expect(third                                            ).toBe     ("const anchors = useMemo(compute, deps);") ;
		expect(group(result, "object-binding-declarations").rows).toBe     (2                                        ) ;
	});

	test("keeps the rest token at the left edge and aligns only existing commas", () => {
		const result = run("const {\r\n\tactive,\r\n\tsendEventStart,\r\n\t...rows\r\n} = props;\r\n");
		expect(result.text).toBe("const {\r\n\tactive         ,\r\n\tsendEventStart ,\r\n\t...rows\r\n} = props;\r\n");
		expect(group(result, "vertical-object-bindings").rows).toBe(3);
	});

	test("suggests splitting a long pattern without padding its shorter neighbors", () => {
		const source = [
			"const { activeBlocks, rowMemory, active, pendingPrompt, switching, sendEventStart, ...rows } = props;",
			"const { name } = rows;",
		].join("\n");
		const result = run(source);
		expect(result.text).toBe(source);
		expect(group(result, "object-binding-compressed")).toMatchObject({ state: "SUGGEST", edits: 0, startLine: 1 });
	});

	test("keeps blank lines, comments, arrays and nested patterns outside simple binding rows", () => {
		const source = [
			"const { a } = x;",
			"",
			"const { longer } = y;",
			"const { /* keep */ value } = z;",
			"const { a: { b } } = child;",
			"const [p, q] = pair;",
			"const result = read();",
		].join("\n");
		expect(run(source).text).toBe(source);
	});

	test("suggests a shared left edge without rewriting indentation", () => {
		const source = "const {\n  first,\n    longerName,\n  ...rest\n} = props;";
		const result = run(source);
		expect(result.text).toBe(source);
		expect(group(result, "object-binding-indentation")).toMatchObject({ state: "SUGGEST", edits: 0 });
	});

	test("leaves a vertical pair unchanged", () => {
		const source = "const {\n  first,\n  longerName,\n} = props;";
		expect(run(source).text).toBe(source);
	});
});

test("a long logical comparison keeps each operator close to its own operands", () => {
	const source = [
		"function valid(item: any) {",
		"\treturn item.ok                      === true",
		"\t\t&& item.ready !== false",
		"\t\t&& item.asserts.before?.has?.includes(requiredFinding) === true;",
		"}",
		"",
	].join("\n");
	const result = run(source);
	expect(result.text                                   ).toContain("return   item.ok === true"          ) ;
	expect(result.text                                   ).toContain("item.ready !== false"               ) ;
	expect(result.text                                   ).toContain("includes(requiredFinding) === true;") ;
	expect(group(result, "logical-chains").state         ).toBe     ("PASS"                               ) ;
	expect(preservesTokensWithBreaks(source, result.text)).toBe     (true                                 ) ;
}, 60_000);

describe("logical predicate columns", () => {
	test("shares both parentheses across negated field checks", () => {
		const result = run([
			"if (",
			"     !isText(value.traceId)",
			"  || !isFiniteNumber(value.elapsedMs)",
			"  || !isSource(value.source)",
			") reject();",
		].join("\n"));
		expect(result.text                          ).toContain("!isText        (value.traceId  )") ;
		expect(result.text                          ).toContain("!isSource      (value.source   )") ;
		expect(group(result, "logical-chains").state).toBe     ("PASS"                            ) ;
	});

	test("keeps mixed call shapes and commented arguments outside predicate columns", () => {
		for (const argument of ["value.a, 1", "/* keep */ value.a", "value.a,", "other()"]) {
			const source = [
				"if (",
				"     !ok(" + argument + ")",
				"  || !isFiniteNumber(value.elapsedMs)",
				"  || !isSource(value.source)",
				") reject();",
			].join("\n");
			expect(run(source).text).toBe(source);
		}
	});
});

describe("state tuple declarations", () => {
	test("aligns a direct and qualified state pair while leaving the initializer and terminator alone", () => {
		const result = run([
			"const [ readingEarlier, setReadingEarlier ]=useState(false);",
			"const [newContent,setNewContentVisible] = React.useState<boolean>(() => initial( 1, 2 ));",
		].join("\r\n"));
		expect(result.text).toBe([
			"const [readingEarlier , setReadingEarlier   ] = useState(false);",
			"const [newContent     , setNewContentVisible] = React.useState<boolean>(() => initial( 1, 2 ));",
		].join("\r\n"));
		expect(group(result, "state-tuple-declarations").rows).toBe(2);
	});

	test("excludes comments, unsupported bindings and calls, and never crosses blank lines", () => {
		const barriers = [
			"",
			"const [third, /* keep */ setThird] = useState(3);",
			"const [fourth, setFourth] = useState(4); // keep",
			"const [, setFifth] = useState(5);",
			"const [sixth, ...rest] = useState(6);",
			"const [seventh = 7, setSeventh] = useState(7);",
			"const [[eighth], setEighth] = useState([8]);",
			"const [ninth, setNinth]: Pair = useState(9);",
			"const [ten, setTen] = useState(10), extra = 1;",
			"const [a, setA,] = useState(11);",
			"const [b, setB] = useOther(12);",
			"const [c, setC] = Other.useState(13);",
			"let [d, setD] = useState(14);",
			"const [e, setE] = React?.useState(15);",
			"const [f, setF] = useState(/* keep */ 16);",
		];
		const rows = barriers.flatMap((barrier, index) => [
			`const [before${index}, setBefore${index}] = useState(1);`,
			barrier,
			`const [after${index}, setAfter${index}] = useState(2);`,
			"",
		]).join("\n");
		const result = run(rows);
		expect(result.text).toBe(rows);
		expect(result.groups.some(item => item.kind === "state-tuple-declarations")).toBe(false);
	});
});

test.each([19, 20])("declarations keep equals but compact semicolons at a width difference of %i", width => {
	const value = "x".repeat(width + 1);
	const result = run([
		"const a = x                           ;",
		"const longer = " + value + ";",
		"",
	].join("\n"));
	const shortGap = width < 20 ? " ".repeat(width + 1) : "" ;
	const longGap  = width < 20 ? " " : ""                   ;
	expect(result.text).toBe("const a      = x" + shortGap + ";\nconst longer = " + value + longGap + ";\n");
	expect(axisNames(group(result, "declaration-equals"))).toEqual(["equals", width < 20 ? "semicolon" : "compact-semicolon"]);
});

test("one conditional argument is not a nested call subgroup", () => {
	const result = run("const a = x;\nconst b = lookup(flag ? longPropertyName : other);\n");
	expect(axisNames(group(result, "declaration-equals"))).toEqual(["equals", "compact-semicolon"]);
	expect(result.text).toContain("const a = x;");
});
