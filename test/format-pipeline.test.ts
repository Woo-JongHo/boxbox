import      { afterEach, describe, expect, test                } from "bun:test"                               ;
import      {
              chmodSync                                      ,
              existsSync                                     ,
              mkdirSync                                      ,
              mkdtempSync                                    ,
              readdirSync
                                                               } from "node:fs"                                ;
import      { readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"                                ;
import      { join                                             } from "node:path"                              ;

import      { APPROVAL_VERSIONS, documentResolver              } from "@/engine/rules/registry/registry.ts"    ;
import type { ApprovalRegistry                                 } from "@/engine/rules/registry/registry.ts"    ;
import      { contentHashOf, sectionHash                       } from "@/engine/rules/conventions/examples.ts" ;
import type { Example                                          } from "@/engine/rules/conventions/examples.ts" ;
import      { runFormatPipeline                                } from "@/engine/pipeline/run.ts"      ;
import      { PipelineError                                    } from "@/engine/results/recovery.ts"           ;

const workspaces: string[] = [];

function workspace(): string {
	const root = mkdtempSync(join(import.meta.dir, "boxbox-format-pipeline-"));
	workspaces.push(root);
	mkdirSync(join(root, "src"));
	mkdirSync(join(root, "docs"));
	writeFileSync(join(root, "docs/rules.md"), "# Rules\n\n## Table alignment\nRule approved only in tests\n");
	return root;
}

function example(id: string, language: string, rule: string, verdict: Example["verdict"]): Example {
	const before = `${id} before` ;
	const after  = `${id} after`  ;
	return {
		schemaVersion: 1, id, status: "approved", versions: APPROVAL_VERSIONS, language, regime: "table", patterns: ["DEFINE"], rules: [rule],
		before, after, contentHash: contentHashOf(before, after), verdict, asserts: { after: {} }, source: { kind: "synthetic", license: "test" },
		approvedBy: "synthetic-test-approver", date: "2026-10-04",
	};
}

function registry(root: string, language: "typescript" | "python", key: string, status: "approved" | "rejected" = "approved"): ApprovalRegistry {
	const rule     = `${language}-rule`                                          ;
	const positive = example(`${rule}-positive`, language, rule, "after-better") ;
	const counter  = example(`${rule}-counter`, language, rule, "bad")           ;
	const document = readFileSync(join(root, "docs/rules.md"), "utf8")           ;
	return {
		conventions : [{ schemaVersion: 1, id: rule, key, pattern: "DEFINE", status, scope: "src/**", examples: [positive.id, counter.id], versions: APPROVAL_VERSIONS, approvedBy: "synthetic-test-approver", date: "2026-10-04", layer: "project" }]                                              ,
		examples    : new Map([[positive.id, positive], [counter.id, counter]])                                                                                                                                                                                                                     ,
		decisions   : new Map([[rule, { schemaVersion: 1, id: rule, kind: "rule", layer: "convention", ref: "docs/rules.md#Table alignment", docHash: sectionHash(document, "Table alignment"), examples: [positive.id, counter.id], approvedBy: "synthetic-test-approver", date: "2026-10-04" }]]) ,
	};
}

function formatter(root: string, body: string): { readonly command: string; readonly args: readonly string[]; readonly timeoutMs: number } {
	const script = join(root, `formatter-${Math.random().toString(16).slice(2)}.js`);
	writeFileSync(script, body);
	return { command: process.execPath, args: [script, "{file}"], timeoutMs: 2_000 };
}

function leftovers(root: string): readonly string[] {
	return readdirSync(join(root, "src")).filter(name => name.includes("boxbox-stage") || name.includes("boxbox-write.lock"));
}

afterEach(() => {
	for (const root of workspaces.splice(0)) rmSync(root, { recursive: true, force: true });
});

const TS_KEY = "v1|typescript|SourceFile|declaration-equals|equals>call-open-paren>call-close-paren>semicolon" ;
const PY_KEY = "v1|python|-|table|name>equal>value"                                                            ;

test("approved TypeScript formatting preserves compressed-interface recovery without writing", async () => {
	const root   = workspace()                                                                                                          ;
	const target = join(root, "src/compressed.ts")                                                                                      ;
	const source = "const a=fn(1);\nconst longer=fn(22);\nconst mid=fn(333);\ninterface Compact { a: string; b: number; c: boolean }\n" ;
	writeFileSync(target, source);
	try {
		await runFormatPipeline({ root, file: "src/compressed.ts", language: "typescript", registry: registry(root, "typescript", TS_KEY), resolveDocument: documentResolver(root) });
		throw new Error("expected formatting refusal");
	} catch (error) {
		expect(error                                      ).toBeInstanceOf(PipelineError                                                                                                                         ) ;
		expect((error as PipelineError).recovery          ).toMatchObject ({ issues: [{ file: "src/compressed.ts", startLine: 4, endLine: 4, category: "structural-prerequisite", owner: "agent" }], omitted: 0 }) ;
		expect(error instanceof Error ? error.message : "").toContain     ("Write/Refactor"                                                                                                                      ) ;
	}
	expect(readFileSync(target, "utf8")).toBe(source);
}, 60_000);

test("canonicalChanged compares the complete output even when both formatting stages change it", async () => {
	const root   = workspace()                      ;
	const target = join     (root, "src/sample.py") ;
	writeFileSync(target, "a=1\nlonger=22\nmid=333\n");
	const options = {
		root, file: "src/sample.py", language: "python" as const,
		formatter: formatter(root, `import { readFileSync, writeFileSync } from "node:fs"; const p=process.argv[2]; writeFileSync(p,readFileSync(p,"utf8").replace(/[ \\t]*=[ \\t]*/gu, " = "));`),
		registry: registry(root, "python", PY_KEY), resolveDocument: documentResolver(root),
	};
	const first     = await runFormatPipeline(options)                      ;
	const canonical = readFileSync(target)                                  ;
	const preview   = await runFormatPipeline({ ...options, dryRun: true }) ;

	expect(first.canonicalChanged                ).toBe(true ) ;
	expect(preview.formatterChanged              ).toBe(true ) ;
	expect(preview.boxboxChanged                 ).toBe(true ) ;
	expect(preview.canonicalChanged              ).toBe(false) ;
	expect(preview.written                       ).toBe(false) ;
	expect(readFileSync(target).equals(canonical)).toBe(true ) ;
}, 60_000);

for (const formatted of [false, true]) test(`Python warning literals survive preview, apply and fixed-point recheck with formatted strings ${formatted}`, async () => {
	const root   = workspace()                                                                     ;
	const target = join(root, "src/warning.py")                                                    ;
	const source = 'PAT = "\\d+"\na=1\nlonger=2\nthird=3\n' + (formatted ? 'text = f"{1}"\n' : '') ;
	writeFileSync(target, source);
	const options = { root, file: "src/warning.py", language: "python" as const, registry: registry(root, "python", PY_KEY), resolveDocument: documentResolver(root) } ;
	const preview = await runFormatPipeline({ ...options, dryRun: true })                                                                                              ;
	expect(preview.written                           ).toBe(false ) ;
	expect(readFileSync(target, "utf8")              ).toBe(source) ;
	expect((await runFormatPipeline(options)).written).toBe(true  ) ;
	expect((await runFormatPipeline(options)).written).toBe(false ) ;
}, 60_000);

for (const scenario of [
	{
		language: "typescript" as const, name: "TypeScript", file: "sample.ts", key: TS_KEY,
		source: "const a=fn(1);\nconst longer=fn(22);\nconst mid=fn(333);\n",
		formatterBody: `import { readFileSync, writeFileSync } from "node:fs"; const p=process.argv[2]; writeFileSync(p,readFileSync(p,"utf8").replaceAll("=fn", " = fn"));`,
	},
	{
		language: "python" as const, name: "Python", file: "sample.py", key: PY_KEY,
		source: "a=1\nlonger=22\nmid=333\n",
		formatterBody: `import { readFileSync, writeFileSync } from "node:fs"; const p=process.argv[2]; writeFileSync(p,readFileSync(p,"utf8").replaceAll("=", " = "));`,
	},
]) test(`the real ${scenario.name} pipeline writes only the approved working copy and stays fixed on rerun`, async () => {
	const root   = workspace()                           ;
	const target = join     (root, "src", scenario.file) ;
	writeFileSync(target, scenario.source);
	const options = {
		root, file: `src/${scenario.file}`, language: scenario.language,
		formatter: formatter(root, scenario.formatterBody),
		registry: registry(root, scenario.language, scenario.key), resolveDocument: documentResolver(root),
	};
	const first  = await runFormatPipeline(options) ;
	const output = readFileSync(target)             ;
	const second = await runFormatPipeline(options) ;

	expect(first.formatterChanged             ).toBe   (true ) ;
	expect(first.boxboxChanged                ).toBe   (true ) ;
	expect(first.fixedPoint                   ).toBe   (true ) ;
	expect(first.safety.parserChecked         ).toBe   (true ) ;
	expect(second.written                     ).toBe   (false) ;
	expect(readFileSync(target).equals(output)).toBe   (true ) ;
	expect(leftovers(root)                    ).toEqual([]   ) ;
}, 60_000);

for (const scenario of [
	{ language: "typescript" as const, file: "sample.ts", key: TS_KEY, source: "const a=fn(1);\nconst longer=fn(22);\nconst mid=fn(333);\n" },
	{ language: "python" as const, file: "sample.py", key: PY_KEY, source: "a=1\nlonger=22\nmid=333\n" },
]) test(`standalone ${scenario.language} alignment previews and writes with the same approval and fixed-point safeguards`, async () => {
	const root   = workspace()                           ;
	const target = join     (root, "src", scenario.file) ;
	writeFileSync(target, scenario.source);
	const options = { root, file: `src/${scenario.file}`, language: scenario.language, registry: registry(root, scenario.language, scenario.key), resolveDocument: documentResolver(root) } ;
	const preview = await runFormatPipeline({ ...options, dryRun: true })                                                                                                                   ;
	expect(preview).toMatchObject({ formatMode: "standalone", formatterExecuted: false, formatter: null, formatterChanged: false, boxboxChanged: true, written: false, safety: { executableStable: null } });
	expect(readFileSync(target, "utf8")).toBe(scenario.source);
	const first  = await runFormatPipeline(options) ;
	const output = readFileSync(target)             ;
	expect(first.written                             ).toBe(true ) ;
	expect((await runFormatPipeline(options)).written).toBe(false) ;
	expect(readFileSync(target).equals(output)       ).toBe(true ) ;
	await expect(runFormatPipeline({ ...options, registry: { ...options.registry, conventions: [] } })).rejects.toThrow("approval denied");
	expect(readFileSync(target).equals(output)).toBe(true);
	expect(leftovers(root)).toEqual([]);
}, 60_000);

test("the TypeScript pipeline writes the same result even with a symlink in the root path", async () => {
	const root   = workspace()                                                                             ;
	const linked = join     (import.meta.dir, `boxbox-format-link-${Math.random().toString(16).slice(2)}`) ;
	const target = join     (root, "src/sample.ts"                                                       ) ;
	symlinkSync(root, linked);
	workspaces.push(linked);
	writeFileSync(target, "const a=fn(1);\nconst longer=fn(22);\nconst mid=fn(333);\n");
	const result = await runFormatPipeline({
		root: linked, file: "src/sample.ts", language: "typescript",
		formatter: formatter(root, `import { readFileSync, writeFileSync } from "node:fs"; const p=process.argv[2]; writeFileSync(p,readFileSync(p,"utf8").replaceAll("=fn", " = fn"));`),
		registry: registry(root, "typescript", TS_KEY), resolveDocument: documentResolver(root),
	});

	expect(result.written  ).toBe   (true) ;
	expect(leftovers(root) ).toEqual([]  ) ;
}, 60_000);

describe("format pipeline fails closed", () => {
	function pythonCase(root: string, body: string, status: "approved" | "rejected" = "approved", timeoutMs = 2_000) {
		const target = join(root, "src/sample.py");
		writeFileSync(target, "a=1\nlonger=22\nmid=333\n");
		const configured = formatter(root, body);
		return { target, options: { root, file: "src/sample.py", language: "python" as const, formatter: { ...configured, timeoutMs }, registry: registry(root, "python", PY_KEY, status), resolveDocument: documentResolver(root) } };
	}

	test.each(["bytes", "settings"] as const)("approval cannot reuse a Python plan after its %s change", async change => {
		const root = workspace();
		const { target, options } = pythonCase(root, "process.exit(0);");
		const before = readFileSync(target);
		const run = runFormatPipeline({
			...options,
			resolveDocument(ref, layer) {
				const proof = options.resolveDocument(ref, layer);
				if (change === "bytes") {
					const stage = readdirSync(join(root, "src")).find(file => file.startsWith(".boxbox-stage.") && file.endsWith(".py"));
					if (!stage) throw new Error("No working copy");
					writeFileSync(join(root, "src", stage), "other=1\n");
				} else {
					mkdirSync(join(root, ".boxbox"), { recursive: true });
					writeFileSync(join(root, ".boxbox/config.json"), JSON.stringify({ schemaVersion: 2, wideCharacters: "east-asian-width" }));
				}
				return proof;
			},
		});
		await expect(run).rejects.toThrow(change === "bytes" ? "working copy changed during approval" : "layout configuration changed during approval");
		expect(readFileSync(target)).toEqual(before);
		expect(leftovers(root)).toEqual([]);
	});

	test("dry-run returns the full verification result and bounded output without writing the original", async () => {
		const root = workspace()                                                                                                                                                                                ;
		const body = `import { readFileSync, writeFileSync } from "node:fs"; const p=process.argv[2]; process.stdout.write("x".repeat(70000)); writeFileSync(p,readFileSync(p,"utf8").replaceAll("=", " = "));` ;
		const { target, options } = pythonCase(root, body);
		const before = readFileSync(target)                                  ;
		const result = await runFormatPipeline({ ...options, dryRun: true }) ;
		expect(result.written                             ).toBe(false    ) ;
		expect(result.formatterChanged                    ).toBe(true     ) ;
		expect(result.formatter!.truncated                ).toBe(true     ) ;
		expect(Buffer.byteLength(result.formatter!.stdout)).toBe(64 * 1024) ;
		expect(readFileSync(target).equals(before)        ).toBe(true     ) ;
	});

	for (const [name, body, expected] of [
		["invalid formatter encoding", `import { writeFileSync } from "node:fs"; writeFileSync(process.argv[2], Buffer.from([255]));`, "Unsupported Python source encoding"],
		["formatter abnormal exit", `process.exit(7);`, "exit code 7"],
		["parser failure", `import { writeFileSync } from "node:fs"; writeFileSync(process.argv[2], "def broken(:\\n");`, "does not parse"],
	] as const) test(`on ${name}, the original and temporary files are preserved`, async () => {
		const root = workspace();
		const { target, options } = pythonCase(root, body);
		const before = readFileSync(target);
		await expect(runFormatPipeline(options)).rejects.toThrow(expected);
		expect(readFileSync(target).equals(before)).toBe(true);
		expect(leftovers(root)).toEqual([]);
	});

	test("a formatter cannot redirect the stage writer to another file through a hard link", async () => {
		const root   = workspace();
		const other  = join(root, "src/other.py");
		const source = "a=1\nlonger=22\nmid=333\n";
		writeFileSync(other, source);
		const { target, options } = pythonCase(root, `
			import { linkSync, unlinkSync } from "node:fs";
			unlinkSync(process.argv[2]);
			linkSync(${JSON.stringify(other)}, process.argv[2]);
		`);
		await expect(runFormatPipeline(options)).rejects.toThrow("multiply-linked");
		expect(readFileSync(other, "utf8")).toBe(source);
		expect(readFileSync(target, "utf8")).toBe(source);
		expect(leftovers(root)).toEqual([]);
	});

	test("on timeout, the child process group is ended and the original is not written", async () => {
		const root = workspace()                                                                                                                                         ;
		const body = `import { spawn } from "node:child_process"; spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{stdio:"ignore"}); setInterval(()=>{},1000);` ;
		const { target, options } = pythonCase(root, body, "approved", 100);
		const before = readFileSync(target);
		await expect(runFormatPipeline(options)).rejects.toThrow("timed out");
		expect(readFileSync(target).equals(before)).toBe(true);
		expect(leftovers(root)).toEqual([]);
	});

	test("a missing executable and an approval refusal each close before writing", async () => {
		const root    = workspace ()                         ;
		const missing = pythonCase(root, `process.exit(0);`) ;
		await expect(runFormatPipeline({ ...missing.options, formatter: { command: "boxbox-no-such-formatter", args: ["{file}"], timeoutMs: 100 } })).rejects.toThrow("executable not found");
		const denied = pythonCase(root, `process.exit(0);`, "rejected");
		await expect(runFormatPipeline(denied.options)).rejects.toThrow("approval denied");
		expect(leftovers(root)).toEqual([]);
	});

	test("the direct API also refuses parent-directory symlink root escapes and invalid timeouts", async () => {
		const root    = workspace() ;
		const outside = workspace() ;
		writeFileSync(join(outside, "sample.py"), "a=1\nlonger=22\nmid=333\n");
		symlinkSync(outside, join(root, "linked"));
		const base = pythonCase(root, `process.exit(0);`);

		await expect(runFormatPipeline({ ...base.options, file: "linked/sample.py" })).rejects.toThrow("resolves outside project root");
		for (const timeoutMs of [0, 60_001, 1.5, Number.NaN]) {
			await expect(runFormatPipeline({ ...base.options, formatter: { ...base.options.formatter, timeoutMs } })).rejects.toThrow("integer from 1 to 60000");
		}
		expect(leftovers(root)).toEqual([]);
	});

	test("does not write when the approval rules are empty or the second full run differs", async () => {
		const root  = workspace ()                         ;
		const empty = pythonCase(root, `process.exit(0);`) ;
		await expect(runFormatPipeline({ ...empty.options, registry: { conventions: [], examples: new Map(), decisions: new Map() } })).rejects.toThrow("approval denied");

		const changing = pythonCase  (root, `import { appendFileSync } from "node:fs"; appendFileSync(process.argv[2], "# tick\\n");`) ;
		const before   = readFileSync(changing.target                                                                                ) ;
		await expect(runFormatPipeline(changing.options)).rejects.toThrow("byte fixed point");
		expect(readFileSync(changing.target).equals(before)).toBe(true);
	});

	test("external edits and provenance changes are detected right before commit", async () => {
		const root     = workspace ()                         ;
		const external = pythonCase(root, `process.exit(0);`) ;
		await expect(runFormatPipeline({ ...external.options, beforeCommit: () => writeFileSync(external.target, "external=True\n") })).rejects.toThrow("target changed before commit");
		expect(readFileSync(external.target, "utf8")).toBe("external=True\n");

		const provenance = pythonCase(root, `process.exit(0);`) ;
		let revision     = "one"                                ;
		await expect(runFormatPipeline({ ...provenance.options, provenance: () => revision, beforeCommit: () => { revision = "two"; } })).rejects.toThrow("provenance changed");
		expect(leftovers(root)).toEqual([]);
	});
});

test("Python refuses invalid initial UTF-8 before preview or formatter execution", async () => {
	const root    = workspace()                                                                                                                                                                          ;
	const target  = join(root, "src/invalid.py")                                                                                                                                                         ;
	const marker  = join(root, "formatter-ran")                                                                                                                                                          ;
	const inputs  = [Buffer.from([0xff, 0x0a]), Buffer.from("\uFEFFa=1\n"), Buffer.from("a=1\rb=2")]                                                                                                     ;
	const body    = `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(marker)}, "ran"); writeFileSync(process.argv[2], "a=1\\nlonger=2\\nthird=3\\n");`                           ;
	const options = { root, file: "src/invalid.py", language: "python" as const, formatter: formatter(root, body), registry: registry(root, "python", PY_KEY), resolveDocument: documentResolver(root) } ;
	for (const bytes of inputs) {
		writeFileSync(target, bytes);
		for (const dryRun of [true, false]) {
			await expect(runFormatPipeline({ ...options, dryRun })).rejects.toThrow("Unsupported Python source encoding");
			expect(existsSync(marker)).toBe(false);
			expect(readFileSync(target).equals(bytes)).toBe(true);
		}
	}
});

for (const bytes of [Buffer.from("\uFEFF"), Buffer.from([0xff])]) test(`TypeScript refuses lossy decoding (${bytes.toString("hex")}) before writing`, async () => {
	const root   = workspace();
	const file   = "src/encoding.ts";
	const target = join(root, file);
	const source = Buffer.concat([bytes.length === 1 ? Buffer.from("//") : Buffer.alloc(0), bytes, Buffer.from("\nconst a=fn(1);\nconst longer=fn(22);\nconst mid=fn(333);\n")]);
	writeFileSync(target, source);

	const options = { root, file, language: "typescript" as const, registry: registry(root, "typescript", TS_KEY), resolveDocument: documentResolver(root) };
	for (const dryRun of [true, false]) {
		await expect(runFormatPipeline({ ...options, dryRun })).rejects.toThrow(/UTF-8|BOM/);
		expect(readFileSync(target)).toEqual(source);
	}
	expect(leftovers(root)).toEqual([]);
});
