import { expect, test } from "bun:test";
import { runDynamicSessionEvent } from "@/engine/workflow/session/dynamic.ts";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const cli  = resolve(import.meta.dir, "../product/packages/cli/entry.ts")      ;
const hash = (path: string) => createHash("sha256").update(path).digest("hex") ;

function fixture() {
	const base = realpathSync(mkdtempSync(join(tmpdir(), "boxbox-dynamic-lifecycle-"))) ;
	const root = join        (base, "workspace"                                       ) ;
	const data = join        (base, "plugin-data"                                     ) ;
	mkdirSync(root);
	mkdirSync(data);
	const session   = "dynamic-fixture"                                                                                                                                                                           ;
	const directory = (project: string) => join(data, "hooks", hash(project).slice(0, 16), hash(session))                                                                                                         ;
	const baseline  = (project: string) => join(directory(project), "baseline.json")                                                                                                                              ;
	const env       = { ...process.env, BOXBOX_MODE: "check", BOXBOX_UPDATE_CHECK: "0", PLUGIN_DATA: data, CLAUDE_PLUGIN_DATA: "", CLAUDE_PROJECT_DIR: "", XDG_CONFIG_HOME: join(base, "config") }                ;
	const command   = (cwd: string, args: string[], overrides: NodeJS.ProcessEnv = {}) => Bun.spawnSync([process.execPath, cli, ...args], { cwd, env: { ...env, ...overrides }, stdout: "pipe", stderr: "pipe" }) ;
	const hook = (mode: string, cwd: string, extra: object = {}, overrides: NodeJS.ProcessEnv = {}) => {
		const events: Record<string, string> = { session: "SessionStart", pre: "PreToolUse", post: "PostToolUse", stop: "Stop", approval: "UserPromptSubmit" };
		const run = Bun.spawnSync([process.execPath, cli, "hook", mode, "--dynamic"], {
			env: { ...env, ...overrides },
			stdin: Buffer.from(JSON.stringify({ session_id: session, cwd, hook_event_name: events[mode], ...extra })), stdout: "pipe", stderr: "pipe",
		});
		expect(run.exitCode).toBe(0);
		return JSON.parse(run.stdout.toString());
	};
	const receipts = (project: string) => readdirSync(directory(project)).filter(file => /^\d+-[0-9a-f-]+\.json$/u.test(file)).sort().map(file => JSON.parse(readFileSync(join(directory(project), file), "utf8"))) ;
	const repo     = (name: string) => { const project = join(root, name); mkdirSync(project); mkdirSync(join(project, ".git")); return project; }                                                                  ;
	return { base, root, data, baseline, directory, hook, command, receipts, repo };
}

test("lightweight start and read-only tools never capture unrelated sources; direct patch captures exact first-before state across projects", () => {
	const f = fixture();
	try {
		const a        = f.repo("a")                                  ;
		const b        = f.repo("b")                                  ;
		const original = "const a = 1;\nconst b = 2;\nconst c = 3;\n" ;
		const existing = join(a, "existing.ts")                       ;
		const added    = join(b, "created.ts")                        ;
		writeFileSync(existing, original);
		writeFileSync(join(a, "unrelated.ts"), "const unrelated = 99;\n");
		const start = f.hook("session", f.root);
		expect(start.hookSpecificOutput.additionalContext).toContain("before composing code"         ) ;
		expect(start.hookSpecificOutput.additionalContext).toContain("normal conversational progress") ;
		expect(existsSync(f.baseline(f.root))            ).toBe     (false                           ) ;
		const read = { tool_name: "Bash", tool_use_id: "read", tool_input: { command: "cat ~/.codex/woo.yaml; cat ~/.codex/coding-guidelines.md; codex --version" } };
		expect(f.hook("pre", a, read)   ).toEqual({}   ) ;
		expect(f.hook("post", a, read)  ).toEqual({}   ) ;
		expect(existsSync(f.baseline(a))).toBe   (false) ;
		const patch = { tool_name: "apply_patch", tool_use_id: "patch", tool_input: { command: `*** Begin Patch\n*** Update File: ${existing}\n*** Add File: ${added}\n*** End Patch` } };
		expect(f.hook("pre", f.root, patch)                   ).toEqual      ({}                                                                   ) ;
		expect(JSON.parse(readFileSync(f.baseline(a), "utf8"))).toMatchObject({ watch: ["existing.ts"], hashes: { "existing.ts": hash(original) } }) ;
		expect(JSON.parse(readFileSync(f.baseline(b), "utf8"))).toMatchObject({ watch: ["created.ts"], hashes: {} }                                ) ;
		writeFileSync(existing, original.replace("1", "5"));
		writeFileSync(added, original);
		const checked = f.hook("post", f.root, patch);
		expect(checked.hookSpecificOutput.additionalContext).toContain("[boxbox] Checked ");
		expect(checked.systemMessage).toBeUndefined();
		f.hook("pre", f.root, patch);
		expect(f.hook("post", f.root, patch)).toEqual({}             ) ;
		expect(f.receipts(a).at(-1)?.files  ).toEqual(["existing.ts"]) ;
		expect(f.receipts(b).at(-1)?.files  ).toEqual(["created.ts"] ) ;
		f.hook("stop", f.root);
		expect(f.receipts(a).some(receipt => receipt.event === "Stop")).toBe(true ) ;
		expect(f.receipts(b).some(receipt => receipt.event === "Stop")).toBe(true ) ;
		expect(existsSync(f.baseline(f.root))                         ).toBe(false) ;
	} finally { rmSync(f.base, { recursive: true, force: true }); }
}, 60_000);

test("read-only pipelines and quoted glob patterns complete without hook warnings", () => {
	const f = fixture();
	try {
		const project = f.repo("project");
		writeFileSync(join(project, "source.ts"), "const value = 1;\n");
		f.hook("session", f.root);
		for (const [index, command] of ["rg --files | head -100", "rg --files -g '!node_modules'"].entries()) {
			const read = { tool_name: "Bash", tool_use_id: `read-${index}`, tool_input: { command } };
			expect(f.hook("pre", f.root, read)).toEqual({});
			expect(f.hook("post", f.root, read)).toEqual({});
			expect(f.hook("stop", f.root).systemMessage).toBeUndefined();
		}
		expect(existsSync(f.baseline(project))).toBe(false);
		expect(existsSync(f.baseline(f.root))).toBe(false);
	} finally { rmSync(f.base, { recursive: true, force: true }); }
}, 60_000);

test("a fresh profile automatically aligns and rechecks an ordinary edit without a skill or mode command", () => {
	const f = fixture();
	try {
		const root  = f.repo("fresh")                                                                ;
		const env   = { BOXBOX_MODE: "" }                                                            ;
		const file  = join(root, "sample.ts")                                                        ;
		const edit  = { tool_name: "Write", tool_use_id: "normal", tool_input: { file_path: file } } ;
		const start = f.hook("session", root, {}, env).hookSpecificOutput.additionalContext          ;
		expect(start).toContain("Mode auto");
		const prompt = f.hook("approval", root, { prompt: "Create a settings module" }, env);
		expect(prompt.hookSpecificOutput.additionalContext).toContain("Handle routine BoxBox steps yourself");
		expect(f.hook("pre", root, edit, env)).toEqual({});
		writeFileSync(file, "const a = 1;\nconst longer = 2;\n");
		const post = f.hook("post", root, edit, env);
		expect(JSON.stringify(post)).not.toContain("ask once");
		expect(readFileSync(file, "utf8")).toBe("const a      = 1 ;\nconst longer = 2 ;\n");

		const record = f.receipts(root).at(-1);
		expect(record).toMatchObject({ mode: "auto", state: "PASS", automaticFixPerformed: true, aligned: [{ file: "sample.ts", edits: 2 }] });
		expect(record.checked[0].result.summary.misaligned).toBe(0);

		const later = "const a = 3;\nconst longer = 4;\n";
		writeFileSync(file, later);
		f.hook("stop", root, {}, env);
		expect(readFileSync(file, "utf8")).toBe(later);
		expect(f.receipts(root).at(-1)).toMatchObject({ event: "Stop", automaticFixPerformed: false, state: "FAIL" });
	} finally { rmSync(f.base, { recursive: true, force: true }); }
}, 60_000);

test("Auto preserves Quiet and unapproved JSON but aligns approved Python without a preview prompt", () => {
	const f = fixture();
	try {
		const root  = f.repo("app")                                                                 ;
		const auto  = { BOXBOX_MODE: "auto" }                                                       ;
		const start = f.hook("session", root, {}, auto)                                             ;
		const key   = /hooks workflow (\S+)/u.exec(start.hookSpecificOutput.additionalContext)![1]! ;
		const save = (name: string, source: string) => {
			const file = join(root, name)                                                           ;
			const edit = { tool_name: "Write", tool_use_id: name, tool_input: { file_path: file } } ;
			f.hook("pre", root, edit, auto);
			writeFileSync(file, source);
			return f.hook("post", root, edit, auto);
		};
		const source = "a = 1\nlonger = 22\nmid = 333\n";
		expect(f.command(root, ["hooks", "workflow", key, "quiet"], auto).exitCode ).toBe   (0     ) ;
		expect(save("quiet.py", source)                                            ).toEqual({}    ) ;
		expect(readFileSync(join(root, "quiet.py"), "utf8")                        ).toBe   (source) ;
		expect(f.command(root, ["hooks", "workflow", key, "author"], auto).exitCode).toBe   (0     ) ;

		const json = '{\n  "a": 1,\n  "longer": 22,\n  "mid": 333\n}\n';
		save("unapproved.json", json);
		expect(readFileSync(join(root, "unapproved.json"), "utf8")).toBe(json);
		expect(f.receipts(root).at(-1)).toMatchObject({ state: "FAIL", automaticFixPerformed: false });
		for (const name of ["first.py", "second.py"]) {
			const post = JSON.stringify(save(name, source));
			expect(post                                  ).not.toContain    ("Automatic alignment preview"                 ) ;
			expect(post                                  ).not.toContain    ("longer = 22"                                 ) ;
			expect(readFileSync(join(root, name), "utf8"))    .toBe         ("a      = 1\nlonger = 22\nmid    = 333\n"     ) ;
			expect(f.receipts(root).at(-1)               )    .toMatchObject({ state: "PASS", automaticFixPerformed: true }) ;
		}
	} finally { rmSync(f.base, { recursive: true, force: true }); }
}, 60_000);

test("Auto chooses groups from the current direct edit, not the whole file or cumulative session diff", () => {
	const f = fixture();
	try {
		const root   = f.repo("repeat")                     ;
		const auto   = { BOXBOX_MODE: "auto" }              ;
		const file   = join(root, "groups.ts")              ;
		const first  = "const a = 1;\nconst longer = 2;\n"  ;
		const gap    = "\nfunction keep() {}\n\n"           ;
		const second = "const b = 3;\nconst biggest = 4;\n" ;
		writeFileSync(file, first + gap + second);
		f.hook("session", root, {}, auto);
		const save = (id: string, source: string) => {
			const edit = { tool_name: "Edit", tool_use_id: id, tool_input: { file_path: file } };
			f.hook("pre", root, edit, auto);
			writeFileSync(file, source);
			f.hook("post", root, edit, auto);
			return readFileSync(file, "utf8");
		};
		const firstEdited = first.replace("1", "5");
		expect(save("first", firstEdited + gap + second)).toBe("const a      = 5 ;\nconst longer = 2 ;\n" + gap + second);

		// Another writer changed the first group before this tool call. Preserve its new bytes.
		writeFileSync(file, firstEdited + gap + second);
		expect(save("second", firstEdited + gap + second.replace("4", "6"))).toBe(firstEdited + gap + "const b       = 3 ;\nconst biggest = 6 ;\n");
		expect(f.receipts(root).at(-1)).toMatchObject({ state: "FAIL", automaticFixPerformed: true, aligned: [{ file: "groups.ts", edits: 2 }] });
	} finally { rmSync(f.base, { recursive: true, force: true }); }
}, 60_000);

test("Auto refuses writes without a matching pre-tool event or when a formatter owns the target", () => {
	const f = fixture();
	try {
		const auto   = { BOXBOX_MODE: "auto" }             ;
		const source = "const a = 1;\nconst longer = 2;\n" ;
		for (const scenario of ["missing", "mismatched", "formatter", "prettier"]) {
			const root = f.repo(scenario)                                                               ;
			const file = join(root, "sample.ts")                                                        ;
			const edit = { tool_name: "Write", tool_use_id: scenario, tool_input: { file_path: file } } ;
			if (scenario === "formatter") {
				mkdirSync(join(root, ".boxbox"));
				writeFileSync(join(root, ".boxbox", "config.json"), JSON.stringify({
					schemaVersion: 2, formatters: { typescript: { command: "prettier", args: ["--write", "{file}"] } }
				}));
			}
			if (scenario === "prettier") writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: { format: "prettier --write ." } }));
			f.hook("session", root, {}, auto);
			if (scenario !== "missing") f.hook("pre", root, edit, auto);
			writeFileSync(file, source);
			f.hook("post", root, scenario === "mismatched" ? { ...edit, tool_use_id: "different" } : edit, auto);
			expect(readFileSync(file, "utf8")).toBe(source);
			if (scenario === "formatter" || scenario === "prettier") {
				expect(f.receipts(root).at(-1)).toMatchObject({ state: "FAIL", automaticFixPerformed: false });
			}
		}
	} finally { rmSync(f.base, { recursive: true, force: true }); }
}, 60_000);

test("new non-Git nested files keep the pre-tool scope and missing pre-tool coverage is reported honestly", () => {
	const f = fixture();
	try {
		f.hook("session", f.root);
		const file  = join(f.root, "new", "nested", "sample.py")                                    ;
		const write = { tool_name: "Write", tool_use_id: "write", tool_input: { file_path: file } } ;
		f.hook("pre", f.root, write);
		mkdirSync(join(f.root, "new", "nested"), { recursive: true });
		writeFileSync(file, "a = 1\nlonger = 22\nmid = 333\n");
		f.hook("post", f.root, write);
		expect(f.receipts(f.root).at(-1)?.files).toEqual(["new/nested/sample.py"]);
		const missed   = { tool_name: "Write", tool_use_id: "missed", tool_input: { file_path: join(f.root, "unobserved.py") } } ;
		const response = f.hook("post", f.root, missed)                                                                          ;
		expect(response.hookSpecificOutput.additionalContext).toContain("coverage is incomplete");
		f.hook("pre", f.root, missed);
		writeFileSync(join(f.root, "unobserved.py"), "x = 1\n");
		f.hook("post", f.root, missed);
		expect(f.receipts(f.root).at(-1)?.files).toContain("unobserved.py");
	} finally { rmSync(f.base, { recursive: true, force: true }); }
}, 60_000);

test("arbitrary parent shell does not scan unrelated projects and reports incomplete coverage", () => {
	const f = fixture();
	try {
		const project = f.repo("untouched");
		writeFileSync(join(project, "source.py"), "a = 1\n");
		f.hook("session", f.root);
		const command = { tool_name: "Bash", tool_use_id: "shell", tool_input: { command: "python3 -c 'print(1)'" } };
		f.hook("pre", f.root, command);
		const result   = f.hook("post", f.root, command)             ;
		const guidance = result.hookSpecificOutput.additionalContext ;

		expect(guidance).toContain("which files this tool may have changed");
		expect(guidance).toContain("explain it once in the user's language");
		expect(result.systemMessage).toBeUndefined();
		expect(existsSync(f.baseline(project))            ).toBe     (false                                      ) ;
		expect(existsSync(f.baseline(f.root))             ).toBe     (false                                      ) ;
		expect(f.hook("stop", f.root).systemMessage).toBeUndefined();
		const edit = { tool_name: "Write", tool_use_id: "later-edit", tool_input: { file_path: join(project, "source.py") } };
		f.hook("pre", f.root, edit);
		writeFileSync(join(project, "source.py"), "a = 2\n");
		f.hook("post", f.root, edit);
		f.hook("pre", f.root, command);
		expect(f.hook("post", f.root, command)).toEqual({});
		expect(f.hook("stop", f.root).systemMessage).toBeUndefined();
	} finally { rmSync(f.base, { recursive: true, force: true }); }
}, 60_000);


test("dynamic project workflow selection and trusted guide intent work without a launch baseline", () => {
	const f = fixture();
	try {
		const a     = f.repo("a")                                                                   ;
		const b     = f.repo("b")                                                                   ;
		const auto  = { BOXBOX_MODE: "auto" }                                                       ;
		const start = f.hook("session", f.root, {}, auto)                                           ;
		const key   = /hooks workflow (\S+)/u.exec(start.hookSpecificOutput.additionalContext)![1]! ;
		expect(f.command(a, ["hooks", "workflow", key, "align"], auto).exitCode).toBe(0      ) ;
		expect(f.command(b, ["hooks", "workflow", key, "quiet"], auto).exitCode).toBe(0      ) ;
		expect(readFileSync(join(f.directory(a), "workflow"), "utf8")          ).toBe("align") ;
		const plugin = join(f.base, "plugin");
		mkdirSync(join(plugin, "scripts"), { recursive: true });
		const launcher = join(plugin, "scripts", "boxbox");
		writeFileSync(launcher, "");
		const guide = { tool_name: "Bash", tool_use_id: "guide", tool_input: { command: `${launcher} guide --file future.ts --authoring --brief --json` } };
		expect(f.hook("pre", a, guide, { ...auto, PLUGIN_ROOT: plugin })).toEqual({}      ) ;
		expect(readFileSync(join(f.directory(a), "workflow"), "utf8")   ).toBe   ("author") ;
		expect(readFileSync(join(f.directory(b), "workflow"), "utf8")   ).toBe   ("quiet" ) ;
		for (const project of [a, b, f.root]) expect(existsSync(f.baseline(project))).toBe(false);
	} finally { rmSync(f.base, { recursive: true, force: true }); }
}, 60_000);

test("dynamic approval reply from parent consumes only matching project consent", () => {
	const f = fixture();
	try {
		const a      = f.repo("a")                                       ;
		const b      = f.repo("b")                                       ;
		const source = "const a=1;\nconst longerName=2;\nconst mid=3;\n" ;
		for (const project of [a, b]) writeFileSync(join(project, "sample.ts"), source);
		const start = f.hook("session", f.root)                                                                                       ;
		const key   = /active session key is ([0-9a-f]{64}\.[a-zA-Z0-9_-]+)\./u.exec(start.hookSpecificOutput.additionalContext)![1]! ;
		const rule  = "v1|typescript|SourceFile|declaration-values|equals>semicolon"                                                  ;
		const open = (project: string) => {
			const result = f.command(project, ["approval-preview", "--file", "sample.ts", "--key", rule, "--session", key, "--json"]);
			expect(result.exitCode).toBe(0);
			return JSON.parse(result.stdout.toString()).delivery.request;
		};
		const first  = open  (a                                                                                      ) ;
		const second = open  (b                                                                                      ) ;
		const reply  = f.hook("approval", f.root, { prompt: `BoxBox Approve ${second.correlation} ${second.digest}` }) ;
		expect(reply.hookSpecificOutput.additionalContext                                            ).not.toContain("refused"        ) ;
		expect(readFileSync(join(a, "sample.ts"), "utf8")                                            )    .toBe     (source           ) ;
		expect(readFileSync(join(b, "sample.ts"), "utf8")                                            ).not.toBe     (source           ) ;
		expect(JSON.parse(readFileSync(join(f.directory(a), "approval.pending"), "utf8")).correlation)    .toBe     (first.correlation) ;
		expect(existsSync(join(f.directory(b), "approval.pending"))                                  )    .toBe     (false            ) ;
		const replay = f.hook("approval", f.root, { prompt: `BoxBox Approve ${second.correlation} ${second.digest}` });
		expect(replay.hookSpecificOutput.additionalContext).toContain("No unique matching active request");
	} finally { rmSync(f.base, { recursive: true, force: true }); }
}, 60_000);


test("shell writes across known projects and standalone paths preserve scoped before-state", () => {
	const f = fixture();
	try {
		const a          = f.repo("a"                    ) ;
		const b          = f.repo("b"                    ) ;
		const first      = join  (a, "one.py"            ) ;
		const second     = join  (b, "two.py"            ) ;
		const standalone = join  (f.root, "standalone.py") ;
		f.hook("session", f.root);
		const command = { tool_name: "Bash", tool_use_id: "shell-writing", tool_input: { command: `echo a > ${first} && echo b > ${second} && echo c > ${standalone}` } };
		f.hook("pre", f.root, command);
		for (const file of [first, second, standalone]) writeFileSync(file, "a = 1\nlonger = 2\nmid = 3\n");
		const result = f.hook("post", f.root, command);
		expect(result.hookSpecificOutput.additionalContext               ).toContain("explain it once"                      ) ;
		expect(f.receipts(a).at(-1)?.files                               ).toEqual  (["one.py"]                             ) ;
		expect(f.receipts(b).at(-1)?.files                               ).toEqual  (["two.py"]                             ) ;
		expect(f.receipts(f.root).at(-1)?.files                          ).toEqual  (["standalone.py"]                      ) ;
		expect(JSON.parse(readFileSync(f.baseline(f.root), "utf8")).watch).toEqual  (["standalone.py"]                      ) ;
		expect(f.hook("stop", f.root).systemMessage).toBeUndefined();
		expect(f.hook("stop", f.root).systemMessage).toBeUndefined();
		expect([f.root, a, b].some(project => existsSync(join(f.directory(project), "coverage-incomplete")))).toBe(true);
	} finally { rmSync(f.base, { recursive: true, force: true }); }
}, 60_000);

test("launch scope off does not disable an enabled nested project", () => {
	const f = fixture();
	try {
		const a     = f.repo("a")         ;
		const b     = f.repo("b")         ;
		const modes = { BOXBOX_MODE: "" } ;
		expect(f.command(f.root, ["mode", "off", "--global"], modes).exitCode).toBe(0);
		expect(f.command(b, ["mode", "check"], modes).exitCode).toBe(0);
		f.hook("session", f.root, {}, modes);
		const patch = { tool_name: "apply_patch", tool_use_id: "mode", tool_input: { command: `*** Begin Patch\n*** Add File: ${join(a, "a.py")}\n*** Add File: ${join(b, "b.py")}\n*** End Patch` } };
		f.hook("pre", f.root, patch, modes);
		writeFileSync(join(a, "a.py"), "a = 1\n");
		writeFileSync(join(b, "b.py"), "b = 2\n");
		f.hook("post", f.root, patch, modes);
		expect(existsSync(f.baseline(a))).toBe(false);
		expect(f.receipts(b).at(-1)?.files).toEqual(["b.py"]);
	} finally { rmSync(f.base, { recursive: true, force: true }); }
}, 60_000);

test("direct agent edits report verified ranges without exposing source by default", () => {
	const f = fixture();
	try {
		const project = f.repo("author")                                                            ;
		const file    = join(project, "sample.py")                                                  ;
		const env     = { BOXBOX_MODE: "auto", BOXBOX_SHOW_EXCERPTS: "" }                           ;
		const tool    = { tool_name: "Write", tool_use_id: "new", tool_input: { file_path: file } } ;
		f.hook("session", project, {}, env);
		f.hook("pre", project, tool, env);
		writeFileSync(file, "value = 12345\n");
		const result  = f.hook("post", project, tool, env)          ;
		const message = result.hookSpecificOutput.additionalContext ;
		expect(message                            )    .toContain('"actor":"agent"'   ) ;
		expect(message                            )    .toContain('"file":"sample.py"') ;
		expect(message                            ).not.toContain("12345"             ) ;
		expect(JSON.stringify(f.receipts(project))).not.toContain("12345"             ) ;

		const next = { ...tool, tool_use_id: "second" };
		f.hook("pre", project, next, env);
		writeFileSync(file, "value = 54321\n");
		expect(f.hook("post", project, next, env)).toEqual({});
	} finally { rmSync(f.base, { recursive: true, force: true }); }
}, 60_000);

test("a tracked first edit compares actual pre-tool and saved bytes", () => {
	const f = fixture();
	try {
		const project = f.repo("tracked")                                                           ;
		const file    = join(project, "sample.py")                                                  ;
		const env     = { BOXBOX_MODE: "auto", BOXBOX_SHOW_EXCERPTS: "1" }                          ;
		const tool    = { tool_name: "Edit", tool_use_id: "edit", tool_input: { file_path: file } } ;
		writeFileSync(file, "value = 1\n");
		expect(Bun.spawnSync(["git", "init", "-q"], { cwd: project }).exitCode).toBe(0);
		expect(Bun.spawnSync(["git", "add", "sample.py"], { cwd: project }).exitCode).toBe(0);
		f.hook("session", project, {}, env);
		f.hook("pre", project, tool, env);
		writeFileSync(file, "value = 2\n");
		const result  = f.hook("post", project, tool, env)          ;
		const message = result.hookSpecificOutput.additionalContext ;
		expect(message).toContain('"actor":"agent"'     ) ;
		expect(message).toContain('"before":"value = 1"') ;
		expect(message).toContain('"after":"value = 2"' ) ;
	} finally { rmSync(f.base, { recursive: true, force: true }); }
}, 60_000);

test("a tracked deletion reports original lines without exposing removed text by default", () => {
	const f = fixture();
	try {
		const project = f.repo("deletion")                                                            ;
		const file    = join(project, "sample.py")                                                    ;
		const env     = { BOXBOX_MODE: "refactor", BOXBOX_SHOW_EXCERPTS: "" }                         ;
		const edit    = { tool_name: "Edit", tool_use_id: "remove", tool_input: { file_path: file } } ;
		writeFileSync(file, "keep = 1\nremove_me = 98765\n");
		expect(Bun.spawnSync(["git", "init", "-q"], { cwd: project }).exitCode).toBe(0);
		expect(Bun.spawnSync(["git", "add", "sample.py"], { cwd: project }).exitCode).toBe(0);
		f.hook("session", project, {}, env);
		f.hook("pre", project, edit, env);
		writeFileSync(file, "keep = 1\n");
		const result  = f.hook("post", project, edit, env)          ;
		const message = result.hookSpecificOutput.additionalContext ;
		expect(message)    .toContain('"kind":"deletion"'        ) ;
		expect(message)    .toContain('"startLine":2,"endLine":2') ;
		expect(message).not.toContain("98765"                    ) ;
	} finally { rmSync(f.base, { recursive: true, force: true }); }
}, 60_000);

test("a direct edit after a project-wide command checks only its target and leaves other changes for Stop", () => {
	const f = fixture();
	try {
		const project   = f.repo("wide"                     ) ;
		const generated = join  (project, ".www", "evidence") ;
		mkdirSync(generated, { recursive: true });
		mkdirSync(join(project, ".boxbox"), { recursive: true });
		writeFileSync(join(project, ".boxbox", "config.json"), JSON.stringify({ schemaVersion: 2, dynamicExclusions: [".www/evidence"] }));
		writeFileSync(join(generated, "temporary.py"), "a = 1\n");
		const target = join(project, "target.py") ;
		const other  = join(project, "other.py" ) ;
		writeFileSync(target, "a = 1\n");
		writeFileSync(other, "b = 1\n");
		f.hook("session", project);
		const shell = { tool_name: "Bash", tool_use_id: "wide", tool_input: { command: "make" } };
		f.hook("pre", project, shell);
		f.hook("post", project, shell);
		expect(JSON.parse(readFileSync(f.baseline(project), "utf8")).watch).toBeNull();
		expect(JSON.parse(readFileSync(f.baseline(project), "utf8")).hashes).not.toHaveProperty(".www/evidence/temporary.py");
		rmSync(generated, { recursive: true });
		const edit = { tool_name: "Edit", tool_use_id: "edit", tool_input: { file_path: target } };
		f.hook("pre", project, edit);
		writeFileSync(target, "a = 2\n");
		writeFileSync(other, "b = 2\n");
		f.hook("post", project, edit);
		expect(f.receipts(project).at(-1)?.files).toEqual(["target.py"]);
		f.hook("stop", project);
		expect(f.receipts(project).at(-1)?.files.sort()).toEqual(["other.py", "target.py"]);
	} finally { rmSync(f.base, { recursive: true, force: true }); }
}, 60_000);

test("an expired Stop budget defers the warning to the next prompt exactly once", async () => {
	const f        = fixture()               ;
	const previous = process.env.PLUGIN_DATA ;
	try {
		const project = f.repo("timeout"           ) ;
		const file    = join  (project, "source.py") ;
		writeFileSync(file, "a = 1\n");
		f.hook("session", project);
		f.hook("pre", project, { tool_name: "Edit", tool_use_id: "edit", tool_input: { file_path: file } });
		process.env.PLUGIN_DATA = f.data;
		const input = { id: "dynamic-fixture", project, cwd: project, event: "Stop" };
		const response = await runDynamicSessionEvent("stop", "Stop", input, async () => {
			throw new Error("Inspection started after the deadline");
		}, {}, 0);
		expect(response).toEqual({});
		expect(f.receipts(project)).toEqual([]);
		const prompt = { prompt: "Continue" };
		expect(f.hook("approval", project, prompt).hookSpecificOutput.additionalContext).toContain("previous turn");
		expect(f.hook("approval", project, prompt).hookSpecificOutput.additionalContext).not.toContain("previous turn");
	} finally {
		if (previous === undefined) delete process.env.PLUGIN_DATA;
		else process.env.PLUGIN_DATA = previous;
		rmSync(f.base, { recursive: true, force: true });
	}
}, 60_000);

test("a read batch stays quiet but a shell redirect is inspected without auto-writing or logging arguments", () => {
	const f = fixture();
	try {
		const project = f.repo("shell")                                   ;
		const file    = join(project, "sample.ts")                        ;
		const marker  = join(f.directory(project), "coverage-incomplete") ;
		const env     = { BOXBOX_MODE: "auto" }                           ;
		f.hook("session", project, {}, env);
		const read = { tool_name: "Bash", tool_use_id: "query", tool_input: { command: "pwd\ngit status --short" } };
		f.hook("pre", project, read, env);
		expect(f.hook("post", project, read, env)).toEqual({}   ) ;
		expect(existsSync(marker)                ).toBe   (false) ;
		expect(existsSync(f.baseline(project))   ).toBe   (false) ;

		const write = { tool_name: "Bash", tool_use_id: "update", tool_input: { command: "echo private-value > sample.ts" } };
		f.hook("pre", project, write, env);
		const source = "const a = 1;\nconst longer = 2;\n";
		writeFileSync(file, source);
		const result = f.hook("post", project, write, env);
		expect(result.hookSpecificOutput.additionalContext).toContain    ("which files"                                       ) ;
		expect(readFileSync(marker, "utf8")               ).toBe         ("shell-scope"                                       ) ;
		expect(f.receipts(project).at(-1)                 ).toMatchObject({ files: ["sample.ts"], aligned: [], state: "FAIL" }) ;
		expect(readFileSync(file, "utf8")                 ).toBe         (source                                              ) ;
	} finally { rmSync(f.base, { recursive: true, force: true }); }
}, 60_000);

test("dynamic prompts and mode JSON agree on optional conversation without changing Check or approval handling", () => {
	const f = fixture();
	try {
		const cases = [
			["silent",   "silent",   "Skip optional BoxBox updates"],
			[" Brief ",  "brief",    "one short opening sentence"],
			[undefined,  "normal",   "state the goal and next step"],
			["",         "normal",   "state the goal and next step"],
			["detailed", "detailed", "one verified example"],
			["learning", "learning", "why the rule helps"],
			["invalid",  "normal",   "state the goal and next step"],
		] as const;
		for (const [value, level, phrase] of cases) {
			const env = { BOXBOX_COMMUNICATION: value };
			const mode = f.command(f.root, ["mode", "--json"], env);
			expect(JSON.parse(mode.stdout.toString())).toMatchObject({ mode: "check", communication: level });

			const start    = f.hook("session", f.root, {}, env);
			const prompt   = f.hook("approval", f.root, { prompt: "BoxBox 설정 모듈을 작성해 줘" }, env);
			const guidance = prompt.hookSpecificOutput.additionalContext;
			expect(start.systemMessage).toBeUndefined();
			expect(start.hookSpecificOutput.additionalContext).not.toContain(phrase);
			expect(prompt.systemMessage).toBeUndefined();
			expect(guidance.split(phrase)).toHaveLength(2);
			expect(guidance).toContain("without rewriting source");
			expect(guidance).toContain("Never repeat a plan");
			expect(guidance.includes("one verified example")).toBe(["detailed", "learning"].includes(level));
			expect(guidance.includes("Finish once")).toBe(level !== "silent");
		}
		const followup = f.hook("approval", f.root, { prompt: "계속해 줘" }, { BOXBOX_COMMUNICATION: "normal" });
		expect(followup.systemMessage).toBeUndefined();
		expect(followup.hookSpecificOutput.additionalContext).toContain("Never repeat a plan on continuation");
		expect(f.hook("approval", f.root, { prompt: "BoxBox Approve invalid" })).toEqual({});
	} finally { rmSync(f.base, { recursive: true, force: true }); }
}, 60_000);
