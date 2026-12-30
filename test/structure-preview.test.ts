import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import      { join                    } from "node:path"                                                      ;
import      { tmpdir                  } from "node:os"                                                        ;
import      { previewStructure        } from "@/engine/inspection/planning/structure-preview.ts"              ;
import      { compareTypeScriptLayout } from "@/engine/languages/typescript/core/17_layout-preservation.ts" ;

let root: string;
const previous = process.env.XDG_CONFIG_HOME;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "structure-"));
	process.env.XDG_CONFIG_HOME = root;
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
	if (previous === undefined) delete process.env.XDG_CONFIG_HOME;
	else process.env.XDG_CONFIG_HOME = previous;
});

async function inspect(text: string) {
	const file = join(root, "input.ts");
	writeFileSync(file, text);
	const files  = readdirSync(root)                        ;
	const result = await previewStructure(root, "input.ts") ;
	expect(readFileSync(file, "utf8")).toBe(text);
	expect(readdirSync(root)).toEqual(files);
	return result.suggestions;
}

test("previews disjoint blocks and preserves tokens, syntax, indentation and CRLF", async () => {
	const text = [
		"function f(ok: boolean) {",
		"  if (ok) { call(); return; }",
		"  run(() => { first(); second(); });",
		"}",
	].join("\r\n");
	const edits = await inspect(text);
	expect(edits.map(edit => edit.rule)).toEqual(["if-block", "arrow-block"]);
	expect(edits[0]!.after).toBe("{\r\n    call();\r\n    return;\r\n  }");
	let after = text;
	for (const edit of edits.reverse()) {
		expect(text.slice(edit.start, edit.end)).toBe(edit.before);
		after = after.slice(0, edit.start) + edit.after + after.slice(edit.end);
	}
	const result = await compareTypeScriptLayout(root, "input.ts", text, after);
	expect(result.status).toBe("preserved");
	expect(await inspect(after)).toEqual([]);
});

test("avoids comment rows, aligned rows, else branches and competing edits", async () => {
	const text = [
		"if (ok) { first(); /* keep */ second(); }",
		"if (ok) { first(); second(); } // keep",
		"if (ok) { first(); second(); } else { other(); }",
		"if (ok) { first();    second(); }",
		"if (ok) { run(() => { first(); second(); }); third(); }",
		"const f = () => { only(); };",
	].join("\n");
	expect(await inspect(text)).toEqual([]);
});

test("project preferences suppress individual rules without enabling writes", async () => {
	mkdirSync(join(root, ".boxbox"));
	const policy = { schema: 1, semantics: 1, rules: { "if-block": "off" } };
	writeFileSync(join(root, ".boxbox/preferences.json"), JSON.stringify(policy));
	const edits = await inspect("if (ok) { first(); second(); }\nrun(() => { a(); b(); });");
	expect(edits.map(edit => edit.rule)).toEqual(["arrow-block"]);
});

test("invalid source cannot produce a preview", async () => {
	await expect(inspect("if (x) { a(); b(); }\nconst = ;")).rejects.toThrow();
});

test("does not invent indentation in sparse or mixed files", async () => {
	const block = "if (ok) { a(); b(); }";
	expect(await inspect(block + "\nconst obj = {\n  k: 1,\n};")).toEqual([]) ;
	expect(await inspect(block + "\n  other();\n   more();")    ).toEqual([]) ;
	expect(await inspect(block + "\n        other();")          ).toEqual([]) ;
	expect(await inspect(block + "\n  other();\n\tmore();")     ).toEqual([]) ;
});

test("aligned imports do not change block indentation", async () => {
	const edits = await inspect('import {\n              run,\n} from "lib";\nfunction f() {\n\tif (ok) { run(); return; }\n}');
	expect(edits[0]!.after).toBe("{\n\t\trun();\n\t\treturn;\n\t}");
});

test("paired guards and callback registrations keep their common structure", async () => {
	const guards = "for (;;) {\n  if (!x) { record(); continue; }\n  if (done) continue;\n}" ;
	const open   = 'bus.on("open", () => { clear(timer); start(); });'                       ;
	const close  = 'bus.on("close", () => { clear(timer); stop(); });'                       ;
	const text   = [guards, open, close].join("\n")                                          ;
	expect(await inspect(text)                                                            ).toEqual     ([]) ;
	expect(await inspect(text.replace("if (done) continue;", "if (done) break;"))         ).toHaveLength(1 ) ;
	expect(await inspect([open, "", close].join("\n"))                                    ).toHaveLength(2 ) ;
	expect(await inspect([open, close.replace("clear(timer)", "clear(other)")].join("\n"))).toHaveLength(2 ) ;

	mkdirSync(join(root, ".boxbox"));
	writeFileSync(join(root, ".boxbox/preferences.json"), JSON.stringify({ schema: 1, semantics: 1, rules: {} }));
	expect(await inspect(text)).toHaveLength(3);
});

test("a nested branch breaks the apparent symmetry", async () => {
	const guards = "for (;;) {\n  if (!x) { if (pending) record(); continue; }\n  if (done) continue;\n}" ;
	const open   = 'bus.on("open", () => { clear(timer); start(); });'                                    ;
	const close  = 'bus.on("close", () => { clear(timer); if (bad) fail(); else stop(); });'              ;
	const edits  = await inspect([guards, open, close].join("\n"))                                        ;
	expect(edits.map(edit => edit.line)).toEqual([2, 5, 6]);
});

test("review signals have no edits and can be disabled individually", async () => {
	const file = join(root, "input.ts")                                       ;
	const text = "const x = data.row.id + data.row.id + data.row.id; run(x);" ;
	writeFileSync(file, text);
	const first = await previewStructure(root, file);
	expect(first.suggestions).toEqual([]);
	expect(first.reviews?.map(item => item.rule).sort()).toEqual(["declaration-boundary", "repeated-reference"]);
	mkdirSync(join(root, ".boxbox"));
	const policy = { schema: 1, semantics: 2, rules: { "repeated-reference": "off" } };
	writeFileSync(join(root, ".boxbox/preferences.json"), JSON.stringify(policy));
	const second = await previewStructure(root, file);
	expect(second.reviews?.map(item => item.rule)).toEqual(["declaration-boundary"]);
	expect(readFileSync(file, "utf8")).toBe(text);
});
