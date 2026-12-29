import      { afterEach, expect, test } from "bun:test"           ;
import      {
              chmodSync             ,
              existsSync            ,
              mkdtempSync           ,
              readFileSync          ,
                                      } from "node:fs"            ;
import      { rmSync, writeFileSync   } from "node:fs"            ;
import      { join, relative, resolve } from "node:path"          ;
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
			cwd      : project                                                                                                                                               ,
			input    : JSON.stringify({ ...input, cwd: project, hook_event_name: event })                                                                                    ,
			encoding : "utf8"                                                                                                                                                ,
			env      : { ...process.env, PATH: `${bin}:${process.env.PATH}`, BOXBOX_CLI: ENTRY, BOXBOX_MODE: "check", CLAUDE_PLUGIN_ROOT: PLUGIN, CLAUDE_PLUGIN_DATA: data } ,
		});
		expect(result.status).toBe(0);
		return JSON.parse(result.stdout);
	};

	run("SessionStart", { session_id: "plugin" });
	const write = { session_id: "plugin", tool_name: "Write", tool_input: { file_path: join(project, "sample.py") } };
	run("PreToolUse", write);
	writeFileSync(join(project, "sample.py"), "a = 1\nlonger = 22\nmid = 333\n");

	const post = run("PostToolUse", write);
	expect(post.decision).toBeUndefined();
	expect(JSON.stringify(post)).not.toContain("coverage is incomplete");
	const receipts = [...new Bun.Glob("hooks/*/*/[0-9]*-*.json").scanSync({ cwd: data })];
	expect(receipts).toHaveLength(1);
	const receipt = JSON.parse(readFileSync(join(data, receipts[0]!), "utf8"));
	expect(receipt).toMatchObject({ event: "PostToolUse", files: [relative(ROOT, join(project, "sample.py"))], coverage: { checkedFiles: 1 } });
	expect(run("Stop", { session_id: "plugin" }).decision                            ).toBeUndefined();
	expect(run("Stop", { session_id: "plugin" }).decision                            ).toBeUndefined()              ;
	expect(existsSync(join(project, ".boxbox"))                                         ).toBe(false)                  ;
	expect(readFileSync(log, "utf8").trim().split("\n")[0]                           ).toBe(ENTRY) ;
}, 60_000);

test("without an engine, hooks never block the host and only the session hook explains the setup", () => {
	const env = { ...process.env };
	delete env.BOXBOX_CLI;
	const hook = (mode: string) => spawnSync("sh", [join(PLUGIN, "scripts/boxbox"), "hook", mode], { env, encoding: "utf8" });

	const session = hook("session");
	expect(session.status)    .toBe     (0                            ) ;
	expect(session.stdout)    .toContain("no local engine configured" ) ;
	expect(session.stdout)    .toContain("boxbox#install-the-plugin"  ) ;
	expect(session.stdout)    .toContain("npx boxbox-plugin --codex"  ) ;
	expect(session.stdout)    .toContain("npx boxbox-plugin --claude" ) ;
	expect(session.stdout).not.toContain("no npm package"             ) ;
	for (const mode of ["pre", "post", "approval", "stop"]) {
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

test("a stale engine override explains the repair instead of launching Node", () => {
	const env    = { ...process.env, BOXBOX_CLI: join(directory(), "missing.js"), PATH: "" }                   ;
	const result = spawnSync("/bin/sh", [join(PLUGIN, "scripts/boxbox"), "doctor"], { env, encoding: "utf8" }) ;

	expect(result.status).toBe     (2                                             ) ;
	expect(result.stderr).toContain("BOXBOX_CLI does not point to a readable file") ;
	expect(result.stderr).toContain("No checks ran."                              ) ;
});
