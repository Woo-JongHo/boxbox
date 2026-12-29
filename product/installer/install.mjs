import      { mkdtempSync, rmSync } from "node:fs";
import      { homedir, tmpdir } from "node:os";
import      { spawnSync                                                        } from "node:child_process"        ;
import      { createHash                                                       } from "node:crypto"               ;
import      { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs"                   ;
import      { join, resolve                                                    } from "node:path"                 ;
import      { fileURLToPath                                                    } from "node:url"                  ;
import      {
              configureSkill                                                 ,
              engineCommand                                                  ,
              findCommand                                                    ,
              hookCommands                                                   ,
              pathLaunchers                                                  ,
              supportedNode                                                  ,
                                                                               } from "./platform.mjs"            ;

import      { installationState                                                } from "./install-state.mjs"       ;
import      { claudeRegistration                                               } from "./claude-registration.mjs" ;
import      { codexRegistration                                                } from "./codex-registration.mjs"  ;

const root       = fileURLToPath(new URL("./", import.meta.url))                    ;
const windows    = process.platform === "win32"                                     ;
const engineOnly = process.argv.length === 3 && process.argv[2] === "--engine-only" ;

function fail(message) {
	console.error(`[BoxBox] ${message}`);
	process.exit(1);
}

function run(executable, args, options = {}) {
	const child = spawnSync(executable, args, { stdio: "inherit", ...options });
	if (child.error) fail(`Cannot run ${executable}: ${child.error.message}`);
	if (child.signal) fail(`${executable} terminated by ${child.signal}`);
	if (child.status !== 0) {
		const details = String(child.stderr || child.stdout || "").trim();
		console.error(`[BoxBox] ${executable} ${args.join(" ")} failed${details ? `:\n${details}` : "."}`);
		process.exit(child.status ?? 1);
	}
	return child;
}

function command(name) {
	const resolved = findCommand(name);
	if (resolved) return resolved;
	fail(`${name} was not found on PATH. Install ${name === "npm" ? "Node.js with npm" : "the selected host CLI with plugin support"}, open a new terminal, then rerun the BoxBox installer.${windows ? " Use the standard npm installation or a native host .exe." : ""}`);
}

function invoke(tool, args, options) {
	return run(tool.executable, [...tool.args, ...args], options);
}

function bundledEngine(tarball, metadata) {
	if (typeof metadata.engineSha256 !== "string" || !/^[0-9a-f]{64}$/u.test(metadata.engineSha256)) fail("Bundled engine integrity metadata is missing or invalid. Reinstall this BoxBox installer package, then rerun it.");
	if (!existsSync(tarball)) fail(`Bundled engine is missing: ${tarball}. Reinstall this BoxBox installer package, then rerun it.`);
	const actual = createHash("sha256").update(readFileSync(tarball)).digest("hex");
	if (actual !== metadata.engineSha256) fail("Bundled engine integrity check failed. The bundled engine bytes do not belong to this installer. Reinstall this BoxBox installer package, then rerun it.");
	return tarball;
}

if (process.argv.length > 2 && !engineOnly) fail("Usage: node install.mjs [--engine-only]");
if (!supportedNode(process.versions.node)) fail(`Node.js >=22.22.3 is required; found ${process.versions.node}. Install a supported Node.js release and rerun the BoxBox installer.`);

const metadata = JSON.parse(readFileSync(join(root, "bundle.json"), "utf8"));
if (!["codex", "claude"].includes(metadata.host)) fail("The installed payload has an invalid host. Rerun the BoxBox installer.");
const state = installationState(root, metadata);
if (state.read()?.phase !== "prepared") fail("A fresh parent installation receipt is required. Rerun the BoxBox installer.");
const tarball = bundledEngine(join(root, "packages", `${metadata.name}-${metadata.version}.tgz`), metadata) ;
if (typeof metadata.engineCliSha256 !== "string" || !/^[0-9a-f]{64}$/u.test(metadata.engineCliSha256)) fail("Installed engine provenance metadata is missing or invalid. Reinstall this BoxBox installer package, then rerun it.");
const npm     = command      ("npm"                                                                       ) ;
const quiet   = { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }                                    ;
invoke(npm, ["--version"], quiet);
const host = engineOnly ? undefined : command(metadata.host);
if (host) {
	invoke(host, ["--version"], quiet);
	invoke(host, ["plugin", metadata.host === "codex" ? "add" : "install", "--help"], quiet);
}

const claude = host && metadata.host === "claude" ? claudeRegistration(root, metadata, (args, options) => invoke(host, args, options)) : undefined;
const codex = host && metadata.host === "codex" ? codexRegistration(root, metadata, (args, options = {}) => {
	const child = spawnSync(host.executable, [...host.args, ...args], { stdio: "inherit", ...options });
	if (child.error) throw child.error;
	if (child.signal || child.status !== 0) {
		const details = String(child.stderr || child.stdout || "").trim();
		throw new Error(`Codex ${args.join(" ")} failed${details ? `: ${details}` : ""}`);
	}
	return child;
}) : undefined;
try {
	claude?.preflight();
	codex?.preflight();
} catch (error) {
	fail(error.message);
}

const runtimeDirectory = join(root, "runtime");
mkdirSync(runtimeDirectory, { recursive: true });
writeFileSync(join(runtimeDirectory, "package.json"), JSON.stringify({ private: true, type: "module", name: `boxbox-${metadata.host}-runtime` }, null, "\t") + "\n");
invoke(npm, ["install", "--ignore-scripts", "--no-audit", "--no-fund", "--save-exact", tarball], { cwd: runtimeDirectory });

const node = realpathSync(process.execPath                                              ) ;
const cli  = resolve     (runtimeDirectory, "node_modules", metadata.name, "dist/cli.js") ;
if (!existsSync(cli)) fail("The local engine did not install correctly. Keep the npm error output and rerun the BoxBox installer.");
const cliSha256 = createHash("sha256").update(readFileSync(cli)).digest("hex");
if (cliSha256 !== metadata.engineCliSha256) fail("Installed engine CLI fingerprint does not match this installer. Reinstall this BoxBox installer package, then rerun it.");
const version = run(node, [cli, "--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).stdout.trim();
if (version !== metadata.version) fail(`Installed engine version mismatch: expected ${metadata.version}, received ${version}. Rerun the original installer package.`);

// The parent has already restored the shipped skill templates. A damaged runtime file must not prevent repair.
function previousConfiguration(path) {
	if (!existsSync(path)) return {};
	try {
		const previous = JSON.parse(readFileSync(path, "utf8"));
		return typeof previous?.skillCommand === "string" ? previous : {};
	} catch (error) {
		if (error instanceof SyntaxError) return {};
		throw error;
	}
}

const plugin        = join(root, "plugin")                                                                                                                          ;
const launcher      = join(plugin, "scripts/boxbox.mjs")                                                                                                            ;
const configuration = join(plugin, "runtime.json")                                                                                                                  ;
const previous      = previousConfiguration(configuration)                                                                                                         ;
const skillCommand  = engineCommand(node, launcher, windows, metadata.host)                                                                                         ;
const documents     = [join(plugin, "skills", metadata.name, "SKILL.md"), ...(metadata.host === "claude" ? [join(plugin, "agents/readability-inspector.md")] : [])] ;
for (const path of documents) {
	try {
		writeFileSync(path, configureSkill(readFileSync(path, "utf8"), skillCommand, previous.skillCommand, windows));
	} catch (error) {
		fail(error.message);
	}
}
writeFileSync(configuration, JSON.stringify({ node, cli, skillCommand }, null, "\t") + "\n");
const codexManifest = join(plugin, ".codex-plugin/plugin.json");
if (!engineOnly || metadata.host !== "codex" || existsSync(codexManifest)) {
	const profile = metadata.host === "codex" && process.platform === "darwin"
		? { env: { BOXBOX_CODEX_PROFILE: resolve(process.env.CODEX_HOME || join(homedir(), ".codex")) } }
		: {};
	const mcpServers = { boxbox: { command: node, args: [cli, "approval-mcp"], ...profile } };
	writeFileSync(join(plugin, ".mcp.json"), JSON.stringify({ mcpServers }, null, "\t") + "\n");
	if (metadata.host === "codex") {
		const manifest = JSON.parse(readFileSync(codexManifest, "utf8"));
		manifest.mcpServers = "./.mcp.json";
		writeFileSync(codexManifest, JSON.stringify(manifest, null, "\t") + "\n");
	}
}
mkdirSync(join(plugin, "bin"), { recursive: true });
for (const [path, text] of Object.entries(pathLaunchers(node, launcher))) writeFileSync(join(plugin, path), text, { mode: 0o755 });

const hooksPath = join      (plugin, "hooks/hooks.json"     ) ;
const hooks     = JSON.parse(readFileSync(hooksPath, "utf8")) ;
for (const [event, mode] of [["SessionStart", "session"], ["PreToolUse", "pre"], ["PostToolUse", "post"], ["UserPromptSubmit", "approval"], ["Stop", "stop"]]) {
	const groups = event === "UserPromptSubmit" || event === "PreToolUse" ? hooks.hooks[event] ?? [] : hooks.hooks[event];
	for (const group of groups) {
		for (const hook of group.hooks) {
			delete hook.commandWindows;
			delete hook.args;
			Object.assign(hook, hookCommands(node, mode, metadata.host));
		}
	}
}
writeFileSync(hooksPath, JSON.stringify(hooks, null, "\t") + "\n");

// Test the configured launcher and its native parser before touching the host registry.
function verifyPreview() {
	const directory = mkdtempSync(join(tmpdir(), "boxbox-first-run-"));
	try {
		const file   = join(directory, "sample.ts");
		const source = 'const name = "deploy";\nconst retries = 3;\nconst timeoutMs = 1000;\n';
		writeFileSync(file, source, { flag: "wx", mode: 0o600 });

		const probe = spawnSync(node, [launcher, "align", "--dry-run", "--file", "sample.ts", "--json"], {
			...quiet,
			cwd     : directory ,
			timeout : 30000     ,
			env     : { ...process.env, XDG_CONFIG_HOME: directory, BOXBOX_UPDATE_CHECK: "0" }
		});
		if (probe.error) throw probe.error;
		const report = JSON.parse(probe.stdout || "{}");
		if (probe.status !== 0 || report.ok !== true) {
			throw new Error(report.error?.message || probe.stderr?.trim() || "The installed launcher failed.");
		}
		if (report.dryRun !== true || report.written !== false || report.fixedPoint !== true ||
			report.safety?.parserChecked !== true || report.safety?.approvalChecked !== true ||
			report.alignmentEdits?.length !== 3 || readFileSync(file, "utf8") !== source) {
			throw new Error("The approved three-row TypeScript preview did not preserve its input or verify the expected edits.");
		}
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
}

if (host) {
	try {
		verifyPreview();
		console.log("BoxBox first-run check passed: three TypeScript declarations previewed, original preserved.");
	} catch (error) {
		fail(`First-run preview failed before host registration: ${error.message} Check Node.js, npm and platform-specific TypeScript dependencies, then rerun this installer.`);
	}
}

if (host) {
	state.advance("host-registration-started");
	try {
		if (codex) codex.transition();
		else {
			invoke(host, ["plugin", "marketplace", "add", root]);
			claude?.marketplace();
			invoke(host, ["plugin", "install", `${metadata.name}@${metadata.marketplace}`, "--scope", "user"]);
		}
	} catch (error) {
		fail(error.message);
	}
}
claude?.verify();
state.advance("verified");
if (engineOnly) {
	console.log(`BoxBox local engine is ready (${version}). Host checks and registration were skipped.`);
} else {
	const codex  = metadata.host === "codex"                  ;
	const name   = codex ? "Codex" : "Claude Code"            ;
	const review = codex ? "/hooks" : "Claude Code settings" ;
	const doctor = codex ? "doctor --codex" : "doctor"       ;

	console.log(`BoxBox ${version} installed for ${name}. Hook delivery has not been verified.`);
	console.log(`1. Restart ${name} and review BoxBox hooks in ${review}.`);
	console.log('2. Start a fresh session and ask: "Use BoxBox to check a file without changing it."');
	console.log(`3. If checks are missing, ask the agent to run BoxBox ${doctor}.`);
	console.log("Existing modes are preserved. Auto aligns approved groups touched by a direct coding edit and only checks when it detects a formatter.");
}
console.log(`Permanent installation: ${root}`);
