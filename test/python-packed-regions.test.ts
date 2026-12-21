import      { expect, test      } from "bun:test"                                                ;
import      {
              existsSync    ,
              mkdtempSync   ,
              readFileSync  ,
              rmSync        ,
              writeFileSync
                                } from "node:fs"                                                 ;
import      { tmpdir            } from "node:os"                                                 ;
import      { join              } from "node:path"                                               ;
import      { alignSource       } from "@/engine/inspection/tables/table-engine.ts"              ;
import      { PYTHON_ALIGNER    } from "@/engine/inspection/languages/python/core/03_profile.ts" ;
import      { inspectPythonFile } from "@/engine/inspection/languages/python/inspect.ts"         ;
import      { checkReport       } from "@/engine/workflow/check.ts"                              ;

function structures(source: string) {
	const result = alignSource(source, PYTHON_ALIGNER, { minRows: 3, apply: false });

	expect(result.output).toBe(source);

	return result.suggestions ?? [];
}

test.each([
	["capture(\n alpha=1,beta=2,\n gamma=3\n)\n", "compact-keyword-call", [2]],
	["capture(\n \u03b1='\u00e9',beta=2,\n gamma=3\n)\n", "compact-keyword-call", [2]],
	["rows.append(dict(\n step=k,time=k*.5,state=state.tolist(),\n action=action.tolist(),score=float(score)\n))\n", "compact-keyword-call", [2, 3]],
	["protocol=dict(\n id='probe',stage='capture',\n count=4,training=0\n)\n", "compact-keyword-call", [2, 3]],
	["capture(\n alpha=1,*values,\n beta=2\n)\n", "compact-keyword-call", [2]],
	["capture(\n **defaults,alpha=1,\n beta=2\n)\n", "compact-keyword-call", [2]],
	["capture(\n alpha=(\n  first+second),beta=2,\n gamma=3\n)\n", "compact-keyword-call", [3]],
	["record={\n 'script':script_hash,'contract':contract_hash,\n 'result':result_hash,'checkpoint':checkpoint_hash\n}\n", "compact-dictionary", [2, 3]],
	["record={\n **defaults,'alpha':1,\n 'beta':2\n}\n", "compact-dictionary", [2]],
	["record={\n 'alpha':(\n  first+second),'beta':2,\n 'gamma':3\n}\n", "compact-dictionary", [3]],
	["captures=[\n 'vessel','commands',\n 'teacher','rgb',\n 'termination'\n]\n", "compact-list", [2, 3]],
	["points=[\n (first+\n  second),third,\n fourth\n]\n", "compact-list", [3]],
	["def f():\n                relative=[float(c*delta[0]+s*delta[1]),float(-s*delta[0]+c*delta[1])]\n", "long-list", [2]],
	["def f():\n    a=read()\n    b=read()\n    send(a)\n    c=read()\n    d=read()\n    send(c)\n", "statement-paragraph", [4, 5, 7]],
])("reports direct packed owners and bounded role transitions: %s", (source, kind, lines) => {
	for (const ending of ["\n", "\r\n"]) {
		const input = (source as string).replaceAll("\n", ending)                    ;
		const hints = structures(input).filter(group => group.semanticKind === kind) ;

		expect(hints.map(group => group.startLine)).toEqual(lines);
		expect(hints.every(group => group.state === "SUGGEST" && group.edits === 0 && group.startLine === group.endLine)).toBe(true);
	}
});

test.each([
	"capture(\n alpha=1,\n beta=2,\n gamma=3\n)\n",
	"capture(\n alpha=1, # beta=2,gamma=3\n beta=2,\n gamma=3\n)\n",
	"capture(\n alpha=inner(a=1,b=2),\n beta=other(a=3,b=4),\n gamma=3\n)\n",
	"record={\n 'one':{'a':1,'b':2},\n 'two':{'c':3,'d':4}\n}\n",
	"record={\n 'one':1,\n 'two':2,\n 'three':3\n}\n",
	"pair={'one':1,'two':2}\n",
	"text='capture(alpha=1,beta=2,gamma=3)'\n",
	"# record={'one':1,'two':2,'three':3}\n",
	"position=[vessel.x,vessel.y]\n",
	"points=[\n first,second\n]\n",
	"rows=[\n [a,b],\n [c,d],\n [e,f]\n]\n",
	"values=[first,second,third] # " + "comment ".repeat(20) + "\n",
	"label=" + JSON.stringify("a".repeat(100)) + ";values=[first,second,third]\n",
	"capture(" + JSON.stringify("a".repeat(100)) + ",[f(),g()])\n",
	"def f():\n    a=1\n    b=2\n    c=3\n    d=4\n    send(a)\n    send(b)\n",
	"def f():\n    if ready: return value\n",
])("keeps short, vertical and separate owners outside new hints: %s", source => {
	const kinds = ["compact-keyword-call", "compact-dictionary", "compact-list", "long-list", "statement-paragraph"];

	expect(structures(source).filter(group => kinds.includes(group.semanticKind!))).toEqual([]);
});

test("nested fields never contribute to their parent's packed row count", () => {
	const source = "record={\n 'inner':{'a':1,'b':2,'c':3},\n 'other':2,\n 'last':3\n}\n"          ;
	const hints  = structures(source).filter(group => group.semanticKind === "compact-dictionary") ;

	expect(hints).toHaveLength(1);
	expect(hints[0]).toMatchObject({ startLine: 2, endLine: 2, rows: 3 });
});

test("packed list rows count their direct elements without flattening nested vectors", () => {
	const hints = structures("rows=[\n [a,b],[c,d],\n [e,f]\n]\n").filter(group => group.semanticKind === "compact-list");

	expect(hints).toHaveLength(1);
	expect(hints[0]).toMatchObject({ startLine: 2, endLine: 2, rows: 2 });
});

test("packed source checks stay read-only, source-only and explicit about unsupported assignments", async () => {
	const root     = mkdtempSync(join(tmpdir(), "boxbox-packed-regions-"))                                                                               ;
	const sentinel = join(root, "executed.txt")                                                                                                          ;
	const source   = `from pathlib import Path\nPath(${JSON.stringify(sentinel)}).write_text('executed')\nrecord=dict(\n alpha=1,beta=2,\n gamma=3\n)\n` ;

	try {
		writeFileSync(join(root, "sample.py"), source);

		const result  = inspectPythonFile(root, "sample.py")                                                                                                            ;
		const request = { file: "sample.py", language: "python" as const, dryRun: false, authoring: false, brief: false, sourceOnly: true, expectAxes: [] as string[] } ;
		const ordinary = await checkReport(
			request,
			root
		);
		const guarded = await checkReport(
			{ ...request, authoring: true },
			root
		);

		expect(result.groups.find(group => group.semanticKind === "compact-keyword-call")).toMatchObject  ({ startLine: 4, endLine: 4 }) ;
		expect(ordinary.exitCode                                                         ).toBe           (0                           ) ;
		expect(guarded.exitCode                                                          ).toBe           (1                           ) ;
		expect(guarded.report.authoringReadiness?.status                                 ).toBe           ("review-required"           ) ;
		expect(guarded.report.authoringReadiness?.unresolved.unsupported                 ).toBeGreaterThan(0                           ) ;
		expect(readFileSync(join(root, "sample.py"), "utf8")                             ).toBe           (source                      ) ;
		expect(existsSync(sentinel)                                                      ).toBe           (false                       ) ;
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
