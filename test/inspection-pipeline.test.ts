import      { afterEach, expect, test } from "bun:test"                        ;
import      {
              mkdtempSync           ,
              readFileSync          ,
              rmSync                ,
              writeFileSync
                                      } from "node:fs"                         ;
import      { tmpdir                  } from "node:os"                         ;
import      { join, resolve           } from "node:path"                       ;
import type { FileResult              } from "@/engine/results/file-result.ts" ;

const cli             = resolve(import.meta.dir, "../product/packages/cli/entry.ts") ;
const roots: string[] = []                                                           ;

interface CheckOutput {
	readonly results  : readonly FileResult[]       ;
	readonly syntax   : { readonly status: string } ;
	readonly coverage : string                      ;
	readonly formatReadiness: {
		readonly approvalEligible: boolean;
	};
}

function workspace(): string {
	const root = mkdtempSync(join(tmpdir(), "boxbox-inspection-pipeline-"));

	roots.push(root);
	return root;
}

afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function invoke(root: string, args: readonly string[]) {
	const child = Bun.spawnSync([process.execPath, cli, ...args, "--json"], {
		cwd    : root                                                           ,
		env    : { ...process.env, XDG_CONFIG_HOME: join(root, "user-config") } ,
		stdout : "pipe"                                                         ,
		stderr : "pipe"                                                         ,
	});

	return { status: child.exitCode, output: JSON.parse(child.stdout.toString()) };
}

function inspect(root: string, file: string, source: string) {
	const path = join(root, file);
	writeFileSync(path, source);
	const { status, output } = invoke(root, ["check", "--source", "--file", file]);
	const report = output as CheckOutput;

	expect(readFileSync(path, "utf8")).toBe(source);
	return { status, report, file: report.results[0]! };
}

const MISALIGNED_IMPORTS = 'import { a } from "./a";\nimport { longer } from "./b";\n'                  ;
const ALIGNED_IMPORTS    = 'import      { a      } from "./a" ;\nimport      { longer } from "./b" ;\n' ;

test("public Check locates compact import pairs and reports their alignment and approval independently", () => {
	const root   = workspace()                                       ;
	const before = inspect  (root, "imports.ts", MISALIGNED_IMPORTS) ;
	const after  = inspect  (root, "imports.ts", ALIGNED_IMPORTS   ) ;

	expect(before.status              ).toBe        (1      ) ;
	expect(before.report.syntax.status).toBe        ("valid") ;
	expect(before.file.groups         ).toHaveLength(1      ) ;
	expect(before.file.groups[0]).toMatchObject({
		kind      : "import-declarations" ,
		startLine : 1                     ,
		endLine   : 2                     ,
		rows      : 2                     ,
		state     : "FIXABLE"             ,
	});
	expect(before.file.groups[0]!.axes.map(axis => axis.split("=")[0])).toContain    ("import-from"                                           ) ;
	expect(before.report.formatReadiness.approvalEligible             ).toBe         (false                                                   ) ;
	expect(after.status                                               ).toBe         (0                                                       ) ;
	expect(after.file.groups                                          ).toHaveLength (1                                                       ) ;
	expect(after.file.groups[0]                                       ).toMatchObject({ kind: "import-declarations", state: "PASS", edits: 0 }) ;
});

test("expected-axis coverage recognizes import columns", () => {
	const root = workspace();
	writeFileSync(join(root, "imports.ts"), MISALIGNED_IMPORTS);

	const checked = invoke(root, ["check", "--source", "--file", "imports.ts", "--expect-axis", "import-from"]);
	expect(checked.status).toBe(1);
	expect(checked.output.axisExpectation).toEqual({
		requested: ["import-from"], covered: [{ axis: "import-from", groups: 1, lines: [1] }], missing: [], unknown: [],
	});
});

test("public Check shares a named-import grid across blank lines and default imports", () => {
	const root = workspace();
	const source = [
		'import      { a      } from "./a" ;',
		"",
		'import defaultValue from "./default";',
		'import      { longer } from "./b" ;',
		"",
	].join("\n");
	const checked = inspect(root, "import-section.ts", source);

	expect(checked.status).toBe(0);
	expect(checked.file.groups).toMatchObject([{ kind: "import-declarations", state: "PASS", rows: 2, rowLines: [1, 4] }]);
});

test("public Check keeps imports on either side of comments and side-effect statements apart, and ignores template text", () => {
	const root  = workspace()                                                                      ;
	const decoy = 'const text = `\nimport { x } from "./x";\nimport { another } from "./y";\n`;\n' ;
	const source = [
		'import { a } from "./a";',
		"// This separates different responsibilities.",
		'import { longer } from "./b";',
		'import "./setup";',
		'import { separate } from "./separate";',
		decoy,
	].join("\n");
	const checked = inspect(root, "boundaries.ts", source);

	expect(checked.status         ).toBe   (0                   ) ;
	expect(checked.report.coverage).toBe   ("no-groups-detected") ;
	expect(checked.file.groups    ).toEqual([]                  ) ;
});

test("public Check preserves a multiline named import between compact imports", () => {
	const source = [
		'import { a } from "./a";',
		"import {",
		"  first,",
		"  second,",
		'} from "./elsewhere";',
		'import { longer } from "./b";',
		"",
	].join("\n");
	const checked = inspect(workspace(), "multiline.ts", source);

	expect(checked.status).toBe(0);
	expect(checked.file.groups).toEqual([]);
});

test.each([
	["inline type modifier", 'import { type Info, read } from "./a";\nimport { longer } from "./b";\n'],
	["an oversized named import list", `import { ${"largeName".repeat(14)}, another } from "./a";\nimport { small } from "./b";\n`],
] as const)("public Check suggests an import shape change for %s", (_case, source) => {
	const checked = inspect(workspace(), "structural.ts", source);

	expect(checked.status).toBe(0);
	expect(checked.file.groups).toContainEqual(expect.objectContaining({
		kind: "import-declarations", state: "SUGGEST", edits: 0,
	}));
});

test("public Align leaves an import whose layout is detected but lacks write approval unchanged", () => {
	const root   = workspace()                             ;
	const file   = "imports.ts"                            ;
	const before = inspect(root, file, MISALIGNED_IMPORTS) ;
	const align  = invoke(root, ["align", "--file", file]) ;

	expect(before.file.summary.misaligned        ).toBe(1                   ) ;
	expect(align.status                          ).toBe(2                   ) ;
	expect(align.output.error.code               ).toBe("ALIGN_NOT_ELIGIBLE") ;
	expect(readFileSync(join(root, file), "utf8")).toBe(MISALIGNED_IMPORTS  ) ;
});

test("public Align keeps import bytes and applies separately approved declarations", () => {
	const root   = workspace()                                                                  ;
	const file   = "mixed.ts"                                                                   ;
	const source = MISALIGNED_IMPORTS + "\nconst small=1;\nconst wider=2;\nconst hugeName=3;\n" ;
	const before = inspect(root, file, source)                                                  ;
	const align  = invoke(root, ["align", "--file", file])                                      ;
	const after  = readFileSync(join(root, file), "utf8")                                       ;

	expect(before.file.groups.map(group => group.kind)).toEqual(["import-declarations", "declaration-values"]                                           ) ;
	expect(align.status                               ).toBe   (0                                                                                       ) ;
	expect(align.output.approvals                     ).toEqual(["ts-sourcefile-value-declarations"]                                                    ) ;
	expect(after                                      ).toBe   (MISALIGNED_IMPORTS + "\nconst small    =1 ;\nconst wider    =2 ;\nconst hugeName =3 ;\n") ;
});

test("the shared TypeScript path retains nested declaration columns and return guard priority", () => {
	const source = [
		"const one = build({ id: 1 });",
		"const longName = build({ id: 2 });",
		"const three = build({ id: 3 });",
		"",
		"function pick(a: boolean, longer: boolean, other: boolean) {",
		"  if (a) return 1;",
		"  if (longer) return 2;",
		"  if (other) return 3;",
		"  return 0;",
		"}",
		"",
	].join("\n");
	const checked = inspect(workspace(), "legacy.ts", source);

	expect(checked.status).toBe(1);
	expect(checked.file.groups).toEqual([
		{
			kind: "declaration-equals", startLine: 1, endLine: 3, rows: 3,
			axes: ["equals=15", "call-open-paren=22", "list-arg1-open=23", "list-arg1-close=30", "call-close-paren=31", "semicolon=33"],
			state: "FIXABLE", edits: 8, context: "SourceFile", depth: 0,
		},
		{
			kind: "if-headers-return", startLine: 6, endLine: 8, rows: 3,
			axes: ["if-close-paren=12", "if-return=14"], state: "FIXABLE", edits: 2, context: "Block", depth: 1,
		},
	]);
});

test.each([
	["table.ts", "typescript", "declaration-values", "const a=1;\nconst longer=2;\nconst mid=3;\n"],
	["table.py", "python", "table", "a=1\nlonger=2\nmid=3\n"],
	["table.json", "json", "mapping", '{\n  "a": 1,\n  "longer": 2,\n  "mid": 3\n}\n'],
	["table.yaml", "yaml", "mapping", "a: 1\nlonger: 2\nmid: 3\n"],
	["table.css", "css", "css-declaration", "a {\n  color: red;\n  width: 1px;\n  background: green;\n}\n"],
] as const)("the public source Check returns a structured alignment diagnosis for %s", (file, language, kind, source) => {
	const checked = inspect(workspace(), file, source);

	expect(checked.status              ).toBe(1                ) ;
	expect(checked.report.syntax.status).toBe("valid"          ) ;
	expect(checked.report.coverage     ).toBe("groups-detected") ;
	expect(checked.file).toMatchObject({
		file, language, mode: "check", summary: { groups: 1, misaligned: 1, refused: 0 },
		groups: [{ kind, rows: 3, state: "FIXABLE" }],
	});
});
