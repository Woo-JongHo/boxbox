/** @file Plan minimum-width Java columns while preserving the source on parser refusal. */

import      { summarize                        } from "@/engine/contracts/file-result.ts"           ;
import type { FileResult, ResultGroup          } from "@/engine/contracts/file-result.ts"           ;
import      { JAVA_SHAPES, type Row   } from "@/engine/languages/java/types.ts"             ;
import      { JAVA_TOOL, diagnostic, parseJava } from "@/engine/languages/java/02_parse/source.ts"  ;
import      { tables                           } from "@/engine/languages/java/03_detect/tables.ts" ;

/** Updates only the candidate lines and reports separator positions in the original source. */
function align(rows: readonly Row[], lines: string[]): ResultGroup {
	const first   = rows[0]!;
	const shape   = JAVA_SHAPES[first.context];
	const minimum = shape.axis === "open-paren" ? 0 : 1;
	const width   = rows.reduce((max, row) => Math.max(max, row.left.length), 0);
	let edits     = 0;

	for (const row of rows) {
		const aligned = row.left + " ".repeat(width + minimum - row.left.length) + row.right;
		if (lines[row.line - 1] !== aligned) {
			lines[row.line - 1] = aligned;
			edits++;
		}
	}

	return {
		kind       : shape.kind                                         ,
		context    : first.context                                      ,
		axes       : [shape.axis]                                       ,
		startLine  : first.line                                         ,
		endLine    : rows.at(-1)!.line                                  ,
		rows       : rows.length                                        ,
		state      : edits ? "FIXABLE" : "PASS"                         ,
		edits      : edits                                              ,
		separators : rows.map(({ line, column }) => ({ line, column })) ,
	};
}

/** Pairs findings with a proposed full-file result. A parse failure returns the original source and a refusal. */
export function analyzeJava(source: string, file = "input.java"): { result: FileResult; output: string } {
	let root: ReturnType<typeof parseJava>;
	try { root = parseJava(source); }
	catch (error) {
		const groups: ResultGroup[] = [{
			kind: "java-declaration", axes: ["equals"], state: "REFUSE", edits: 0,
			startLine: 1, endLine: 1, rows: 0, reason: diagnostic(error), separators: [],
		}];
		return {
			output: source,
			result: { file, language: "java", mode: "check", groups, summary: summarize(groups), parse: { status: "skipped", tool: JAVA_TOOL } },
		};
	}

	const lines = source.split("\n");
	const { runs, unsupported } = tables(root, lines);
	const groups = runs.map(rows => align(rows, lines));
	return {
		output: lines.join("\n"),
		result: { file, language: "java", mode: "check", groups, unsupported, summary: summarize(groups), parse: { status: "not-run", tool: JAVA_TOOL } },
	};
}
