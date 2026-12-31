/** @file Assemble Java alignment groups from token boundaries and syntax-tree ownership. */

import type { CstNode, IToken      } from "java-parser"                                       ;

import type { parseJava            } from "@/engine/languages/java/02_parse/source.ts"        ;
import      { callCandidate        } from "@/engine/languages/java/03_detect/calls.ts"        ;
import      { declarationCandidate } from "@/engine/languages/java/03_detect/declarations.ts" ;
import      { parameterCandidate   } from "@/engine/languages/java/03_detect/parameters.ts"   ;
import      { statementCandidate   } from "@/engine/languages/java/03_detect/statements.ts"   ;
import type { Candidate, Row       } from "@/engine/languages/java/types.ts"                  ;

/** The token stream and syntax tree must come from the same source revision. */
type Parsed = ReturnType<typeof parseJava>;

/** Checks that the candidate owns the line and that only horizontal whitespace separates its two slices. */
function rowOf(candidate: Candidate, token: IToken, text: string, comments: Set<number>): Row | string {
	const { start, end, gapStart, gapEnd, context } = candidate;
	const line   = token.startLine     ;
	const column = token.startColumn   ;
	const offset = gapEnd - column + 1 ;
	if (start < offset || end >= offset + text.length)                                     return "multiline Java row";
	if (comments.has(line))                                                                return "commented Java row";

	const indent = text.slice(0, start - offset) ;
	const tail   = text.slice(end - offset + 1 ) ;
	const suffix = context === "enum" ? /^[ \t]*[,;]?[ \t]*\r?$/u
		: context === "statement" || context === "chain" ? /^[ \t]*;?[ \t]*\r?$/u
		: /^[ \t]*,?[ \t]*\r?$/u;
	if (!/^[ \t]*$/u.test(indent) || !suffix.test(tail))                                   return "Java row must occupy its own line";

	const left  = text.slice(0, gapStart - offset) ;
	const right = text.slice(column - 1          ) ;
	if (!/^[ -~]+$/u.test(left.slice(indent.length)) || left.includes("@"))                return "only plain ASCII Java prefixes are alignable";
	if (gapStart > gapEnd || !/^[ \t]*$/u.test(text.slice(gapStart - offset, column - 1))) return "unverified Java gap";

	return { ...candidate, line, column, indent, left, right };
}

/** Sorts rows in source order and keeps at least three consecutive peers with matching indentation. */
function runsOf(rows: Row[]) {
	const runs: Row[][] = [];
	for (const row of rows.sort((a, b) => a.start - b.start)) {
		const run = runs.at(-1), last = run?.at(-1);
		if (run && last && last.owner === row.owner && last.context === row.context && last.family === row.family
			&& last.indent === row.indent && last.line + 1 === row.line) run.push(row);
		else runs.push([row]);
	}
	return runs.filter(run => run.length >= 3);
}

/** Returns eligible runs and declaration exclusions using line text from the same parse. */
export function tables({ cst, tokens }: Parsed, lines: readonly string[]) {
	const root        : CstNode & { comments?: IToken[] }  = cst;
	const comments                                         = new Set<number>();
	const boundaries                                       = new Map(tokens.map((token, index) => [token.startOffset, index]));
	const unsupported : { line: number; reason: string }[] = [];
	const rows        : Row[]                              = [];
	const ancestors   : CstNode[]                          = [];

	for (const comment of root.comments ?? []) {
		for (let line = comment.startLine; line <= comment.endLine; line++) comments.add(line);
	}

	// java-parser 3.0.1 can parse a nested record as a method returning the restricted type "record".
	function nestedRecord(header: CstNode | undefined) {
		const result = header?.children.result?.[0];
		if (!result || !("location" in result)) return false;

		const index = boundaries.get(result.location.startOffset);
		return index !== undefined && tokens[index]!.image === "record" && tokens[index]!.endOffset === result.location.endOffset;
	}

	function collect(candidate: Candidate) {
		if (candidate.context === "signature") {
			const index = boundaries.get(candidate.gapEnd);
			if (index && tokens[index - 1]!.image === "record") return;
		}
		if (candidate.context === "method" && nestedRecord(ancestors.at(-3))) candidate = { ...candidate, context: "record" };

		const index = boundaries.get(candidate.gapEnd);
		if (!index || tokens[index - 1]!.endOffset + 1 !== candidate.gapStart) return;

		const token = tokens[index]!;
		const line  = token.startLine;
		const row   = rowOf(candidate, token, lines[line - 1]!, comments);
		if (typeof row !== "string") rows.push(row);
		else if (candidate.context === "field" || candidate.context === "local") unsupported.push({ line, reason: row });
	}

	function visit(node: CstNode) {
		for (const children of Object.values(node.children)) for (const child of children) {
			if (!("children" in child)) continue;
			const candidate = child.name === "fieldDeclaration" || child.name === "constantDeclaration" || child.name === "localVariableDeclarationStatement"
				? declarationCandidate(child, ancestors)
				: parameterCandidate(child, ancestors) ?? callCandidate(child, ancestors) ?? statementCandidate(child, ancestors);

			if (typeof candidate === "string") unsupported.push({ line: child.location.startLine, reason: candidate });
			else if (candidate) collect(candidate);

			ancestors.push(child);
			visit(child);
			ancestors.pop();
		}
	}

	ancestors.push(root);
	visit(root);
	return { runs: runsOf(rows), unsupported: unsupported.sort((a, b) => a.line - b.line) };
}
