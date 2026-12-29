import      { expect, test                                     } from "bun:test"                                     ;
import      { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"                                      ;
import      { tmpdir                                           } from "node:os"                                      ;
import      { join                                             } from "node:path"                                    ;
import      { alignSource                                      } from "@/engine/inspection/planning/table-engine.ts" ;
import      { PYTHON_ALIGNER                                   } from "@/engine/languages/python/core/03_profile.ts" ;
import      { inspectPythonFile                                } from "@/engine/languages/python/03_detect.ts"       ;
import      { assertAlignmentOnly                              } from "@/engine/pipeline/08_verify.ts"               ;
import      { checkReport                                      } from "@/engine/workflow/check.ts"                   ;
import      { runFormatPipeline                                } from "@/engine/changes/writing/apply.ts"            ;
import      { documentResolver, loadApprovalRegistry           } from "@/engine/rules/registry/registry.ts"          ;
import      { buildReport                                      } from "@/engine/pipeline/10_report.ts"               ;

const align = (source: string) => alignSource(source, PYTHON_ALIGNER, { minRows: 3, apply: true });

const INFER = [
	"def infer(d, rgb, seed):",
	"    for k in range(len(rgb)):",
	"        idx = k-np.array([9,6,3,0])",
	"        mask = idx>=0",
	"        idx = np.where(mask, idx, k)",
	"        obs = {key:d[key][idx] for key in ('ego_motion','actuator_state','d_target')}",
	"        predictions.append(p.act(obs))",
	"",
].join("\n");

test("mixed RHS forms compare outer assignments without changing their expressions", () => {
	const result = align(INFER);

	expect(result.details             ).toHaveLength (1                                                                                       ) ;
	expect(result.details[0]          ).toMatchObject({ startLine: 3, endLine: 6, rows: 4, axes: ["name", "equal", "expression-value"] }      ) ;
	expect(result.output              ).toContain    ("        idx  = k-np.array([9,6,3,0])"                                                  ) ;
	expect(result.output              ).toContain    ("        mask = idx>=0"                                                                 ) ;
	expect(result.output              ).toContain    ("        obs  = {key:d[key][idx] for key in ('ego_motion','actuator_state','d_target')}") ;
	expect(align(result.output).output).toBe         (result.output                                                                           ) ;
	expect(() => assertAlignmentOnly(Buffer.from(INFER), Buffer.from(result.output), "python")).not.toThrow();
});

test("two mixed assignments stay advisory and suite, blank and comment boundaries remain separate", () => {
	const pair   = "d=data(i)\nhazy_rgb=fog(d['rgb'],i,1.)\n" ;
	const result = align(pair)                                ;

	expect(result.output            ).toBe        (pair                                                    ) ;
	expect(result.pairs             ).toHaveLength(1                                                       ) ;
	expect(result.assignmentCoverage).toEqual     ({ statements: 2, grouped: 2, single: 0, unsupported: 0 }) ;

	for (const separator of ["\n", "# section\n", "print('boundary')\n"]) {
		expect(align("a=items[0]\n" + separator + "longer=items[1]\nthird=items[2]\n").details).toEqual([]);
	}
	const nested = align("if ready:\n    a=items[0]\n    bb=items[1]\nelse:\n    ccc=items[2]\n    d=items[3]\n");

	expect(nested.details).toEqual([]);
	expect(nested.pairs.map(pair => [pair.startLine, pair.endLine])).toEqual([[2, 3], [5, 6]]);
});

test("unsupported assignment candidates are accounted for instead of silently passing", () => {
	const source = "result = call(\n    key=1,\n)\nitems[0] = value\na, b = pair\na += 1\nsingle=items[index]\n" ;
	const result = align(source)                                                                                 ;

	expect(result.output                                                                                     ).toBe   (source                                                  ) ;
	expect(result.assignmentCoverage                                                                         ).toEqual({ statements: 5, grouped: 0, single: 1, unsupported: 4 }) ;
	expect(result.unsupported?.filter(row => row.reason.startsWith("Python assignment")).map(row => row.line)).toEqual([1, 4, 5, 6]                                            ) ;
});

test("compact statements and keyword calls produce actionable read-only suggestions", () => {
	const source = "d=data(i); hazy_rgb=fog(d,i,1.)\nclear=infer(d,d['rgb'],seed);hazy=infer(d,hazy_rgb,seed)\nsave(path, teacher=d['action'], clear=clear, fog=hazy)\n" ;
	const root   = mkdtempSync(join(tmpdir(), "boxbox-python-layout-"))                                                                                                  ;

	try {
		writeFileSync(join(root, "sample.py"), source);
		const result     = inspectPythonFile   (root, "sample.py"                  ) ;
		const structures = result.groups.filter(group => group.kind === "structure") ;

		expect(structures.map(group => [group.startLine, group.semanticKind, group.state])).toEqual([
			[1, "semicolon-statements", "SUGGEST"],
			[2, "semicolon-statements", "SUGGEST"],
			[3, "compact-keyword-call", "SUGGEST"],
		]);
		expect(structures.every(group => group.reason && group.edits === 0)).toBe   (true                                                    ) ;
		expect(result.assignmentCoverage                                   ).toEqual({ statements: 4, grouped: 0, single: 0, unsupported: 4 }) ;
		expect(readFileSync(join(root, "sample.py"), "utf8")               ).toBe   (source                                                  ) ;
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("strings, comparisons and keyword syntax do not masquerade as statements", () => {
	const source = "text='a=1; b=2'\nassert actual == expected\ncall(first=1, second=2)\n" ;
	const result = align(source)                                                           ;

	expect(result.output            ).toBe   (source                                                  ) ;
	expect(result.assignmentCoverage).toEqual({ statements: 1, grouped: 0, single: 1, unsupported: 0 }) ;
	expect(result.suggestions ?? [] ).toEqual([]                                                      ) ;
});

test("new outer groups keep trailing-comment boundaries through final planner selection", () => {
	const source = "a=items[0]\nlonger=items[1] # note\nthird=items[2]\n" ;
	const result = align(source)                                          ;

	expect(result.output                                           ).toBe   (source  ) ;
	expect(result.details                                          ).toEqual([]      ) ;
	expect(result.pairs.map(pair => [pair.startLine, pair.endLine])).toEqual([[1, 2]]) ;
});

test("Unicode identifiers and surrounding delimiters do not abort healthy source inspection", () => {
	const source = "caf\u00e9 = 1\n\n(a) = make()\nb = (make())\n\nfirst=items[0]\nlonger=items[1]\nthird=items[2]\n" ;
	const result = align(source)                                                                                      ;

	expect(result.details                                                             ).toHaveLength(1                                                       ) ;
	expect(result.assignmentCoverage                                                  ).toEqual     ({ statements: 6, grouped: 3, single: 1, unsupported: 2 }) ;
	expect(result.unsupported?.every(row => !row.reason.includes("another statement"))).toBe        (true                                                    ) ;
});

test("public Check exposes exact unapproved axes and structural recovery without authorizing writes", async () => {
	const root   = mkdtempSync(join(tmpdir(), "boxbox-python-layout-public-"))        ;
	const source = INFER + "save(path, teacher=d['action'], clear=clear, fog=hazy)\n" ;
	const preset = join(import.meta.dir, "../product/rules/presets/recommended")      ;
	try {
		writeFileSync(join(root, "sample.py"), source);
		const { report, exitCode } = await checkReport({ file: "sample.py", language: "python", dryRun: false, authoring: false, brief: false, sourceOnly: true, expectAxes: ["expression-value"] }, root);
		const file = report.results[0]!;

		expect(exitCode                                                                                                                        ).toBe   (1                                                       ) ;
		expect(report.formatReadiness.approvalEligible                                                                                         ).toBe   (false                                                   ) ;
		expect(report.formatReadiness.approvalFacts.some(fact => fact.key.endsWith("name>equal>expression-value") && fact.status === "unknown")).toBe   (true                                                    ) ;
		expect(file.assignmentCoverage                                                                                                         ).toEqual({ statements: 4, grouped: 4, single: 0, unsupported: 0 }) ;
		expect(buildReport({ result: file, text: source }).alarms.some(alarm => alarm.id === "A6" && alarm.hint.includes("Refactor"))          ).toBe   (true                                                    ) ;

		for (const dryRun of [true, false]) {
			await expect(runFormatPipeline({ root, file: "sample.py", language: "python", registry: loadApprovalRegistry([{ root: preset, layer: "preset" }]), resolveDocument: documentResolver({ preset }), alignmentOnly: true, dryRun })).rejects.toThrow("approval denied");
			expect(readFileSync(join(root, "sample.py"), "utf8")).toBe(source);
		}
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
