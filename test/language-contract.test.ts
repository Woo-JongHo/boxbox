import      { expect, test   } from "bun:test"                       ;
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import      { tmpdir         } from "node:os"                        ;
import      { join, resolve  } from "node:path"                      ;
import type { PublicLanguage } from "@/engine/contracts/language.ts" ;
import      { adapters       } from "@/engine/pipeline/languages.ts" ;

interface Fixture {
	readonly extension : string  ;
	readonly source    : string  ;
	readonly aligned   : string  ;
	readonly invalid   : string  ;
	readonly key       : string  ;
	readonly kind      : string  ;
	readonly startLine : number  ;
	readonly approved  : boolean ;
}

const fixtures = {
	typescript : { extension: "ts", source: "const a=1;\nconst longer=22;\nconst mid=333;\n", aligned: "const a      =1   ;\nconst longer =22  ;\nconst mid    =333 ;\n", invalid: "const = ;\n", key: "v1|typescript|SourceFile|declaration-values|equals>semicolon", kind: "declaration-values", startLine: 1, approved: true }           ,
	python     : { extension: "py", source: "a=1\nlonger=22\nmid=333\n", aligned: "a      = 1\nlonger = 22\nmid    = 333\n", invalid: "def broken(:\n", key: "v1|python|-|table|name>equal>value", kind: "table", startLine: 1, approved: true }                                                                                            ,
	json       : { extension: "json", source: '{\n  "a": 1,\n  "longer": 22,\n  "mid": 333\n}\n', aligned: '{\n  "a"     : 1,\n  "longer": 22,\n  "mid"   : 333\n}\n', invalid: '{"a": 1,}\n', key: "v1|json|object|mapping|key-colon>value", kind: "mapping", startLine: 2, approved: false }                                              ,
	yaml       : { extension: "yaml", source: "a: 1\nlonger: 22\nmid: 333\n", aligned: "a     : 1\nlonger: 22\nmid   : 333\n", invalid: "a: one\na: two\n", key: "v1|yaml|block-map|mapping|key-colon>value", kind: "mapping", startLine: 1, approved: false }                                                                              ,
	css        : { extension: "css", source: ".a {\n  color: red;\n  background: blue;\n  display: block;\n}\n", aligned: ".a {\n  color      : red;\n  background : blue;\n  display    : block;\n}\n", invalid: ".a { color: red;\n", key: "v1|css|rule|css-declaration|colon", kind: "css-declaration", startLine: 2, approved: false }  ,
	java       : { extension: "java", source: "class A {\n  int a=1;\n  int longer=22;\n  int mid=333;\n}\n", aligned: "class A {\n  int a      =1;\n  int longer =22;\n  int mid    =333;\n}\n", invalid: "class A { int a = ; }", key: "v1|java|field|java-declaration|equals", kind: "java-declaration", startLine: 2, approved: false } ,
} satisfies Record<PublicLanguage, Fixture>;

function fixtureFor(language: string, available: Readonly<Record<string, Fixture>> = fixtures): Fixture {
	const fixture = Object.hasOwn(available, language) ? available[language] : undefined;
	if (!fixture) throw new Error(`Missing public language contract fixture: ${language}`);
	return fixture;
}

const cli = resolve(import.meta.dir, "../product/packages/cli/cli.ts");

function invoke(root: string, file: string, mode: "check" | "align" | "format") {
	const args   = [mode, ...(mode === "check" ? ["--source"] : ["--dry-run"]), "--file", file, "--json"];
	const script = `import { runCli } from ${JSON.stringify(cli)}; process.exitCode = await runCli(${JSON.stringify(args)}, process.cwd());`;
	const result = Bun.spawnSync([process.execPath, "-e", script], { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
	expect(result.stderr.toString()).toBe("");
	return { status: result.exitCode, report: JSON.parse(result.stdout.toString()) };
}

function workspace(fixture: Fixture, source: string, operation: (root: string, file: string) => void) {
	const root = mkdtempSync(join(tmpdir(), "boxbox-language-contract-"));
	const file = `sample.${fixture.extension}`;
	writeFileSync(join(root, file), source);
	try {
		operation(root, file);
		expect(readFileSync(join(root, file), "utf8")).toBe(source);
		expect(readdirSync(root)).toEqual([file]);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}

test("every registered language has a public contract fixture and missing fixtures fail", () => {
	expect(Object.keys(fixtures).sort()).toEqual(Object.keys(adapters).sort());
	for (const language of Object.keys(adapters)) expect(fixtureFor(language)).toBeDefined();
	const missing = { ...fixtures } as Partial<Record<PublicLanguage, Fixture>>;
	delete missing.python;
	expect(() => fixtureFor("python", missing as Record<string, Fixture>)).toThrow("Missing public language contract fixture: python");
});

// Positive document writes and synthetic approvals are exercised by structured-pipeline and css-cli.
for (const language of Object.keys(adapters)) {
	const fixture = fixtureFor(language);
	test(`${language} source Check and default approval previews preserve the misaligned input`, () => {
		workspace(fixture, fixture.source, (root, file) => {
			const checked = invoke(root, file, "check");
			expect(checked.status                ).toBe         (1                                                                                                                                                                                                                                  ) ;
			expect(checked.report                ).toMatchObject({ schemaVersion: 1, tool: "boxbox", basis: "source", syntax: { status: "valid" }, coverage: "groups-detected" }                                                                                                                    ) ;
			expect(checked.report.results[0]     ).toMatchObject({ language, file, summary: { groups: 1, misaligned: 1, refused: 0, suggested: 0 }, groups: [{ kind: fixture.kind, startLine: fixture.startLine, endLine: fixture.startLine + 2, rows: 3, state: "FIXABLE" }] }                     ) ;
			expect(checked.report.formatReadiness).toMatchObject({ approvalEligible: fixture.approved, approvalFacts: [{ key: fixture.key, status: fixture.approved ? "approved" : "unknown", locations: [{ kind: fixture.kind, startLine: fixture.startLine, endLine: fixture.startLine + 2 }] }] }) ;
			for (const mode of ["align", "format"] as const) {
				const preview = invoke(root, file, mode);
				expect(preview.status).toBe(fixture.approved ? 0 : 2);
				if (fixture.approved) {
					expect(preview.report).toMatchObject({ command: mode, ok: true, dryRun: true, written: false, boxboxChanged: true, canonicalChanged: true, fixedPoint: true, formatterExecuted: false, safety: { atomic: true, approvalChecked: true, parserChecked: true } });
					expect(preview.report.approvals).toHaveLength(1);
					if (mode === "align") expect(preview.report.alignmentEdits.map((edit: { after: string }) => edit.after).join("\n") + "\n").toBe(fixture.aligned);
				} else {
					expect(preview.report).toMatchObject({ command: mode, ok: false, error: { code: `${mode.toUpperCase()}_NOT_ELIGIBLE`, recovery: { issues: [{ key: fixture.key, category: "approval", startLine: fixture.startLine, endLine: fixture.startLine + 2 }] } } });
					expect(preview.report.error.message).toContain("no matching convention");
					if (mode === "align") expect(preview.report.error.skippedGroups).toMatchObject([{ key: fixture.key, reasons: ["no matching convention"] }]);
				}
				expect(readFileSync(join(root, file), "utf8")).toBe(fixture.source);
			}
		});
	});

	test(`${language} aligned Check and previews preserve the fixed point and approval policy`, () => {
		workspace(fixture, fixture.aligned, (root, file) => {
			const checked = invoke(root, file, "check");
			expect(checked.status).toBe(0);
			expect(checked.report.results[0]).toMatchObject({ summary: { groups: 1, misaligned: 0 }, groups: [{ state: "PASS" }] });
			for (const mode of ["align", "format"] as const) {
				const preview = invoke(root, file, mode);
				expect(preview.status).toBe(fixture.approved ? 0 : 2);
				if (fixture.approved) expect(preview.report).toMatchObject({ ok: true, boxboxChanged: false, canonicalChanged: false, fixedPoint: true, written: false });
				else expect(preview.report.error.code).toBe(`${mode.toUpperCase()}_NOT_ELIGIBLE`);
			}
		});
	});

	test(`${language} invalid source is refused by all three commands without writes`, () => {
		workspace(fixture, fixture.invalid, (root, file) => {
			for (const mode of ["check", "align", "format"] as const) {
				const result = invoke(root, file, mode);
				expect(result.status).toBe(2);
				if (mode === "check") expect(result.report.syntax.status).toBe("invalid");
				else expect(result.report).toMatchObject({ ok: false, error: { code: `${mode.toUpperCase()}_NOT_ELIGIBLE` } });
				expect(readFileSync(join(root, file), "utf8")).toBe(fixture.invalid);
			}
		});
	});
}

test("Python pairs stay suggestions and neither preview can write them", () => {
	const source = "a=1\nlonger=22\n";
	workspace(fixtures.python, source, (root, file) => {
		const checked = invoke(root, file, "check");
		expect(checked.status).toBe(0);
		expect(checked.report.results[0]).toMatchObject({ summary: { groups: 1, misaligned: 0, suggested: 1 }, groups: [{ state: "SUGGEST", startLine: 1, endLine: 2, rows: 2 }] });
		for (const mode of ["align", "format"] as const) {
			const preview = invoke(root, file, mode);
			expect(preview.status                        ).toBe         (2                                                                   ) ;
			expect(preview.report                        ).toMatchObject({ ok: false, error: { code: `${mode.toUpperCase()}_NOT_ELIGIBLE` } }) ;
			expect(readFileSync(join(root, file), "utf8")).toBe         (source                                                              ) ;
		}
	});
});
