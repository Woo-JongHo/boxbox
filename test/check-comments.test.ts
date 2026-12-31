import      { afterEach, expect, test } from "bun:test"                               ;
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import      { tmpdir                  } from "node:os"                                ;
import      { join, resolve           } from "node:path"                              ;

import      { checkComments           } from "../development/tools/check-comments.ts" ;

const tool            = resolve(import.meta.dir, "../development/tools/check-comments.ts");
const roots: string[] = [];
const header          = "/** @file Exercise documentation boundaries. */\n\n";

function fixture(text: string) {
	const root = mkdtempSync(join(tmpdir(), "boxbox-comments-"));
	roots.push(root);
	mkdirSync(join(root, "src"));
	writeFileSync(join(root, "src/example.ts"), text);
	return root;
}

afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

test("real attached documentation covers public and private peers while nested helpers stay local", async () => {
	const source = header + [
		"/** Incoming names from the parser. */",
		"export interface Item {",
		"  /** Missing names inherit the parent label. */",
		"  name?: string;",
		"}",
		"/** Extract the label before dispatch. */",
		"function label() { function nested() {} return 'x'; }",
		"/** Default for anonymous items. */",
		"export const anonymous = label();",
	].join("\n");
	const root = fixture(source.replaceAll("\n", "\r\n"));
	expect(await checkComments(root, ["src", "src/example.ts"])).toEqual({ files: 1, declarations: 4, findings: [] });
});

test("missing, detached, tag-only and placeholder summaries identify the exact symbol and line", async () => {
	const root = fixture([
		"const fake = '/** @file This is a string. */';",
		"// A line comment is not hover documentation.",
		"export function first() {}",
		"/** @internal */",
		"type Item = number;",
		"/** TBD */",
		"interface Options {",
		"  name?: string;",
		"}",
		"/** Describes something else. */",
		"",
		"const local = () => 1;",
		"export const other = 2; // trailing note",
	].join("\n"));
	const report = await checkComments(root, ["src"]);
	expect(report.findings.map(item => [item.line, item.symbol])).toEqual([
		[1, "src/example.ts"], [1, "fake"], [3, "first"], [5, "Item"], [7, "Options"], [8, "Options.name"], [12, "local"], [13, "other"],
	]);
});

test("a file description cannot double as a declaration summary and the CLI leaves input untouched", () => {
	const source = header + "export function uncovered() {}\n";
	const root   = fixture(source);
	const run    = Bun.spawnSync([process.execPath, tool, "--json", "src"], { cwd: root });
	expect(run.exitCode).toBe(1);
	expect(JSON.parse(run.stdout.toString()).findings).toEqual([
		{ file: "src/example.ts", line: 3, symbol: "uncovered", rule: "declaration-summary" },
	]);
	expect(readFileSync(join(root, "src/example.ts"), "utf8")).toBe(source);
});

test("an empty scope or invalid source cannot pass as documented", () => {
	const root = fixture(header + "export const = ;");
	mkdirSync(join(root, "empty"));
	for (const [scope, diagnostic] of [["empty", "No TypeScript files"], ["src", "src/example.ts"]]) {
		const run = Bun.spawnSync([process.execPath, tool, scope], { cwd: root });
		expect(run.exitCode).toBe(2);
		expect(run.stderr.toString()).toContain(diagnostic);
	}
});

test("top-level documentation follows declarations regardless of export style or expression wrappers", async () => {
	const root = fixture(header + [
		"const published = 1;",
		"export { published as alias };",
		"const privateValue = 2;",
		"const wrapped = (() => 1) as () => number;",
		"const valid = (function () {}) satisfies () => void;",
		"class Config {}",
		"enum Level { Debug }",
		"export default () => true;",
	].join("\n"));
	const report = await checkComments(root, ["src"]);
	expect(report.findings.map(item => item.symbol)).toEqual(["published", "privateValue", "wrapped", "valid", "Config", "Level", "default"]);
});
