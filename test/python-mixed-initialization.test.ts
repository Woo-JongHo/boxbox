import      { expect, test           } from "bun:test"                                                ;
import      { lookupKeyOf            } from "@/engine/inspection/tables/signature.ts"                 ;
import      { alignSource            } from "@/engine/inspection/tables/table-engine.ts"              ;
import      { changedLines           } from "@/engine/changes/preservation.ts"                        ;
import      {
              documentResolver     ,
              evaluateApproval     ,
              loadApprovalRegistry
                                     } from "@/engine/rules/registry.ts"                              ;
import      { PYTHON_ALIGNER         } from "@/engine/inspection/languages/python/core/03_profile.ts" ;
import      { join                   } from "node:path"                                               ;

const SOURCE = [
	"def info():",
	"    runtime_info = collect_runtime()",
	'    transport_info = {"version": transport.__version__}',
	'    codec_info = {"version": None}',
	'    fallback_info: dict[str, str | None] = {"version": None}',
	"",
].join("\n");

const align = (source: string) => alignSource(source, PYTHON_ALIGNER, { minRows: 3, apply: true });

test("a synthetic mixed initialization shape is one outer table", () => {
	const result = align(SOURCE);

	expect(result.details).toHaveLength(1);
	expect(result.details[0]).toMatchObject({
		startLine : 2                                                          ,
		endLine   : 5                                                          ,
		rows      : 4                                                          ,
		axes      : ["initialization-target", "equal", "initialization-value"] ,
	});
	expect(result.output                                             ).toContain("    runtime_info                         = collect_runtime()"  ) ;
	expect(result.output                                             ).toContain("    fallback_info: dict[str, str | None] = {\"version\": None}") ;
	expect(changedLines(SOURCE, result.output, PYTHON_ALIGNER.syntax)).toEqual  ([]                                                              ) ;
	expect(align(result.output).output                               ).toBe     (result.output                                                   ) ;
});

test("mixed initialization eligibility is AST-bounded and does not broaden homogeneous runs", () => {
	const rejected = [
		"a = make()\nb = other()\nc = third()\n",
		"a: T = make()\nb: T = other()\nc: T = third()\n",
		"a = {\"x\": nested()}\nb = {\"x\": call().value}\nc: T = {\"x\": None}\n",
		"a = make(1)\nb = {\"x\": []}\nc: T = {\"x\": None}\n",
		"a = {}\nb = {\"x\": 1}\nc: T = {\"x\": None}\n",
		"a = make(); b = 1\nc = {\"x\": 1}\nd: T = {\"x\": None}\n",
		"a = {\"x\": 1}; pass\nb = {\"x\": 2}\nc: T = {\"x\": None}\n",
		"a = {\"x\": 1}\nb: factory().Type = {\"x\": 2}\nc = {\"x\": 3}\n",
		"a = {\"x\": 1}\nb: outer[factory().Type] = {\"x\": 2}\nc = {\"x\": 3}\n",
	];
	for (const source of rejected) {
		const groups = align(source).details.filter(table => table.axes.includes("initialization-target"));

		expect(groups, source).toEqual([]);
	}
});

test("surface delimiters and partial statements stay outside metadata without hiding a healthy group", () => {
	const ambiguous = [
		"a = (make())",
		"a: (T) = make()",
		'a = ({"x": 1})',
		"(a) = make()",
		"if ready: a = make()",
		"a = make(); pass",
	].join("\n");
	const result = align                (`${ambiguous}\n\n${SOURCE}`                          ) ;
	const mixed  = result.details.filter(table => table.axes.includes("initialization-target")) ;

	expect(mixed).toHaveLength(1);
	expect(mixed[0]).toMatchObject({ startLine: 9, endLine: 12, rows: 4 });
});

test("an ineligible styled row cannot activate plain rows and splits otherwise healthy mixed runs", () => {
	const reproduction = "annotated: T = go()   \none = make()\ntwo = other()\nthree = third()\n";
	const separated = [
		"left: T = go()",
		"left_one = make()",
		"left_two = other() # preserved comment",
		"broken: T = go()   ",
		"right: T = go()",
		"right_one = make()",
		"right_two = other()",
		"",
	].join("\n");

	expect(align(reproduction).details.filter(table => table.axes.includes("initialization-target"))).toEqual([]);
	expect(align(separated).details.filter(table => table.axes.includes("initialization-target")).map(table => [table.startLine, table.endLine, table.rows])).toEqual([
		[1, 3, 3],
		[5, 7, 3],
	]);
});

test("the mixed initialization identity has no shipped public approval", () => {
	const axes     = align(SOURCE).details[0]!.axes                                ;
	const key      = lookupKeyOf("python", undefined, "table", axes)               ;
	const preset   = join(import.meta.dir, "../product/rules/presets/recommended") ;
	const registry = loadApprovalRegistry([{ root: preset, layer: "preset" }])     ;

	expect(key).toBe("v1|python|-|table|initialization-target>equal>initialization-value");
	expect(evaluateApproval(registry, { key, file: "requests/help.py" }, documentResolver({ preset }))).toMatchObject({ status: "unknown", writable: false });
});
