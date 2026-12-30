import      { describe, expect, test                  } from "bun:test"                                         ;
import      { spawnSync                               } from "node:child_process"                               ;
import      {
              chmodSync                             ,
              mkdtempSync                           ,
              readFileSync                          ,
              rmSync                                ,
              writeFileSync
                                                      } from "node:fs"                                          ;
import      { tmpdir                                  } from "node:os"                                          ;
import      { join                                    } from "node:path"                                        ;
import      { displayWidth                            } from "@/engine/inspection/measurement/display-width.ts" ;
import      { loadConventions                         } from "@/engine/rules/conventions/conventions.ts"        ;
import      {
              buildReport                           ,
              compareAlarms                         ,
              DEFAULT_LIMITS                        ,
              renderReport
                                                      } from "@/engine/results/inspection-report.ts"                   ;
import type { FileResult, ResultEnvelope, ResultGroup } from "@/engine/contracts/file-result.ts"                ;

const ROOT = join(import.meta.dir, "..");

function group(partial: Partial<ResultGroup> & Pick<ResultGroup, "startLine" | "endLine">): ResultGroup {
	return { kind: "declaration-equals", rows: partial.endLine - partial.startLine + 1, axes: ["equals=8"], state: "PASS", edits: 0, ...partial };
}

function fileResult(groups: readonly ResultGroup[], parse: FileResult["parse"]["status"] = "not-run", language = "typescript"): FileResult {
	const fixable = groups.filter(entry => entry.state === "FIXABLE");
	return {
		file    : "sample.ts"                                                                                                                                  ,
		language                                                                                                                                               ,
		mode    : parse === "not-run" ? "check" : "write"                                                                                                      ,
		summary : { groups: groups.length, misaligned: fixable.length, edits: fixable.reduce((sum, entry) => sum + entry.edits, 0), refused: 0, suggested: 0 } ,
		groups                                                                                                                                                 ,
		parse   : { status: parse, tool: language }                                                                                                            ,
	};
}

const text = (...lines: readonly string[]): string => lines.join("\n")                                           ;
const ids  = (report: ReturnType<typeof buildReport>): readonly string[] => report.alarms.map(alarm => alarm.id) ;

describe("check report — safety checks", () => {
	test("the same input yields the same report", () => {
		const input = { result: fileResult([group({ startLine: 1, endLine: 3, state: "FIXABLE", edits: 4 })]), text: text("const a = 1;", "const bb = 2;", "const ccc = 3;") };

		expect(buildReport(input)).toEqual(buildReport(input));
	});

	test("changed re-parse diagnostics fail S2 and the result fails", () => {
		const report = buildReport({ result: fileResult([], "changed"), text: "" });

		expect(report.checks.find(check => check.id === "S2")?.status).toBe("fail");
		expect(report.ok).toBe(false);
	});

	test("rechecking after a write fails S3 when edits remain and passes otherwise", () => {
		const dirty = fileResult([group({ startLine: 1, endLine: 3, state: "FIXABLE", edits: 2 })]);

		expect(buildReport({ result: fileResult([], "ok"), text: "", recheck: dirty          }).checks[2]?.status).toBe("fail"   ) ;
		expect(buildReport({ result: fileResult([], "ok"), text: "", recheck: fileResult([]) }).checks[2]?.status).toBe("pass"   ) ;
		expect(buildReport({ result: fileResult([]      ), text: ""                          }).checks[2]?.status).toBe("not-run") ;
	});

	test("S4 applies the structural two-row floor only to exception kinds", () => {
		const allowed  = buildReport({ result: fileResult([group({ startLine: 1, endLine: 2, state: "FIXABLE", kind: "declaration-equals" })]), text: ""}) ;
		const breaking = buildReport({ result: fileResult([group({ startLine: 1, endLine: 2, state: "FIXABLE", kind: "interface-members"  })]), text: ""}) ;

		expect(allowed.checks[3]?.status ).toBe     ("pass"                         ) ;
		expect(breaking.checks[3]?.status).toBe     ("fail"                         ) ;
		expect(breaking.ok               ).toBe     (false                          ) ;
		expect(allowed.checks[3]?.detail ).toContain("two-row structural exceptions") ;
	});

	test("nested declaration-call pairs meet the structural row floor while ordinary pairs do not", () => {
		for (const [kind, expected] of [["declaration-call-expressions", "pass"], ["object-properties", "fail"]] as const) {
			const report = buildReport({
				result: fileResult([group({ startLine: 1, endLine: 2, state: "FIXABLE", kind })]),
				text: "",
			});

			expect(report.checks.find(check => check.id === "S4")?.status).toBe(expected);
		}
	});

	test("new TypeScript kind mappings do not create preset convention approvals", () => {
		const root  = mkdtempSync(join(tmpdir(), "boxbox-report-unapproved-kinds-"))                                                                               ;
		const kinds = ["object-properties", "logical-chains", "if-headers-braced", "if-headers-return", "vertical-call-arguments", "declaration-call-expressions"] ;

		try {
			const db = loadConventions(root);
			const report = buildReport({
				result : fileResult(kinds.map((kind, index) => group({ startLine: index + 1, endLine: index + 2, kind, context: undefined }))) ,
				text   : ""                                                                                                                    ,
				db                                                                                                                             ,
			});

			expect(report.conventions?.records                         ).toBe   (10                        ) ;
			expect(report.conventions?.lookups.map(item => item.status)).toEqual(kinds.map(() => "unknown")) ;
			expect(report.conventions?.counts.approved                 ).toBe   (0                         ) ;
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});

describe("check report — alarms", () => {
	test("A12 ignores semicolons in inline comments and multiline literals", () => {
		const source = text('const a = 1; // note ;', '/*', 'body ;', '*/', 'const value = `', 'literal ;', '`;', '', 'return value  ;') ;
		const alarms = buildReport({ result: fileResult([]), text: source }).alarms.filter(alarm => alarm.id === "A12")                  ;

		expect(alarms.map(alarm => alarm.startLine)).toEqual([9]);
	});

	test("A12 ignores Python comments and multiline string content", () => {
		const source = text('value = 1 # note ;', 'value = """', 'body ;', '"""', '', 'value = 2  ;')                                        ;
		const alarms = buildReport({ result: fileResult([], "not-run", "python"), text: source }).alarms.filter(alarm => alarm.id === "A12") ;

		expect(alarms.map(alarm => alarm.startLine)).toEqual([6]);
	});

	test("A12 omits uncertain Python candidates when string tokenization fails", () => {
		const source = text('value = f"{', 'value = 2  ;')                                                                                   ;
		const alarms = buildReport({ result: fileResult([], "not-run", "python"), text: source }).alarms.filter(alarm => alarm.id === "A12") ;

		expect(alarms).toEqual([]);
	});

	test("A12 surfaces missing or malformed Python tokenizer failures", () => {
		const root = mkdtempSync(join(tmpdir(), "boxbox-a12-parser-"));
		try {
			const module  = join(ROOT, "product/engine/results/inspection-report.ts")                                                                                                                                                                     ;
			const source  = 'value=f"{1}"\nreturn value ;'                                                                                                                                                                                         ;
			const result  = fileResult([], "not-run", "python")                                                                                                                                                                                    ;
			const program = `import { buildReport } from ${JSON.stringify(module)}; try { buildReport({ result: ${JSON.stringify(result)}, text: ${JSON.stringify(source)} }); } catch (error) { console.error(error.message); process.exit(7); }` ;
			const missing = Bun.spawnSync([process.execPath, "-e", program], { env: { ...process.env, PATH: root }, stdout: "pipe", stderr: "pipe" })                                                                                              ;
			expect(missing.exitCode).toBe(7);
			expect(missing.stderr.toString()).toContain("Python source analysis failed");
			const executable = join(root, "python3");
			writeFileSync(executable, `#!${process.execPath}\nconsole.log("not-json");\n`);
			chmodSync(executable, 0o755);
			const malformed = Bun.spawnSync([process.execPath, "-e", program], { env: { ...process.env, PATH: root }, stdout: "pipe", stderr: "pipe" });
			expect(malformed.exitCode).toBe(7);
			expect(malformed.stderr.toString()).toContain("Python source analysis returned an invalid response");
		} finally { rmSync(root, { recursive: true, force: true }); }
	});

	test("A12 does not propose edits to JSON or YAML scalar content", () => {
		for (const [language, source] of [["json", '{"value":"test ;"}'], ["yaml", 'value: test ;\nnote: |\n  body ;\n']] as const) {
			const alarms = buildReport({ result: fileResult([], "not-run", language), text: source }).alarms;
			expect(alarms.some(alarm => alarm.id === "A12")).toBe(false);
		}
	});

	test("A1: once per line outside a table, once per group inside", () => {
		const long   = `const x = "${"a".repeat(DEFAULT_LIMITS.hard)}";`                                                              ;
		const report = buildReport({ result: fileResult([group({ startLine: 2, endLine: 4 })]), text: text(long, long, long, long) }) ;
		const a1     = report.alarms.filter(alarm => alarm.id === "A1")                                                               ;

		expect(a1.map(alarm => [alarm.startLine, alarm.endLine])).toEqual  ([[1, 1], [2, 4]]        ) ;
		expect(a1[1]?.detail                                    ).toContain("3 row(s) over hard"    ) ;
		expect(a1[1]?.detail                                    ).toContain("pattern DEFINE"        ) ;
	});

	test("A2: between the soft and hard limits is an allowed-range alarm", () => {
		const middle = `const x = "${"a".repeat(DEFAULT_LIMITS.soft)}";`                                                                              ;
		const report = buildReport({ result: fileResult([group({ startLine: 1, endLine: 3 })]), text: text("const a = 1;", middle, "const c = 3;") }) ;

		expect(ids(report)).toContain("A2");
		expect(ids(report)).not.toContain("A1");
	});

	test("A3: points at the longest row when it is much wider than the second", () => {
		const report = buildReport({ result: fileResult([group({ startLine: 1, endLine: 3 })]), text: text("const a = 1;", `const b = ${"9".repeat(40)};`, "const c = 3;") });

		expect(report.alarms.find(alarm => alarm.id === "A3")?.startLine).toBe(2);
	});

	test("A4 cannot decompose, A6 two-row pair and A9 large change come from group state", () => {
		const report = buildReport({ result: fileResult([
			group({ startLine: 1, endLine: 3, state: "REFUSE"                             }),
			group({ startLine: 5, endLine: 6, state: "SUGGEST", kind: "pair"              }),
			group({ startLine: 8, endLine: 12, state: "FIXABLE", edits: DEFAULT_LIMITS.largeEdits }),
		]), text: "" });
		expect(ids(report)).toEqual(expect.arrayContaining(["A4", "A6", "A9"]));
	});

	test("A5 ambiguous and A8 no mapping come from the surface-form data", () => {
		const python = buildReport({ result: fileResult([group({ startLine: 1, endLine: 3, kind: "table", axes: ["name", "equal=4", "value"] })], "not-run", "python"), text: "" }) ;
		const alien  = buildReport({ result: fileResult([group({ startLine: 1, endLine: 3, kind: "not-a-kind" })]), text: "" })                                                     ;

		expect(python.alarms.find(alarm => alarm.id === "A5")?.detail).toBe("DEFINE|CHANGE");
		expect(ids(alien)).toContain("A8");
		const css = buildReport({ result: fileResult([group({ startLine: 1, endLine: 3, kind: "css-declaration", axes: ["colon"] })], "not-run", "css"), text: "" });
		expect(ids(css)).not.toContain("A8");
	});

	test("A7: when alignment spaces far exceed the content", () => {
		const report = buildReport({ result: fileResult([group({ startLine: 1, endLine: 3 })]), text: text("a          = 1;", "bb         = 2;", "ccc        = 3;") }) ;

		expect(ids(report)).toContain("A7");
	});

	test("A7 counts code gaps, excluding spaces inside literals, comments and indentation", () => {
		const result = fileResult([group({ startLine: 1, endLine: 3 })])                                        ;
		const gap    = " ".repeat(80)                                                                           ;
		const source = text('const a = "' + gap + '";', "const b = 2; // " + gap + "end", gap + "const c = 3;") ;
		expect(ids(buildReport({ result, text: source }))).not.toContain("A7");
		expect(ids(buildReport({ result, text: source.replace("b =", "b" + gap + "=") }))).toContain("A7");
	});

	test("a clean table without alarms", () => {
		const report = buildReport({ result: fileResult([group({ startLine: 1, endLine: 3 })]), text: text("const a   = 1;", "const bb  = 2;", "const ccc = 3;") }) ;

		expect(report.alarms).toEqual([]) ;
		expect(report.ok    ).toBe(true)  ;
	});
});

describe("check report — exact noncontiguous row membership", () => {
	test("intervening long padded preparation lines stay outside guard width and padding calculations", () => {
		const guards      = group({ kind: "return-guards", startLine: 1, endLine: 5, rows: 3, rowLines: [1, 3, 5], axes: ["guard-return=12"] }) ;
		const preparation = `prepare()${" ".repeat(200)};`                                                                                      ;
		const report = buildReport({
			result: fileResult([guards]),
			text: text("if (a) return;", preparation, "if (b) return;", "const value = 1;", "if (c) return;"),
		});
		const hard  = report.alarms.filter(alarm => alarm.id === "A1" ) ;
		const stray = report.alarms.filter(alarm => alarm.id === "A12") ;

		expect(hard.map(alarm => [alarm.startLine, alarm.endLine]))    .toEqual  ([[2, 2]]       ) ;
		expect(hard[0]!.detail                                    )    .toContain("outside table") ;
		expect(stray.map(alarm => alarm.startLine)                )    .toEqual  ([2]            ) ;
		expect(ids(report)                                        ).not.toContain("A2"           ) ;
		expect(ids(report)                                        ).not.toContain("A3"           ) ;
		expect(ids(report)                                        ).not.toContain("A7"           ) ;
	});

	test("nested groups own their rows even when an outer guard region spans the whole nested block", () => {
		const outer = group({ kind: "return-guards", startLine: 1, endLine: 9, rows: 3, rowLines: [1, 7, 9], axes: ["guard-return=12"]}) ;
		const inner = group({ kind: "return-guards", startLine: 3, endLine: 5, rows: 3, rowLines: [3, 4, 5], axes: ["guard-return=12"]}) ;
		const report = buildReport({
			result: fileResult([outer, inner]),
			text: text("if (a) return;", "for (;;) {", "  if (b) return;", `  if (c) return "${"x".repeat(140)}";`, "  if (d) return;", "}", "if (e) return;", "observe();", "if (f) return;"),
		});
		const hard    = report.alarms.filter(alarm => alarm.id === "A1") ;
		const outlier = report.alarms.filter(alarm => alarm.id === "A3") ;

		expect(hard.map(alarm => [alarm.startLine, alarm.endLine])).toEqual  ([[3, 5]]            ) ;
		expect(hard[0]!.detail                                    ).toContain("1 row(s) over hard") ;
		expect(outlier.map(alarm => alarm.startLine)              ).toEqual  ([4]                 ) ;
	});

	test("CLI keeps outer return guards legacy-shaped and reports nested if-return headers separately", () => {
		const root = mkdtempSync(join(tmpdir(), "boxbox-row-lines-"));
		const lines = [
			"function inspect() {",
			"  if (a) return undefined;",
			"  for (;;) {",
			"    if (x) return undefined;",
			"    if (yyyy) return undefined;",
			"    if (z) return undefined;",
			"  }",
			"  if (longer) return undefined;",
			"  const a = 1;",
			"  const bb = 2;",
			"  if (b) return undefined;",
			"}",
		];

		try {
			writeFileSync(join(root, "sample.ts"), `${lines.join("\n")}\n`);

			const run    = spawnSync(process.execPath, [join(ROOT, "product/engine/tools/typescript/07_align-tables.ts"), "--file", "sample.ts", "--json"], { cwd: root, encoding: "utf8" }) ;
			const result = JSON.parse(run.stdout) as ResultEnvelope                                                                                                                                               ;
			const groups = result.results[0]!.groups                                                                                                                                                              ;
			const guards = groups.filter(entry => entry.kind === "return-guards")                                                                                                                                 ;
			const nested = groups.filter(entry => entry.kind === "if-headers-return")                                                                                                                             ;

			expect(run.status                                                                                                     ).toBe         (1                                    ) ;
			expect(result.schemaVersion                                                                                           ).toBe         (1                                    ) ;
			expect(guards                                                                                                         ).toHaveLength (1                                    ) ;
			expect(guards[0]?.rowLines                                                                                            ).toEqual      ([2, 8, 11]                           ) ;
			expect(nested                                                                                                         ).toHaveLength (1                                    ) ;
			expect(nested[0]                                                                                                      ).toMatchObject({ startLine: 4, endLine: 6, rows: 3 }) ;
			expect(nested[0]?.axes.map(axis => axis.split("=")[0])                                                                ).toEqual      (["if-close-paren", "if-return"]      ) ;
			expect(guards.some(entry => entry.rowLines?.includes(4) || entry.rowLines?.includes(5) || entry.rowLines?.includes(6))).toBe         (false                                ) ;
			expect(groups.some(entry => entry.kind === "declaration-values")                                                      ).toBe         (true                                 ) ;
			expect(groups.filter(entry => entry.kind !== "return-guards").every(entry => !("rowLines" in entry))                  ).toBe         (true                                 ) ;
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	}, 60_000);
});

describe("check report — output", () => {
	test("the description column of the safety-check lines lines up in one column by display width", () => {
		const rendered = renderReport(buildReport({ result: fileResult([]), text: "" })).split("\n").filter(line => /^  S\d /u.test(line)) ;
		const columns  = rendered.map(line => displayWidth(line.slice(0, line.search(/(the engine|check mode|checked only|two-row)/u))))   ;

		expect(rendered.length    ).toBe(4) ;
		expect(new Set(columns).size).toBe(1);
	});

	test("CLI: checking the Python fixture in check mode passes the safety checks with exit code 0", () => {
		const run    = spawnSync(process.execPath, [join(ROOT, "product/engine/01_report.ts"), "--file", "test/fixtures/python/tables.py", "--json"], { cwd: ROOT, encoding: "utf8" }) ;
		const report = JSON.parse(run.stdout) as ReturnType<typeof buildReport>                                                                                                        ;

		expect(run.status                          ).toBe     (0   ) ;
		expect(report.ok                           ).toBe     (true) ;
		expect(report.alarms.map(alarm => alarm.id)).toContain("A5") ;
	});

	test("CLI: CSS reports declaration groups without dispatching to a TypeScript or Python script", () => {
		const root = mkdtempSync(join(tmpdir(), "boxbox-report-css-"));
		try {
			const file = join(root, "sample.css");
			writeFileSync(file, ".card {\n  display: grid;\n  gap: 1rem;\n  padding: 2rem;\n}\n");
			const run    = spawnSync(process.execPath, [join(ROOT, "product/engine/01_report.ts"), "--file", file, "--json"], { cwd: ROOT, encoding: "utf8" }) ;
			const report = JSON.parse(run.stdout) as ReturnType<typeof buildReport>                                                                            ;

			expect(run.status           ).toBe(0    ) ;
			expect(report.language      ).toBe("css") ;
			expect(report.states.FIXABLE).toBe(1    ) ;
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	test("CLI: the legacy CSS report refuses writes and preserves valid unapproved bytes", () => {
		const root = mkdtempSync(join(tmpdir(), "boxbox-report-css-write-"));
		try {
			const file   = join       (root, "sample.css"                                              ) ;
			const before = Buffer.from(".card {\n  display: grid;\n  gap: 1rem;\n  padding: 2rem;\n}\n") ;
			writeFileSync(file, before);
			const run = spawnSync(process.execPath, [join(ROOT, "product/engine/01_report.ts"), "--file", file, "--write", "--json"], { cwd: ROOT, encoding: "utf8" });

			expect(run.status                     ).not.toBe     (0                               ) ;
			expect(run.stderr                     )    .toContain("CSS report writes are disabled") ;
			expect(Buffer.from(readFileSync(file)))    .toEqual  (before                          ) ;
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	test("CLI: CSS check rejects invalid UTF-8 and preserves the corrupt bytes", () => {
		const root = mkdtempSync(join(tmpdir(), "boxbox-report-css-utf8-"));
		try {
			const file   = join       (root, "sample.css"                  ) ;
			const before = Buffer.from([0x2e, 0x61, 0x7b, 0xff, 0x7d, 0x0a]) ;
			writeFileSync(file, before);
			const run = spawnSync(process.execPath, [join(ROOT, "product/engine/01_report.ts"), "--file", file, "--json"], { cwd: ROOT, encoding: "utf8" });

			expect(run.status                     ).not.toBe     (0                              ) ;
			expect(run.stderr                     )    .toContain("CSS source is not valid UTF-8") ;
			expect(Buffer.from(readFileSync(file)))    .toEqual  (before                         ) ;
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});

describe("check report — baseline comparison", () => {
	const long     = `const x = "${"a".repeat(DEFAULT_LIMITS.hard)}";`                                                     ;
	const other    = `const y = "${"b".repeat(DEFAULT_LIMITS.hard)}";`                                                     ;
	const alarmsOf = (...lines: readonly string[]) => buildReport({ result: fileResult([]), text: text(...lines) }).alarms ;

	test("the same file gives all existing alarms and 0 new alarms", () => {
		const comparison = compareAlarms(alarmsOf("a", long), alarmsOf("a", long));

		expect(comparison.newAlarms     ).toEqual([]) ;
		expect(comparison.existingAlarms).toHaveLength(1);
	});

	test("pairs the same alarm even when lines shift or only whitespace changes", () => {
		const comparison = compareAlarms(alarmsOf("", "", long.replace(" = ", "   =   ")), alarmsOf(long)) ;

		expect(comparison.newAlarms     ).toEqual([]) ;
		expect(comparison.resolvedAlarms).toEqual([]) ;
	});

	test("one resolved and one introduced gives 1 new and 1 resolved alarm (closes the total-count loophole)", () => {
		const comparison = compareAlarms(alarmsOf(other), alarmsOf(long));

		expect(comparison.newAlarms.map(alarm => alarm.anchor)     ).toEqual([other]) ;
		expect(comparison.resolvedAlarms.map(alarm => alarm.anchor)).toEqual([long ]) ;
	});

	test("several identical alarms are paired only as many times as they exist", () => {
		const comparison = compareAlarms(alarmsOf(long, long, long), alarmsOf(long));

		expect(comparison.existingAlarms).toHaveLength(1) ;
		expect(comparison.newAlarms     ).toHaveLength(2) ;
	});

	test("CLI: with --baseline only alarms introduced by the edit are new, and with --baseline none all are new", () => {
		const dir     = mkdtempSync (join(tmpdir(), "boxbox-report-")                    ) ;
		const fixture = readFileSync(join(ROOT, "test/fixtures/python/tables.py"), "utf8") ;
		writeFileSync(join(dir, "base.py"), fixture);
		writeFileSync(join(dir, "cur.py" ), fixture.replace('    "port": 8080,', `    "port": 8080,\n    "description": "${"x".repeat(120)}",`)) ;
		const run     = (...extra: readonly string[]) => JSON.parse(spawnSync(process.execPath, [join(ROOT, "product/engine/01_report.ts"), "--file", "cur.py", "--json", ...extra], { cwd: dir, encoding: "utf8" }).stdout) as ReturnType<typeof buildReport> ;
		const edited  = run("--baseline", "base.py")                                                                                                                                                                                                           ;
		const created = run("--baseline", "none"   )                                                                                                                                                                                                           ;

		expect(edited.comparison?.newAlarms.map(alarm => alarm.id).sort()).toEqual(["A1", "A3"]            ) ;
		expect(edited.comparison?.existingAlarms.length                  ).toBe   (edited.alarms.length - 2) ;
		expect(created.comparison?.newAlarms.length                      ).toBe   (created.alarms.length   ) ;
		const missing = spawnSync(process.execPath, [join(ROOT, "product/engine/01_report.ts"), "--file", "cur.py", "--baseline", "nope.py"], { cwd: dir, encoding: "utf8" });

		expect(missing.status).not.toBe(0);
		expect(missing.stderr).toContain("baseline not found");
	});
});
