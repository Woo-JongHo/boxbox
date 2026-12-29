import      { afterEach, expect, test } from "bun:test"                                                                ;
import      {
              existsSync            ,
              mkdirSync             ,
              mkdtempSync           ,
              readFileSync          ,
              readdirSync           ,
              rmSync                ,
              writeFileSync
                                      } from "node:fs"                                                                 ;
import      { join                    } from "node:path"                                                               ;
import      { tmpdir                  } from "node:os"                                                                 ;

import      { assertAlignmentOnly     } from "@/engine/pipeline/08_verify.ts"                                      ;
import      {
              APPROVAL_VERSIONS     ,
              documentResolver      ,
              loadApprovalRegistry
                                      } from "@/engine/rules/registry/registry.ts"                                              ;
import type { ApprovalRegistry        } from "@/engine/rules/registry/registry.ts"                                              ;
import      {
              contentHashOf         ,
              sectionHash
                                      } from "@/engine/rules/conventions/examples.ts"                                              ;
import type { Example                 } from "@/engine/rules/conventions/examples.ts"                                              ;
import      { runFormatPipeline       } from "@/engine/changes/writing/apply.ts"                                               ;
import      { compareTypeScriptLayout } from "@/engine/languages/typescript/core/17_layout-preservation.ts" ;

const roots: string[] = []                                                            ;
const preset          = join(import.meta.dir, "../product/rules/presets/recommended") ;

afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture(language: "typescript" | "python", source: string, file = language === "typescript" ? "sample.ts" : "sample.py") {
	const root     = mkdtempSync         (join(tmpdir(), "boxbox-alignment-only-")) ;
	const target   = join                (root, file                              ) ;
	const registry = loadApprovalRegistry([{ root: preset, layer: "preset" }]     ) ;

	roots.push(root);
	writeFileSync(target, source);
	return { target, options: { root, file, language, registry, resolveDocument: documentResolver({ preset }), alignmentOnly: true } };
}

for (const language of ["typescript", "python"] as const) {
	test(`${language} alignment permits code gaps while preserving strings and physical layout`, () => {
		const source = '\uFEFF\tvalue="a b";\r\n'    ;
		const output = '\uFEFF\tvalue = "a b" ;\r\n' ;

		expect(() => assertAlignmentOnly(Buffer.from(source), Buffer.from(output), language)).not.toThrow();
	});

	for (const [name, source, output] of [
		["inserted newline", "x=1\n", "x=\n1\n"],
		["CRLF normalization", "x=1\r\n", "x = 1\n"],
		["removed final newline", "x=1\n", "x = 1"],
		["BOM removal", "\uFEFFx=1\n", "x = 1\n"],
		["indentation change", "\tx=1\n", "    x = 1\n"],
		["indentation after BOM", "\uFEFF\tx=1\n", "\uFEFF    x = 1\n"],
		["trailing whitespace removal", "x=1 \n", "x = 1\n"],
		["blank line whitespace", "x=1\n \nx=2\n", "x = 1\n\nx = 2\n"],
		["string space change", 'x="a b"\n', 'x = "a  b"\n'],
		["value change", "x=1\n", "x = 2\n"],
		["non-horizontal whitespace", "x=1\n", "x\f=1\n"],
	] as const) test(`${language} alignment refuses ${name}`, () => {
		expect(() => assertAlignmentOnly(Buffer.from(source), Buffer.from(output), language)).toThrow("alignment-only refusal");
	});
}

for (const [language, source, output] of [
	["typescript", "const x=1; // a b\n", "const x = 1; // a  b\n"],
	["typescript", "const x=/a b/;\n", "const x = /a  b/;\n"],
	["typescript", "const x=`a b`;\n", "const x = `a  b`;\n"],
	["python", "x=1 # a b\n", "x = 1 # a  b\n"],
	["python", 'x="""a b\nc d"""\n', 'x = """a  b\nc d"""\n'],
] as const) test(`${language} alignment preserves protected text: ${source.trim()}`, () => {
	expect(() => assertAlignmentOnly(Buffer.from(source), Buffer.from(output), language)).toThrow("alignment-only refusal");
});

test("alignment refuses invalid UTF-8 rather than hiding changed bytes", () => {
	expect(() => assertAlignmentOnly(Buffer.from([0xff]), Buffer.from([0xfe]), "typescript")).toThrow("alignment-only refusal");
});

for (const [language, source] of [
	["typescript", "const a=fn(1);\nconst longer=fn(22);\nconst mid=fn(333);\n"],
	["python", "a=1\nlonger=22\nmid=333\n"],
] as const) test(`${language} Align previews, applies and reaches a fixed point through the real pipeline`, async () => {
	const { target, options } = fixture(language, source);
	const preview = await runFormatPipeline({ ...options, dryRun: true });

	expect(preview).toMatchObject({ boxboxChanged: true, written: false, formatterExecuted: false });
	expect(preview.alignmentEdits?.length).toBeGreaterThan(0);
	const reconstructed = source.split("\n");

	for (const edit of preview.alignmentEdits!) {
		expect(reconstructed[edit.line - 1]).toBe(edit.before);
		reconstructed[edit.line - 1] = edit.after;
	}
	expect(readFileSync(target, "utf8")).toBe(source);
	const applied = await runFormatPipeline(options) ;
	const output  = readFileSync(target)             ;

	expect(applied).toMatchObject({ written: true, formatterChanged: false, fixedPoint: true, safety: { parserChecked: true, approvalChecked: true } });
	expect(applied.alignmentEdits).toBeUndefined();
	expect(preview.comparison).toBeUndefined();
	expect(applied.comparison).toMatchObject({
		actor     : "BoxBox"                          ,
		file      : options.file                      ,
		startLine : 1                                 ,
		endLine   : 3                                 ,
		before    : source.trimEnd()                  ,
		after     : output.toString("utf8").trimEnd() ,
	});
	expect(output.toString("utf8")).toBe(reconstructed.join("\n"));
	expect(() => assertAlignmentOnly(Buffer.from(source), output, language)).not.toThrow();
	const unchanged = await runFormatPipeline(options);
	expect(unchanged.written).toBe(false);
	expect(unchanged.comparison).toBeUndefined();
	expect(readFileSync(target).equals(output)       ).toBe   (true          ) ;
	expect(readdirSync(options.root)                 ).toEqual([options.file]) ;
}, 60_000);

test("Align applies approved Python assignments while returning located skips", async () => {
	const first = "a=1\nlonger=22\nmid=333\n"                                       ;
	const tail  = "\nrecord = {\n    'x': 1,\n    'longer': 2,\n    'mid': 3,\n}\n" ;
	const { target, options } = fixture("python", first + tail);

	const preview = await runFormatPipeline({ ...options, dryRun: true });

	expect(preview.skippedGroups).toEqual([{
		kind      : "table"                                   ,
		startLine : 6                                         ,
		endLine   : 8                                         ,
		key       : "v1|python|-|table|key>colon>value>comma" ,
		category  : "approval"                                ,
		reasons   : ["no matching convention"]                ,
	}]);
	expect(preview.alignmentEdits?.map(({ line }) => line)).toEqual([1, 2, 3]);
	expect(readFileSync(target, "utf8")).toBe(first + tail);

	const applied = await runFormatPipeline(options);

	expect(applied                                   ).toMatchObject({ written: true, fixedPoint: true, skippedGroups: preview.skippedGroups }) ;
	expect(readFileSync(target, "utf8")              ).toBe         ("a      = 1\nlonger = 22\nmid    = 333\n" + tail                         ) ;
	expect((await runFormatPipeline(options)).written).toBe         (false                                                                    ) ;
}, 60_000);

test("Format locates compressed TypeScript interfaces and Align can write disjoint approved groups", async () => {
	const first = "interface Shape { a: string; b: number; }\n\n"              ;
	const tail  = "const a=fn(1);\nconst longer=fn(22);\nconst mid=fn(333);\n" ;
	const { target, options } = fixture("typescript", first + tail);

	await expect(runFormatPipeline({ ...options, alignmentOnly: false })).rejects.toThrow("L1-1 interface-members-compressed");
	expect(readFileSync(target, "utf8")).toBe(first + tail);

	const result = await runFormatPipeline(options);

	expect(result).toMatchObject({
		written: true,
		skippedGroups: [{ startLine: 1, endLine: 1, kind: "interface-members-compressed" }],
	});
	expect(readFileSync(target, "utf8").startsWith(first)).toBe(true);
	expect((await runFormatPipeline(options)).written).toBe(false);
}, 60_000);

test("Align rejects a supplied formatter before it can produce side effects", async () => {
	const source = "a=1\nlonger=22\nmid=333\n";
	const { target, options } = fixture("python", source);
	const marker    = join(options.root, "formatter-ran")                                                                                                         ;
	const formatter = { command: process.execPath, args: ["-e", "require('node:fs').writeFileSync(process.argv[1], 'ran')", marker, "{file}"], timeoutMs: 2_000 } ;

	await expect(runFormatPipeline({ ...options, formatter })).rejects.toThrow("cannot execute an external formatter");
	expect(existsSync(marker)          ).toBe   (false         ) ;
	expect(readFileSync(target, "utf8")).toBe   (source        ) ;
	expect(readdirSync(options.root)   ).toEqual([options.file]) ;
});

test("Align retains approval, parser and commit-time configuration safeguards", async () => {
	const source = "a=1\nlonger=22\nmid=333\n";
	const { target, options } = fixture("python", source);

	await expect(runFormatPipeline({ ...options, registry: { ...options.registry, conventions: [] } })).rejects.toThrow("approval denied");
	let revision = "one";

	await expect(runFormatPipeline({ ...options, provenance: () => revision, beforeCommit: () => { revision = "two"; } })).rejects.toThrow("provenance changed");
	expect(readFileSync(target, "utf8")).toBe(source);
	writeFileSync(target, "def invalid(:\n");
	await expect(runFormatPipeline(options)).rejects.toThrow("does not parse");
	expect(readFileSync(target, "utf8")).toBe("def invalid(:\n");
	expect(readdirSync(options.root)).toEqual([options.file]);
});

function approvedTypeScriptRegistry(root: string, key: string, scope: string): ApprovalRegistry {
	const rule     = "synthetic-alignment-test"                                  ;
	const document = "# Synthetic rule\n\nTest-only approval for this layout.\n" ;
	const examples: Example[] = (["after-better", "bad"] as const).map(verdict => ({
		schemaVersion: 1, id: `${rule}-${verdict}`, status: "approved", versions: APPROVAL_VERSIONS,
		language: "typescript", regime: "table", patterns: ["DEFINE"], rules: [rule],
		before: "synthetic before", after: "synthetic after", contentHash: contentHashOf("synthetic before", "synthetic after"),
		verdict, asserts: { after: {} }, source: { kind: "synthetic", license: "test" }, approvedBy: "synthetic-test-approver", date: "2026-10-21",
	}));
	const ids = examples.map(example => example.id);

	mkdirSync(join(root, "docs"));
	writeFileSync(join(root, "docs/rules.md"), document);
	return {
		conventions : [{ schemaVersion: 1, id: rule, key, pattern: "DEFINE", status: "approved", scope, examples: ids, versions: APPROVAL_VERSIONS, approvedBy: "synthetic-test-approver", date: "2026-10-21", layer: "project" }]                                          ,
		examples    : new Map(examples.map(example => [example.id, example]))                                                                                                                                                                                               ,
		decisions   : new Map([[rule, { schemaVersion: 1, id: rule, kind: "rule", layer: "convention", ref: "docs/rules.md#Synthetic rule", docHash: sectionHash(document, "Synthetic rule"), examples: ids, approvedBy: "synthetic-test-approver", date: "2026-10-21" }]]) ,
	};
}

test("approved optional TSX callbacks align without changing an unrelated JSX regex", async () => {
	const source = [
		"interface Props {",
		"  text      : string;",
		"  streaming?: boolean;",
		"  onQuote?  : (quote: string) => void;",
		"  label?    : string;",
		"}",
		'const view = <section>{text.replace(/\\n$/, "")}<span>Code</span></section>;',
		"",
	].join("\n");
	const { target, options } = fixture("typescript", source, "optional-callback.tsx");
	const key      = "v1|typescript|InterfaceDeclaration|interface-members|colon>semicolon"                                                                 ;
	const approved = { ...options, registry: approvedTypeScriptRegistry(options.root, key, options.file), resolveDocument: documentResolver(options.root) } ;
	await expect(runFormatPipeline(options)).rejects.toThrow("approval denied");

	const preview   = await runFormatPipeline({ ...approved, dryRun: true })                         ;

	expect(preview                                                            ).toMatchObject  ({ written: false, boxboxChanged: true, fixedPoint: true }) ;
	expect(preview.alignmentEdits?.length                                     ).toBeGreaterThan(0                                                        ) ;
	expect(preview.alignmentEdits?.every(({ line }) => line >= 2 && line <= 5)).toBe           (true                                                     ) ;
	expect(readFileSync(target, "utf8")                                       ).toBe           (source                                                   ) ;

	const applied = await runFormatPipeline(approved) ;
	const output  = readFileSync(target, "utf8")      ;

	expect(applied                                    ).toMatchObject({ written: true, fixedPoint: true, safety: { parserChecked: true, approvalChecked: true } }) ;
	expect(output.split("\n").slice(5)                ).toEqual      (source.split("\n").slice(5)                                                                ) ;
	expect(output.split("\n").length                  ).toBe         (source.split("\n").length                                                                  ) ;
	expect((await runFormatPipeline(approved)).written).toBe         (false                                                                                      ) ;
	expect(readFileSync(target, "utf8")               ).toBe         (output                                                                                     ) ;

	for (const changed of [output.replace("/\\n$/", "/\\r$/"), output.replace(">Code<", ">Code <")]) {
		expect(changed).not.toBe(output);
		expect((await compareTypeScriptLayout(options.root, target, output, changed)).status).toBe("tokens-changed");
	}
}, 60_000);

test("real vertical candidates are refused by Align and remain unapproved after legacy format expansion", () => {
	const source = "const a = pair(alpha, tiny, gamma);\nconst bb = pair(alpha, small, gamma);\nconst cc = pair(alpha, short, gamma);\nconst dd = pair(alpha, veryLongSecondArgumentHereForVerticalLayout, gamma);\n";
	const { target, options } = fixture("typescript", source);
	const key      = "v1|typescript|SourceFile|declaration-equals|equals>call-open-paren>call-comma{i}>call-arg{i}>call-comma{i}>call-arg{i}>call-close-paren>semicolon" ;
	const registry = approvedTypeScriptRegistry(options.root, key, "**/*.ts")                                                                                            ;
	// Isolate TypeScript server state, as separate CLI invocations do.
	const script = `
		import { runFormatPipeline } from ${JSON.stringify(join(import.meta.dir, "../product/engine/changes/writing/apply.ts"))};
		import { documentResolver } from ${JSON.stringify(join(import.meta.dir, "../product/engine/rules/registry/registry.ts"))};
		const options = JSON.parse(process.argv[1]);
		options.registry.examples = new Map(options.registry.examples);
		options.registry.decisions = new Map(options.registry.decisions);
		options.resolveDocument = documentResolver(options.root);
		try { console.log(JSON.stringify(await runFormatPipeline(options))); }
		catch (error) { console.error(error.message); process.exitCode = 1; }
	`;
	const invoke = (alignmentOnly: boolean, dryRun: boolean) => Bun.spawnSync([
		process.execPath, "--eval", script, JSON.stringify({
			...options, alignmentOnly, dryRun,
			registry: { ...registry, examples: [...registry.examples], decisions: [...registry.decisions] },
		}),
	], { timeout: 20_000 });

	for (const dryRun of [true, false]) {
		const child = invoke(true, dryRun);

		expect(child.exitCode                                                    ).toBe     (1                       ) ;
		expect(child.stderr.toString()                                           ).toContain("alignment-only refusal") ;
		expect(readFileSync(target, "utf8")                                      ).toBe     (source                  ) ;
		expect(readdirSync(options.root).filter(name => name.includes("boxbox-"))).toEqual  ([]                      ) ;
	}
	const preview = invoke(false, true);

	expect(preview.stderr.toString()   ).toContain("approval denied: no matching convention") ;
	expect(preview.exitCode            ).toBe     (1                                        ) ;
	expect(readFileSync(target, "utf8")).toBe     (source                                   ) ;
	const applied = invoke(false, false);

	expect(applied.stderr.toString()   ).toContain  ("approval denied: no matching convention" ) ;
	expect(applied.exitCode            ).toBe       (1                                         ) ;
	expect(readFileSync(target, "utf8")).toBe       (source                                    ) ;
}, 60_000);

test("public Python preview and apply preserve PEP 701 literals and align completed-string successors", () => {
	const literal = 'text = f"""{ """\na = 1\nlonger = 2\nthird = 3\n""" }"""\n' ;
	const source  = literal + "alpha=1\nlonger=2\nthird=3\n"                     ;
	const { target, options } = fixture("python", source);
	const entry = join(import.meta.dir, "../product/packages/cli/entry.ts");
	const invoke = (args: readonly string[]) => Bun.spawnSync([process.execPath, entry, "align", "--file", options.file, ...args, "--json"], {
		cwd: options.root, stdout: "pipe", stderr: "pipe", timeout: 30_000,
	});
	const preview = invoke(["--dry-run"]);

	expect(preview.exitCode).toBe(0);
	const proposal = JSON.parse(preview.stdout.toString());

	expect(proposal                                                                ).toMatchObject({ ok: true, written: false, fixedPoint: true, safety: { parserChecked: true } }) ;
	expect(proposal.alignmentEdits.every((edit: { line: number }) => edit.line > 5)).toBe         (true                                                                           ) ;
	expect(readFileSync(target, "utf8")                                            ).toBe         (source                                                                         ) ;
	const applied = invoke([]);

	expect(applied.exitCode).toBe(0);
	const output = readFileSync(target, "utf8");

	expect(output.slice(0, literal.length)).toBe(literal);
	expect(output.slice(literal.length)).toBe("alpha  = 1\nlonger = 2\nthird  = 3\n");
	expect(() => assertAlignmentOnly(Buffer.from(source), Buffer.from(output), "python")).not.toThrow();
	const value = (synthetic: string) => {
		// Only this fixed synthetic snippet is evaluated, never a user's file or a parser-validation input.
		const result = Bun.spawnSync(["python3", "-c", synthetic + "\nimport json; print(json.dumps(text))\n"], { stdout: "pipe", stderr: "pipe" });
		expect(result.exitCode).toBe(0);
		return result.stdout.toString();
	};

	expect(value(output)).toBe(value(source));
	const recheck = invoke([]);

	expect(recheck.exitCode                                                                                              ).toBe   (0                       ) ;
	expect(JSON.parse(recheck.stdout.toString()).written                                                                 ).toBe   (false                   ) ;
	expect(readFileSync(target, "utf8")                                                                                  ).toBe   (output                  ) ;
	expect(() => assertAlignmentOnly(Buffer.from(literal), Buffer.from(literal.replace("a = 1", "a      = 1")), "python")).toThrow("alignment-only refusal") ;
}, 60_000);

test("approved imports align only their physical rows and preserve structural exceptions", async () => {
	const excluded = [
		'import { project, type Block } from "./projection";',
		`import { ${"oversizedName".repeat(12)}, another } from "./oversized";`,
		`import { ${"singleName".repeat(14)} } from "./single";`,
		'import {',
		'  First, Second',
		'} from "./multiple";',
	];
	const source = ['import { a } from "./a";', ...excluded, 'import { longer } from "./b";', ""].join("\r\n");
	const { target, options } = fixture("typescript", source);
	const key      = "v1|typescript|SourceFile|import-declarations|import-open-brace>import-close-brace>import-from>import-module>semicolon"                ;
	const approved = { ...options, registry: approvedTypeScriptRegistry(options.root, key, options.file), resolveDocument: documentResolver(options.root) } ;

	await expect(runFormatPipeline({ ...approved, editedLines: new Set([2]) })).rejects.toThrow(/no eligible groups|no verified approval/);
	const preview = await runFormatPipeline({ ...approved, dryRun: true });
	expect(preview).toMatchObject({ written: false, boxboxChanged: true, fixedPoint: true });
	expect(readFileSync(target, "utf8")).toBe(source);

	const applied = await runFormatPipeline({ ...approved, editedLines: new Set([1]) });
	expect(applied                                    ).toMatchObject({ written: true, fixedPoint: true, safety: { parserChecked: true, approvalChecked: true } }                 ) ;
	expect(readFileSync(target, "utf8")               ).toBe         (['import      { a      } from "./a" ;', ...excluded, 'import      { longer } from "./b" ;', ""].join("\r\n")) ;
	expect((await runFormatPipeline(approved)).written).toBe         (false                                                                                                       ) ;
}, 60_000);
