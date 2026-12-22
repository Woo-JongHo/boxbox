import      { expect, test                                     } from "bun:test"                                        ;
import      { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"                                         ;
import      { tmpdir                                           } from "node:os"                                         ;
import      { join                                             } from "node:path"                                       ;
import      { checkReport                                      } from "@/engine/workflow/check.ts"                      ;
import      { authoringReadiness                               } from "@/engine/results/authoring-readiness.ts"         ;
import      { sessionFeedback                                  } from "@/engine/results/feedback.ts"                    ;
import      { inspectPythonFile                                } from "@/engine/inspection/languages/python/inspect.ts" ;
import      { summarizeInspection                              } from "@/engine/results/summary.ts"                     ;

test("explicit authoring Check catches unresolved structure while ordinary Check stays advisory", async () => {
	const root    = mkdtempSync(join(tmpdir(), "boxbox-authoring-gate-"))                                                                                          ;
	const request = { file: "sample.py", language: "python" as const, dryRun: false, authoring: true, brief: false, sourceOnly: true, expectAxes: [] as string[] } ;
	try {
		const compact = "stats={'stage':'done','training':0,'submission':False}\n";
		writeFileSync(join(root, "sample.py"), compact);
		const ordinary = await checkReport(
			{ ...request, authoring: false },
			root
		);
		const guarded  = await checkReport(
			request,
			root
		);

		expect(ordinary.exitCode                            ).toBe         (0                                                                                                ) ;
		expect(guarded.exitCode                             ).toBe         (1                                                                                                ) ;
		expect(guarded.report.authoringReadiness            ).toMatchObject({ status: "review-required", scope: "detected-source-boundaries", unresolved: { structural: 1 } }) ;
		expect(readFileSync(join(root, "sample.py"), "utf8")).toBe         (compact                                                                                          ) ;

		const expanded = "stats={\n 'stage'      : 'done',\n 'training'   : 0     ,\n 'submission' : False\n}\n";
		writeFileSync(join(root, "sample.py"), expanded);
		const rechecked = await checkReport(request, root);

		expect(rechecked.exitCode                               ).toBe         (1                                              ) ;
		expect(rechecked.report.authoringReadiness?.unresolved  ).toMatchObject({ alignment: 0, structural: 0, unsupported: 1 }) ;
		expect(rechecked.report.formatReadiness.approvalEligible).toBe         (false                                          ) ;

		writeFileSync(join(root, "sample.py"), "a      = 1\nlonger = 2\nthird  = 3\n");
		const checked = await checkReport(request, root);

		expect(checked.exitCode).toBe(0);
		expect(checked.report.authoringReadiness?.status).toBe("checked");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("no groups, unsupported statements, parser errors and missing requested axes cannot certify completion", async () => {
	const root    = mkdtempSync(join(tmpdir(), "boxbox-authoring-coverage-"))                                                                                      ;
	const request = { file: "sample.py", language: "python" as const, dryRun: false, authoring: true, brief: false, sourceOnly: true, expectAxes: [] as string[] } ;
	try {
		for (const [source, status, exit] of [["pass\n", "unverified", 1], ["a,b=pair\n", "review-required", 1], ["if:\n", "blocked", 2]] as const) {
			writeFileSync(join(root, "sample.py"), source);
			const result = await checkReport(request, root);

			expect(result.exitCode).toBe(exit);
			expect(result.report.authoringReadiness?.status).toBe(status);
		}
		writeFileSync(join(root, "sample.py"), "a      = 1\nlonger = 2\nthird  = 3\n");
		const missing = await checkReport({ ...request, expectAxes: ["colon", "typo-boundary"] }, root);

		expect(missing.exitCode).toBe(1);
		expect(missing.report.authoringReadiness?.unresolved).toMatchObject({ missingAxes: ["colon"], unknownAxes: ["typo-boundary"] });
		const file = inspectPythonFile(root, "sample.py");

		expect(authoringReadiness(file, "error").status).toBe("blocked");
		const inconsistent = { ...file, groups: [{ ...file.groups[0]!, state: "FIXABLE" as const, edits: 1 }] };

		expect(authoringReadiness(inconsistent, "valid").status).toBe("review-required");
		await expect(checkReport({ ...request, sourceOnly: false }, root)).rejects.toThrow("requires --source");
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("CLI authoring mode is explicit, Python-only, source-only and works with bounded batches", () => {
	const root   = mkdtempSync(join(tmpdir(), "boxbox-authoring-cli-"))                                                                                                                             ;
	const cli    = join(import.meta.dir, "../product/packages/cli/entry.ts")                                                                                                                        ;
	const invoke = (args: string[]) => Bun.spawnSync([process.execPath, cli, ...args], { cwd: root, env: { ...process.env, XDG_CONFIG_HOME: join(root, "user") }, stdout: "pipe", stderr: "pipe" }) ;
	try {
		writeFileSync(join(root, "sample.py"), "if ready: run()\n");
		writeFileSync(join(root, "other.py"), "stats={'a':1,'b':2,'c':3}\n");
		writeFileSync(join(root, "sample.ts"), "const value = 1;\n");
		const guarded  = invoke(["check", "--source", "--authoring", "--file", "sample.py", "--json"]) ;
		const ordinary = invoke(["check", "--source", "--file", "sample.py", "--json"]               ) ;

		expect(guarded.exitCode                                               ).toBe(1                ) ;
		expect(ordinary.exitCode                                              ).toBe(0                ) ;
		expect(JSON.parse(guarded.stdout.toString()).authoringReadiness.status).toBe("review-required") ;
		const plain = invoke(["check", "--source", "--authoring", "--file", "sample.py"]);

		expect(plain.exitCode                        ).toBe     (1                                 ) ;
		expect(plain.stdout.toString().split("\n")[0]).toContain("status=suggestions"              ) ;
		expect(plain.stdout.toString()               ).toContain("authoring status=review-required") ;
		for (const args of [["--authoring", "--file", "sample.py"], ["--source", "--authoring", "--file", "sample.ts"], ["--source", "--authoring", "--file", "missing.py"], ["--source", "--authoring", "--brief", "--file", "sample.py"]]) {
			expect(invoke(["check", ...args, "--json"]).exitCode).toBe(2);
		}
		const batch  = invoke    (["check", "--source", "--authoring", "--file", "sample.py", "--file", "other.py", "--json"]) ;
		const report = JSON.parse(batch.stdout.toString()                                                                    ) ;

		expect(batch.exitCode                                                                                  ).toBe        (1                  ) ;
		expect(report.results                                                                                  ).toHaveLength(2                  ) ;
		expect(report.results.every((item: any) => item.result.authoringReadiness.status === "review-required")).toBe        (true               ) ;
		expect(readFileSync(join(root, "sample.py"), "utf8")                                                   ).toBe        ("if ready: run()\n") ;
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}, 60_000);

test("authoring Stop reports changed structural gaps once, while Quiet and Align workflows remain nonblocking", () => {
	const root = mkdtempSync(join(tmpdir(), "boxbox-authoring-stop-"));
	try {
		writeFileSync(join(root, "sample.py"), "if ready: run()\n");
		const result  = inspectPythonFile(root, "sample.py")                                                                                                                                                                           ;
		const record  = summarizeInspection("Stop", "auto", undefined, ["sample.py"], [{ file: "sample.py", result }], [], [], [])                                                                                                     ;
		const context = { directory: root, mode: "stop" as const, before: {}, after: { "sample.py": "hash" }, record, syntaxByFile: new Map(), currentWorkflow: () => "author" as const, changedRanges: () => [{ start: 1, end: 1 }] } ;

		expect(sessionFeedback({ ...context, currentWorkflow: () => "quiet" }).systemMessage).toBeUndefined();
		expect(sessionFeedback({ ...context, currentWorkflow: () => "align" }).systemMessage).toBeUndefined();
		expect(sessionFeedback({ ...context, changedRanges: () => [{ start: 10, end: 10 }] }).systemMessage).toBeUndefined();
		expect(sessionFeedback(context).systemMessage       ).toContain("check --source --authoring") ;
		expect(sessionFeedback(context)                     ).toEqual  ({}                          ) ;
		expect(readFileSync(join(root, "sample.py"), "utf8")).toBe     ("if ready: run()\n"         ) ;
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
