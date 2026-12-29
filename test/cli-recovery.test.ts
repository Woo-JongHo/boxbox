import      { afterEach, expect, test    } from "bun:test"                        ;
import      {
              cpSync                   ,
              mkdirSync                ,
              mkdtempSync              ,
              readFileSync             ,
              rmSync                   ,
              writeFileSync
                                         } from "node:fs"                         ;
import      { tmpdir                     } from "node:os"                         ;
import      { join, resolve              } from "node:path"                       ;
import      { alignApprovedHook          } from "@/engine/changes/writing/format-file.ts" ;
import      { APPROVAL_VERSIONS          } from "@/engine/rules/registry/registry.ts"      ;
import      { contentHashOf, sectionHash } from "@/engine/rules/conventions/examples.ts"      ;

const roots: string[] = []                                                                                              ;
const cli             = resolve(import.meta.dir, "../product/packages/cli/cli.ts")                                      ;
const key             = "v1|typescript|SourceFile|declaration-equals|equals>call-open-paren>call-close-paren>semicolon" ;
const control         = "const a=fn(1);\nconst longer=fn(22);\nconst mid=fn(333);\n"                                    ;
const source          = control + "interface Compact { a: string; b: number; c: boolean }\n"                            ;

function workspace(): string {
	const root      = mkdtempSync(join(tmpdir(), "boxbox-cli-recovery-"))              ;
	const directory = join(root, ".boxbox")                                            ;
	const document  = "# Rules\n\n## Test declaration\nSynthetic test approval only\n" ;
	roots.push(root);
	mkdirSync(directory);
	writeFileSync(join(root, "sample.ts"), source);
	writeFileSync(join(directory, "config.json"), JSON.stringify({ schemaVersion: 2, languages: ["typescript"] }));
	writeFileSync(join(root, "rules.md"), document);
	const examples = ["after-better", "bad"].map((verdict, index) => {
		const before = `before ${index}` ;
		const after  = `after ${index}`  ;
		return { schemaVersion: 1, id: `example-${index}`, status: "approved", versions: APPROVAL_VERSIONS, language: "typescript", regime: "table", patterns: ["DEFINE"], rules: ["test-rule"], before, after, contentHash: contentHashOf(before, after), verdict, asserts: { after: {} }, source: { kind: "synthetic", license: "test" }, approvedBy: "synthetic-test-approver", date: "2026-11-16" };
	});
	const ids        = examples.map(example => example.id)                                                                                                                                                                                                      ;
	const convention = { schemaVersion: 1, id: "test-rule", key, pattern: "DEFINE", status: "approved", scope: "**", examples: ids, versions: APPROVAL_VERSIONS, approvedBy: "synthetic-test-approver", date: "2026-11-16" }                                    ;
	const decision   = { schemaVersion: 1, id: "test-rule", kind: "rule", layer: "convention", ref: "rules.md#Test declaration", docHash: sectionHash(document, "Test declaration"), examples: ids, approvedBy: "synthetic-test-approver", date: "2026-11-16" } ;
	for (const [name, records] of [["conventions", [convention]], ["examples", examples], ["decisions", [decision]]] as const) writeFileSync(join(directory, `${name}.jsonl`), records.map(record => JSON.stringify(record)).join("\n") + "\n");
	return root;
}

function invoke(root: string, args: readonly string[]) {
	return Bun.spawnSync([process.execPath, "-e", `import { runCli } from ${JSON.stringify(cli)}; process.exitCode=await runCli(JSON.parse(process.env.BOXBOX_TEST_ARGS!));`], {
		cwd: root, env: { ...process.env, XDG_CONFIG_HOME: join(root, "user"), BOXBOX_TEST_ARGS: JSON.stringify(args) }, stdout: "pipe", stderr: "pipe",
	});
}

afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

test("selective Align reports the compressed member, preserves its bytes and writes only approved rows", () => {
	const root    = workspace ()                                                             ;
	const checked = invoke    (root, ["check", "--source", "--file", "sample.ts", "--json"]) ;
	const check   = JSON.parse(checked.stdout.toString()                                   ) ;
	expect(check.formatReadiness.approvalEligible).toBe(true);
	expect(check.formatReadiness.recovery.issues.some((issue: { category: string }) => issue.category === "structural-prerequisite")).toBe(true);
	for (const flags of [["--dry-run"], []]) {
		const outcome = invoke    (root, ["align", "--file", "sample.ts", ...flags, "--json"]) ;
		const value   = JSON.parse(outcome.stdout.toString()                                 ) ;

		expect(outcome.exitCode      ).toBe         (0                                                                                                                             ) ;
		expect(value.written         ).toBe         (flags.length === 0                                                                                                            ) ;
		expect(value.skippedGroups[0]).toMatchObject({ kind: "interface-members-compressed", startLine: 4, endLine: 4 }                                                            ) ;
		expect(value.recovery        ).toMatchObject({ issues: [{ file: "sample.ts", startLine: 4, endLine: 4, category: "structural-prerequisite", owner: "agent" }], omitted: 0 }) ;
		const current = readFileSync(join(root, "sample.ts"), "utf8");
		expect(current.split("\n")[3]).toBe(source.split("\n")[3]);
		if (flags.length) expect(current).toBe(source);
	}
	writeFileSync(join(root, "sample.ts"), control);
	const aligned = invoke(root, ["align", "--file", "sample.ts", "--json"]);
	expect(aligned.exitCode).toBe(0);
	expect(JSON.parse(aligned.stdout.toString()).written).toBe(true);
	const fixed = invoke(root, ["align", "--file", "sample.ts", "--json"]);
	expect(fixed.exitCode).toBe(0);
	expect(JSON.parse(fixed.stdout.toString()).written).toBe(false);
}, 60_000);

test("Check and Align distinguish partial approval, registration candidates and unsupported rule registration", () => {
	const root    = workspace()                                                               ;
	const file    = join(root, "sample.ts")                                                   ;
	const members = "interface Data {\n  id: string;\n  enabled: boolean;\n  n: number;\n}\n" ;
	const typed   = "const a: number = 1;\nconst longer: number = 2;\nconst c: number = 3;\n" ;
	const mixed   = control + "\n" + members + "\n" + typed                                   ;

	writeFileSync(file, mixed);
	for (const command of [["check", "--source"], ["align", "--dry-run"]]) {
		const run    = invoke(root, [...command, "--file", "sample.ts", "--json"]) ;
		const value  = JSON.parse(run.stdout.toString())                           ;
		const report = value.formatReadiness ?? value                              ;

		expect(run.exitCode).toBe(command[0] === "check" ? 1 : 0);
		if (command[0] === "check") expect(report.next).toContain("Approved groups: 1 of 3");
		const issues = report.recovery.issues.filter((issue: { category: string }) => issue.category === "approval");
		expect(issues                    ).toHaveLength(2                            ) ;
		expect(issues[0].next            ).toContain   ("explicit form approval"     ) ;
		expect(issues[1].next            ).toContain   ("registration is unavailable") ;
		expect(readFileSync(file, "utf8")).toBe        (mixed                        ) ;
	}

	for (const [text, expected] of [
		[typed, "No misaligned group is eligible"],
		["const x = 1;\n", "No comparable groups"],
		["const x = ;\n", "Fix the reported syntax errors"],
	] as const) {
		writeFileSync(file, text);
		const run       = invoke(root, ["check", "--source", "--file", "sample.ts", "--json"]) ;
		const readiness = JSON.parse(run.stdout.toString()).formatReadiness                    ;
		expect(readiness.next).toContain(expected);
		if (text !== typed) {
			expect(readiness.previewArgs).toBeUndefined();
			continue;
		}
		expect(readiness.previewArgs).toEqual(["approval-preview", "--file", "sample.ts", "--key", readiness.approvalFacts[0].key, "--json"]);
		const preview = invoke(root, readiness.previewArgs);
		expect(preview.exitCode).toBe(0);
		const response = JSON.parse(preview.stdout.toString());
		expect(response                                   )    .toMatchObject({ ok: true, authorization: false, pending: false }) ;
		expect(response.delivery.request.examples[0].after).not.toBe         (response.delivery.request.examples[0].before      ) ;
		expect(readFileSync(file, "utf8")                 )    .toBe         (text                                              ) ;
	}
}, 60_000);

test("rejected automatic approval reports its exact location and key while authoring stays independently authorized", () => {
	const root       = workspace ()                                                              ;
	const convention = JSON.parse(readFileSync(join(root, ".boxbox/conventions.jsonl"), "utf8")) ;
	writeFileSync(join(root, ".boxbox/conventions.jsonl"), JSON.stringify({ ...convention, status: "rejected" }) + "\n");
	const preview = invoke    (root, ["align", "--file", "sample.ts", "--dry-run", "--json"]) ;
	const value   = JSON.parse(preview.stdout.toString()                                    ) ;
	expect(preview.exitCode                             ).toBe         (2                                                                      ) ;
	expect(value.error.recovery.issues[0].next          ).toContain    ("Continue independently authorized Write/Refactor"                     ) ;
	expect(value.error.recovery.issues[0]               ).toMatchObject({ category: "approval", key, startLine: 1, endLine: 3, owner: "human" }) ;
	expect(readFileSync(join(root, "sample.ts"), "utf8")).toBe         (source                                                                 ) ;
}, 60_000);

test("batch formatting and canonical Check preserve structured recovery and completed per-file writes", () => {
	const root = workspace();
	writeFileSync(join(root, "control.ts"), control);
	const batch = invoke    (root, ["format", "--file", "control.ts", "--file", "sample.ts", "--json"]) ;
	const value = JSON.parse(batch.stdout.toString()                                                  ) ;
	expect(batch.exitCode                               ).toBe         (2                                                                       ) ;
	expect(value.results[0].result.written              ).toBe         (true                                                                    ) ;
	expect(value.results[1].recovery.issues[0]          ).toMatchObject({ file: "sample.ts", startLine: 4, category: "structural-prerequisite" }) ;
	expect(readFileSync(join(root, "sample.ts"), "utf8")).toBe         (source                                                                  ) ;
	const formatter = join(root, "formatter.mjs");
	writeFileSync(formatter, "process.exit(0);\n");
	writeFileSync(join(root, ".boxbox/config.json"), JSON.stringify({ schemaVersion: 2, languages: ["typescript"], formatters: { typescript: { command: process.execPath, args: [formatter, "{file}"], timeoutMs: 5000 } } }));
	const checked = invoke    (root, ["check", "--file", "sample.ts", "--json"]) ;
	const report  = JSON.parse(checked.stdout.toString()                       ) ;
	expect(checked.exitCode                             ).toBe         (2                                                                       ) ;
	expect(report.canonical.verification                ).toBe         ("failed"                                                                ) ;
	expect(report.canonical.recovery.issues[0]          ).toMatchObject({ file: "sample.ts", startLine: 4, category: "structural-prerequisite" }) ;
	expect(readFileSync(join(root, "sample.ts"), "utf8")).toBe         (source                                                                  ) ;
}, 60_000);

test("public Check and Align preserve the source parser location and distinguish failure to run a parser", () => {
	const root = workspace();
	writeFileSync(join(root, "sample.ts"), "\n".repeat(19) + "const invalid = ;\n");

	const check = invoke(root, ["check", "--source", "--file"   , "sample.ts", "--json"]) ;
	const align = invoke(root, ["align", "--file"  , "sample.ts", "--dry-run", "--json"]) ;
	expect(check.exitCode).toBe(2);
	expect(align.exitCode).toBe(2);
	for (const recovery of [JSON.parse(check.stdout.toString()).formatReadiness.recovery, JSON.parse(align.stdout.toString()).error.recovery]) {
		expect(recovery.issues[0]).toMatchObject({ startLine: 20, endLine: 20, category: "syntax", owner: "agent" });
	}
	writeFileSync(join(root, "sample.ts"), Buffer.from([0xff]));
	const failed = invoke(root, ["check", "--source", "--file", "sample.ts", "--json"]);
	expect(JSON.parse(failed.stdout.toString()).formatReadiness.recovery.issues[0]).toMatchObject({ category: "tool", owner: "maintainer" });
}, 60_000);

test("hook alignment honors a nested rejection even when the session root has exact approval", async () => {
	const root   = workspace()                    ;
	const nested = join     (root, "app"        ) ;
	const file   = join     (nested, "sample.ts") ;
	mkdirSync(nested);
	cpSync(join(root, ".boxbox"), join(nested, ".boxbox"), { recursive: true });
	cpSync(join(root, "rules.md"), join(nested, "rules.md"));
	writeFileSync(file, control);
	const convention = join      (nested, ".boxbox/conventions.jsonl") ;
	const approved   = JSON.parse(readFileSync(convention, "utf8")   ) ;
	writeFileSync(convention, JSON.stringify({ ...approved, status: "rejected" }) + "\n");

	await expect(alignApprovedHook(root, "app/sample.ts")).rejects.toThrow("approval denied");
	expect(readFileSync(file, "utf8")).toBe(control);
}, 60_000);

test("Format reports a source-preservation refusal as safety and leaves original bytes intact", () => {
	const root   = workspace  ()                        ;
	const file   = join       (root, "source.py"      ) ;
	const source = Buffer.from("a = 1\rb = 2\rc = 3\r") ;
	writeFileSync(file, source);
	writeFileSync(join(root, ".boxbox/config.json"), '{"schemaVersion":2,"languages":["python"]}');

	const run = invoke(root, ["format", "--file", "source.py", "--json"]);
	expect(run.exitCode                                              ).toBe         (2                                                        ) ;
	expect(JSON.parse(run.stdout.toString()).error.recovery.issues[0]).toMatchObject({ file: "source.py", category: "safety", owner: "agent" }) ;
	expect(readFileSync(file)                                        ).toEqual      (source                                                   ) ;
}, 60_000);
