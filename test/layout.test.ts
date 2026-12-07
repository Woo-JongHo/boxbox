import      { afterEach, expect, test                      } from "bun:test"                             ;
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
import      { tmpdir                                       } from "node:os"                              ;
import      { join, resolve                                } from "node:path"                            ;
import      {
              containedRelative                          ,
              languageNamingViolations                   ,
              legacyToolViolations                       ,
              layoutViolations
                                                           } from "../development/tools/check-layout.ts" ;
import      { expectedPluginFiles, pluginDrift, syncPlugin } from "../development/tools/sync-plugin.ts"  ;

const ROOT                = resolve(import.meta.dir, "..") ;
const temporary: string[] = []                             ;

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
	const paths     = ["product/plugin/.claude-plugin/plugin.json", "product/plugin/.codex-plugin/plugin.json", "product/packages/cli/package.json", "product/packages/node/package.json"] ;
	const originals = paths.map(path => readFileSync(join(root, path), "utf8"))                                                                                                            ;
	const manifest  = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))                                                                                                         ;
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
	const root = workspace()                                         ;
	const role = join     (root, "product/engine/inspection/tables") ;
	mkdirSync(role, { recursive: true });
	writeFileSync(join(role, "columns.ts"), "export const columns = true;\n");

	const file = join(role, "inspect.ts");
	writeFileSync(file, 'import("@/engine/inspection/tables/columns.ts");\n');
	expect(layoutViolations(root)).toEqual([]);
	writeFileSync(file, 'import type { Data } from "../../../../development/private.ts";\n');
	expect(layoutViolations(root)).toEqual(["product/engine/inspection/tables/inspect.ts: product dependency escapes product/: ../../../../development/private.ts"]);
	writeFileSync(file, 'import "./columns.ts";\n');
	expect(layoutViolations(root)).toEqual(["product/engine/inspection/tables/inspect.ts: runtime module must use @/ alias: ./columns.ts"]);
});

test("session startup consumes workflow state and runtime roles stay independent of entry adapters", () => {
	const root = workspace();
	for (const folder of ["engine/workflow/session", "engine/connection", "packages/cli"]) mkdirSync(join(root, "product", folder), { recursive: true });
	writeFileSync(join(root, "product/packages/cli/hooks.ts"), 'export {};\n');
	writeFileSync(join(root, "product/engine/workflow/session/state.ts"), 'import "@/engine/connection/ready.ts";\n');
	writeFileSync(join(root, "product/engine/connection/ready.ts"), 'import "@/engine/workflow/session/state.ts";\nimport "@/packages/cli/hooks.ts";\n');
	expect([...layoutViolations(root)].sort()).toEqual([
		"product/engine/connection/ready.ts: runtime module depends on an entry adapter: @/packages/cli/hooks.ts",
		"product/engine/workflow/session/state.ts: runtime module depends on an entry adapter: @/engine/connection/ready.ts",
	]);
});

test("product aliases reject missing targets, escapes and symbolic paths", () => {
	const root = workspace();
	mkdirSync(join(root, "product/engine/inspection/tables"), { recursive: true });
	writeFileSync(join(root, "private.ts"), "export const privateValue = true;\n");
	writeFileSync(join(root, "product/engine/inspection/leak.ts"), 'import "@/missing.ts";\nimport "@/../private.ts";\nconst missing = import("@/dynamic-missing.ts");\n');
	expect(layoutViolations(root)).toEqual([
		"product/engine/inspection/leak.ts: invalid product alias @/missing.ts",
		"product/engine/inspection/leak.ts: invalid product alias @/../private.ts",
		"product/engine/inspection/leak.ts: invalid product alias @/dynamic-missing.ts",
	]);
	const outside = join(root, "outside.ts");
	writeFileSync(outside, "export const outside = true;\n");
	symlinkSync(outside, join(root, "product/engine/inspection/tables/linked.ts"));
	writeFileSync(join(root, "product/engine/inspection/leak.ts"), 'import "@/engine/inspection/tables/linked.ts";\n');
	expect(layoutViolations(root)).toContain("product/engine/inspection/leak.ts: invalid product alias @/engine/inspection/tables/linked.ts");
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
		"typescript/tools/00_hover.mjs",
		"typescript/core/11_grid-tokens.ts",
		"typescript/inspect.ts",
		"typescript/core/check-order.ts",
		"typescript/functions/parameters.ts",
		"typescript/imports/declarations.ts",
		"python/tools/00_parse.ts",
		"python/core/03_profile.ts",
		"python/inspect.ts",
		"python/control-flow/returns.ts",
		"css/inspect.ts",
		"css/declarations/layout.ts",
		"structured/inspect.ts",
		"structured/mappings/layout.ts",
	]) {
		const path = join(root, "product/engine/inspection/languages", file);
		mkdirSync(resolve(path, ".."), { recursive: true });
		writeFileSync(path, "export const ready = true;\n");
	}
	expect(languageNamingViolations(root)).toEqual([]);
});

test.each([
	["unexpected root module", ["typescript/tool.ts"], "expected inspect.ts at the adapter root"],
	["duplicate ID", ["typescript/tools/00_one.ts", "typescript/tools/00_two.mjs"], "duplicate language tool ID 00"],
	["numbered TypeScript root file", ["typescript/00_hover.mjs"], "expected inspect.ts at the adapter root"],
	["tool in core", ["typescript/core/00_hover.mjs"], "outside the typescript/core range"],
	["core module in tools", ["typescript/tools/11_grid-tokens.ts"], "outside the typescript/tools range"],
	["core ID gap", ["typescript/core/11_first.ts", "typescript/core/13_third.ts"], "IDs must be contiguous from 11"],
	["numbered Python root file", ["python/00_parse.ts"], "expected inspect.ts at the adapter root"],
	["Python ID gap", ["python/tools/00_one.ts", "python/tools/02_three.ts"], "language tool IDs must be contiguous from 00"],
	["Python core ID gap", ["python/core/03_one.ts", "python/core/05_three.ts"], "language tool IDs must be contiguous from 03"],
	["extra structured root module", ["structured/00_index.ts"], "expected inspect.ts at the adapter root"],
	["missing inspection entry point", ["css/declarations/layout.ts"], "missing inspect.ts"],
	["nested directory", ["typescript/deep/00_tool.ts"], "unexpected language directory"],
	["nested category", ["python/imports/deep/declarations.ts"], "unexpected language directory"],
	["numbered check", ["python/imports/00_declarations.ts"], "expected a named .ts check module"],
	["checks outside code adapters", ["css/control-flow/returns.ts"], "unexpected language directory"],
] as const)("language tool policy rejects %s", (_label, files, reason) => {
	const root = workspace();
	for (const file of files) {
		const path = join(root, "product/engine/inspection/languages", file);
		mkdirSync(resolve(path, ".."), { recursive: true });
		writeFileSync(path, "export const ready = true;\n");
	}
	expect(languageNamingViolations(root).join("\n")).toContain(reason);
});

test("engine roles coexist with the established development tool entrypoints", () => {
	const root   = workspace()                       ;
	const engine = join     (root, "product/engine") ;
	for (const file of ["01_report.ts", "inspection/languages/typescript/tools/00_parse.ts", "typescript/00_parse.ts", "inspection/languages/python/tools/00_parse.ts", "python/00_parse.ts", "workflow/session/state.ts", "session.ts"]) {
		const path = join(engine, file);
		mkdirSync(resolve(path, ".."), { recursive: true });
		writeFileSync(path, "export {};\n");
	}
	expect(legacyToolViolations(root)).toEqual(["product/engine/session.ts: unexpected legacy tool"]);
});

test("product rules hold data and engine rules own its runtime implementation", () => {
	const root = workspace();
	for (const file of ["rules/base/defaults.json", "engine/rules/registry.ts", "rules/registry.ts", "workflow/check.ts"]) {
		const path = join(root, "product", file);
		mkdirSync(resolve(path, ".."), { recursive: true });
		writeFileSync(path, file.endsWith(".json") ? "{}\n" : "export {};\n");
	}
	expect([...layoutViolations(root)].sort()).toEqual([
		"product/rules/registry.ts: rule data directory contains a non-data file",
		"product/workflow/check.ts: runtime role belongs under product/engine/",
	]);
});
