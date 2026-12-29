import      {
              existsSync               ,
              lstatSync                ,
              readdirSync
                                         } from "node:fs"                                                        ;
import      { readFileSync, statSync     } from "node:fs"                                                        ;
import      { join, resolve              } from "node:path"                                                      ;
import      { describe, expect, test     } from "bun:test"                                                       ;
import      { AXIS_NOTES, KIND_AXES      } from "@/engine/inspection/languages/typescript/core/13_grid-kinds.ts" ;
import      {
              pluginDrift              ,
              stampMarketplaceVersions
                                         } from "../development/tools/sync-plugin.ts"                            ;

const ROOT                    = resolve(import.meta.dir, "..")                                                               ;
const read                    = (path: string): string => readFileSync(resolve(ROOT, path), "utf8")                          ;
const parseJson               = (path: string): Record<string, unknown> => JSON.parse(read(path)) as Record<string, unknown> ;
const LANGUAGE_DISCOVERY_TEXT = "TypeScript, Python, JSON, YAML, and CSS"                                                    ;

describe("plugin distribution contract", () => {
	test("marketplace version stamping preserves authored JSON layout and unrelated content", () => {
		const source = [
			"{",
			'\t"version": "keep-root",',
			'\t"plugins": [',
			"\t\t{",
			'\t\t\t"name"       : "boxbox",',
			'\t\t\t"description": "literal \\\"version\\\": \\\"0.2.5\\\" stays",',
			'\t\t\t"version"    : "0.2.5"',
			"\t\t},",
			"\t\t{",
			'\t\t\t"name"   : "future",',
			'\t\t\t"version": "9"',
			"\t\t}",
			"\t],",
			'\t"metadata": { "version": "keep-nested" }',
			"}",
			"",
		].join("\n");
		const expected = source
			.replace('\"version\"    : \"0.2.5\"', '\"version\"    : \"123.45.6789\"')
			.replace('\"version\": \"9\"', '\"version\": \"123.45.6789\"');

		const stamped = stampMarketplaceVersions(source, "123.45.6789");

		expect(stamped                                      ).toBe(expected) ;
		expect(stampMarketplaceVersions(stamped, "123.45.6789")).toBe(stamped ) ;
		expect(() => stampMarketplaceVersions('{"plugins":[{"version":', "1.0.0")).toThrow() ;
	});

	test("marketplace version stamping rejects duplicate decoded keys per object", () => {
		const duplicate = '{"plugins":{"shadow":{"version":"0.0.1"}},"plugins":[{"version":"0.2.5"}]}'                       ;
		const escaped   = '{"plugins":[],"\\u0070lugins":[{"version":"0.2.5"}]}'                                             ;
		const siblings  = '{"plugins":[{"name":"first","version":"1"},{"name":"second","version":"2"}]}'                     ;
		const expected  = '{"plugins":[{"name":"first","version":"123.4.56789"},{"name":"second","version":"123.4.56789"}]}' ;

		expect(() => stampMarketplaceVersions(duplicate, "0.2.6")).toThrow("Duplicate marketplace JSON key: plugins") ;
		expect(() => stampMarketplaceVersions(escaped  , "0.2.6")).toThrow("Duplicate marketplace JSON key: plugins") ;
		expect(stampMarketplaceVersions(siblings, "123.4.56789") ).toBe   (expected                                 ) ;
	});

	test("package, Claude and Codex manifests and both marketplaces share name and version", () => {
		const packageJson = parseJson("package.json")                                                                     ;
		const claude      = parseJson("plugin/.claude-plugin/plugin.json")                                                ;
		const codex       = parseJson("plugin/.codex-plugin/plugin.json")                                                 ;
		const entry       = (parseJson(".claude-plugin/marketplace.json").plugins as Array<Record<string, unknown>>)[0]!  ;
		const codexEntry  = (parseJson(".agents/plugins/marketplace.json").plugins as Array<Record<string, unknown>>)[0]! ;

		for (const manifest of [claude, codex]) {
			expect(manifest.name   ).toBe(packageJson.name   ) ;
			expect(manifest.version).toBe(packageJson.version) ;
		}
		expect(entry.name       ).toBe   (packageJson.name                     ) ;
		expect(entry.version    ).toBe   (packageJson.version                  ) ;
		expect(entry.source     ).toBe   ("./plugin"                           ) ;
		expect(codexEntry.name  ).toBe   (packageJson.name                     ) ;
		expect(codexEntry.source).toEqual({ source: "local", path: "./plugin" }) ;
	});

	test("plugin components live inside the plugin folder", () => {
		// Agents are discovered from the default location: with an agents array in the manifest, Claude Code 2.1.286 did not detect the inspector.
		expect(parseJson("plugin/.claude-plugin/plugin.json").agents).toBeUndefined();
		for (const path of ["agents/readability-inspector.md", "skills/boxbox/SKILL.md", "hooks/hooks.json", "scripts/boxbox", "README.md"]) expect(existsSync(resolve(ROOT, "plugin", path))).toBe(true);
		expect(statSync(resolve(ROOT, "plugin/scripts/boxbox")).mode & 0o111               ).not.toBe(0   ) ;
		expect(existsSync(resolve(ROOT, "development/skills/boxbox/SKILL.md")             ))    .toBe(true) ;
		expect(existsSync(resolve(ROOT, "development/agents/readability-inspector.md") )   )    .toBe(true) ;
		expect(existsSync(resolve(ROOT, "development/codex/readability-inspector.toml"))   )    .toBe(true) ;
	});

	test("the development skill and the shipped plugin introduce the same five public languages", () => {
		for (const description of [String(parseJson("package.json").description), read("development/skills/boxbox/SKILL.md").split("---", 3)[1] ?? ""]) {
			expect(description).toContain(LANGUAGE_DISCOVERY_TEXT);
		}
		const published = [
			String(parseJson("plugin/.claude-plugin/plugin.json").description),
			String(parseJson("plugin/.codex-plugin/plugin.json").description),
			String((parseJson(".claude-plugin/marketplace.json").plugins as Array<Record<string, unknown>>)[0]!.description),
			read("plugin/skills/boxbox/SKILL.md").split("---", 3)[1] ?? "",
		];
		for (const description of published) for (const language of ["TypeScript", "Python", "JSON", "YAML", "CSS"]) expect(description).toContain(language);
	});

	test("first use separates default alignment, session diagnosis and usage reports", () => {
		for (const host of ["claude", "codex"]) {
			const description = String(parseJson(`plugin/.${host}-plugin/plugin.json`).description);
			expect(description).toContain("Default alignment covers selected TypeScript declarations and Python assignments");
		}

		const skill = read("plugin/skills/boxbox/SKILL.md");

		const discovery = skill.slice(skill.indexOf("## First request"), skill.indexOf("## Choose"));

		expect(discovery).toContain("doctor --codex --json"     ) ;
		expect(discovery).toContain("checks.codexHooks.delivery") ;
		expect(discovery).toContain("preview only"              ) ;

		expect(discovery).not.toContain("monitor --project");

		for (const path of ["README.md", "README.ko.md", "README.zh-CN.md"]) {
			const guide = read(path);
			expect(guide).toContain("`sample.ts`");
			expect(guide).toContain("docs/user/modes.md#first-check-and-alignment");
		}
	});

	test("workflow instructions ship beside a compact skill and resolve their links locally", () => {
		const folder = "plugin/skills/boxbox"     ;
		const entry  = read(`${folder}/SKILL.md`) ;
		const topics = [
			["authoring", "axisExpectation"],
			["inspection", "request_alignment_approval"],
			["reporting", "alignmentEdits"]
		] as const;

		expect(Buffer.byteLength(entry)).toBeLessThan(14_000);
		expect(entry).toContain("request_rule_approval");
		for (const [name, marker] of topics) {
			const path = `references/${name}.md`   ;
			const body = read(`${folder}/${path}`) ;
			expect(entry)    .toContain(`](${path})`) ;
			expect(entry).not.toContain(marker      ) ;
			expect(body )    .toContain(marker      ) ;
			for (const [, link] of body.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/gu)) {
				expect(existsSync(join(ROOT, folder, "references", link))).toBe(true);
			}
		}
	});

	test("the plugin folder does not drift from the single source", () => {
		expect(pluginDrift()).toEqual([]);
	});

	test("pre- and post-tool inspection includes host-normalized shell calls and excludes unrelated tools", () => {
		const hooks   = JSON.parse(read("product/plugin/hooks/hooks.json")) as { hooks: { PreToolUse: Array<{ matcher: string }>; PostToolUse: Array<{ matcher: string }> } }         ;
		const matches = (tool: string): boolean => [hooks.hooks.PreToolUse, hooks.hooks.PostToolUse].every(groups => groups.some(group => new RegExp(group.matcher, "u").test(tool))) ;

		// Codex exec_command and completed write_stdin report the canonical hook name Bash.
		for (const tool of ["Write", "Edit", "MultiEdit", "apply_patch", "Bash"]) expect(matches(tool), tool).toBe(true);
		for (const tool of ["Read", "Glob", "Grep", "update_plan", "mcp__fs__read_file", "TodoWrite", "NotebookEdit", "BashOutput"]) expect(matches(tool), tool).toBe(false);
	});

	test("hooks call only the shim inside the plugin, and the shim requires an explicit local engine", () => {
		const hooks    = JSON.parse(read("plugin/hooks/hooks.json")) as { hooks: Record<string, Array<{ hooks: Array<{ command: string }> }>> } ;
		const commands = Object.values(hooks.hooks).flat().flatMap(entry => entry.hooks.map(hook => hook.command))                              ;
		expect(commands.length).toBe(5);
		for (const command of commands) expect(command).toMatch(/^"\$\{CLAUDE_PLUGIN_ROOT\}"\/scripts\/boxbox hook (session|pre|post|stop|approval) --dynamic$/u);
		expect(read("plugin/scripts/boxbox")).toContain('exec node "$BOXBOX_CLI" "$@"');
		expect(read("plugin/scripts/boxbox")).not.toContain("exec npx");
	});

	test("the plugin folder stays within the directory submission limits", () => {
		const files = readdirSync(resolve(ROOT, "plugin"), { recursive: true, withFileTypes: true }).filter(entry => !entry.isDirectory());
		expect(files.length).toBeLessThanOrEqual(512);
		for (const entry of files) {
			const path = join(entry.parentPath, entry.name);
			expect(lstatSync(path).isSymbolicLink()         )    .toBe        (false     ) ;
			expect(statSync(path).size                      )    .toBeLessThan(256 * 1024) ;
			expect([".DS_Store", "Thumbs.db", "desktop.ini"]).not.toContain   (entry.name) ;
		}
	});

	test("shipped docs never instruct running a nonexistent repository test", () => {
		const skill = read("development/skills/boxbox/SKILL.md");
		expect(skill).not.toContain("test/code-readability-tools.test.ts");
	});

	test("every table-kind axis has a human-readable note", () => {
		for (const axes of Object.values(KIND_AXES)) {
			for (const axis of [...axes.gap, ...axes.insert]) expect(AXIS_NOTES[axis.replaceAll("{i}", "")]).toBeDefined();
		}
	});
});
