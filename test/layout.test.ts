import      { PUBLIC_LANGUAGES        } from "../product/engine/contracts/language.ts" ;
import      { afterEach, expect, test } from "bun:test"                                ;
import      {
              cpSync                                     ,
              existsSync                                 ,
              mkdirSync                                  ,
              mkdtempSync                                ,
              readFileSync                               ,
              rmSync                                     ,
              symlinkSync                                ,
              writeFileSync                              ,
                                                           } from "node:fs"                              ;
import      { tmpdir                  } from "node:os"                                 ;
import      { dirname, join, resolve  } from "node:path"                               ;
import      {
              engineStructureViolations                  ,
              containedRelative                          ,
              languageNamingViolations                   ,
              legacyToolViolations                       ,
              layoutViolations
                                                           } from "../development/tools/check-layout.ts" ;
import      { expectedPluginFiles, pluginDrift, syncPlugin } from "../development/tools/sync-plugin.ts"  ;

const ROOT                = resolve(import.meta.dir, "..");
const temporary: string[] = [];

afterEach(() => {
	for (const path of temporary.splice(0)) rmSync(path, { recursive: true, force: true });
});

function workspace(): string {
	const path = mkdtempSync(join(tmpdir(), "boxbox-layout-"));
	temporary.push(path);
	return path;
}

test("relative containment handles Windows separators and cross-drive paths", () => {
	expect(containedRelative("common\\table-engine.ts"       )).toBe(true ) ;
	expect(containedRelative("..\\outside.ts"                )).toBe(false) ;
	expect(containedRelative("nested\\..\\..\\outside.ts" )   ).toBe(false) ;
	expect(containedRelative("D:\\outside.ts", true          )).toBe(false) ;
});

test("a version bump stamps generated manifests without modifying product templates", () => {
	const root = workspace();
	for (const path of ["product", "package.json", ".claude-plugin", "development/agents", "development/codex"]) cpSync(join(ROOT, path), join(root, path), { recursive: true });
	const paths     = ["product/plugin/.claude-plugin/plugin.json", "product/plugin/.codex-plugin/plugin.json", "product/packages/cli/package.json", "product/packages/node/package.json"];
	const originals = paths.map(path => readFileSync(join(root, path), "utf8"));
	const manifest  = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
	manifest.version = "9.8.7";
	writeFileSync(join(root, "package.json"), JSON.stringify(manifest));
	syncPlugin(root);
	for (const path of ["plugin/.claude-plugin/plugin.json", "plugin/.codex-plugin/plugin.json"]) expect(JSON.parse(readFileSync(join(root, path), "utf8")).version).toBe("9.8.7");
	expect(paths.map(path => readFileSync(join(root, path), "utf8"))      ).toEqual  (originals                            ) ;
	expect(readFileSync(join(root, "product/packages/cli/cli.ts"), "utf8")).toContain('export const CLI_VERSION = "9.8.7";') ;
	expect(pluginDrift(root)                                              ).toEqual  ([]                                   ) ;
});

test("dangling output links never create external files or directories", () => {
	const root = workspace();
	for (const path of ["product", "package.json", ".claude-plugin", "development/agents", "development/codex"]) cpSync(join(ROOT, path), join(root, path), { recursive: true });
	syncPlugin(root);
	const outsideFile = join(root, "external-file");
	rmSync(join(root, "plugin/README.md"));
	symlinkSync(outsideFile, join(root, "plugin/README.md"));
	expect(pluginDrift(root)      ).toContain("plugin/README.md"        ) ;
	expect(() => syncPlugin(root) ).toThrow  ("Refusing symbolic output") ;
	expect(existsSync(outsideFile)).toBe     (false                     ) ;
	rmSync(join(root, "plugin"), { recursive: true });
	const outsideDirectory = join(root, "external-directory");
	symlinkSync(outsideDirectory, join(root, "plugin"));
	expect(pluginDrift(root)           ).toContain("plugin"                           ) ;
	expect(() => syncPlugin(root)      ).toThrow  ("Unexpected generated plugin files") ;
	expect(existsSync(outsideDirectory)).toBe     (false                              ) ;
});

test("runtime dependencies resolve through the product alias and remain inside the product", () => {
	expect(layoutViolations()).toEqual([]);
	const root = workspace()                                           ;
	const role = join     (root, "product/engine/inspection/grouping") ;
	mkdirSync(role, { recursive: true });
	writeFileSync(join(role, "columns.ts"), "export const columns = true;\n");

	const file = join(role, "inspect.ts");
	writeFileSync(file, 'import("@/engine/inspection/grouping/columns.ts");\n');
	expect(layoutViolations(root)).toEqual([]);
	writeFileSync(file, 'import type { Data } from "../../../../development/private.ts";\n');
	expect(layoutViolations(root)).toEqual(["product/engine/inspection/grouping/inspect.ts: product dependency escapes product/: ../../../../development/private.ts"]);
	writeFileSync(file, 'import "./columns.ts";\n');
	expect(layoutViolations(root)).toEqual(["product/engine/inspection/grouping/inspect.ts: runtime module must use @/ alias: ./columns.ts"]);
});

test("inspection cannot import a writer, including through a development command", () => {
	const root   = workspace()                       ;
	const engine = join     (root, "product/engine") ;
	mkdirSync(join(engine, "inspection"), { recursive: true });
	for (const file of ["changes/line-aligner.ts", "pipeline/07_apply.ts", "tools/python/02_align-tables.ts"]) {
		const path = join(engine, file);
		mkdirSync(resolve(path, ".."), { recursive: true });
		writeFileSync(path, "export {};\n");
		writeFileSync(join(engine, "inspection/reader.ts"), `import "@/engine/${file}";\n`);
		expect(layoutViolations(root)).toEqual([
			`product/engine/inspection/reader.ts: inspection depends on a writer or tool: @/engine/${file}`,
		]);
	}
});

test("session startup consumes workflow state and runtime roles stay independent of entry adapters", () => {
	const root = workspace();
	for (const folder of ["engine/workflow/session", "packages/cli"]) mkdirSync(join(root, "product", folder), { recursive: true });
	writeFileSync(join(root, "product/packages/cli/hooks.ts"), 'export {};\n');
	writeFileSync(join(root, "product/engine/workflow/session/state.ts"), 'import "@/engine/workflow/connection.ts";\n');
	writeFileSync(join(root, "product/engine/workflow/connection.ts"), 'import "@/engine/workflow/session/state.ts";\nimport "@/packages/cli/hooks.ts";\n');
	const violations = layoutViolations(root);
	expect(violations.filter(message => message.startsWith("engine dependency cycle:"))).toHaveLength(1);
	expect(violations.filter(message => !message.startsWith("engine dependency cycle:")).sort()).toEqual([
		"product/engine/workflow/connection.ts: runtime module depends on an entry adapter: @/packages/cli/hooks.ts",
		"product/engine/workflow/session/state.ts: runtime module depends on an entry adapter: @/engine/workflow/connection.ts",
	]);
});

test("product aliases reject missing targets, escapes and symbolic paths", () => {
	const root = workspace();
	mkdirSync(join(root, "product/engine/inspection/grouping"), { recursive: true });
	writeFileSync(join(root, "private.ts"), "export const privateValue = true;\n");
	writeFileSync(join(root, "product/engine/inspection/leak.ts"), 'import "@/missing.ts";\nimport "@/../private.ts";\nconst missing = import("@/dynamic-missing.ts");\n');
	expect(layoutViolations(root)).toEqual([
		"product/engine/inspection/leak.ts: invalid product alias @/missing.ts",
		"product/engine/inspection/leak.ts: invalid product alias @/../private.ts",
		"product/engine/inspection/leak.ts: invalid product alias @/dynamic-missing.ts",
	]);
	const outside = join(root, "outside.ts");
	writeFileSync(outside, "export const outside = true;\n");
	symlinkSync(outside, join(root, "product/engine/inspection/grouping/linked.ts"));
	writeFileSync(join(root, "product/engine/inspection/leak.ts"), 'import "@/engine/inspection/grouping/linked.ts";\n');
	expect(layoutViolations(root)).toContain("product/engine/inspection/leak.ts: invalid product alias @/engine/inspection/grouping/linked.ts");
});

test("the entire marketplace plugin regenerates from product sources and detects manual changes", () => {
	const root = workspace();
	for (const path of ["product", "package.json", ".claude-plugin", "development/agents", "development/codex"]) cpSync(join(ROOT, path), join(root, path), { recursive: true });
	expect(existsSync(join(root, "plugin"))).toBe           (false) ;
	expect(syncPlugin(root)                ).toBeGreaterThan(0    ) ;
	expect(pluginDrift(root)               ).toEqual        ([]   ) ;
	for (const [path, content] of expectedPluginFiles(ROOT)) if (path.startsWith("plugin/")) expect(readFileSync(join(root, path), "utf8")).toBe(content);
	const source = join(root, "product/plugin/README.md");
	writeFileSync(source, readFileSync(source, "utf8") + "\nSource update.\n");
	expect(pluginDrift(root)).toContain("plugin/README.md");
	syncPlugin(root);
	expect(readFileSync(join(root, "plugin/README.md"), "utf8")).toContain("Source update.");
	writeFileSync(join(root, "plugin/README.md"), "Manual output edit.\n");
	expect(pluginDrift(root)).toContain("plugin/README.md");
	syncPlugin(root);
	expect(syncPlugin(root)).toBe(0);
	writeFileSync(join(root, "plugin/private.txt"), "Keep this unexpected file.\n");
	expect(pluginDrift(root)                                     ).toContain("plugin/private.txt"               ) ;
	expect(() => syncPlugin(root)                                ).toThrow  ("Unexpected generated plugin files") ;
	expect(readFileSync(join(root, "plugin/private.txt"), "utf8")).toBe     ("Keep this unexpected file.\n"     ) ;
});

test("language adapters accept named checks beside independent numbered tools", () => {
	expect(languageNamingViolations()).toEqual([]);
	const root = workspace();
	expect(languageNamingViolations(root)).toEqual([]);
	for (const file of [
		"../tools/typescript/00_hover.mjs",
		"typescript/03_detect/grid-tokens.ts",
		"typescript/adapter.ts",
		"typescript/03_detect/group.ts",
		"typescript/03_detect/check-order.ts",
		"typescript/03_detect/functions/parameters.ts",
		"typescript/03_detect/imports/declarations.ts",
		"../tools/python/00_parse.ts",
		"python/04_plan/profile.ts",
		"python/adapter.ts",
		"python/03_detect/structure.ts",
		"java/adapter.ts",
		"java/02_parse/source.ts",
		"java/03_detect/tables.ts",
		"java/04_plan/alignment.ts",
		"java/06_verify/preservation.ts",
		"css/adapter.ts",
		"css/04_plan.ts",
		"json/adapter.ts",
		"yaml/adapter.ts",
		"yaml/02_parse.ts",
	]) {
		const path = join(root, "product/engine/languages", file);
		mkdirSync(resolve(path, ".."), { recursive: true });
		writeFileSync(path, "export const ready = true;\n");
	}
	expect(languageNamingViolations(root)).toEqual([]);
});

test.each([
	["unexpected root module", ["typescript/tool.ts"], "expected adapter.ts at the adapter root"],
	["duplicate ID", ["../tools/typescript/00_one.ts", "../tools/typescript/00_two.mjs"], "duplicate language tool ID 00"],
	["numbered TypeScript root file", ["typescript/00_hover.mjs"], "expected adapter.ts at the adapter root"],
	["tool in core", ["typescript/03_detect/00_hover.mjs"], "expected a named .ts check module"],
	["core module in tools", ["../tools/typescript/11_grid-tokens.ts"], "outside the typescript range"],
	["numbered TypeScript implementation", ["typescript/03_detect/11_first.ts", "typescript/03_detect/13_third.ts"], "expected a named .ts check module"],
	["monolithic Java planner", ["java/adapter.ts", "java/04_plan.ts"], "expected adapter.ts at the adapter root"],
	["numbered Python root file", ["python/00_parse.ts"], "expected adapter.ts at the adapter root"],
	["Python ID gap", ["../tools/python/00_one.ts", "../tools/python/02_three.ts"], "language tool IDs must be contiguous from 00"],
	["retired Python core", ["python/core/03_one.ts", "python/core/05_three.ts"], "unexpected language directory"],
	["extra JSON root module", ["json/00_index.ts"], "expected adapter.ts at the adapter root"],
	["missing inspection entry point", ["css/04_plan.ts"], "missing adapter.ts"],
	["nested directory", ["typescript/deep/00_tool.ts"], "unexpected language directory"],
	["nested category", ["python/03_detect/deep/declarations.ts"], "unexpected language directory"],
	["numbered check", ["python/03_detect/00_declarations.ts"], "expected a named .ts check module"],
	["checks outside code adapters", ["css/control-flow/returns.ts"], "unexpected language directory"],
] as const)("language tool policy rejects %s", (_label, files, reason) => {
	const root = workspace();
	for (const file of files) {
		const path = join(root, "product/engine/languages", file);
		mkdirSync(resolve(path, ".."), { recursive: true });
		writeFileSync(path, "export const ready = true;\n");
	}
	expect(languageNamingViolations(root).join("\n")).toContain(reason);
});

test("language tools cannot be duplicated in legacy engine directories", () => {
	const root   = workspace()                       ;
	const engine = join     (root, "product/engine") ;
	for (const file of ["01_report.ts", "tools/typescript/00_parse.ts", "typescript/00_parse.ts", "tools/python/00_parse.ts", "python/00_parse.ts", "workflow/session/state.ts", "session.ts"]) {
		const path = join(engine, file);
		mkdirSync(resolve(path, ".."), { recursive: true });
		writeFileSync(path, "export {};\n");
	}
	expect([...legacyToolViolations(root)].sort()).toEqual([
		"product/engine/python/00_parse.ts: unexpected legacy tool",
		"product/engine/session.ts: unexpected legacy tool",
		"product/engine/typescript/00_parse.ts: unexpected legacy tool",
	]);
});

test("product rules hold data and engine rules own its runtime implementation", () => {
	const root = workspace();
	for (const file of ["rules/base/defaults.json", "engine/rules/registry/registry.ts", "rules/registry.ts", "workflow/check.ts"]) {
		const path = join(root, "product", file);
		mkdirSync(resolve(path, ".."), { recursive: true });
		writeFileSync(path, file.endsWith(".json") ? "{}\n" : "export {};\n");
	}
	expect([...layoutViolations(root)].sort()).toEqual([
		"product/rules/registry.ts: rule data directory contains a non-data file",
		"product/workflow/check.ts: runtime role belongs under product/engine/",
	]);
});

test("the engine owns eight steps, six adapters and dedicated responsibility folders", () => {
	expect(engineStructureViolations()).toEqual([]);
	const root = workspace();
	mkdirSync(join(root, "product/engine/inspection/languages"), { recursive: true });
	const problems = engineStructureViolations(root);
	expect(problems).toContain("missing engine module: pipeline/07_apply.ts"     ) ;
	expect(problems).toContain("missing engine module: languages/yaml/adapter.ts") ;
	expect(problems).toContain("missing engine role: rules/approval"             ) ;
	expect(problems).toContain("unexpected engine path: inspection/languages"    ) ;
});

test("a shared contract cannot pull an implementation into every language", () => {
	const root   = workspace()                       ;
	const engine = join     (root, "product/engine") ;
	mkdirSync(join(engine, "contracts"), { recursive: true });
	mkdirSync(join(engine, "pipeline"));
	writeFileSync(join(engine, "pipeline/04_plan.ts"), "export type Plan = string;");
	writeFileSync(join(engine, "contracts/example.ts"), 'import type { Plan } from "@/engine/pipeline/04_plan.ts";');
	expect(layoutViolations(root)).toEqual([
		"product/engine/contracts/example.ts: contract depends on runtime implementation: @/engine/pipeline/04_plan.ts",
	]);
});

test("engine dependencies stay acyclic even through erased type imports", () => {
	const root   = workspace()                                 ;
	const folder = join     (root, "product/engine/contracts") ;
	mkdirSync(folder, { recursive: true });
	writeFileSync(join(folder, "a.ts"), 'import type { B } from "@/engine/contracts/b.ts"; export interface A { b: B }');
	writeFileSync(join(folder, "b.ts"), 'import type { A } from "@/engine/contracts/a.ts"; export interface B { a: A }');
	const failures = layoutViolations(root);
	expect(failures   ).toHaveLength(1                        ) ;
	expect(failures[0]).toContain   ("engine dependency cycle") ;
	expect(failures[0]).toContain   ("contracts/a.ts"         ) ;
	expect(failures[0]).toContain   ("contracts/b.ts"         ) ;
});

test("language independence includes erased type imports", () => {
	const root = workspace();
	for (const file of ["typescript/adapter.ts", "python/types.ts"]) {
		const path = join(root, "product/engine/languages", file);
		mkdirSync(resolve(path, ".."), { recursive: true });
		writeFileSync(path, "export {};\n");
	}
	writeFileSync(join(root, "product/engine/languages/typescript/adapter.ts"), 'import type { View } from "@/engine/languages/python/types.ts";');
	expect(layoutViolations(root)).toEqual(["product/engine/languages/typescript/adapter.ts: language depends on a sibling language: @/engine/languages/python/types.ts"]);
});

test.each([
	'import { writeFileSync as save } from "node:fs"; save("target", "value");',
	'import * as fs from "node:fs/promises"; fs.writeFile("target", "value");',
	'await Bun.write("target", "value");',
])("language adapters cannot directly write files: %s", source => {
	const root = workspace()                                                 ;
	const path = join     (root, "product/engine/languages/json/adapter.ts") ;
	mkdirSync(resolve(path, ".."), { recursive: true });
	writeFileSync(path, source);
	expect(layoutViolations(root).join("\n")).toContain("language implementation writes to the filesystem");
});

test("the pipeline rejects legacy and invented stages", () => {
	const root   = workspace()                                ;
	const folder = join     (root, "product/engine/pipeline") ;
	mkdirSync(folder, { recursive: true });
	for (const file of ["04_group.ts", "05_measure.ts", "09_apply.ts", "09_extra.ts"]) writeFileSync(join(folder, file), "export {};");
	const failures = engineStructureViolations(root);
	for (const file of ["04_group.ts", "05_measure.ts", "09_apply.ts", "09_extra.ts"]) expect(failures).toContain("unexpected engine path: pipeline/" + file);
});

test("every public language requires an adapter without requiring pass-through stage files", () => {
	const root = workspace();
	for (const language of PUBLIC_LANGUAGES) {
		expect(engineStructureViolations(root)).toContain(`missing engine module: languages/${language}/adapter.ts`);
		const folder = join(root, "product/engine/languages", language);
		mkdirSync(folder, { recursive: true });
		writeFileSync(join(folder, "adapter.ts"), "export const adapter = { parse() {}, detect() {}, plan() {}, verify() {} };\n");
	}
	expect(languageNamingViolations(root)).toEqual([]);
	for (const language of PUBLIC_LANGUAGES) expect(engineStructureViolations(root)).not.toContain(`missing engine module: languages/${language}/adapter.ts`);
});

test("Python language implementations cannot write source files", () => {
	const root = workspace()                                                            ;
	const path = join     (root, "product/engine/languages/python/02_parse/analyze.py") ;
	mkdirSync(resolve(path, ".."), { recursive: true });
	writeFileSync(path, 'with open("target.py", "w") as target: target.write("changed")\n');
	expect(layoutViolations(root)).toEqual(["product/engine/languages/python/02_parse/analyze.py: language implementation writes to the filesystem"]);
});

test("the pure core has no adapter, host, filesystem or verification dependencies", () => {
	const root = workspace()                                     ;
	const core = join     (root, "product/engine/core/planning") ;
	mkdirSync(core, { recursive: true });
	for (const file of ["engine/languages/java/adapter.ts", "host/cli/commands.ts", "engine/verification/source.ts"]) {
		const path = join(root, "product", file);
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, "export {};\n");
		writeFileSync(join(core, "plan.ts"), `import type { Context } from "@/${file}";`);
		expect(layoutViolations(root)).toEqual([`product/engine/core/planning/plan.ts: core depends on another runtime role: @/${file}`]);
	}
	for (const specifier of ["node:fs", "yaml"]) {
		writeFileSync(join(core, "plan.ts"), `import "${specifier}";`);
		expect(layoutViolations(root)).toEqual([`product/engine/core/planning/plan.ts: external dependency in core: ${specifier}`]);
	}
});

test("host and writer imports cannot enter the engine through shared roles", () => {
	const root = workspace();
	for (const folder of ["host/cli", "engine/verification", "engine/changes/writing", "engine/workflow", "engine/languages/shared", "engine/languages/python"]) {
		mkdirSync(join(root, "product", folder), { recursive: true });
	}
	const put = (path: string, source: string) => writeFileSync(join(root, "product", path), source);
	put("host/cli/commands.ts", "export {};");
	put("engine/changes/writing/atomic-write.ts", "export {};");
	put("engine/languages/python/adapter.ts", 'import "@/engine/languages/shared/document.ts";');
	put("engine/languages/shared/document.ts", 'import "@/engine/languages/python/adapter.ts";');
	put("engine/workflow/request.ts", 'import "@/host/cli/commands.ts";');
	put("engine/verification/unsafe.ts", 'import "@/engine/changes/writing/atomic-write.ts";');

	expect(layoutViolations(root).filter(item => !item.startsWith("engine dependency cycle:")).sort()).toEqual([
		"product/engine/languages/shared/document.ts: language depends on a sibling language: @/engine/languages/python/adapter.ts",
		"product/engine/verification/unsafe.ts: verification depends on an execution path: @/engine/changes/writing/atomic-write.ts",
		"product/engine/workflow/request.ts: runtime module depends on an entry adapter: @/host/cli/commands.ts",
	]);
});

test("verification may read snapshots but cannot import filesystem writes", () => {
	const root   = workspace()                                    ;
	const folder = join     (root, "product/engine/verification") ;
	const path   = join     (folder, "verify.ts"                ) ;
	mkdirSync(folder, { recursive: true });

	writeFileSync(path, 'import { readFileSync } from "node:fs";');
	expect(layoutViolations(root)).toEqual([]);

	writeFileSync(path, 'import { writeFileSync as persist } from "node:fs";');
	expect(layoutViolations(root)).toEqual(["product/engine/verification/verify.ts: verification writes to the filesystem"]);
});
