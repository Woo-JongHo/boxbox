import      {
              afterAll      ,
              beforeAll     ,
              expect        ,
              test          ,
                              } from "bun:test"           ;
import      { spawn, spawnSync } from "node:child_process" ;
import      { createHash      } from "node:crypto"        ;
import      {
              chmodSync     ,
              cpSync        ,
              existsSync    ,
              lstatSync     ,
              mkdirSync     ,
              mkdtempSync   ,
              readFileSync  ,
              readdirSync   ,
              realpathSync  ,
              rmSync        ,
              symlinkSync   ,
              writeFileSync ,
                              } from "node:fs"            ;
import      { tmpdir          } from "node:os"            ;
import      { join, resolve   } from "node:path"          ;
import      { pathToFileURL   } from "node:url"           ;
import      { createInterface } from "node:readline"       ;
import      { once            } from "node:events"         ;

const ROOT                 = resolve(import.meta.dir, "..")                                                                ;
const VERSION              = (JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { version: string }).version ;
const NPM_NAME             = (JSON.parse(readFileSync(join(ROOT, "product.json"), "utf8")) as { npmName: string }).npmName ;
const workspaces: string[] = []                                                                                            ;

let artifact : string ;
let node     : string ;
let npm      : string ;
let npx      : string ;
let npmCache : string ;

function temporary(): string {
	const path = mkdtempSync(join(tmpdir(), "boxbox dual host installer "));
	workspaces.push(path);
	return realpathSync(path);
}

function run(command: string, args: readonly string[], options: Parameters<typeof spawnSync>[2] = {}) {
	return spawnSync(command, args, { encoding: "utf8", timeout: 120_000, ...options });
}

function expectStatus(result: ReturnType<typeof run>, status: number): void {
	expect({ status: result.status, error: result.error?.message, output: `${result.stdout}\n${result.stderr}` }).toMatchObject({ status });
}

function extract(): string {
	const destination = join(temporary(), "other computer's copy");
	mkdirSync(destination);
	expectStatus(run("tar", ["-xzf", artifact, "-C", destination]), 0);
	return join(destination, "package");
}

function runtimeEnvironment(workspace: string): NodeJS.ProcessEnv {
	const bin        = join(workspace, "bin"        ) ;
	const codexHome  = join(workspace, "codex home" ) ;
	const claudeHome = join(workspace, "claude home") ;
	mkdirSync(bin);
	mkdirSync(codexHome);
	mkdirSync(claudeHome);
	symlinkSync(node, join(bin, "node"));
	symlinkSync(npm, join(bin, "npm"));
	return { ...process.env, PATH: `${bin}:/usr/bin:/bin`, XDG_CONFIG_HOME: join(workspace, "xdg config"), XDG_DATA_HOME: join(workspace, "permanent data"), CODEX_HOME: codexHome, CLAUDE_CONFIG_DIR: claudeHome, BOXBOX_TEST_LOG: join(workspace, "host calls.jsonl"), npm_config_offline: "true", CLAUDE_PLUGIN_DATA: "", CLAUDE_PLUGIN_ROOT: "", PLUGIN_ROOT: "", PLUGIN_DATA: "" };
}

function fakeHost(workspace: string, host: "codex" | "claude"): void {
	const executable = join(workspace, "bin", host);
	// Stateful simulation of host registration; this is not native host acceptance evidence.
	writeFileSync(executable, `#!/usr/bin/env node
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
const host = ${JSON.stringify(host)};
const args = process.argv.slice(2);
appendFileSync(process.env.BOXBOX_TEST_LOG, JSON.stringify({host,args,codexHome:process.env.CODEX_HOME,claudeHome:process.env.CLAUDE_CONFIG_DIR}) + "\\n");
if (args.join(" ") === "--version") console.log("BOXBOX_PREFLIGHT_VERSION");
if (args.at(-1) === "--help" && args[1] !== "update") console.log("BOXBOX_PREFLIGHT_HELP");
if (process.env.BOXBOX_TEST_STDOUT_FAILURE && args.at(-1) === "--help" && args[1] !== "update") { console.log("stdout-only capability failure"); process.exit(41); }
if (host === process.env.BOXBOX_TEST_FAIL_HOST && args[0] === "plugin" && ["add","install"].includes(args[1]) && args[2] !== "--help") process.exit(Number(process.env.BOXBOX_TEST_EXIT || 31));
if (host === "codex") {
 const statePath = process.env.BOXBOX_TEST_LOG + ".codex.json";
 const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath,"utf8")) : {};
 if (args.join(" ") === "plugin list --marketplace boxbox-plugins --available --json") {
  const plugin = state.root ? [{
   pluginId:"boxbox@boxbox-plugins",marketplaceName:"boxbox-plugins",installed:!!state.plugin,enabled:!!state.plugin,
   source:{source:"local",path:join(state.root,"plugin")},marketplaceSource:{sourceType:"local",source:state.root},
   version:JSON.parse(readFileSync(join(state.root,"bundle.json"),"utf8")).version
  }] : [];
  console.log(JSON.stringify({installed:state.plugin?plugin:[],available:state.plugin?[]:plugin}));
 }
 else if (args[1] === "marketplace" && args[2] === "add") state.root = resolve(args[3]);
 else if (args[1] === "marketplace" && args[2] === "remove") { delete state.root; delete state.plugin; }
 else if (args[1] === "add") state.plugin = true;
 else if (args[1] === "remove") state.plugin = false;
 writeFileSync(statePath,JSON.stringify(state));
 process.exit(0);
}
if (args.join(" ") === "plugin update --help") { console.log(process.env.BOXBOX_TEST_NO_SCOPE ? "Update a plugin" : "--scope <scope>"); process.exit(0); }
const statePath = process.env.BOXBOX_TEST_LOG + ".claude.json";
const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath,"utf8")) : {};
if (args.join(" ") === "plugin marketplace list --json") console.log(JSON.stringify(state.root ? [{name:"boxbox-plugins",source:"directory",path:state.root,installLocation:state.root}] : []));
if (args.join(" ") === "plugin list --json") console.log(JSON.stringify(state.plugin ? [state.plugin] : []));
if (args[1] === "marketplace" && args[2] === "add") state.root = resolve(args[3]);
if ((args[1] === "install" && !state.plugin || args[1] === "update") && args[2] !== "--help") {
 const metadata = JSON.parse(readFileSync(join(state.root,"bundle.json"),"utf8"));
 state.plugin = {id:"boxbox@boxbox-plugins",version:metadata.version,scope:"user",enabled:true,installPath:join(state.root,"plugin")};
}
writeFileSync(statePath,JSON.stringify(state));
`);
	chmodSync(executable, 0o755);
}

function permanent(env: NodeJS.ProcessEnv, host: string): string {
	return join(env.XDG_DATA_HOME!, "boxbox", host, VERSION);
}

function pluginSnapshot(root: string, current = ""): Record<string, string> {
	const snapshot: Record<string, string> = {};
	for (const name of readdirSync(join(root, current)).sort()) {
		const relative = join(current, name) ;

		const path     = join(root, relative) ;
		if (lstatSync(path).isDirectory()) Object.assign(snapshot, pluginSnapshot(root, relative));
		else snapshot[relative.replaceAll("\\", "/")] = createHash("sha256").update(readFileSync(path)).digest("hex");
	}
	return snapshot;
}

beforeAll(() => {
	const identity    = run("node"   , ["-p", "process.execPath"]) ;
	const npmLookup   = run("/bin/sh", ["-c", "command -v npm"]  ) ;
	const npxLookup   = run("/bin/sh", ["-c", "command -v npx"]  ) ;
	const cacheLookup = run("npm"    , ["config", "get", "cache"]) ;
	expectStatus(identity, 0);
	expectStatus(npmLookup, 0);
	expectStatus(npxLookup, 0);
	expectStatus(cacheLookup, 0);
	node     = realpathSync(String(identity.stdout).trim())  ;
	npm      = realpathSync(String(npmLookup.stdout).trim()) ;
	npx      = realpathSync(String(npxLookup.stdout).trim()) ;
	npmCache = String(cacheLookup.stdout).trim()             ;
	mkdirSync(join(ROOT, "dist/installer"), { recursive: true });
	writeFileSync(join(ROOT, "dist/installer/boxbox-plugin-0.0.0-stale.tgz"), "");
	expectStatus(run("bun", ["development/tools/build-installer-artifact.ts"], { cwd: ROOT }), 0);
	expect(readdirSync(join(ROOT, "dist/installer")).filter(name => name.endsWith(".tgz"))).toHaveLength(1);
	artifact = join(ROOT, "dist/installer", `${NPM_NAME}-${VERSION}.tgz`);
}, 120_000);

afterAll(() => {
	for (const path of workspaces) rmSync(path, { recursive: true, force: true });
});

test("Windows native host discovery, permanent paths and PowerShell quotes support spaced and smart-quote paths", async () => {
	const platform    = await import(resolve(ROOT, "product/installer/platform.mjs"))                                                                                                                                   ;
	const executable  = "C:\\Program Files\\nodejs\\node.exe"                                                                                                                                                           ;
	const npmEntry    = "C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js"                                                                                                                                 ;
	const codexEntry  = "C:\\Users\\A Person\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\bin\\codex.js"                                                                                                       ;
	const claudeEntry = "C:\\Users\\A Person\\AppData\\Roaming\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"                                                                                         ;
	const options     = { windows: true, node: executable, path: "C:\\Users\\A Person\\AppData\\Roaming\\npm;C:\\Program Files\\nodejs", exists: (path: string) => [npmEntry, codexEntry, claudeEntry].includes(path) } ;
	expect(platform.findCommand("npm"   , options)).toEqual({ executable, args: [npmEntry] }     ) ;
	expect(platform.findCommand("codex" , options)).toEqual({ executable, args: [codexEntry] }   ) ;
	expect(platform.findCommand("claude", options)).toEqual({ executable: claudeEntry, args: [] }) ;
	expect(platform.findCommand("npm", { ...options, exists: (path: string) => path.endsWith("npm.cmd") })).toBeUndefined();
	for (const host of ["codex", "claude"]) {
		const path = `C:\\Users\\A Person\\AppData\\Roaming\\npm\\${host}.exe`;
		expect(platform.findCommand(host, { ...options, exists: (candidate: string) => candidate === path, probe: () => ({ status: 0, stdout: "codex-cli 0.163.0\n" }) })).toEqual({ executable: path, args: [] });
		expect(platform.installationRoot(VERSION, host, { windows: true, environment: { LOCALAPPDATA: "C:\\Users\\A Person\\AppData\\Local" } })).toBe(`C:\\Users\\A Person\\AppData\\Local\\BoxBox\\${host === "codex" ? "Codex" : "Claude"}\\${VERSION}`);
	}
	expect(() => platform.installationRoot(VERSION, "codex", { windows: true, environment: {} })                            ).toThrow("LOCALAPPDATA"                                        ) ;
	expect(platform.installationRoot(VERSION, "claude", { windows: false, environment: {}, home: "/home/a person" })        ).toBe   (`/home/a person/.local/share/boxbox/claude/${VERSION}`) ;
	expect(() => platform.installationRoot(VERSION, "codex", { windows: false, environment: { XDG_DATA_HOME: "relative" } })).toThrow("absolute"                                            ) ;
	for (const version of ["22.22.3", "22.23.0", "24.0.0"]) expect(platform.supportedNode(version)).toBe(true);
	for (const version of ["20.22.3", "22.22.2", "22.21.9"]) expect(platform.supportedNode(version)).toBe(false);
	const command = platform.engineCommand (executable, "C:\\A Person's Files\\BoxBox\\plugin\\scripts\\boxbox.mjs", true                                        ) ;
	const skill   = platform.configureSkill("```bash\n@BOXBOX_ENGINE_COMMAND@ doctor\n```\n```bash\n@BOXBOX_ENGINE_COMMAND@ check\n```", command, undefined, true) ;
	expect(skill.match(/```powershell/gu)?.length                     )    .toBe     (2                                                                                                                  ) ;
	expect(skill                                                      )    .toContain("& 'C:\\Program Files\\nodejs\\node.exe' 'C:\\A Person''s Files\\BoxBox\\plugin\\scripts\\boxbox.mjs'"             ) ;
	expect(skill                                                      ).not.toContain("@BOXBOX_ENGINE_COMMAND@"                                                                                          ) ;
	expect(platform.powershellQuote("C:\\A‘B’C‚D‛E'F\\BoxBox")        )    .toBe     ("'C:\\A‘‘B’’C‚‚D‛‛E''F\\BoxBox'"                                                                                   ) ;
	expect(platform.hookCommands(executable, "session").commandWindows)    .toBe     ("& 'C:\\Program Files\\nodejs\\node.exe' \"$env:PLUGIN_ROOT/scripts/boxbox.mjs\" hook session --dynamic"           ) ;
	expect(platform.hookCommands(executable, "post", "claude")        )    .toEqual  ({ command: executable, args: ["${CLAUDE_PLUGIN_ROOT}/scripts/boxbox.mjs", "hook", "post", "--dynamic"] }           ) ;
	const koreanProfile = "C:\\Users\\\uD64D\uAE38\uB3D9\\AppData\\Local";
	expect(platform.installationRoot(VERSION, "claude", { windows: true, environment: { LOCALAPPDATA: koreanProfile } })).toBe(`${koreanProfile}\\BoxBox\\Claude\\${VERSION}`);
	const literal = "$& | $` | $' | $$";
	expect(platform.configureSkill("before @BOXBOX_ENGINE_COMMAND@ after", literal, undefined, false)).toBe(`before ${literal} after`);
	for (const windows of [false, true]) {
		const path   = "C:\\$&\\$`\\$'\\$$\\\uD64D\uAE38\uB3D9\\boxbox.mjs" ;
		const prefix = platform.engineCommand(executable, path, windows)    ;
		expect(platform.configureSkill("@BOXBOX_ENGINE_COMMAND@ check", prefix, undefined, windows)).toBe(`${prefix} check`);
	}
	const claudePath = "C:\\A Person's ‘Files’ $& $` $' $$\\\uD64D\uAE38\uB3D9\\boxbox.mjs" ;
	const bridge     = platform.engineCommand(executable, claudePath, true, "claude")       ;
	const encoded    = bridge.match(/Buffer\.from\('([A-Za-z0-9+/=]+)','base64'\)/u)![1]    ;
	expect(JSON.parse(Buffer.from(encoded!, "base64").toString("utf8")))    .toEqual    ([executable, claudePath]) ;
	expect(bridge                                                      )    .toStartWith('node -e "'             ) ;
	expect(bridge                                                      )    .toEndWith  ('" --'                  ) ;
	expect(bridge                                                      ).not.toContain  ("eval("                 ) ;
});

test("Windows Claude Node bridge runs from Bash with literal paths, spaced arguments and child exit status", async () => {
	const platform  = await import(resolve(ROOT, "product/installer/platform.mjs"))   ;
	const workspace = temporary()                                                     ;
	const directory = join(workspace, "profile '‘’‚‛ $& $` $' $$ \uD64D\uAE38\uB3D9") ;
	mkdirSync(directory);
	const launcher = join(directory, "launcher.mjs");
	writeFileSync(launcher, 'console.log(JSON.stringify(process.argv.slice(2))); process.exit(Number(process.env.BOXBOX_TEST_EXIT || 0));\n');
	const command = platform.engineCommand(node, launcher, true, "claude"                                                        ) ;
	const result  = run                   ("/bin/bash", ["-c", `${command} doctor --file 'a file.ts' --json`], { cwd: workspace }) ;
	expectStatus(result, 0);
	expect(JSON.parse(String(result.stdout))).toEqual(["doctor", "--file", "a file.ts", "--json"]);
	expectStatus(run("/bin/bash", ["-c", `${command} check`], { env: { ...process.env, BOXBOX_TEST_EXIT: "42" } }), 42);
	const missing = platform.engineCommand(join(workspace, "missing node"), launcher, true, "claude");
	expectStatus(run("/bin/bash", ["-c", `${missing} doctor`]), 1);
});

test("npm installer name differs from private engine and both host payloads have an exact allowlist", () => {
	const packageRoot = extract   ()                                                        ;
	const payload     = join      (packageRoot, "payload"                                 ) ;
	const manifest    = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) ;
	expect(manifest).toMatchObject({ name: NPM_NAME, version: VERSION, license: "MIT", bin: { boxbox: "bin/boxbox.mjs" }, engines: { node: ">=22.22.3" } });
	expect(manifest.private).toBeUndefined();
	expect(readFileSync(join(packageRoot, "LICENSE"), "utf8")).toBe(readFileSync(join(ROOT, "LICENSE"), "utf8"));
	expect(readFileSync(join(ROOT, "LICENSE"), "utf8")).toMatch(/^MIT License/u);
	expect(manifest.dependencies).toBeUndefined();
	const metadata = JSON.parse(readFileSync(join(payload, "bundle.json"), "utf8"));
	expect(metadata                ).toMatchObject({ name: "boxbox", npmName: NPM_NAME }                                           ) ;
	expect(metadata.engineSha256   ).toMatch      (/^[0-9a-f]{64}$/u                                                               ) ;
	expect(metadata.engineCliSha256).toMatch      (/^[0-9a-f]{64}$/u                                                               ) ;
	expect(metadata.source         ).toMatchObject({ commit: expect.stringMatching(/^[0-9a-f]{40}$/u), dirty: expect.any(Boolean) }) ;
	const expected = ["LICENSE", "README.md", "bin/boxbox.mjs", "package.json", "payload/bundle.json", "payload/platform.mjs", "payload/install-state.mjs", "payload/claude-registration.mjs", "payload/codex-registration.mjs"];
	for (const host of ["codex", "claude"]) {
		const root   = join(payload, host    ) ;
		const plugin = join(root   , "plugin") ;

		const marketplacePath = host === "codex" ? ".agents/plugins/marketplace.json" : ".claude-plugin/marketplace.json";
		const references = [
			"authoring.md", "charter.md", "grammar.md", "inspection.md",
			"readability-contract.md", "reporting.md", "typescript-grid-template.md"
		];
		const hostFiles = [
			marketplacePath, "bundle.json", "install.mjs", "install-state.mjs",
			"claude-registration.mjs", "codex-registration.mjs", `packages/boxbox-${VERSION}.tgz`, "platform.mjs",
			`plugin/.${host === "codex" ? "codex" : "claude"}-plugin/plugin.json`,
			"plugin/hooks/hooks.json", "plugin/scripts/boxbox.mjs", "plugin/skills/boxbox/SKILL.md",
			...references.map(name => `plugin/skills/boxbox/references/${name}`),
			...(host === "claude" ? ["plugin/agents/readability-inspector.md"] : [])
		];
		expected.push(...hostFiles.map(path => `payload/${host}/${path}`));
		expect(readdirSync(plugin).sort()).toEqual((host === "codex" ? [".codex-plugin", "hooks", "scripts", "skills"] : [".claude-plugin", "agents", "hooks", "scripts", "skills"]).sort());
		expect(readFileSync(join(root, "packages", `boxbox-${VERSION}.tgz`)).equals(readFileSync(join(ROOT, "dist", `boxbox-${VERSION}.tgz`)))).toBe(true);
		for (const reference of readdirSync(join(ROOT, "plugin/skills/boxbox/references"))) expect(readFileSync(join(plugin, "skills/boxbox/references", reference)).equals(readFileSync(join(ROOT, "plugin/skills/boxbox/references", reference)))).toBe(true);
		const source = JSON.parse(readFileSync(join(root, marketplacePath), "utf8")).plugins[0].source;
		expect(source                                                                                                  ).toEqual(host === "codex" ? { source: "local", path: "./plugin" } : "./plugin") ;
		expect(JSON.parse(readFileSync(join(root, "bundle.json"), "utf8")).engineSha256                                ).toBe   (metadata.engineSha256                                                ) ;
		expect(JSON.parse(readFileSync(join(root, "bundle.json"), "utf8")).engineCliSha256                             ).toBe   (metadata.engineCliSha256                                             ) ;
		expect(createHash("sha256").update(readFileSync(join(root, "packages", `boxbox-${VERSION}.tgz`))).digest("hex")).toBe   (metadata.engineSha256                                                ) ;
	}
	const packed = JSON.parse(readFileSync(join(ROOT, "dist/installer/pack-result.json"), "utf8"));
	expect(packed[0].files.map((file: { path: string }) => file.path).sort()).toEqual(expected.sort());
	for (const file of packed[0].files as { path: string }[]) {
		if (!file.path.endsWith(".tgz")) expect(readFileSync(join(packageRoot, file.path), "utf8")).not.toContain(ROOT);
	}
	const nested = join(temporary(), "nested engine");
	mkdirSync(nested);
	const engine = join(payload, "codex/packages", `boxbox-${VERSION}.tgz`);
	expectStatus(run("tar", ["-xzf", engine, "-C", nested]), 0);
	const listing = run("tar", ["-tzf", engine]);
	expectStatus(listing, 0);
	const nestedFiles = String(listing.stdout).trim().split("\n").filter(path => !path.endsWith("/"));
	expect(nestedFiles.sort()).toEqual([
		"package/LICENSE", "package/README.md", "package/THIRD_PARTY_NOTICES", "package/dist/cli.js", "package/package.json", "package/provenance.json",
		"package/rules/presets/recommended/conventions.jsonl",
		"package/rules/presets/recommended/decisions.jsonl",
		"package/rules/presets/recommended/docs/public/decisions/py-simple-assignments.md",
		"package/rules/presets/recommended/docs/public/decisions/ts-block-declarations.md",
		"package/rules/presets/recommended/docs/public/decisions/ts-block-member-calls.md",
		"package/rules/presets/recommended/docs/public/decisions/ts-function-parameters-defaults.md",
		"package/rules/presets/recommended/docs/public/decisions/ts-function-parameters.md",
		"package/rules/presets/recommended/docs/public/decisions/ts-named-imports.md",
		"package/rules/presets/recommended/docs/public/decisions/ts-sourcefile-call-declarations.md", "package/rules/presets/recommended/docs/public/decisions/ts-sourcefile-call-envelope-declarations.md", "package/rules/presets/recommended/docs/public/decisions/ts-sourcefile-empty-call-declarations.md", "package/rules/presets/recommended/docs/public/decisions/ts-sourcefile-value-declarations.md",
		"package/rules/presets/recommended/examples.jsonl",
	].sort());
	for (const path of nestedFiles) expect(readFileSync(join(nested, path), "utf8")).not.toContain(ROOT);
	expect(JSON.parse(readFileSync(join(nested, "package/package.json"), "utf8"))).toMatchObject({ name: "boxbox", private: true });
	const provenance = JSON.parse(readFileSync(join(nested, "package/provenance.json"), "utf8"));
	expect(provenance).toMatchObject({ cliSha256: metadata.engineCliSha256, source: metadata.source });
});

test("real npx infers the boxbox bin from the public installer and installs both hosts independently of cache and origin", () => {
	const workspace              = temporary()                                 ;
	const environment            = runtimeEnvironment(workspace)               ;
	const cache                  = join(workspace, "isolated npm cache")       ;
	const staging                = join(workspace, "installer staging")        ;
	const project                = join(workspace, "target project")           ;
	const env: NodeJS.ProcessEnv = { ...environment, npm_config_cache: cache } ;
	mkdirSync(staging);
	mkdirSync(project);
	cpSync(join(npmCache, "_cacache"), join(cache, "_cacache"), { recursive: true });
	const staged = join(staging, `${NPM_NAME}-${VERSION}.tgz`);
	cpSync(artifact, staged);
	fakeHost(workspace, "codex");
	fakeHost(workspace, "claude");
	const configurationPath = join(env.CODEX_HOME!       , "config.toml"  ) ;
	const settingsPath      = join(env.CLAUDE_CONFIG_DIR!, "settings.json") ;
	writeFileSync(configurationPath, '# Existing setting\nmodel = "preserved"\n');
	writeFileSync(settingsPath, '{"existing":true}\n');
	expect(run("/bin/sh", ["-c", "command -v bun"], { env }).status).not.toBe(0);
	// The file: package spec avoids npm treating a bare absolute filename as an existing command.
	const installation = run(npx, ["--yes", `file:${staged}`], { cwd: project, env });
	expectStatus(installation, 0);
	for (const host of ["Codex", "Claude Code"]) {
		expect(String(installation.stdout)).toContain(`BoxBox ${VERSION} installed for ${host}. Hook delivery has not been verified.`);
	}
	expect(String(installation.stdout).match(/BoxBox first-run check passed/g)).toHaveLength(2                                            ) ;
	expect(String(installation.stdout)                                        ).toContain   ("review BoxBox hooks in /hooks"              ) ;
	expect(String(installation.stdout)                                        ).toContain   ("review BoxBox hooks in Claude Code settings") ;
	expect(String(installation.stdout)                                        ).toContain   ("doctor --codex"                             ) ;

	// Keep host probe output out of the installation summary.
	expect(String(installation.stdout)).not.toContain("BOXBOX_PREFLIGHT_VERSION") ;
	expect(String(installation.stdout)).not.toContain("BOXBOX_PREFLIGHT_HELP"   ) ;
	expect(String(installation.stdout)).not.toMatch  (/^\d+\.\d+\.\d+$/m        ) ;
	const calls = readFileSync(env.BOXBOX_TEST_LOG!, "utf8").trim().split("\n").map(line => JSON.parse(line));
	expect(calls.filter(call => !call.args.includes("list")).map(call => [call.host, call.args])).toEqual([
		["codex", ["--version"]], ["codex", ["plugin", "add", "--help"]], ["codex", ["plugin", "marketplace", "add", permanent(env, "codex") + "/"]], ["codex", ["plugin", "add", "boxbox@boxbox-plugins"]],
		["claude", ["--version"]], ["claude", ["plugin", "install", "--help"]], ["claude", ["plugin", "update", "--help"]], ["claude", ["plugin", "marketplace", "add", permanent(env, "claude") + "/"]], ["claude", ["plugin", "install", "boxbox@boxbox-plugins", "--scope", "user"]],
	]);
	expect(calls.every(call => call.codexHome === env.CODEX_HOME && call.claudeHome === env.CLAUDE_CONFIG_DIR)).toBe(true                                       ) ;
	expect(readFileSync(configurationPath, "utf8")                                                            ).toBe('# Existing setting\nmodel = "preserved"\n') ;
	expect(readFileSync(settingsPath, "utf8")                                                                 ).toBe('{"existing":true}\n'                      ) ;
	rmSync(cache, { recursive: true, force: true });
	rmSync(staging, { recursive: true, force: true });
	for (const host of ["codex", "claude"]) {
		const root          = permanent (env, host                                         ) ;
		const plugin        = join      (root, "plugin"                                    ) ;
		const launcher      = join      (plugin, "scripts/boxbox.mjs"                      ) ;
		const configuration = JSON.parse(readFileSync(join(plugin, "runtime.json"), "utf8")) ;

		const pluginBefore  = pluginSnapshot(plugin)                                           ;
		expect(String(run(node, [launcher, "--version"], { env }).stdout).trim()).toBe       (VERSION) ;
		expect(configuration.node                                               ).toBe       (node   ) ;
		expect(configuration.cli                                                ).toStartWith(root   ) ;
		const mcp     = JSON.parse(readFileSync(join(plugin, ".mcp.json"), "utf8"))                                                ;
		const profile = host === "codex" && process.platform === "darwin" ? { env: { BOXBOX_CODEX_PROFILE: env.CODEX_HOME } } : {} ;
		expect(mcp.mcpServers.boxbox).toEqual({ command: node, args: [configuration.cli, "approval-mcp"], ...profile });
		if (host === "codex") expect(JSON.parse(readFileSync(join(plugin, ".codex-plugin/plugin.json"), "utf8")).mcpServers).toBe("./.mcp.json");
		const skillRoot = join        (plugin, "skills/boxbox"            ) ;
		const entry     = readFileSync(join(skillRoot, "SKILL.md"), "utf8") ;
		for (const name of ["authoring", "inspection", "reporting"]) {
			const reference = `references/${name}.md`;
			expect(entry).toContain(`](${reference})`);
			const installed = readFileSync(join(skillRoot, reference), "utf8");
			expect(installed).toBe(readFileSync(join(ROOT, "plugin/skills/boxbox", reference), "utf8"));
			expect(installed).not.toMatch(/@BOXBOX_ENGINE_COMMAND@|<PLUGIN_ROOT>|scripts\/boxbox/u);
		}
		const documents = ["skills/boxbox/SKILL.md", ...(host === "claude" ? ["agents/readability-inspector.md"] : [])];
		for (const document of documents) {
			const text = readFileSync(join(plugin, document), "utf8");
			expect(text).toContain(configuration.skillCommand);
			for (const forbidden of ["@BOXBOX_ENGINE_COMMAND@", "<PLUGIN_ROOT>", "standard shim requires", cache, staging]) expect(text).not.toContain(forbidden);
		}
		if (host === "claude") expect(readFileSync(join(plugin, "agents/readability-inspector.md"), "utf8")).toContain("disallowedTools: Write, Edit, NotebookEdit, Agent, ExitPlanMode");
		const targetProject = join(project  , host                 ) ;
		const data          = join(workspace, `${host} plugin data`) ;
		mkdirSync(targetProject);
		mkdirSync(data);
		const doctor = run("/bin/sh", ["-c", `${configuration.skillCommand} doctor --json`], { cwd: targetProject, env });
		expectStatus(doctor, 0);
		expect(JSON.parse(String(doctor.stdout))).toMatchObject({ command: "doctor", ok: true, runtimeUsable: true, releaseReady: false });
		const hooks = JSON.parse(readFileSync(join(plugin, "hooks/hooks.json"), "utf8"));
		const hook = (event: string) => {
			const spec    = hooks.hooks[event][0].hooks[0]                                                                                                                                                                                                                                                                                                                                                                                                                         ;
			const options = { cwd: targetProject, input: JSON.stringify({ session_id: host, cwd: targetProject, hook_event_name: event, tool_name: "apply_patch", tool_input: { command: "*** Begin Patch\n*** Add File: sample.ts\n+const a = make(1);\n+const longer = make(22);\n+const mid = make(333);\n*** End Patch" } }), env: { ...env, ...(host === "codex" ? { PLUGIN_ROOT: plugin, PLUGIN_DATA: data } : { CLAUDE_PLUGIN_ROOT: plugin, CLAUDE_PLUGIN_DATA: data }) } } ;
			return host === "claude" ? run(spec.command, spec.args.map((arg: string) => arg.replaceAll("${CLAUDE_PLUGIN_ROOT}", plugin)), options) : run("/bin/sh", ["-c", spec.command], options);
		};
		if (host === "claude") {
			expect(hooks.hooks.SessionStart[0].hooks[0].command).toBe(node);
			expect(hooks.hooks.SessionStart[0].hooks[0].commandWindows).toBeUndefined();
		}
		const session = hook("SessionStart");
		expectStatus(session, 0);
		const workflowKey = /hooks workflow (\S+)/u.exec(JSON.parse(String(session.stdout)).hookSpecificOutput.additionalContext)?.[1];
		expect(workflowKey).toBeDefined();
		expectStatus(run(node, [launcher, "hooks", "workflow", workflowKey!, "author"], { cwd: targetProject, env }), 0);
		const target  = join(targetProject, "sample.ts")                                         ;
		const content = "const a = make(1);\nconst longer = make(22);\nconst mid = make(333);\n" ;
		expectStatus(hook("PreToolUse"), 0);
		writeFileSync(target, content);
		const check = run(node, [launcher, "check", "--file", "sample.ts", "--json"], { cwd: targetProject, env });
		expectStatus(check, 1);
		expect(JSON.parse(String(check.stdout)).results[0].summary.misaligned).toBeGreaterThan(0);
		const preview = run(node, [launcher, "format", "--file", "sample.ts", "--dry-run", "--json"], { cwd: targetProject, env });
		expectStatus(preview, 0);
		expect(JSON.parse(String(preview.stdout))                     ).toMatchObject({ written: false, formatterExecuted: false, formatMode: "standalone" }) ;
		const post = JSON.parse(String(hook("PostToolUse").stdout));
		expect(post.decision).toBeUndefined();
		expect(post.hookSpecificOutput.additionalContext).toContain("FIXABLE"    ) ;
		expect(JSON.parse(String(hook("Stop").stdout))  ).toEqual  ({}           ) ;
		expect(readFileSync(target, "utf8")             ).toBe     (content      ) ;
		expect(readdirSync(targetProject)               ).toEqual  (["sample.ts"]) ;
		expect(existsSync(join(data, "hooks"))          ).toBe     (true         ) ;
		expectStatus(hook("UserPromptSubmit"), 0);
		expect(pluginSnapshot(plugin)                    ).toEqual  (pluginBefore  ) ;
		const noData = run(node, [launcher, "hook", "session"], { cwd: targetProject, env, input: JSON.stringify({ session_id: "no-data", cwd: targetProject }) });
		expectStatus(noData, 1);
		expect(String(noData.stderr)).toContain("PLUGIN_DATA");
	}
	const codex = permanent(env, "codex");
	writeFileSync(join(codex, "preserved.txt"), "user data\n");
	const paths  = ["plugin/skills/boxbox/SKILL.md", "plugin/hooks/hooks.json", "plugin/runtime.json", "preserved.txt"] ;
	const before = paths.map(path => readFileSync(join(codex, path)))                                                   ;
	cpSync(join(npmCache, "_cacache"), join(cache, "_cacache"), { recursive: true });
	expectStatus(run(npm, ["exec", "--offline", "--yes", "--package", artifact, "--", "boxbox", "--codex"], { cwd: project, env }), 0);
	for (const [index, path] of paths.entries()) expect(readFileSync(join(codex, path)).equals(before[index]!)).toBe(true);
	expect(readFileSync(join(codex, "preserved.txt"), "utf8")).toBe("user data\n");
}, 300_000);

test("installed MCP registers a rule that a fresh installed CLI can use for separate alignment", async () => {
	const packageRoot = extract           ()                     ;
	const workspace   = temporary         ()                     ;
	const env         = runtimeEnvironment(workspace           ) ;
	const project     = join              (workspace, "project") ;
	mkdirSync(project);
	fakeHost(workspace, "codex");
	expectStatus(run(node, [join(packageRoot, "bin/boxbox.mjs"), "--codex"], { env, cwd: project }), 0);
	const plugin = join(permanent(env, "codex"), "plugin");
	const { mcpServers: { boxbox: mcp } } = JSON.parse(readFileSync(join(plugin, ".mcp.json"), "utf8"));
	const launcher = join(plugin, "scripts/boxbox.mjs")                                               ;
	const file     = "pilot.ts"                                                                       ;
	const target   = join(project, file)                                                              ;
	const content  = "interface Pilot {\n\ta: string;\n\tlongValue: number;\n\tmiddle: boolean;\n}\n" ;
	const key      = "v1|typescript|InterfaceDeclaration|interface-members|colon>semicolon"           ;
	writeFileSync(target, content);
	expect(readFileSync(join(plugin, "skills/boxbox/SKILL.md"), "utf8")).toContain("request_rule_approval");

	// This is the installed process over its real stdio transport, not native host UI evidence.
	const server   = spawn(mcp.command, mcp.args, { env, cwd: project, timeout: 50_000 })                           ;
	const finished = once(server, "exit")                                                                           ;
	const lines    = createInterface({ input: server.stdout })[Symbol.asyncIterator]()                              ;
	const send     = (message: object) => server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`) ;
	const next     = async () => JSON.parse((await lines.next()).value!)                                            ;
	const sendRoot = async () => {
		const request = await next();
		expect(request.method).toBe("roots/list");
		send({ id: request.id, result: { roots: [{ uri: pathToFileURL(project).href }] } });
	};
	try {
		send({ id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: { roots: {}, elicitation: { form: {} } } } });
		expect((await next()).result.capabilities).toEqual({ tools: {}, resources: {} });
		send({ method: "notifications/initialized" });
		send({ id: 2, method: "tools/call", params: { name: "request_rule_approval", arguments: { file, key } } });
		await sendRoot();
		const form = await next();
		expect(form.method                 ).toBe     ("elicitation/create") ;
		expect(form.params.message         ).toContain(key                 ) ;
		expect(form.params.message         ).toContain("interface Compact" ) ;
		expect(readFileSync(target, "utf8")).toBe     (content             ) ;
		send({ id: form.id, result: { action: "accept", content: { choice: "Approve" } } });
		await sendRoot();
		const response = (await next()).result;
		expect(response.isError                    ).toBe         (false                                               ) ;
		expect(JSON.parse(response.content[0].text)).toMatchObject({ file, key, committed: true, sourceWritten: false }) ;
		expect(readFileSync(target, "utf8")        ).toBe         (content                                             ) ;
	} finally {
		server.stdin.end();
		await finished;
	}

	const aligned = run(node, [launcher, "align", "--file", file, "--json"], { env, cwd: project });
	expectStatus(aligned, 0);
	expect(JSON.parse(String(aligned.stdout))).toMatchObject({ written: true, fixedPoint: true });
	expect(readFileSync(target, "utf8")).not.toBe(content);
}, 60_000);

test("explicit host flags install only selected adapters and engine-only does not register any host", () => {
	const packageRoot = extract();
	for (const host of ["codex", "claude"]) {
		const workspace = temporary         ()          ;
		const env       = runtimeEnvironment(workspace) ;
		fakeHost(workspace, "codex");
		fakeHost(workspace, "claude");
		const targeted = host === "claude" ? { ...env, CODEX_HOME: join(workspace, "absent codex home") } : env;
		expectStatus(run(node, [join(packageRoot, "bin/boxbox.mjs"), `--${host}`], { env: targeted }), 0);
		expect(existsSync(join(permanent(env, host), "plugin/runtime.json"))).toBe(true);
		expect(existsSync(permanent(env, host === "codex" ? "claude" : "codex"))).toBe(false);
		const calls = readFileSync(env.BOXBOX_TEST_LOG!, "utf8").trim().split("\n").map(line => JSON.parse(line));
		expect(calls.every(call => call.host === host)).toBe(true);
		if (host === "claude") {
			const statePath   = env.BOXBOX_TEST_LOG! + ".claude.json"                                                                             ;
			const stateBefore = readFileSync(statePath)                                                                                           ;
			const skillPath   = join(permanent(env, host), "plugin/skills/boxbox/SKILL.md")                                                       ;
			const skillBefore = readFileSync(skillPath)                                                                                           ;
			const unsupported = run(node, [join(packageRoot, "bin/boxbox.mjs"), "--claude"], { env: { ...targeted, BOXBOX_TEST_NO_SCOPE: "1" } }) ;
			expectStatus(unsupported, 1);
			expect(String(unsupported.stderr)                                          ).toContain("does not advertise --scope") ;
			expect(readFileSync(statePath).equals(stateBefore)                         ).toBe     (true                        ) ;
			expect(readFileSync(skillPath).equals(skillBefore)                         ).toBe     (true                        ) ;
			expect(existsSync(join(permanent(env, host), ".boxbox-install-state.json"))).toBe     (false                       ) ;
			const afterCalls = readFileSync(env.BOXBOX_TEST_LOG!, "utf8").trim().split("\n").map(line => JSON.parse(line));
			expect(afterCalls.slice(calls.length).map(call => call.args)).toEqual([["--version"], ["plugin", "install", "--help"], ["plugin", "update", "--help"]]);
			const catalogPath  = join        (permanent(env, host), ".claude-plugin/marketplace.json") ;
			const ownedCatalog = readFileSync(catalogPath                                            ) ;
			const catalog      = JSON.parse  (ownedCatalog.toString()                                ) ;
			const logBefore    = readFileSync(env.BOXBOX_TEST_LOG!                                   ) ;
			for (const foreign of [JSON.stringify({ ...catalog, plugins: [...catalog.plugins, { name: "other", source: "./other" }] }), "malformed catalog", "symlink"]) {
				if (foreign === "symlink") {
					rmSync(catalogPath);
					writeFileSync(join(workspace, "foreign-catalog.json"), ownedCatalog);
					symlinkSync(join(workspace, "foreign-catalog.json"), catalogPath);
				} else writeFileSync(catalogPath, foreign);
				const beforeCatalog = readFileSync(catalogPath);
				expectStatus(run(node, [join(packageRoot, "bin/boxbox.mjs"), "--claude"], { env: targeted }), 1);
				expect(readFileSync(catalogPath).equals(beforeCatalog)                                                    ).toBe   (true) ;
				expect(readFileSync(statePath).equals(stateBefore)                                                        ).toBe   (true) ;
				expect(readFileSync(env.BOXBOX_TEST_LOG!).equals(logBefore)                                               ).toBe   (true) ;
				expect(readdirSync(resolve(permanent(env, host), "..")).filter(name => name.startsWith(".boxbox-repair-"))).toEqual([]  ) ;
				rmSync(catalogPath);
				writeFileSync(catalogPath, ownedCatalog);
			}

		}
	}
	const workspace = temporary         ()          ;
	const env       = runtimeEnvironment(workspace) ;
	expectStatus(run(node, [join(packageRoot, "bin/boxbox.mjs"), "--engine-only"], { env }), 0);
	expect(existsSync(join(permanent(env, "codex"), "plugin/runtime.json"))).toBe(true ) ;
	expect(existsSync(permanent(env, "claude"))                            ).toBe(false) ;
	expect(existsSync(env.BOXBOX_TEST_LOG!)                                ).toBe(false) ;
}, 180_000);

test("damaged runtime configuration is repairable without registering a host", () => {
	const packageRoot = extract           ()          ;
	const workspace   = temporary         ()          ;
	const env         = runtimeEnvironment(workspace) ;

	const install = () => run(node, [join(packageRoot, "bin/boxbox.mjs"), "--engine-only"], { env });
	expectStatus(install(), 0);
	const plugin   = join(permanent(env, "codex"), "plugin"            ) ;
	const launcher = join(plugin                 , "scripts/boxbox.mjs") ;
	const config   = join(plugin                 , "runtime.json"      ) ;

	writeFileSync(config, "{");
	const broken = run(node, [launcher, "doctor"], { env });
	expectStatus(broken, 1);
	expect(String(broken.stderr)).toContain("Cannot read runtime.json.");
	expectStatus(install(), 0);
	expect(String(run(node, [launcher, "--version"], { env }).stdout).trim()).toBe(VERSION);
	expect(existsSync(env.BOXBOX_TEST_LOG!)).toBe(false);
}, 120_000);

test("a quiet capability probe replays stdout diagnostics when it fails", () => {
	const packageRoot = extract           ()          ;
	const workspace   = temporary         ()          ;
	const env         = runtimeEnvironment(workspace) ;
	fakeHost(workspace, "codex");

	const result = run(node, [join(packageRoot, "bin/boxbox.mjs"), "--codex"], {
		env: { ...env, BOXBOX_TEST_STDOUT_FAILURE: "1" },
	});
	expectStatus(result, 41);
	expect(String(result.stderr)).toContain("stdout-only capability failure");
	expect(String(result.stdout)).not.toContain("stdout-only capability failure");
}, 60_000);

test("a corrupt outer payload restores a same-version engine-only installation before host registration", () => {
	const packageRoot = extract           ()                              ;
	const workspace   = temporary         ()                              ;
	const env         = runtimeEnvironment(workspace                    ) ;
	const entry       = join              (packageRoot, "bin/boxbox.mjs") ;
	const destination = permanent         (env, "codex"                 ) ;
	expectStatus(run(node, [entry, "--engine-only"], { env }), 0);
	const receipt = join(destination, ".boxbox-install-state.json");
	expect(existsSync(receipt)).toBe(false);
	const paths   = ["plugin/runtime.json", "runtime/package.json", "runtime/package-lock.json", "runtime/node_modules/boxbox/package.json", "runtime/node_modules/boxbox/dist/cli.js"] ;
	const before  = paths.map(path => readFileSync(join(destination, path)))                                                                                                            ;
	const tarball = join(packageRoot, "payload/codex/packages", `boxbox-${VERSION}.tgz`)                                                                                                ;
	writeFileSync(tarball, Buffer.concat([readFileSync(tarball), Buffer.from("corrupt outer archive\n")]));
	const result = run(node, [entry, "--engine-only"], { env });
	expectStatus(result, 1);
	expect(String(result.stderr)).toContain("Bundled engine integrity check failed");
	for (const [index, path] of paths.entries()) expect(readFileSync(join(destination, path)).equals(before[index]!)).toBe(true);
	expect(existsSync(receipt)                                                                       ).toBe   (false) ;
	expect(existsSync(env.BOXBOX_TEST_LOG!)                                                          ).toBe   (false) ;
	expect(readdirSync(resolve(destination, "..")).filter(name => name.startsWith(".boxbox-repair-"))).toEqual([]   ) ;
});

test("repair filesystem failures retain a recovery backup and report its path", () => {
	for (const fault of ["remove", "restore", "backup", "backup-cleanup", "cleanup"]) {
		const packageRoot = extract           ()                     ;
		const workspace   = temporary         ()                     ;
		const environment = runtimeEnvironment(workspace           ) ;
		const destination = permanent         (environment, "codex") ;
		mkdirSync(destination, { recursive: true });
		writeFileSync(join(destination, "preserved.txt"), "previous installation\n");
		const npmCommand = join(workspace, "bin/npm");
		rmSync(npmCommand);
		writeFileSync(npmCommand, "#!/bin/sh\nexit 19\n");
		chmodSync(npmCommand, 0o755);
		const shim = join(workspace, "fault-fs.mjs");
		writeFileSync(shim, `import * as fs from 'node:fs';\nexport * from 'node:fs';\nconst fault=process.env.BOXBOX_TEST_FS_FAULT;\nconst destination=process.env.BOXBOX_TEST_DESTINATION;\nexport function cpSync(source,target,options){\n if(source===destination && String(target).includes('.boxbox-repair-') && ['backup','backup-cleanup'].includes(fault)){fs.mkdirSync(target,{recursive:true});fs.writeFileSync(target+'/partial.txt','partial');throw new Error('simulated backup copy failure')}\n if(String(source).endsWith('/previous') && target===destination && fault==='restore')throw new Error('simulated restore copy failure');\n return fs.cpSync(source,target,options);\n}\nexport function rmSync(target,options){\n if(target===destination && fault==='remove')throw new Error('simulated locked installation');\n if(String(target).includes('.boxbox-repair-') && ['backup-cleanup','cleanup'].includes(fault))throw new Error('simulated locked backup');\n return fs.rmSync(target,options);\n}\n`);
		const entry = join(packageRoot, "bin/boxbox.mjs");
		writeFileSync(entry, readFileSync(entry, "utf8").replaceAll('"node:fs"', JSON.stringify(pathToFileURL(shim).href)));
		const result = run(node, [entry, "--engine-only"], { env: { ...environment, BOXBOX_TEST_FS_FAULT: fault, BOXBOX_TEST_DESTINATION: destination } });
		expectStatus(result, fault === "cleanup" ? 19 : 1);
		const parent  = join(environment.XDG_DATA_HOME!, "boxbox/codex")                       ;
		const backups = readdirSync(parent).filter(name => name.startsWith(".boxbox-repair-")) ;
		if (fault === "backup") {
			expect(backups).toEqual([]);
			expect(readFileSync(join(destination, "preserved.txt"), "utf8")).toBe("previous installation\n");
		} else {
			expect(backups.length).toBe(1);
			const backup = join(parent, backups[0]!);
			expect(String(result.stderr)).toContain(backup);
			if (fault !== "backup-cleanup") expect(readFileSync(join(backup, "previous/preserved.txt"), "utf8")).toBe("previous installation\n");
			else expect(existsSync(join(backup, "previous/partial.txt"))).toBe(true);
		}
	}
});

test("help, invalid flags, missing hosts and invalid Codex home refuse without installing; child status propagates", () => {
	const packageRoot = extract           ()                                 ;
	const workspace   = temporary         ()                                 ;
	const env         = runtimeEnvironment(workspace                       ) ;
	const entry       = join              (packageRoot, "bin/boxbox.mjs"   ) ;
	const help        = run               (node, [entry, "--help"], { env }) ;
	expectStatus(help, 0);
	expect(String(help.stdout)).toContain("Usage: boxbox");
	expect(existsSync(env.XDG_DATA_HOME!)).toBe(false);
	for (const flags of [["--unknown"], ["--engine-only", "--codex"]]) expectStatus(run(node, [entry, ...flags], { env }), 1);
	// Discovery also searches beside process.execPath, which can contain a developer's real hosts.
	const isolatedNode = join(workspace, "isolated-node")         ;
	const missingEnv   = { ...env, PATH: join(workspace, "bin") } ;
	cpSync(node, isolatedNode);
	// Homebrew Node loads libnode relative to its executable. Keep the isolated binary
	// independent of the developer's bin directory while retaining that runtime library.
	if (process.platform === "darwin") {
		const lib = resolve(node, "../../lib");
		if (existsSync(lib)) for (const name of readdirSync(lib)) {
			if (/^libnode\.\d+\.dylib$/u.test(name)) symlinkSync(join(lib, name), join(workspace, name));
		}
	}
	const missingHosts = run(isolatedNode, [entry], { env: missingEnv });
	expectStatus(missingHosts, 1);
	expect(String(missingHosts.stderr)).toContain("Neither Codex nor Claude Code");
	for (const host of ["codex", "claude"]) {
		const missing = run(isolatedNode, [entry, `--${host}`], { env: missingEnv });
		expectStatus(missing, 1);
		expect(String(missing.stderr)).toContain("was not found on PATH");
	}
	expect(existsSync(env.XDG_DATA_HOME!)).toBe(false);
	fakeHost(workspace, "codex");
	const missingHome = run(node, [entry, "--codex"], { env: { ...env, CODEX_HOME: join(workspace, "missing home") } });
	expectStatus(missingHome, 1);
	expect(String(missingHome.stderr)).toContain("CODEX_HOME must point to an existing directory");
	expect(existsSync(env.XDG_DATA_HOME!)).toBe(false);
	for (const host of ["codex", "claude"]) {
		const launcher      = join(packageRoot, `payload/${host}/plugin/scripts/boxbox.mjs`) ;
		const beforeInstall = run (node, [launcher, "doctor"], { env }                     ) ;
		expectStatus(beforeInstall, 1);
		expect(String(beforeInstall.stderr)).toContain("Local runtime is missing");
		expect(String(beforeInstall.stderr)).toContain(`installer --${host}`);
		for (const mode of ["session", "pre", "post", "approval", "stop"]) {
			const hook = run(node, [launcher, "hook", mode], { env });
			expectStatus(hook, 0);
			expect(hook.stderr).toBe("");
			if (mode === "session") expect(String(hook.stdout)).toContain("No checks ran.");
			else expect(hook.stdout).toBe("");
		}
	}
	const npmCommand = join(workspace, "bin/npm");
	rmSync(npmCommand);
	writeFileSync(npmCommand, "#!/bin/sh\nexit 19\n");
	chmodSync(npmCommand, 0o755);
	expectStatus(run(node, [entry, "--engine-only"], { env }), 19);
	expect(existsSync(permanent(env, "codex"))).toBe(false);
});

test("a broken installed launcher stops the first preview before host registration", () => {
	const workspace = temporary         ()          ;
	const env       = runtimeEnvironment(workspace) ;
	const payload   = extract           ()          ;
	fakeHost(workspace, "codex");
	writeFileSync(join(payload, "payload/codex/plugin/scripts/boxbox.mjs"), 'console.log(JSON.stringify({ok:true, written:true}))');
	const result = run(node, [join(payload, "bin/boxbox.mjs"), "--codex"], { env });
	expectStatus(result, 1);
	expect(String(result.stderr)).toContain("First-run preview failed before host registration");
	expect(existsSync(permanent(env, "codex"))).toBe(false);
	const log = readFileSync(env.BOXBOX_TEST_LOG!, "utf8");
	expect(log).not.toContain('"plugin","add","boxbox@boxbox-plugins"');
	expect(log).not.toContain('"marketplace","add"');
}, 60000);
