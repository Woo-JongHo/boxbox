import      { afterEach, expect, test } from "bun:test"           ;
import      { createHash              } from "node:crypto"        ;
import      {
              chmodSync             ,
              existsSync            ,
              mkdtempSync           ,
              readFileSync          ,
              readdirSync           ,
                                      } from "node:fs"            ;
import      { rmSync, writeFileSync   } from "node:fs"            ;
import      { join, resolve           } from "node:path"          ;
import      { spawnSync               } from "node:child_process" ;

const ROOT                  = resolve(import.meta.dir, "..")              ;
const PLUGIN                = join(ROOT, "plugin")                        ;
const ENTRY                 = join(ROOT, "product/packages/cli/entry.ts") ;
const workspaces : string[] = []                                          ;

afterEach(() => {
	for (const path of workspaces.splice(0)) rmSync(path, { recursive: true, force: true });
});

function directory(): string {
	const path = mkdtempSync(join(import.meta.dir, "boxbox-plugin-hook-"));
	workspaces.push(path);
	return path;
}

/** Record the configured engine path and forward to the development runtime for this hook adapter test. */
function fakeNode(bin: string, log: string): void {
	const script = join(bin, "node");
	writeFileSync(script, `#!/bin/sh\necho "$1" >> "${log}"\nexec "${process.execPath}" "$@"\n`);
	chmodSync(script, 0o755);
}

test("hooks.json commands run the configured local CLI through the shim and leave no files in the project", () => {
	const project = directory()                                                                                                                                   ;
	const data    = directory()                                                                                                                                   ;
	const bin     = directory()                                                                                                                                   ;
	const log     = join(bin, "calls.log")                                                                                                                        ;
	const hooks   = JSON.parse(readFileSync(join(PLUGIN, "hooks/hooks.json"), "utf8")) as { hooks: Record<string, Array<{ hooks: Array<{ command: string }> }>> } ;
	const command = (event: string): string => hooks.hooks[event]![0]!.hooks[0]!.command                                                                          ;
	fakeNode(bin, log);
	const run = (event: string, input: Record<string, unknown>): Record<string, unknown> => {
		const result = spawnSync("/bin/sh", ["-c", command(event)], {
			cwd      : project                                                                                                                         ,
			input    : JSON.stringify({ ...input, cwd: project })                                                                                      ,
			encoding : "utf8"                                                                                                                          ,
			env      : { ...process.env, PATH: `${bin}:${process.env.PATH}`, BOXBOX_CLI: ENTRY, CLAUDE_PLUGIN_ROOT: PLUGIN, CLAUDE_PLUGIN_DATA: data } ,
		});
		expect(result.status).toBe(0);
		return JSON.parse(result.stdout);
	};

	run("SessionStart", { session_id: "plugin" });
	writeFileSync(join(project, "sample.py"), "a = 1\nlonger = 22\nmid = 333\n");

	const post      = run("PostToolUse", { session_id: "plugin", tool_name: "Write" })                                                                                                          ;
	const receiptAt = join(data, "hooks", createHash("sha256").update(project).digest("hex").slice(0, 16), createHash("sha256").update("plugin").digest("hex"))                                 ;
	const receipt   = JSON.parse(readFileSync(join(receiptAt, readdirSync(receiptAt).find(name => name.endsWith(".json") && name !== "baseline.json")!), "utf8")) as { readonly state: string } ;

	expect(post.decision                                       ).toBeUndefined()          ;
	expect(JSON.stringify(post)                                ).toContain("PostToolUse: FAIL") ;
	expect(receipt.state                                       ).toBe         ("FAIL"   ) ;
	expect(run("Stop", { session_id: "plugin" }).decision   ).toBeUndefined()          ;
	expect(readFileSync(join(project, "sample.py"), "utf8")).toBe         ("a = 1\nlonger = 22\nmid = 333\n") ;
	expect(existsSync(join(project, ".boxbox"))            ).toBe         (false                            ) ;
	expect(readFileSync(log, "utf8").trim().split("\n")[0] ).toBe         (ENTRY                            ) ;
}, 60_000);

test("without an engine, hooks never block the host and only the session hook explains the setup", () => {
	const env = { ...process.env };
	delete env.BOXBOX_CLI;
	const hook = (mode: string) => spawnSync("sh", [join(PLUGIN, "scripts/boxbox"), "hook", mode], { env, encoding: "utf8" });

	const session = hook("session");
	expect(session.status).toBe     (0                                        ) ;
	expect(session.stdout).toContain("no local engine configured"             ) ;
	expect(session.stdout).toContain("boxbox#install-the-plugin"              ) ;
	for (const mode of ["post", "stop"]) {
		const result = hook(mode);
		expect(result.status).toBe(0 ) ;
		expect(result.stdout).toBe("") ;
		expect(result.stderr).toBe("") ;
	}
});

test("the plugin refuses an unconfigured engine before invoking a runtime or registry", () => {
	const env = { ...process.env };
	delete env.BOXBOX_CLI;

	const result = spawnSync("sh", [join(PLUGIN, "scripts/boxbox"), "--version"], { env, encoding: "utf8" });

	expect(result.status).toBe     (2                           ) ;
	expect(result.stdout).toBe     (""                          ) ;
	expect(result.stderr).toContain("no local engine configured") ;
	expect(result.stderr).toContain("boxbox#install-the-plugin" ) ;
});
