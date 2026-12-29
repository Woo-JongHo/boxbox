import      { afterEach, describe, expect, test } from "bun:test"                                ;
import      {
              chmodSync                       ,
              existsSync                      ,
              lstatSync                       ,
              mkdirSync                       ,
              mkdtempSync                     ,
              readFileSync                    ,
              realpathSync                    ,
              rmSync                          ,
              symlinkSync                     ,
              writeFileSync                   ,
                                                } from "node:fs"                                 ;
import      { tmpdir                            } from "node:os"                                 ;
import      { join, resolve                     } from "node:path"                               ;

import      { APPROVAL_VERSIONS                 } from "@/engine/rules/registry/registry.ts"              ;
import      { contentHashOf, sectionHash        } from "@/engine/rules/conventions/examples.ts"              ;
import      { lookupKeyOf                       } from "@/engine/inspection/grouping/signature.ts" ;

const repository           = resolve(import.meta.dir, "..")                     ;
const cli                  = resolve(repository, "product/packages/cli/cli.ts") ;
const workspaces: string[] = []                                                 ;

interface Invocation {
	readonly status : number ;
	readonly stdout : string ;
	readonly stderr : string ;
}

afterEach(() => {
	for (const workspace of workspaces.splice(0)) rmSync(workspace, { recursive: true, force: true });
});

function workspace(): string {
	const path = mkdtempSync(join(import.meta.dir, "cli-"));
	workspaces.push(path);
	return path;
}

function invoke(root: string, args: readonly string[], environment: Record<string, string> = {}): Invocation {
	const source = `import { runCli } from ${JSON.stringify(cli)}; process.exitCode = await runCli(JSON.parse(process.env.BOXBOX_TEST_ARGS!), process.cwd());`;
	const result = Bun.spawnSync([process.execPath, "-e", source], {
		cwd    : root                                                                       ,
		env    : { ...process.env, ...environment, BOXBOX_TEST_ARGS: JSON.stringify(args) } ,
		stdout : "pipe"                                                                     ,
		stderr : "pipe"                                                                     ,
	});
	return { status: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
}

function invokeWithInput(root: string, args: readonly string[], input: unknown, environment: Record<string, string> = {}): Invocation {
	const source = `import { runCli } from ${JSON.stringify(cli)}; process.exitCode = await runCli(JSON.parse(process.env.BOXBOX_TEST_ARGS!), process.cwd());`                                                                                ;
	const result = Bun.spawnSync([process.execPath, "-e", source], { cwd: root, env: { ...process.env, ...environment, BOXBOX_TEST_ARGS: JSON.stringify(args) }, stdin: Buffer.from(JSON.stringify(input)), stdout: "pipe", stderr: "pipe" }) ;
	return { status: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
}

test("approval preview derives an exact fixable proposal from current safe source bytes", () => {
	const root        = workspace()                                                                                                                ;
	const environment = { XDG_CONFIG_HOME: join(root, "user-config") }                                                                             ;
	const source      = 'interface Snapshot {\n\tkey: string;\n\tregion: string | null;\n\telapsedMs: number;\n\tsource: "local" | "remote";\n}\n' ;
	const key         = lookupKeyOf("typescript", "InterfaceDeclaration", "interface-members", ["colon", "semicolon"])                             ;
	writeFileSync(join(root, "pilot.ts"), source);
	const requested = invoke(root, ["approval-preview", "--file", "pilot.ts", "--key", key, "--json"], environment) ;
	const request   = JSON.parse(requested.stdout).delivery.request                                                 ;
	expect(JSON.parse(requested.stdout)).toMatchObject({ ok: true, authorization: false, delivery: { channel: "conversation" } }                                                ) ;
	expect(request                     ).toMatchObject({ projectRelativeFile: "pilot.ts", ruleKey: key, fileScope: "pilot.ts", groups: [{ kind: "interface-members" }] }        ) ;
	expect(request.examples            ).toEqual      (expect.arrayContaining([expect.objectContaining({ label: "fixed" }), expect.objectContaining({ label: "preservation" })])) ;
	const preservation = request.examples.find((example: { label: string }) => example.label === "preservation");
	expect(preservation.before.split("\n").length)    .toBeLessThanOrEqual(5                  ) ;
	expect(preservation.before                   ).not.toBe               (source             ) ;
	expect(preservation.after                    )    .toBe               (preservation.before) ;
	writeFileSync(join(root, "pilot.ts"), source.replace("key", "changedKey"));
	const changed = invoke(root, ["approval-preview", "--file", "pilot.ts", "--key", key, "--json"], environment);
	expect(JSON.parse(changed.stdout).delivery.request.digest).not.toBe(request.digest);

	writeFileSync(join(root, "pilot.tsx"), `${source}\nconst view = <section>{"value".replace(/\\n$/, "")}<span>Code</span></section>;\n`);
	const tsx = invoke(root, ["approval-preview", "--file", "pilot.tsx", "--key", key, "--json"], environment);
	expect(tsx.status).toBe(0);
	expect(JSON.parse(tsx.stdout).delivery.request.groups).toHaveLength(1);

	writeFileSync(join(root, "invalid.ts"), "interface Broken {\n");
	expect(invoke(root, ["approval-preview", "--file", "invalid.ts", "--key", key, "--json"], environment).status).toBe(2);
	const foreign = workspace();
	writeFileSync(join(foreign, "outside.ts"), source);
	symlinkSync(join(foreign, "outside.ts"), join(root, "linked.ts"));
	expect(invoke(root, ["approval-preview", "--file", "linked.ts", "--key", key, "--json"], environment).status).toBe(2);

	writeFileSync(join(root, "refused.ts"), "interface Compact { a: string; longer: number; third: boolean; }\n");
	const checked    = JSON.parse(invoke(root, ["check", "--source", "--file", "refused.ts", "--json"], environment).stdout) ;
	const group      = checked.results[0].groups[0]                                                                          ;
	const refusedKey = lookupKeyOf("typescript", group.context, group.kind, group.axes)                                      ;
	expect(invoke(root, ["approval-preview", "--file", "refused.ts", "--key", refusedKey, "--json"], environment).status).toBe(2);

	const alignedBody = request.examples.find((example: { label: string }) => example.label === "fixed").after ;
	const aligned     = `interface Kept {\n${alignedBody}\n}\n`                                                ;
	writeFileSync(join(root, "mixed.ts"), `${source}\n${aligned}`);
	const mixed = invoke(root, ["approval-preview", "--file", "mixed.ts", "--key", key, "--json"], environment);
	expect(mixed.status).toBe(0);
	expect(JSON.parse(mixed.stdout).delivery.request.groups).toHaveLength(1);

	const nested = join(root, "nested"                  ) ;
	const config = join(nested, ".boxbox", "config.json") ;
	mkdirSync(join(nested, ".boxbox"), { recursive: true });
	writeFileSync(join(nested, "pilot.ts"), source);
	writeFileSync(config, JSON.stringify({ schemaVersion: 2, languages: ["typescript"] }));
	const nestedArgs   = ["approval-preview", "--file", "nested/pilot.ts", "--key", key, "--json"] ;
	const nestedResult = invoke(root, nestedArgs, environment)                                     ;
	expect(nestedResult.status).toBe(0);
	expect(JSON.parse(nestedResult.stdout).delivery.request).toMatchObject({ projectRelativeFile: "pilot.ts", fileScope: "pilot.ts" });
	writeFileSync(config, JSON.stringify({ schemaVersion: 2, languages: ["python"] }));
	const disabled = invoke(root, nestedArgs, environment);
	expect(disabled.status).toBe(2);
	expect(JSON.parse(disabled.stdout).error.code).toBe("LANGUAGE_DISABLED");

	pythonFixture(root);
	approvedPythonProject(root);
	const approvedCheck = JSON.parse(invoke(root, ["check", "--source", "--file", "table.py", "--json"], environment).stdout) ;
	const approvedKey   = approvedCheck.formatReadiness.approvalFacts[0].key                                                  ;
	expect(invoke(root, ["approval-preview", "--file", "table.py", "--key", approvedKey, "--json"], environment).status).toBe(2);
}, 15_000);

test("a host user reply consumes only its current exact proposal and aligns with independent proof", () => {
	const root     = workspace()                                                                                                                                                                        ;
	const data     = workspace()                                                                                                                                                                        ;
	const env      = { BOXBOX_MODE: "check", BOXBOX_UPDATE_CHECK: "0", CLAUDE_PLUGIN_DATA: data, CLAUDE_PROJECT_DIR: root, XDG_CONFIG_HOME: join(data, "config") }                                      ;
	const hook     = (mode: string, input: object) => JSON.parse(invokeWithInput(root, ["hook", mode], { session_id: "host-pilot", cwd: root, ...input }, env).stdout)                                  ;
	const start    = hook("session", { hook_event_name: "SessionStart" }).hookSpecificOutput.additionalContext                                                                                          ;
	const session  = /active session key is ([0-9a-f]{64}\.[a-zA-Z0-9_-]+)\./u.exec(start)![1]!                                                                                                         ;
	const target   = join(root, "sample.ts")                                                                                                                                                            ;
	const values   = "const a=1;\nconst longerName=2;\nconst mid=3;\n"                                                                                                                                  ;
	const calls    = "const one=fn(1);\nconst wider=fn(22);\nconst m=fn(333);\n"                                                                                                                        ;
	const source   = values + "\n" + calls                                                                                                                                                              ;
	const key      = "v1|typescript|SourceFile|declaration-values|equals>semicolon"                                                                                                                     ;
	const open     = () => JSON.parse(invoke(root, ["approval-preview", "--file", "sample.ts", "--key", key, "--session", session, "--json"], env).stdout).delivery.request                             ;
	const submit   = (prompt: string, sessionId = "host-pilot") => hook("approval", { hook_event_name: "UserPromptSubmit", session_id: sessionId, prompt }).hookSpecificOutput?.additionalContext ?? "" ;
	const response = (request: { correlation: string; digest: string }, choice = "Approve") => `BoxBox ${choice} ${request.correlation} ${request.digest}`                                              ;
	writeFileSync(target, source);

	const denied = open();
	expect(submit(response(denied), "other-session")).toContain("No matching active BoxBox session") ;
	expect(submit(response(denied, "Keep preview")) ).toContain("Kept the preview"                 ) ;
	expect(submit(response(denied))                 ).toContain("No active BoxBox approval request") ;
	expect(readFileSync(target, "utf8")             ).toBe     (source                             ) ;
	const superseded = open() ;
	const stale      = open() ;
	expect(submit(response(superseded))).toContain("does not match");
	writeFileSync(target, source + "\n");
	expect(submit(response(stale))).toContain("proposal changed");
	expect(readFileSync(target, "utf8")).toBe(source + "\n");

	const current = open();
	expect(submit(`Please quote: ${response(current)}`)).toBe("");
	expect(submit(response({ ...current, digest: "sha256:" + "0".repeat(64) }))).toContain("does not match");
	const result = JSON.parse(submit(response(current)));
	expect(result                      )    .toMatchObject({ written: true, fixedPoint: true, correlation: current.correlation, digest: current.digest, appliedGroups: [{ kind: "declaration-values" }], skippedGroups: [{ category: "outside-request" }] }) ;
	expect(readFileSync(target, "utf8"))    .toContain    (calls                                                                                                                                                                                           ) ;
	expect(readFileSync(target, "utf8")).not.toContain    (values                                                                                                                                                                                          ) ;
	expect(submit(response(current))   )    .toContain    ("No active BoxBox approval request"                                                                                                                                                             ) ;

	const missing = "interface Missing {\n a: string;\n longer: number;\n mid: boolean;\n}\n";
	writeFileSync(target, missing);
	const deniedKey = "v1|typescript|InterfaceDeclaration|interface-members|colon>semicolon"                                                                                 ;
	const request   = JSON.parse(invoke(root, ["approval-preview", "--file", "sample.ts", "--key", deniedKey, "--session", session, "--json"], env).stdout).delivery.request ;
	expect(submit(response(request))).toContain("approval denied");
	expect(readFileSync(target, "utf8")).toBe(missing);
}, 60_000);

function pythonFixture(root: string): string {
	const path = join(root, "table.py");
	writeFileSync(path, "short = 1\nlong_name = 2\nx = 3\n");
	return path;
}

test("format reports compressed-interface recovery while selective Align preserves the skipped structure", () => {
	const root   = workspace()                                                                                                          ;
	const target = join(root, "sample.ts")                                                                                              ;
	const source = "const a=fn(1);\nconst longer=fn(22);\nconst mid=fn(333);\ninterface Compact { a: string; b: number; c: boolean }\n" ;
	writeFileSync(target, source);
	const formatted = invoke    (root, ["format", "--file", "sample.ts", "--json"]) ;
	const failure   = JSON.parse(formatted.stdout                                 ) ;
	expect(formatted.status            ).toBe         (2                                                                                                                             ) ;
	expect(failure.error.recovery      ).toMatchObject({ issues: [{ file: "sample.ts", startLine: 4, endLine: 4, category: "structural-prerequisite", owner: "agent" }], omitted: 0 }) ;
	expect(failure.error.message       ).toContain    ("Write/Refactor"                                                                                                              ) ;
	expect(readFileSync(target, "utf8")).toBe         (source                                                                                                                        ) ;
	const aligned = invoke(root, ["align", "--file", "sample.ts", "--json"]);
	expect(aligned.status                          ).toBe         (0                                                                   ) ;
	expect(JSON.parse(aligned.stdout).skippedGroups).toMatchObject([{ kind: "interface-members-compressed", startLine: 4, endLine: 4 }]) ;
	expect(readFileSync(target, "utf8")            ).toEndWith    ("interface Compact { a: string; b: number; c: boolean }\n"          ) ;
}, 60_000);

test("public Python alignment handles warning literals during preview, write and recheck", () => {
	const root   = workspace()                                           ;
	const target = join(root, "warning.py")                              ;
	const source = 'PAT = "\\d+"\na=1\nlonger=2\nthird=3\ntext=f"{1}"\n' ;
	writeFileSync(target, source);
	const preview = invoke(root, ["align", "--file", "warning.py", "--dry-run", "--json"]);
	expect(preview.status                    ).toBe(0     ) ;
	expect(JSON.parse(preview.stdout).written).toBe(false ) ;
	expect(readFileSync(target, "utf8")      ).toBe(source) ;
	const applied = invoke(root, ["align", "--file", "warning.py", "--json"]);
	expect(applied.status).toBe(0);
	expect(JSON.parse(applied.stdout).written).toBe(true);
	const rerun = invoke(root, ["align", "--file", "warning.py", "--json"]);
	expect(rerun.status).toBe(0);
	expect(JSON.parse(rerun.stdout).written).toBe(false);
}, 60_000);

function approvedPythonProject(root: string): void {
	const directory = join(root     , ".boxbox"      ) ;
	const docs      = join(directory, "docs"         ) ;
	const formatter = join(root     , "formatter.mjs") ;
	mkdirSync(docs, { recursive: true });
	writeFileSync(formatter, `import { readFileSync, writeFileSync } from "node:fs"; const file=process.argv[2]; writeFileSync(file, readFileSync(file,"utf8").replace(/\\s*=\\s*/gu," = "));\n`);
	writeFileSync(join(directory, "config.json"), `${JSON.stringify({
		schemaVersion : 2                                                                                        ,
		languages     : ["python"]                                                                               ,
		formatters    : { python: { command: process.execPath, args: [formatter, "{file}"], timeoutMs: 5_000 } } ,
	}, null, 2)}\n`);
	const key            = lookupKeyOf("python", undefined, "table", ["name", "equal", "value"]) ;
	const document       = "# Test rules\n\n## Python table\nTest approval rule\n"               ;
	const positiveBefore = "a = 1\nlonger = 2\nmid = 3"                                          ;
	const positiveAfter  = "a      = 1\nlonger = 2\nmid    = 3"                                  ;
	const counterBefore  = "single = 1"                                                          ;
	const counterAfter   = "single       = 1"                                                    ;
	const example = (id: string, before: string, after: string, verdict: "after-better" | "bad") => ({
		schemaVersion: 1, id, status: "approved", versions: APPROVAL_VERSIONS, language: "python", regime: "table", patterns: ["DEFINE"], rules: ["test-python-table"],
		before, after, contentHash: contentHashOf(before, after), verdict, asserts: { after: {} }, source: { kind: "synthetic", license: "test" }, approvedBy: "test-approver", date: "2026-10-04",
	});
	const convention = {
		schemaVersion: 1, id: "test-python-table", key, pattern: "DEFINE", status: "approved", scope: "**", examples: ["test-positive", "test-counter"],
		versions: APPROVAL_VERSIONS, approvedBy: "test-approver", date: "2026-10-04",
	};
	const decision = {
		schemaVersion: 1, id: "test-python-table", kind: "rule", layer: "convention", ref: ".boxbox/docs/rules.md#Python table", docHash: sectionHash(document, "Python table"),
		examples: ["test-positive", "test-counter"], approvedBy: "test-approver", date: "2026-10-04",
	};
	writeFileSync(join(docs, "rules.md"), document);
	writeFileSync(join(directory, "conventions.jsonl"), `${JSON.stringify(convention)}\n`);
	writeFileSync(join(directory, "examples.jsonl"), `${JSON.stringify(example("test-positive", positiveBefore, positiveAfter, "after-better"))}\n${JSON.stringify(example("test-counter", counterBefore, counterAfter, "bad"))}\n`);
	writeFileSync(join(directory, "decisions.jsonl"), `${JSON.stringify(decision)}\n`);
}

describe("public CLI", () => {
	test("help and version work through the real entry API", () => {
		const root    = workspace()                    ;
		const help    = invoke   (root, ["--help"]   ) ;
		const version = invoke   (root, ["--version"]) ;
		expect(help.status          ).toBe     (0                                                                         ) ;
		expect(help.stdout          ).toContain("Usage: boxbox"                                                           ) ;
		expect(help.stdout          ).toContain("exactly one"                                                             ) ;
		expect(version.status       ).toBe     (0                                                                         ) ;
		expect(version.stdout.trim()).toBe     (JSON.parse(readFileSync(join(repository, "package.json"), "utf8")).version) ;
	});

	test("file-command help works without a parser or a source file", () => {
		const root = workspace();
		for (const command of ["check", "guide", "align", "format"] as const) {
			const help = invoke(root, [command, "--help"], { PATH: join(root, "absent-path") });

			expect(help.status                                          ).toBe     (0                         ) ;
			expect(help.stdout                                          ).toContain(`Usage: boxbox ${command}`) ;
			expect(help.stderr                                          ).toBe     (""                        ) ;
			expect(invoke(root, [command, "--invalid", "--help"]).status).toBe     (2                         ) ;
		}
	});

	test("macOS system path aliases preserve nested project scope and batch selection", () => {
		if (process.platform !== "darwin") return;
		const root = mkdtempSync(join(realpathSync(tmpdir()), "boxbox-path-alias-"));
		workspaces.push(root);
		const alias = root.replace(/^\/private/u, "") ;
		const child = join        (root, "project"  ) ;
		mkdirSync(join(child, ".boxbox"), { recursive: true });
		writeFileSync(join(child, ".boxbox", "config.json"), JSON.stringify({ schemaVersion: 2, languages: ["python"] }));
		writeFileSync(join(child, "a.py"), "a = 1\n");
		writeFileSync(join(child, "b.py"), "b = 1\n");
		writeFileSync(join(child, "config.json"), "{}\n");
		const disabled = invoke(root, ["check", "--source", "--file", join(alias, "project/config.json"), "--json"]);
		expect(JSON.parse(disabled.stdout).error.code).toBe("LANGUAGE_DISABLED");

		const batch = invoke(root, ["check", "--source", "--file", join(alias, "project/a.py"), "--file", join(alias, "project/b.py"), "--json"]);
		expect(batch.status).toBe(0);
		expect(JSON.parse(batch.stdout).results.map((item: { file: string }) => item.file)).toEqual(["project/a.py", "project/b.py"]);

		const escaped = invoke(root, ["guide", "--authoring", "--file", join(alias, "../outside.py"), "--json"]);
		expect(JSON.parse(escaped.stdout).error.code).toBe("PATH_ESCAPE");
	});

	test("brief authoring guidance lists approved columns without emitting full contracts", () => {
		const root  = workspace()                                                ;
		const args  = ["guide", "--file", "src/new.ts", "--authoring", "--json"] ;
		const full  = invoke(root, args)                                         ;
		const brief = invoke(root, [...args, "--brief"])                         ;

		expect(brief.status).toBe(0);
		expect(brief.stdout.length).toBeLessThan(full.stdout.length / 4);
		expect(JSON.parse(brief.stdout)).toMatchObject({
			brief: true, ok: true, verification: "not-run", writeAuthorized: false,
			columns: expect.arrayContaining([expect.objectContaining({ columns: expect.arrayContaining(["equals"]) })]),
		});
		expect(invoke(root, ["guide", "--file", "src/new.ts", "--brief"]).status).toBe(2);
	});

	test("init preserves existing user files and never overwrites the config when rerun", () => {
		const root = workspace();
		mkdirSync(join(root, ".boxbox"));
		writeFileSync(join(root, ".boxbox", "notes.txt"), "mine\n");
		const first      = invoke      (root, ["init", "--json"]      ) ;
		const configPath = join        (root, ".boxbox", "config.json") ;
		const initial    = readFileSync(configPath, "utf8"            ) ;
		const second     = invoke      (root, ["init", "--json"]      ) ;
		expect(first.status                                            ).toBe(0         ) ;
		expect(second.status                                           ).toBe(0         ) ;
		expect(JSON.parse(first.stdout).created                        ).toBe(true      ) ;
		expect(JSON.parse(second.stdout).created                       ).toBe(false     ) ;
		expect(readFileSync(configPath, "utf8")                        ).toBe(initial   ) ;
		expect(readFileSync(join(root, ".boxbox", "notes.txt"), "utf8")).toBe("mine\n"  ) ;
	});

	test("a corrupt or unknown config fails explicitly and is preserved", () => {
		const root = workspace();
		mkdirSync(join(root, ".boxbox"));
		const config = join(root, ".boxbox", "config.json");
		writeFileSync(config, "{broken\n");
		const malformed = invoke(root, ["init", "--json"]);
		expect(malformed.status                          ).toBe     (2               ) ;
		expect(JSON.parse(malformed.stdout).error.message).toContain("malformed JSON") ;
		expect(readFileSync(config, "utf8")              ).toBe     ("{broken\n"     ) ;
		writeFileSync(config, JSON.stringify({ schemaVersion: 1, languages: ["python"], future: true }));
		const unknown = invoke(root, ["doctor", "--json"]);
		expect(unknown.status).toBe(1);
		expect(JSON.parse(unknown.stdout).checks.config.detail).toContain("unsupported config option");
	});

	test("check inspects one Python file read-only without init and returns 1 when misaligned", () => {
		const root   = workspace    ()                                                ;
		const path   = pythonFixture(root                                           ) ;
		const before = readFileSync (path, "utf8"                                   ) ;
		const result = invoke       (root, ["check", "--file", "table.py", "--json"]) ;
		const value  = JSON.parse   (result.stdout                                  ) ;
		expect(result.status                         ).toBe           (1                                                                                                  ) ;
		expect(value.results[0].language             ).toBe           ("python"                                                                                           ) ;
		expect(value.results[0].summary.misaligned   ).toBeGreaterThan(0                                                                                                  ) ;
		expect(value.syntax                          ).toEqual        ({ status: "valid", tool: "python3", diagnostics: [] }                                              ) ;
		expect(value.formatReadiness.approvalFacts[0]).toMatchObject  ({ conventionId: "py-simple-assignments", layer: "preset", status: "approved", proofComplete: true }) ;
		expect(readFileSync(path, "utf8")            ).toBe           (before                                                                                             ) ;
		expect(existsSync(join(root, ".boxbox"))     ).toBe           (false                                                                                              ) ;
	});

	test("check validates syntax with no groups and preserves invalid TypeScript and Python byte-for-byte", () => {
		for (const [name, source, status, tool] of [
			["valid.py", "pass\n", "valid", "python3"],
			["invalid.py", "if:\n", "invalid", "python3"],
			["valid.ts", "export {};\n", "valid", "typescript"],
			["invalid.ts", "const = ;\n", "invalid", "typescript"],
		] as const) {
			const root = workspace()           ;
			const path = join     (root, name) ;
			writeFileSync(path, source);
			const before = readFileSync(path                                     ) ;
			const run    = invoke      (root, ["check", "--file", name, "--json"]) ;
			const value  = JSON.parse  (run.stdout                               ) ;

			expect(run.status, name).toBe(status === "valid" ? 0 : 2);
			expect(value.syntax, name).toMatchObject({ status, tool });
			expect(value.syntax.diagnostics.length, name).toBe(status === "valid" ? 0 : 1);
			expect(value.results[0].summary.groups, name).toBe(0);
			expect(value.coverage, name).toBe(status === "valid" ? "no-groups-detected" : "not-inspected");
			expect(value.formatReadiness, name).toMatchObject({ approvalEligible: false, verification: "not-run", approvalFacts: [] });
			expect(readFileSync(path).equals(before), name).toBe(true);
		}
	}, 60_000);

	test("check reports missing and failed Python parsers as errors and never writes the target", () => {
		for (const scenario of ["missing", "failed"] as const) {
			const root = workspace()                 ;
			const path = join     (root, "clean.py") ;
			writeFileSync(path, "pass\n");
			const before   = readFileSync(path)          ;
			let parserPath = "/definitely/no/tools/here" ;
			if (scenario === "failed") {
				parserPath = join(root, "bin");
				mkdirSync(parserPath);
				const parser = join(parserPath, "python3");
				writeFileSync(parser, `#!${process.execPath}\nprocess.exit(7);\n`);
				chmodSync(parser, 0o755);
			}
			const run   = invoke    (root, ["check", "--file", "clean.py", "--json"], { PATH: parserPath }) ;
			const value = JSON.parse(run.stdout                                                           ) ;

			expect(run.status, scenario).toBe(2);
			expect(value.syntax, scenario).toMatchObject({ status: "error", tool: "python3" });
			expect(value.syntax.diagnostics.join(" "), scenario).toContain(scenario === "missing" ? "unavailable" : "unrecognized status");
			expect(readFileSync(path).equals(before), scenario).toBe(true);
		}
	});

	test("check displays effective project approval facts without claiming write verification", () => {
		const root = workspace();
		pythonFixture(root);
		approvedPythonProject(root);
		const run   = invoke    (root, ["check", "--file", "table.py", "--json"]) ;
		const value = JSON.parse(run.stdout                                     ) ;

		expect(run.status).toBe(1);
		expect(value.syntax.status).toBe("valid");
		expect(value.formatReadiness).toMatchObject({
			approvalEligible : true                                                                                                            ,
			verification     : "not-run"                                                                                                       ,
			approvalFacts    : [{ conventionId: "test-python-table", layer: "project", status: "approved", proofComplete: true, reasons: [] }] ,
		});
	});

	test("source Check explains a verified exact approval scoped to a different TypeScript file", () => {
		const root        = workspace()                                                                                                                  ;
		const directory   = join(root, ".boxbox")                                                                                                        ;
		const environment = { XDG_CONFIG_HOME: join(root, "user-config") }                                                                               ;
		const source      = 'interface Snapshot {\n\tkey: string;\n\tregion: string | null;\n\telapsedMs: number;\n\tsource: "local" | "remote";\n}\n'   ;
		const key         = lookupKeyOf("typescript", "InterfaceDeclaration", "interface-members", ["colon", "semicolon"])                               ;
		const reason      = "exact convention is approved for a different file scope"                                                                    ;
		const check       = (file: string, json = true) => invoke(root, ["check", "--source", "--file", file, ...(json ? ["--json"] : [])], environment) ;

		writeFileSync(join(root, "approved.ts"), source);
		writeFileSync(join(root, "pilot.ts"   ), source);
		const withoutApproval = check("pilot.ts");
		expect(withoutApproval.status).toBe(1);
		expect(JSON.parse(withoutApproval.stdout).formatReadiness.approvalFacts).toMatchObject([
			{ key, status: "unknown", proofComplete: false, reasons: ["no matching convention"] },
		]);

		mkdirSync(directory);
		const document = "# Scoped rule\n\nAlign interface fields in the approved file.\n"                       ;
		const aligned  = source.replace("\tkey:", "\tkey      :")                                                ;
		const evidence = [["positive", source, aligned, "after-better"], ["counter", "a", " a", "bad"]] as const ;
		const examples     = evidence.map(([id, before, after, verdict]) => ({
			schemaVersion: 1, id, status: "approved", versions: APPROVAL_VERSIONS, language: "typescript", regime: "table",
			patterns: ["DEFINE"], rules: ["scoped-interface"], before, after, contentHash: contentHashOf(before, after), verdict,
			asserts: { after: {} }, source: { kind: "synthetic", license: "test" }, approvedBy: "test-approver", date: "2026-11-22",
		}));
		const exampleIds = examples.map(row => row.id);
		const convention = {
			schemaVersion: 1, id: "scoped-interface", key, pattern: "DEFINE", status: "approved", scope: "approved.ts",
			examples: exampleIds, versions: APPROVAL_VERSIONS, approvedBy: "test-approver", date: "2026-11-22",
		};
		const decision = {
			schemaVersion: 1, id: convention.id, kind: "rule", layer: "convention", ref: ".boxbox/rules.md#Scoped rule",
			docHash: sectionHash(document, "Scoped rule"), examples: exampleIds, approvedBy: "test-approver", date: "2026-11-22",
		};
		writeFileSync(join(directory, "rules.md"         ), document                                     );
		writeFileSync(join(directory, "examples.jsonl"   ), examples.map(row => JSON.stringify(row)).join("\n") + "\n");
		writeFileSync(join(directory, "decisions.jsonl"  ), JSON.stringify(decision)   + "\n"             );
		writeFileSync(join(directory, "conventions.jsonl"), JSON.stringify(convention) + "\n"             );

		const outside = check("pilot.ts");
		expect(outside.status).toBe(1);
		expect(JSON.parse(outside.stdout).formatReadiness).toMatchObject({
			approvalEligible: false, approvalFacts: [{ key, status: "unknown", proofComplete: false, reasons: [reason] }],
		});
		expect(check("pilot.ts", false).stdout).toContain(reason);

		const refused = invoke(root, ["align", "--file", "pilot.ts", "--json"], environment);
		expect(refused.status                                ).toBe         (2                                                 ) ;
		expect(JSON.parse(refused.stdout).error.skippedGroups).toMatchObject([{ key, category: "approval", reasons: [reason] }]) ;
		expect(readFileSync(join(root, "pilot.ts"), "utf8")  ).toBe         (source                                            ) ;

		const inside = invoke(root, ["align", "--file", "approved.ts", "--json"], environment);
		expect(inside.status                                  )    .toBe         (0                                                                                          ) ;
		expect(JSON.parse(inside.stdout)                      )    .toMatchObject({ written: true, fixedPoint: true, safety: { parserChecked: true, approvalChecked: true } }) ;
		expect(readFileSync(join(root, "approved.ts"), "utf8")).not.toBe         (source                                                                                     ) ;

		writeFileSync(join(directory, "rules.md"), document + "A stale proof.\n");
		expect(JSON.parse(check("pilot.ts").stdout).formatReadiness.approvalFacts).toMatchObject([
			{ key, status: "unknown", proofComplete: false, reasons: ["no matching convention"] },
		]);
	});

	test("check admits strict JSON and YAML syntax without inheriting existing approvals", () => {
		for (const [name, source, language, status] of [
			["data.json", "{\n  \"a\": 1\n}\n", "json", "valid"],
			["broken.json", "{\n", "json", "invalid"],
			["data.yml", "a: 1\n", "yaml", "valid"],
			["broken.yaml", "a: [\n", "yaml", "invalid"],
		] as const) {
			const root = workspace()           ;
			const path = join     (root, name) ;
			writeFileSync(path, source);
			const before = readFileSync(path                                     ) ;
			const run    = invoke      (root, ["check", "--file", name, "--json"]) ;
			const value  = JSON.parse  (run.stdout                               ) ;

			expect(run.status, name).toBe(status === "valid" ? 0 : 2);
			expect(value.results[0].language, name).toBe(language);
			expect(value.syntax.status, name).toBe(status);
			expect(value.formatReadiness.approvalEligible, name).toBe(false);
			expect(readFileSync(path).equals(before), name).toBe(true);
		}
	});

	test("check keeps valid unsupported YAML distinct from invalid syntax and rejects structured language mismatches", () => {
		const root = workspace();
		writeFileSync(join(root, "anchor.yaml"), "a: &shared 1\nb: *shared\n");
		writeFileSync(join(root, "plain.json"), "{}\n");
		const unsupported = invoke    (root, ["check", "--file", "anchor.yaml", "--json"]) ;
		const value       = JSON.parse(unsupported.stdout                                ) ;

		expect(unsupported.status                 ).toBe           (0        ) ;
		expect(value.syntax.status                ).toBe           ("valid"  ) ;
		expect(value.coverage                     ).toBe           ("limited") ;
		expect(value.results[0].unsupported.length).toBeGreaterThan(0        ) ;
		for (const args of [
			["check", "--file", "anchor.yaml", "--language", "json", "--json"],
			["check", "--file", "plain.json", "--language", "yaml", "--json"],
		]) {
			const mismatch = invoke(root, args);
			expect(mismatch.status).toBe(2);
			expect(JSON.parse(mismatch.stdout).error.code).toBe("LANGUAGE_MISMATCH");
		}
	});

	test("plain-text check retains JSON and YAML unsupported-layout reasons", () => {
		for (const [name, source] of [
			["unsupported.json", "{\n  \"items\": [\n    1\n  ]\n}\n"],
			["unsupported.yaml", "a: &shared 1\nb: *shared\n"],
		] as const) {
			const root = workspace();
			writeFileSync(join(root, name), source);
			const run = invoke(root, ["check", "--file", name]);

			expect(run.status, name).toBe(0);
			expect(run.stdout, name).toMatch(/unsupported=[1-9]\d*/u);
			expect(run.stdout.split("\n")[0], name).toContain("status=limited-coverage coverage=limited");
			expect(run.stdout, name).toMatch(/unsupported line=\d+: /u);
			expect(run.stdout, name).toContain("syntax status=valid");
		}
	});

	test("plain-text source checks distinguish clean, syntax and tool outcomes early", () => {
		const root = workspace();
		writeFileSync(join(root, "clean.ts"), "const one = 1 ;\nconst two = 2 ;\nconst six = 3 ;\n");
		writeFileSync(join(root, "invalid.ts"), "const broken = ;\n");
		writeFileSync(join(root, "tool.py"), "value = 1\n");

		const clean   = invoke(root, ["check", "--source", "--file", "clean.ts"]                              ) ;
		const invalid = invoke(root, ["check", "--source", "--file", "invalid.ts"]                            ) ;
		const tool    = invoke(root, ["check", "--source", "--file", "tool.py"], { PATH: join(root, "empty") }) ;

		expect(clean.status                 ).toBe     (0                                  ) ;
		expect(clean.stdout.split("\n")[0]  ).toContain("status=detected-groups-aligned"   ) ;
		expect(invalid.status               ).toBe     (2                                  ) ;
		expect(invalid.stdout.split("\n")[0]).toContain("status=syntax-invalid"            ) ;
		expect(tool.status                  ).toBe     (2                                  ) ;
		expect(tool.stdout.split("\n")[0]   ).toContain("status=tool-error"                ) ;
	});

	test("source check locates missing approvals before users request a write", () => {
		const root = workspace();
		writeFileSync(join(root, "settings.json"), '{\n  "a": 1,\n  "long_key": 2,\n  "b": 3\n}\n');
		const args  = ["check", "--source", "--file", "settings.json"] ;
		const plain = invoke(root, args)                               ;
		const json  = invoke(root, [...args, "--json"])                ;

		expect(plain.status               ).toBe     (1                                                                  ) ;
		expect(plain.stdout.split("\n")[0]).toContain("status=alignment-needed coverage=groups-detected approval=missing") ;
		expect(plain.stdout               ).toContain("L2-4 mapping"                                                     ) ;
		expect(JSON.parse(json.stdout).formatReadiness.approvalFacts).toMatchObject([
			{ status: "unknown", locations: [{ kind: "mapping", startLine: 2, endLine: 4 }] },
		]);
		const refused = invoke(root, ["align", "--file", "settings.json", "--dry-run", "--json"]);
		expect(refused.status).toBe(2);
		expect(JSON.parse(refused.stdout).error.skippedGroups).toMatchObject([
			{ kind: "mapping", startLine: 2, endLine: 4, reasons: ["no matching convention"] },
		]);
	});

	test("check rejects invalid UTF-8 JSON and YAML without changing their bytes", () => {
		for (const [name, prefix, suffix] of [
			["invalid-utf8.json", '{"value":"', '"}\n'],
			["invalid-utf8.yaml", "value: ", "\n"],
		] as const) {
			const root  = workspace    ()                                                                ;
			const path  = join         (root, name                                                     ) ;
			const bytes = Buffer.concat([Buffer.from(prefix), Buffer.from([0xff]), Buffer.from(suffix)]) ;
			writeFileSync(path, bytes);
			const run   = invoke    (root, ["check", "--file", name, "--json"]) ;
			const value = JSON.parse(run.stdout                               ) ;

			expect(run.status, name).toBe(2);
			expect(value.syntax, name).toMatchObject({ status: "error", diagnostics: ["input is not valid UTF-8"] });
			expect(readFileSync(path).equals(bytes), name).toBe(true);
		}
	});

	test("guarded run refuses invalid syntax and auto lifecycle reports it without blocking", () => {
		const runRoot = workspace ()                                                                                                                                       ;
		const guarded = invoke    (runRoot, ["run", "--root", runRoot, "--json", "--", process.execPath, "-e", "require('node:fs').writeFileSync('invalid.py','if:\\n')"]) ;
		const receipt = JSON.parse(guarded.stdout                                                                                                                        ) ;

		expect(guarded.status                           ).toBe(1     ) ;
		expect(receipt.state                            ).toBe("FAIL") ;
		expect(receipt.checked[0].result.summary.refused).toBe(1     ) ;

		const hookRoot = workspace()                                                                                              ;
		const env      = { BOXBOX_MODE: "auto", CLAUDE_PLUGIN_DATA: "", PLUGIN_DATA: "", XDG_CONFIG_HOME: join(hookRoot, "xdg") } ;
		const session  = invokeWithInput(hookRoot, ["hook", "session", "--root", hookRoot], { session_id: "syntax-review" }, env) ;
		expect(session.status).toBe(0);
		const key = /hooks workflow ([\w.-]+)/u.exec(session.stdout)?.[1];
		expect(key).toBeDefined();
		expect(invoke(hookRoot, ["hooks", "workflow", key!, "author"], env).status).toBe(0);

		writeFileSync(join(hookRoot, "invalid.ts"), "const = ;\n");
		const post   = invokeWithInput(hookRoot, ["hook", "post", "--root", hookRoot], { session_id: "syntax-review", tool_name: "Write" }, env) ;
		const output = JSON.parse     (post.stdout                                                                                             ) ;
		expect(post.status).toBe(0);
		expect(output.decision).toBeUndefined();
		expect(output.hookSpecificOutput.additionalContext).toContain("syntax error");
	}, 60_000);

	test("a clean project previews and formats with the bundled approval and no formatter", () => {
		const root    = workspace    ()                                                ;
		const path    = pythonFixture(root                                           ) ;
		const before  = readFileSync (path                                           ) ;
		const checked = invoke       (root, ["check", "--file", "table.py", "--json"]) ;
		expect(JSON.parse(checked.stdout).formatReadiness).toMatchObject({ mode: "standalone", approvalEligible: true, verification: "not-run" });
		const preview = invoke(root, ["format", "--file", "table.py", "--dry-run", "--json"]);
		expect(preview.status                   ).toBe         (0                                                                                                                            ) ;
		expect(JSON.parse(preview.stdout)       ).toMatchObject({ formatMode: "standalone", formatterExecuted: false, formatter: null, written: false, approvals: ["py-simple-assignments"] }) ;
		expect(readFileSync(path).equals(before)).toBe         (true                                                                                                                         ) ;
		const formatted = invoke(root, ["format", "--file", "table.py", "--json"]);
		expect(formatted.status                    ).toBe(0    ) ;
		expect(JSON.parse(formatted.stdout).written).toBe(true ) ;
		expect(existsSync(join(root, ".boxbox"))   ).toBe(false) ;
	});

	test("with a verified test approval and formatter, GUIDE, dry-run and the real format use the same pipeline", () => {
		const root = workspace    ()     ;
		const path = pythonFixture(root) ;
		approvedPythonProject(root);
		const before     = readFileSync(path, "utf8"                                   ) ;
		const guide      = invoke      (root, ["guide", "--file", "table.py", "--json"]) ;
		const guideValue = JSON.parse  (guide.stdout                                   ) ;
		expect(guide.status          )    .toBe        (0                    ) ;
		expect(guideValue.conventions)    .toEqual     (["test-python-table"]) ;
		expect(guideValue.guides     )    .toHaveLength(1                    ) ;
		expect(guide.stdout          ).not.toContain   ("test-counter"       ) ;
		const preview      = invoke    (root, ["format", "--file", "table.py", "--dry-run", "--json"]) ;
		const previewValue = JSON.parse(preview.stdout                                               ) ;
		expect(preview.status                ).toBe(0     ) ;
		expect(previewValue.formatterExecuted).toBe(true  ) ;
		expect(previewValue.formatEligible   ).toBe(true  ) ;
		expect(previewValue.fixedPoint       ).toBe(true  ) ;
		expect(previewValue.written          ).toBe(false ) ;
		expect(readFileSync(path, "utf8")    ).toBe(before) ;
		const formatted      = invoke    (root, ["format", "--file", "table.py", "--json"]) ;
		const formattedValue = JSON.parse(formatted.stdout                                ) ;
		expect(formatted.status          )    .toBe   (0                    ) ;
		expect(formattedValue.written    )    .toBe   (true                 ) ;
		expect(formattedValue.approvals  )    .toEqual(["test-python-table"]) ;
		expect(readFileSync(path, "utf8")).not.toBe   (before               ) ;
		const check = invoke(root, ["check", "--file", "table.py", "--json"]);
		expect(check.status).toBe(0);
	});

	test("standalone CLI alignment needs approval but no external formatter", () => {
		const root = workspace    ()     ;
		const path = pythonFixture(root) ;
		approvedPythonProject(root);
		writeFileSync(join(root, ".boxbox/config.json"), JSON.stringify({ schemaVersion: 2 }));
		const checked = invoke(root, ["check", "--file", "table.py", "--json"]);
		expect(JSON.parse(checked.stdout).formatReadiness).toMatchObject({ mode: "standalone", approvalEligible: true, verification: "not-run", reasons: [] });
		const before  = readFileSync(path                                                         ) ;
		const preview = invoke      (root, ["format", "--file", "table.py", "--dry-run", "--json"]) ;
		expect(preview.status                   ).toBe         (0                                                                                                           ) ;
		expect(JSON.parse(preview.stdout)       ).toMatchObject({ formatterExecuted: false, formatter: null, formatMode: "standalone", written: false, boxboxChanged: true }) ;
		expect(readFileSync(path).equals(before)).toBe         (true                                                                                                        ) ;
		const formatted = invoke(root, ["format", "--file", "table.py", "--json"]);
		expect(formatted.status).toBe(0);
		expect(JSON.parse(formatted.stdout).written).toBe(true);
		const second = invoke(root, ["format", "--file", "table.py", "--json"]);
		expect(second.status).toBe(0);
		expect(JSON.parse(second.stdout).written).toBe(false);
		writeFileSync(join(root, ".boxbox/config.json"), JSON.stringify({ schemaVersion: 2, formatters: { python: { command: "boxbox-missing-formatter", args: ["{file}"] } } }));
		const output = readFileSync(path                                            ) ;
		const broken = invoke      (root, ["format", "--file", "table.py", "--json"]) ;
		expect(broken.status                          ).toBe     (2                     ) ;
		expect(JSON.parse(broken.stdout).error.message).toContain("executable not found") ;
		expect(readFileSync(path).equals(output)      ).toBe     (true                  ) ;
		const diagnostic = JSON.parse(invoke(root, ["doctor", "--json"]).stdout);
		expect(diagnostic.runtimeUsable          ).toBe     (true                  ) ;
		expect(diagnostic.formatConfigured       ).toBe     (false                 ) ;
		expect(diagnostic.checks.formatter.ok    ).toBe     (false                 ) ;
		expect(diagnostic.checks.formatter.detail).toContain("executable not found") ;
	});

	test("GUIDE uses the bundled preset but never exposes candidate overrides as guidance", () => {
		const root = workspace();
		pythonFixture(root);
		const empty = invoke(root, ["guide", "--file", "table.py", "--json"]);
		expect(empty.status).toBe(0);
		expect(JSON.parse(empty.stdout).conventions).toEqual(["py-simple-assignments"]);
		mkdirSync(join(root, ".boxbox"));
		writeFileSync(join(root, ".boxbox", "conventions.jsonl"), `${JSON.stringify({ schemaVersion: 1, id: "candidate-secret", key: lookupKeyOf("python", undefined, "table", ["name", "equal", "value"]), pattern: "DEFINE", status: "candidate", scope: "**", versions: APPROVAL_VERSIONS, approvedBy: "", date: "" })}\n`);
		const candidate = invoke(root, ["guide", "--file", "table.py", "--json"]);
		expect(candidate.status                   )    .toBe     (1                 ) ;
		expect(candidate.stdout                   ).not.toContain("candidate-secret") ;
		expect(JSON.parse(candidate.stdout).guides)    .toEqual  ([]                ) ;
	});

	test("candidate, rejected, conflict and stale approvals refuse format and preserve the original", () => {
		for (const scenario of ["candidate", "rejected", "conflict", "stale"] as const) {
			const root = workspace    ()     ;
			const path = pythonFixture(root) ;
			approvedPythonProject(root);
			const conventionPath = join(root, ".boxbox", "conventions.jsonl")                                  ;
			const decisionPath   = join(root, ".boxbox", "decisions.jsonl")                                    ;
			const convention     = JSON.parse(readFileSync(conventionPath, "utf8")) as Record<string, unknown> ;
			if (scenario === "candidate") convention.status = "candidate";
			if (scenario === "rejected") convention.status = "rejected";
			if (scenario === "conflict") writeFileSync(conventionPath, `${JSON.stringify(convention)}\n${JSON.stringify({ ...convention, id: "test-python-table-conflict" })}\n`);
			else writeFileSync(conventionPath, `${JSON.stringify(convention)}\n`);
			if (scenario === "stale") {
				const decision = JSON.parse(readFileSync(decisionPath, "utf8")) as Record<string, unknown>;
				writeFileSync(decisionPath, `${JSON.stringify({ ...decision, docHash: "sha256:stale" })}\n`);
			}
			const checked = JSON.parse(invoke(root, ["check", "--file", "table.py", "--json"]).stdout) ;
			const fact    = checked.formatReadiness.approvalFacts[0]                                   ;
			expect(fact.status, scenario).toBe(scenario === "rejected" ? "rejected" : scenario === "conflict" ? "conflict" : "unknown");
			expect(fact.proofComplete, scenario).toBe(false);
			expect(fact.reasons.length, scenario).toBeGreaterThan(0);
			expect(checked.formatReadiness.verification, scenario).toBe("not-run");
			const before = readFileSync(path, "utf8"                                    ) ;
			const result = invoke      (root, ["format", "--file", "table.py", "--json"]) ;
			expect(result.status, scenario).toBe(2);
			expect(JSON.parse(result.stdout).error.code).toBe("FORMAT_NOT_ELIGIBLE");
			expect(readFileSync(path, "utf8"), scenario).toBe(before);
		}
	});

	test("doctor refuses a missing Python even when the bundled approval data is present", () => {
		const root   = workspace ()                                                                  ;
		const result = invoke    (root, ["doctor", "--json"], { PATH: "/definitely/no/tools/here" }) ;
		const value  = JSON.parse(result.stdout                                                    ) ;
		expect(result.status                  ).toBe           (1                   ) ;
		expect(value.checks.python.ok         ).toBe           (false               ) ;
		expect(value.checks.config.ok         ).toBe           (true                ) ;
		expect(value.checks.config.detail     ).toContain      ("inherited defaults") ;
		expect(value.checks.config.fingerprint).toMatch        (/^sha256:/          ) ;
		expect(value.checks.config.layers     ).toHaveLength   (4                   ) ;
		expect(value.checks.approval.ok       ).toBe           (true                ) ;
		expect(value.limitations.length       ).toBeGreaterThan(0                   ) ;
	});

	test("doctor and guarded run do not require Python for a JSON-only project", () => {
		const root = workspace();
		mkdirSync(join(root, ".boxbox"));
		writeFileSync(join(root, ".boxbox/config.json"), JSON.stringify({ schemaVersion: 2, languages: ["json"] }));
		const environment = { PATH: "/definitely/no/python/here" }          ;
		const doctor      = invoke(root, ["doctor", "--json"], environment) ;
		const diagnostic  = JSON.parse(doctor.stdout)                       ;

		expect(doctor.status                     ).toBe   (0       ) ;
		expect(diagnostic.runtimeUsable          ).toBe   (true    ) ;
		expect(diagnostic.checks.python.ok       ).toBe   (false   ) ;
		expect(diagnostic.checks.config.languages).toEqual(["json"]) ;

		const guarded = invoke    (root, ["run", "--root", root, "--json", "--", process.execPath, "-e", "require('node:fs').writeFileSync('data.json','{}\\n')"], environment) ;
		const receipt = JSON.parse(guarded.stdout                                                                                                                             ) ;
		expect(guarded.status                    ).toBe(0     ) ;
		expect(receipt.state                     ).toBe("PASS") ;
		expect(receipt.checked[0].result.language).toBe("json") ;

		writeFileSync(join(root, ".boxbox/config.json"), JSON.stringify({ schemaVersion: 2, languages: ["typescript"] }));
		const typeScriptRun     = invoke    (root, ["run", "--root", root, "--json", "--", process.execPath, "-e", "require('node:fs').writeFileSync('data.ts','export {};\\n')"], environment) ;
		const typeScriptReceipt = JSON.parse(typeScriptRun.stdout                                                                                                                             ) ;
		expect(typeScriptRun.status                        ).toBe(0           ) ;
		expect(typeScriptReceipt.state                     ).toBe("PASS"      ) ;
		expect(typeScriptReceipt.checked[0].result.language).toBe("typescript") ;

		writeFileSync(join(root, ".boxbox/config.json"), JSON.stringify({ schemaVersion: 2, languages: ["python"] }));
		writeFileSync(join(root, "clean.py"), "pass\n");
		const python = invoke(root, ["check", "--file", "clean.py", "--json"], environment);
		expect(python.status).toBe(2);
		expect(JSON.parse(python.stdout).syntax.status).toBe("error");
	});

	test("doctor separates runnable state, format configuration and overall release readiness", () => {
		const root   = workspace ()                           ;
		const result = invoke    (root, ["doctor", "--json"]) ;
		const value  = JSON.parse(result.stdout             ) ;
		expect(result.status         ).toBe(0    ) ;
		expect(value.ok              ).toBe(true ) ;
		expect(value.runtimeUsable   ).toBe(true ) ;
		expect(value.formatConfigured).toBe(true ) ;
		expect(value.releaseReady    ).toBe(false) ;
	});

	test("usage errors still print exactly one JSON to stdout and refuse unknown languages and options", () => {
		const root = workspace();
		pythonFixture(root);
		for (const args of [
			["check", "--file", "--json"],
			["check", "--file", "table.py", "--language", "ruby", "--json"],
			["check", "--file", "table.py", "--write", "--json"],
		]) {
			const result = invoke(root, args);
			expect(result.status).toBe(2);
			expect(() => JSON.parse(result.stdout)).not.toThrow();
			expect(result.stdout.trim().split("\n")).toHaveLength(1);
		}
	});

	test("refuses path escapes and symbolic links for init writes", () => {
		const root    = workspace() ;
		const outside = workspace() ;
		writeFileSync(join(outside, "outside.py"), "a = 1\n");
		const escaped = invoke(root, ["check", "--file", "../outside.py", "--json"]);
		expect(escaped.status).toBe(2);
		expect(JSON.parse(escaped.stdout).error.code).toBe("PATH_ESCAPE");
		mkdirSync(join(outside, "real-boxbox"));
		symlinkSync(join(outside, "real-boxbox"), join(root, ".boxbox"));
		const linked = invoke(root, ["init", "--json"]);
		expect(linked.status                                    ).toBe     (2        ) ;
		expect(JSON.parse(linked.stdout).error.message          ).toContain("symlink") ;
		expect(lstatSync(join(root, ".boxbox")).isSymbolicLink()).toBe     (true     ) ;
	});

	test("refuses parent-directory symbolic link escapes and languages disabled in the config", () => {
		const root    = workspace() ;
		const outside = workspace() ;
		writeFileSync(join(outside, "outside.py"), "a = 1\n");
		symlinkSync(outside, join(root, "linked"));
		const escaped = invoke(root, ["check", "--file", "linked/outside.py", "--json"]);
		expect(escaped.status).toBe(2);
		expect(JSON.parse(escaped.stdout).error.code).toBe("PATH_ESCAPE");
		mkdirSync(join(root, ".boxbox"));
		writeFileSync(join(root, ".boxbox", "config.json"), JSON.stringify({ schemaVersion: 1, languages: ["typescript"] }));
		writeFileSync(join(root, "local.py"), "a = 1\n");
		const disabled = invoke(root, ["check", "--file", "local.py", "--json"]);
		expect(disabled.status).toBe(2);
		expect(JSON.parse(disabled.stdout).error.code).toBe("LANGUAGE_DISABLED");
	});

	test("a nested project marker cannot move an explicit file outside the working root", () => {
		const root    = workspace() ;
		const outside = workspace() ;
		mkdirSync(join(outside, "nested/.boxbox"), { recursive: true });
		writeFileSync(join(outside, "nested/value.py"), "value = 1\n");
		symlinkSync(outside, join(root, "linked"), "dir");
		const escaped = invoke(root, ["check", "--source", "--file", "linked/nested/value.py", "--json"]);

		expect(escaped.status).toBe(2);
		expect(JSON.parse(escaped.stdout).error.code).toBe("PATH_ESCAPE");
	});

	test("fails when the explicit language differs from the extension and infers the language for TS files", () => {
		const root = workspace();
		writeFileSync(join(root, "a.ts"), "const a = 1;\n");
		const mismatch = invoke(root, ["check", "--file", "a.ts", "--language", "python", "--json"]);
		expect(mismatch.status).toBe(2);
		expect(JSON.parse(mismatch.stdout).error.code).toBe("LANGUAGE_MISMATCH");
		const inferred = invoke(root, ["check", "--file", "a.ts", "--json"]);
		expect(inferred.status).toBe(0);
		expect(JSON.parse(inferred.stdout).results[0].language).toBe("typescript");
	});

	test("selective alignment changes approved assignments and preserves dictionary rows without approval", () => {
		const root        = workspace()                                                                                               ;
		const source      = 'a=1\nlonger=2\nmid=3\n\ndata = {\n "a": len("x"),\n "longer": list((1, 2)),\n "mid": {"nested": 3}\n}\n' ;
		const path        = join(root, "dictionary.py")                                                                               ;
		const environment = { XDG_CONFIG_HOME: join(root, "user-config") }                                                            ;
		writeFileSync(path, source);
		const checked = invoke(root, ["check", "--file", "dictionary.py", "--json"], environment);
		expect(checked.status).toBe(1);
		const value = JSON.parse(checked.stdout);
		expect(value.syntax.status).toBe("valid");
		expect(value.results[0].groups).toMatchObject([
			{ rows: 3, axes: ["name", "equal", "value"] },
			{ rows: 3, axes: ["key", "colon", "value", "comma"] },
		]);
		expect(value.formatReadiness.approvalEligible).toBe(false);
		expect(value.formatReadiness.approvalFacts).toMatchObject([{ status: "approved" }, { status: "unknown" }]);
		const args    = ["align", "--file", "dictionary.py", "--json"]    ;
		const preview = invoke(root, [...args, "--dry-run"], environment) ;
		expect(preview.status                          ).toBe         (0                                                                  ) ;
		expect(JSON.parse(preview.stdout).skippedGroups).toMatchObject([{ startLine: 6, endLine: 8, reasons: ["no matching convention"] }]) ;
		expect(readFileSync(path, "utf8")              ).toBe         (source                                                             ) ;

		const applied = invoke(root, args, environment);
		expect(applied.status                    ).toBe(0                                                                           ) ;
		expect(JSON.parse(applied.stdout).written).toBe(true                                                                        ) ;
		expect(readFileSync(path, "utf8")        ).toBe(source.replace("a=1\nlonger=2\nmid=3", "a      = 1\nlonger = 2\nmid    = 3")) ;

		const rerun = invoke(root, args, environment);
		expect(rerun.status).toBe(0);
		expect(JSON.parse(rerun.stdout).written).toBe(false);
	});
});

describe("host authoring versus automatic-write eligibility", () => {
	test("an authored typed declaration layout passes source Check while unapproved Align stays read-only", () => {
		const root        = workspace()                             ;
		const path        = join(root, "local.ts")                  ;
		const environment = { XDG_CONFIG_HOME: join(root, "user") } ;
		const original = `function limits(value: number) {
  const low: number = value - 1;
  const middle: number = value;
  const high: number = value + 1;
  return [low, middle, high];
}
`;
		const authored = `function limits(value: number) {
  const low    : number = value - 1 ;
  const middle : number = value     ;
  const high   : number = value + 1 ;
  return [low, middle, high];
}
`;

		writeFileSync(path, original);
		const before = invoke(root, ["check", "--source", "--file", path, "--json"], environment);
		expect(before.status).toBe(1);
		expect(readFileSync(path, "utf8")).toBe(original);

		writeFileSync(path, authored);
		const checked = invoke(root, ["check", "--source", "--file", path, "--json"], environment);
		expect(checked.status).toBe(0);
		const value = JSON.parse(checked.stdout);
		expect(value.syntax.status                   ).toBe         (                "valid"                 ) ;
		expect(value.results[0].summary              ).toMatchObject({ groups: 1, misaligned: 0, refused: 0 }) ;
		expect(value.formatReadiness.approvalEligible).toBe         (                 false                  ) ;

		const preview = invoke(root, ["align", "--file", path, "--dry-run", "--json"], environment);
		expect(preview.status                       ).toBe(         2          ) ;
		expect(JSON.parse(preview.stdout).error.code).toBe("ALIGN_NOT_ELIGIBLE") ;
		expect(readFileSync(path, "utf8")           ).toBe(      authored      ) ;
	});
});
