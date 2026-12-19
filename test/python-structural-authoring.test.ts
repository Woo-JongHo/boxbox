import      { expect, test                                                 } from "bun:test"                                                ;
import      { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"                                                 ;
import      { tmpdir                                                       } from "node:os"                                                 ;
import      { join                                                         } from "node:path"                                               ;
import      { alignSource                                                  } from "@/engine/inspection/tables/table-engine.ts"              ;
import      { PYTHON_ALIGNER                                               } from "@/engine/inspection/languages/python/core/03_profile.ts" ;
import      { inspectPythonFile                                            } from "@/engine/inspection/languages/python/inspect.ts"         ;

function structures(source: string) {
	const result = alignSource(source, PYTHON_ALIGNER, { minRows: 3, apply: false });
	expect(result.output).toBe(source);
	return result.suggestions ?? [];
}

test.each([
	["if ready: print(1)\n", "one-line-suite"],
	["class C: pass\n", "one-line-suite"],
	["match value:\n    case {'kind': name} if ready: run(name)\n", "one-line-suite"],
	["with lock.open('x') as f: f.write('owned')\n", "one-line-suite"],
	["try:\n    run()\nexcept ValueError: pass\n", "one-line-suite"],
	["try: run()\nexcept ValueError:\n    recover()\n", "one-line-suite"],
	["try:\n    run()\nfinally: cleanup()\n", "one-line-suite"],
	["if ready:\n    run()\nelse: fallback()\n", "one-line-suite"],
	["for item in items:\n    run(item)\nelse: fallback()\n", "one-line-suite"],
	["stats={'stage':'done','training':0,'submission':False}\n", "compact-dictionary"],
	["stats={'stage':'done',**defaults,'training':0}\n", "compact-dictionary"],
	["frames=torch.as_tensor(rgb,dtype=torch.float32).permute(0,1,4,2,3).div_(127.5).sub_(1.0)\n", "long-call-chain"],
	["def f():\n    return h.cpu().numpy(),torch.tanh(model.head[-1](h)).cpu().numpy(),torch.tanh(candidate.head[-1](h)).cpu().numpy()\n", "long-return-tuple"],
	["num=torch.as_tensor(raw[:,:,:policy.nd],dtype=torch.float32)*policy.nmask*policy.nfm[None]*mk[...,None]\n", "long-expression"],
	["assert script_hash==execution['script_sha256'] and sha(protocol_path)==execution['protocol_sha256']\n", "long-condition"],
])("diagnoses %s without executing or rewriting it", (source, kind) => {
	expect(structures(source).some(group => group.semanticKind === kind && group.state === "SUGGEST" && group.edits === 0)).toBe(true);
});

test("long positional calls have their own argument region and compact repeated fields are visible", () => {
	const source = `result=save(${"input_".repeat(15)}data, existing_value, fallback_value)\n`       ;
	const hints  = structures(source).filter(group => group.semanticKind === "long-positional-call") ;

	expect(hints).toHaveLength(1);
	expect(hints[0]).toMatchObject({ startLine: 1, endLine: 1, rows: 3 });
	const mapping = structures("record={\n 'a':1,'b':2,'c':3,\n 'd':4\n}\n");

	expect(mapping.find(group => group.semanticKind === "compact-dictionary")).toMatchObject({ startLine: 2, rows: 3 });
});

test("paragraph hints use immediate suite roles and retain attached guards", () => {
	const source = "def main():\n    value=load()\n    assert value is not None\n    count=0\n    count=count+1\n    send(value)\n    log(count)\n    return count\n" ;
	const hints  = structures(source).filter(group => group.semanticKind === "statement-paragraph")                                                                   ;

	expect(hints.map(group => group.startLine)).toEqual([4, 5, 6, 8]);
	expect(hints.some(group => group.startLine === 3)).toBe(false);
});

test("header findings do not claim unchanged compound bodies", () => {
	const source    = "def main():\n    value=load()\n    check(value)\n    for item in value:\n        run(item)\n        finish(item)\n    count=0\n    count+=1\n    return count\n" ;
	const paragraph = structures(source).find(group => group.semanticKind === "statement-paragraph" && group.startLine === 4)                                                           ;

	expect(paragraph).toMatchObject({ startLine: 4, endLine: 4 });
	const suite = structures("if ready: run()\nelse:\n    fallback()\n").find(group => group.semanticKind === "one-line-suite");

	expect(suite).toMatchObject({ startLine: 1, endLine: 1 });
});

test.each([
	"record={'a':1,'b':2}\n",
	"record={\n 'a':1,\n 'b':2,\n 'c':3\n}\n",
	"text=\"if ready: run(); stats={'a':1,'b':2,'c':3}\"\n",
	"# if ready: run(); {'a':1,'b':2,'c':3}\n",
	"def f():\n    return a,b,c\n",
	"result=source.read().trim().ready()\n",
	"if ready:\n    run()\n",
	"class C:\n    pass\n",
	"match value:\n    case {'kind': name} if ready:\n        run(name)\n",
	"try:\n    run()\nexcept ValueError:\n    recover()\nelse:\n    finish()\nfinally:\n    cleanup()\n",
	"if ready:\n    run()\nelif other:\n    fallback()\nelse:\n    finish()\n",
	"def f():\n    if ready: return value\n",
	"x = 1\ny = 2\nz = 3\n",
])("keeps short or already vertical source free of structural hints: %s", source => {
	expect(structures(source)).toEqual([]);
});

test("source inspection never executes the diagnostic script and preserves its bytes", () => {
	const root     = mkdtempSync(join(tmpdir(), "boxbox-structural-source-"))                                                                                                                                                       ;
	const sentinel = join(root, "executed.txt")                                                                                                                                                                                     ;
	const source   = `from pathlib import Path\nPath(${JSON.stringify(sentinel)}).write_text('executed')\ndef main():\n    if ready: run()\n    stats={'stage':'done','training':0,'submission':False}\n    return stats\nmain()\n` ;
	try {
		writeFileSync(join(root, "sample.py"), source);
		const inspected = inspectPythonFile(root, "sample.py");

		expect(inspected.groups.some(group => group.semanticKind === "one-line-suite")    ).toBe(true  ) ;
		expect(inspected.groups.some(group => group.semanticKind === "compact-dictionary")).toBe(true  ) ;
		expect(readFileSync(join(root, "sample.py"), "utf8")                              ).toBe(source) ;
		expect(existsSync(sentinel)                                                       ).toBe(false ) ;
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
