import      { afterEach, expect, test } from "bun:test"                                  ;
import      { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs" ;
import      { join, resolve            } from "node:path"                                ;

import      { APPROVAL_VERSIONS        } from "@/common/18_approval-gate.ts"              ;
import      { contentHashOf, sectionHash } from "@/common/17_examples.ts"                 ;
import      { lookupKeyOf              } from "@/common/02_signature.ts"                  ;

const repository           = resolve(import.meta.dir, "..")                  ;
const cli                  = resolve(repository, "product/engine/00_cli.ts") ;
const workspaces: string[] = []                                              ;

afterEach(() => {
	for (const workspace of workspaces.splice(0)) rmSync(workspace, { recursive: true, force: true });
});

function workspace(): string {
	const path = mkdtempSync(join(import.meta.dir, "css-cli-"));
	workspaces.push(path);
	return path;
}

function invoke(root: string, args: readonly string[]) {
	const source = `import { runCli } from ${JSON.stringify(cli)}; process.exitCode = await runCli(JSON.parse(process.env.BOXBOX_TEST_ARGS!), process.cwd());`;
	const result = Bun.spawnSync([process.execPath, "-e", source], {
		cwd    : root                                                       ,
		env    : { ...process.env, BOXBOX_TEST_ARGS: JSON.stringify(args) } ,
		stdout : "pipe"                                                     ,
		stderr : "pipe"                                                     ,
	});
	return { status: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
}

function enableCss(root: string): void {
	mkdirSync(join(root, ".boxbox"), { recursive: true });
	writeFileSync(join(root, ".boxbox/config.json"), `${JSON.stringify({ schemaVersion: 2, languages: ["css"] }, null, 2)}\n`);
}

function approveCss(root: string): void {
	enableCss(root);
	const directory     = join(root, ".boxbox"       )                                            ;
	const docs          = join(directory, "docs"      )                                           ;
	const document      = "# Test rules\n\n## CSS declarations\nIsolated CLI fixture approval.\n" ;
	const before        = ".a {\n  a: 1;\n  longer: 2;\n  mid: 3;\n}"                             ;
	const after         = ".a {\n  a      : 1;\n  longer : 2;\n  mid    : 3;\n}"                  ;
	const counterBefore = ".a { custom: value; }"                                                 ;
	const counterAfter  = ".a { custom   : value; }"                                              ;
	const key           = lookupKeyOf("css", "rule", "css-declaration", ["colon"])                ;
	const example = (id: string, input: string, output: string, verdict: "after-better" | "bad") => ({
		schemaVersion: 1, id, status: "approved", versions: APPROVAL_VERSIONS, language: "css", regime: "table", patterns: ["DEFINE"], rules: ["test-css-declarations"],
		before: input, after: output, contentHash: contentHashOf(input, output), verdict, asserts: { after: {} }, source: { kind: "synthetic", license: "test" }, approvedBy: "test-fixture", date: "2026-12-02",
	});
	const convention = {
		schemaVersion: 1, id: "test-css-declarations", key, pattern: "DEFINE", status: "approved", scope: "**", examples: ["test-css-positive", "test-css-counter"],
		versions: APPROVAL_VERSIONS, approvedBy: "test-fixture", date: "2026-12-02",
	};
	const decision = {
		schemaVersion: 1, id: "test-css-declarations", kind: "rule", layer: "convention", ref: ".boxbox/docs/rules.md#CSS declarations", docHash: sectionHash(document, "CSS declarations"),
		examples: ["test-css-positive", "test-css-counter"], approvedBy: "test-fixture", date: "2026-12-02",
	};
	mkdirSync(docs, { recursive: true });
	writeFileSync(join(docs, "rules.md"), document);
	writeFileSync(join(directory, "conventions.jsonl"), `${JSON.stringify(convention)}\n`);
	writeFileSync(join(directory, "examples.jsonl"), `${JSON.stringify(example("test-css-positive", before, after, "after-better"))}\n${JSON.stringify(example("test-css-counter", counterBefore, counterAfter, "bad"))}\n`);
	writeFileSync(join(directory, "decisions.jsonl"), `${JSON.stringify(decision)}\n`);
}

test("CSS check uses the native parser and reports declaration separator columns", () => {
	const root   = workspace()                                                         ;
	const source = ".card {\n  display: grid;\n  gap: 0.75rem;\n  padding: 1rem;\n}\n" ;
	enableCss(root);
	writeFileSync(join(root, "card.css"), source);

	const checked = invoke    (root, ["check", "--source", "--file", "card.css", "--json"]) ;
	const report  = JSON.parse(checked.stdout                                             ) ;
	expect(checked.status                              ).toBe         (1                                                                                       ) ;
	expect(report.syntax                               ).toMatchObject({ status: "valid" }                                                                     ) ;
	expect(report.results[0].language                  ).toBe         ("css"                                                                                   ) ;
	expect(report.results[0].groups[0]                 ).toMatchObject({ kind: "css-declaration", axes: ["colon"], startLine: 2, endLine: 4, state: "FIXABLE" }) ;
	expect(readFileSync(join(root, "card.css"), "utf8")).toBe         (source                                                                                  ) ;

	const text = invoke(root, ["check", "--source", "--file", "card.css"]);
	expect(text.stdout).toContain("group css-declaration separators=L2:C10,L3:C6,L4:C10");
});

test("CSS align refuses without approval, then previews, writes and reaches a fixed point with isolated approval fixtures", () => {
	const root   = workspace()                                                                ;
	const target = join(root, "card.css")                                                     ;
	const before = ".card {\n  display: grid;\n  gap: 0.75rem;\n  padding: 1rem;\n}\n"        ;
	const after  = ".card {\n  display : grid;\n  gap     : 0.75rem;\n  padding : 1rem;\n}\n" ;
	enableCss(root);
	writeFileSync(target, before);

	const refused = invoke(root, ["align", "--file", "card.css", "--dry-run", "--json"]);
	expect(refused.status                       ).toBe(2                   ) ;
	expect(JSON.parse(refused.stdout).error.code).toBe("ALIGN_NOT_ELIGIBLE") ;
	expect(readFileSync(target, "utf8")         ).toBe(before              ) ;

	approveCss(root);
	const guide = invoke(root, ["guide", "--file", "new.css", "--authoring", "--json"]);
	expect(guide.status).toBe(0);
	expect(JSON.parse(guide.stdout)).toMatchObject({
		verification: "not-run", writeAuthorized: false,
		columnSets: [{ kind: "css-declaration", columns: ["colon"], approved: true }],
		axisNotes: { colon: expect.stringContaining("horizontal whitespace") },
	});
	const preview = invoke(root, ["align", "--file", "card.css", "--dry-run", "--json"]);
	expect(preview.status              ).toBe         (0                                                                               ) ;
	expect(JSON.parse(preview.stdout)  ).toMatchObject({ written: false, canonicalChanged: true, approvals: ["test-css-declarations"] }) ;
	expect(readFileSync(target, "utf8")).toBe         (before                                                                          ) ;

	const applied = invoke(root, ["align", "--file", "card.css", "--json"]);
	expect(applied.status                    ).toBe(0    ) ;
	expect(JSON.parse(applied.stdout).written).toBe(true ) ;
	expect(readFileSync(target, "utf8")      ).toBe(after) ;

	const second = invoke(root, ["check", "--source", "--file", "card.css", "--json"]);
	expect(second.status                          ).toBe(0)                       ;
	expect(JSON.parse(second.stdout).results[0].groups[0].state).toBe("PASS")    ;
});

test("CSS syntax errors are refused without guessed groups or writes", () => {
	const root   = workspace()               ;
	const source = ".broken { color: red;\n" ;
	enableCss(root);
	writeFileSync(join(root, "broken.css"), source);

	const checked = invoke    (root, ["check", "--source", "--file", "broken.css", "--json"]) ;
	const report  = JSON.parse(checked.stdout                                               ) ;
	expect(checked.status                                ).toBe   (2        ) ;
	expect(report.syntax.status                          ).toBe   ("invalid") ;
	expect(report.results[0].groups                      ).toEqual([]       ) ;
	expect(readFileSync(join(root, "broken.css"), "utf8")).toBe   (source   ) ;
});

test("CSS checks reject invalid UTF-8 and preserve the original bytes", () => {
	const root   = workspace  ()                                                                      ;
	const target = join       (root, "bytes.css"                                                    ) ;
	const source = Buffer.from([...Buffer.from(".bad {\n  color: "), 0xff, ...Buffer.from(";\n}\n")]) ;
	enableCss(root);
	writeFileSync(target, source);

	for (const args of [
		["check", "--file", "bytes.css", "--json"],
		["check", "--source", "--file", "bytes.css", "--json"],
	]) {
		const checked = invoke    (root, args    ) ;
		const report  = JSON.parse(checked.stdout) ;
		expect(checked.status           ).toBe   (2                             ) ;
		expect(report.syntax.status     ).toBe   ("error"                       ) ;
		expect(report.syntax.diagnostics).toEqual(["input is not valid UTF-8"]  ) ;
		expect(report.results[0].groups ).toEqual([]                            ) ;
		expect(readFileSync(target)     ).toEqual(source                        ) ;
	}
});

test("CSS check reports unsupported custom properties without changing mixed source", () => {
	const root   = workspace()                                                                       ;
	const source = ".mixed {\n  --tone: red;\n  display: grid;\n  gap: 1rem;\n  padding: 2rem;\n}\n" ;
	enableCss(root);
	writeFileSync(join(root, "mixed.css"), source);

	const checked = invoke    (root, ["check", "--source", "--file", "mixed.css", "--json"]) ;
	const report  = JSON.parse(checked.stdout                                              ) ;
	expect(checked.status                               ).toBe         (1                                                                                           ) ;
	expect(report.coverage                              ).toBe         ("limited"                                                                                   ) ;
	expect(report.results[0].unsupported                ).toEqual      ([expect.objectContaining({ line: 2, reason: expect.stringContaining("custom properties") })]) ;
	expect(report.results[0].groups[0]                  ).toMatchObject({ startLine: 3, endLine: 5, state: "FIXABLE" }                                              ) ;
	expect(readFileSync(join(root, "mixed.css"), "utf8")).toBe         (source                                                                                      ) ;
});
