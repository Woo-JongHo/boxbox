import postcss, {
                  type ChildNode        ,
                  type Container        ,
                  type Declaration      ,
                  type Root
                                          } from "postcss"                         ;

import          { summarize               } from "@/engine/results/file-result.ts" ;
import type     { FileResult, ResultGroup } from "@/engine/results/file-result.ts" ;

interface CssRow {
	readonly node        : Declaration ;
	readonly sibling     : number      ;
	readonly line        : number      ;
	readonly indent      : string      ;
	readonly property    : string      ;
	readonly beforeColon : string      ;
	readonly afterColon  : string      ;
	readonly eol         : string      ;
}

interface ParsedCss {
	readonly rows        : readonly CssRow[]                                      ;
	readonly unsupported : readonly { readonly line: number; readonly reason: string }[] ;
}

interface CssRun {
	readonly rows  : readonly CssRow[] ;
	readonly edits : number            ;
}

interface CssAncestor {
	readonly type      : string      ;
	readonly name?     : string      ;
	readonly params?   : string      ;
	readonly selector? : string      ;
	readonly parent?   : CssAncestor ;
}

const ORDINARY_PROPERTY     = /^-?[A-Za-z][A-Za-z0-9-]*$/u ;
const DECLARATION_DELIMITER = /^[ \t]*:[ \t]*$/u           ;
const STANDARD_BLOCK_AT_RULES = new Set([
	"-moz-document", "-webkit-keyframes", "color-profile", "container", "counter-style", "document",
	"font-face", "font-feature-values", "font-palette-values", "keyframes", "layer", "media", "page",
	"property", "scope", "starting-style", "supports",
]);
const STANDARD_STATEMENT_AT_RULES = new Set(["charset", "custom-media", "import", "namespace"])                ;
const PREPROCESSOR_VALUE          = /(?:#\{|@\{|\$\{|`|\$[_A-Za-z-][A-Za-z0-9_-]*|@[_A-Za-z-][A-Za-z0-9_-]*)/u ;
const PREPROCESSOR_SELECTOR       = /(?:#\{|@\{|\$|^\s*[.#][A-Za-z_-][A-Za-z0-9_-]*\s*\()/u                    ;
const UNKNOWN_AT_RULE_REASON      = "unknown or preprocessor CSS at-rule blocks are not alignable"             ;

const errorMessage = (error: unknown): string => error instanceof Error ? error.message : String(error);

function refusalReason(node: Declaration, lines: readonly string[]): string | null {
	const start = node.source?.start, end = node.source?.end;
	if (!start || !end                           ) return "CSS declaration source ranges are unavailable";
	if (start.line !== end.line                  ) return "multiline CSS declarations are not alignable";
	if (node.prop.startsWith("--")               ) return "CSS custom properties are not alignable";
	if (!ORDINARY_PROPERTY.test(node.prop)       ) return "only ordinary static CSS properties and descriptors are alignable";
	if (PREPROCESSOR_VALUE.test(node.value ?? "")) return "CSS preprocessor values are not alignable";
	if (node.parent?.type === "root"             ) return "top-level CSS declarations are not alignable";
	let ancestor = node.parent as CssAncestor | undefined;
	while (ancestor && ancestor.type !== "root") {
		if (ancestor.type === "rule" && PREPROCESSOR_SELECTOR.test(ancestor.selector ?? "")) return "CSS preprocessor selectors are not alignable";
		if (ancestor.type === "atrule") {
			if (!STANDARD_BLOCK_AT_RULES.has((ancestor.name ?? "").toLowerCase())) return UNKNOWN_AT_RULE_REASON;
			if (PREPROCESSOR_VALUE.test(ancestor.params ?? "")) return "CSS preprocessor at-rule parameters are not alignable";
		}
		ancestor = ancestor.parent;
	}

	const text = lines[start.line - 1] ?? "", indent = text.match(/^[ \t]*/u)?.[0] ?? "";
	if (start.column !== indent.length + 1)                   return "only declarations occupying their own physical line are alignable";
	const prefix = text.slice(indent.length, indent.length + node.prop.length);
	if (prefix !== node.prop)                                 return "escaped or dynamically formed CSS properties are not alignable";
	if (!DECLARATION_DELIMITER.test(node.raws.between ?? "")) return "CSS declaration delimiter is not losslessly decomposable";
	return null;
}

function rowOf(node: Declaration, sibling: number, lines: readonly string[]): CssRow | null {
	const start = node.source?.start;
	if (!start) return null;
	const text     = lines[start.line - 1] ?? ""                                               ;
	const eol      = text.endsWith("\r") ? "\r" : ""                                           ;
	const body     = text.slice(0, text.length - eol.length)                                   ;
	const indent   = body.match(/^[ \t]*/u)?.[0] ?? ""                                         ;
	const colon    = indent.length + node.prop.length + (node.raws.between ?? "").indexOf(":") ;
	const property = body.slice(indent.length, indent.length + node.prop.length)               ;
	return {
		node, sibling, line: start.line, indent, property,
		beforeColon : body.slice(indent.length + property.length, colon) ,
		afterColon  : body.slice(colon + 1)                              ,
		eol
	};
}

function containers(root: Root): readonly Container[] {
	const found: Container[] = [root];
	root.walk(node => { if ("nodes" in node) found.push(node as Container); });
	return found;
}

function parseCss(source: string): ParsedCss {
	const root = postcss.parse(source), lines = source.split("\n");
	const rows: CssRow[] = [], unsupported: { line: number; reason: string }[] = [];
	for (const parent of containers(root)) {
		parent.nodes?.forEach((node: ChildNode, sibling: number) => {
			if (node.type === "atrule") {
				const name = node.name.toLowerCase();
				if (!STANDARD_BLOCK_AT_RULES.has(name) && !STANDARD_STATEMENT_AT_RULES.has(name)) unsupported.push({
					line   : node.source?.start?.line ?? 1 ,
					reason : `unknown or preprocessor CSS at-rule @${node.name} is not alignable`
				});
			}
			if (node.type !== "decl") return;
			const reason = refusalReason(node, lines), line = node.source?.start?.line ?? 1;
			if (reason) { if (reason !== UNKNOWN_AT_RULE_REASON) unsupported.push({ line, reason }); return; }
			const row = rowOf(node, sibling, lines);
			if (row) rows.push(row);
		});
	}
	return { rows, unsupported: unsupported.sort((left, right) => left.line - right.line) };
}

function runsOf(rows: readonly CssRow[]): readonly CssRow[][] {
	const runs  : CssRow[][] = [] ;
	let current : CssRow[]   = [] ;
	for (const row of rows) {
		const previous = current.at(-1);
		if (
			   previous
			&& row.node.parent === previous.node.parent
			&& row.sibling     === previous.sibling + 1
			&& row.line        === previous.line + 1
			&& row.indent      === previous.indent
		) current.push(row);
		else { if (current.length >= 3) runs.push(current); current = [row]; }
	}
	if (current.length >= 3) runs.push(current);
	return runs;
}

function alignedLine(row: CssRow, width: number): string {
	return `${row.indent}${row.property}${" ".repeat(width - row.property.length + 1)}:${row.afterColon}${row.eol}`;
}

function skeleton(row: CssRow): string {
	return `${row.indent}${row.property}\u0000:${row.afterColon}${row.eol}`;
}

export function cssDiagnostics(source: string): readonly string[] {
	try { postcss.parse(source); return []; }
	catch (error) { return [errorMessage(error)]; }
}

export function analyzeCss(source: string, file = "input.css"): { result: FileResult; output: string } {
	let parsed: ParsedCss;
	try { parsed = parseCss(source); }
	catch (error) {
		const groups: ResultGroup[] = [{
			kind: "css-declaration", startLine: 1, endLine: 1, rows: 0, axes: ["colon"], state: "REFUSE", edits: 0,
			reason: errorMessage(error), separators: []
		}];
		return {
			output : source,
			result : {
				file, language: "css", mode: "check", groups, summary: summarize(groups),
				parse: { status: "skipped", tool: "postcss@8.5.34" }
			}
		};
	}

	const lines = source.split("\n");
	const runs: CssRun[] = runsOf(parsed.rows).map(rows => {
		const width = Math.max(...rows.map(row => row.property.length)) ;
		let edits   = 0                                                 ;
		for (const row of rows) {
			const after = alignedLine(row, width);
			if (after !== lines[row.line - 1]) { lines[row.line - 1] = after; edits += 1; }
		}
		return { rows, edits };
	});
	const output = lines.join("\n");
	if (!preservesParsedCss(source, output, parsed)) throw new Error("CSS alignment escaped verified horizontal pre-colon gaps");

	const groups: ResultGroup[] = runs.map(run => {
		return {
			kind       : "css-declaration"                        ,
			startLine  : run.rows[0]!.line                        ,
			endLine    : run.rows.at(-1)!.line                    ,
			rows       : run.rows.length                          ,
			axes       : ["colon"]                                ,
			state      : run.edits > 0 ? "FIXABLE" : "PASS"       ,
			edits      : run.edits                                ,
			context    : run.rows[0]!.node.parent?.type ?? "root" ,
			separators : run.rows.map(row => ({ line: row.line, column: row.indent.length + row.property.length + row.beforeColon.length + 1 }))
		};
	});
	return {
		output,
		result: {
			file, language: "css", mode: "check", groups, summary: summarize(groups),
			unsupported: parsed.unsupported,
			parse: { status: "not-run", tool: "postcss@8.5.34" }
		}
	};
}

function qualifyingRows(parsed: ParsedCss): ReadonlyMap<number, CssRow> {
	return new Map(runsOf(parsed.rows).flat().map(row => [row.line, row]));
}

function preservesParsedCss(before: string, after: string, beforeParsed: ParsedCss): boolean {
	try {
		const afterParsed = parseCss(after);
		const beforeLines = before.split("\n"), afterLines = after.split("\n");
		if (beforeLines.length !== afterLines.length) return false;
		const beforeRows = qualifyingRows(beforeParsed), afterRows = qualifyingRows(afterParsed);
		return beforeLines.every((line, index) => {
			const output = afterLines[index]!;
			if (line === output) return true;
			const beforeRow = beforeRows.get(index + 1), afterRow = afterRows.get(index + 1);
			return Boolean(
				   beforeRow
				&& afterRow
				&& /^[ \t]*$/u.test(beforeRow.beforeColon)
				&& /^[ \t]*$/u.test(afterRow.beforeColon)
				&& skeleton(beforeRow) === skeleton(afterRow)
			);
		});
	} catch { return false; }
}

export function preservesCss(before: string, after: string): boolean {
	try { return preservesParsedCss(before, after, parseCss(before)); }
	catch { return false; }
}
