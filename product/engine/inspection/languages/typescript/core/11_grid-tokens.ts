/**
 * Decides in which AST roles a token (., ,, :, {}, (), ;) counts as a "boundary".
 * Positions come from AST node boundaries + skipTrivia instead of text indexOf, so identical characters
 * inside strings, comments or ternaries never collide. This judgment does not replace grouping —
 * 02_group-regions.ts already separates roles by grouping sibling rows of the same SyntaxKind.
 */
import      {
              isArrayLiteralExpression       ,
              isBlock                        ,
              isCallExpression               ,
              isConditionalExpression        ,
              isExpressionStatement          ,
              isObjectLiteralExpression      ,
              isParameterDeclaration         ,
              isPropertyAssignment           ,
              isPropertyDeclaration          ,
              isPropertySignatureDeclaration ,
              isVariableStatement            ,
              SyntaxKind                     ,
                                               } from "typescript/unstable/ast"                                        ;
import type { Node, SourceFile                 } from "typescript/unstable/ast"                                        ;
import      { createScanner, skipTrivia        } from "typescript/unstable/ast/scanner"                                ;

import type { DetectedRow, RowBoundary         } from "@/engine/inspection/languages/typescript/core/13_grid-kinds.ts" ;

/** Returns the token position only if only whitespace lies between from and the token; undefined with comments or ASI. */
export function tokenAfter(source: SourceFile, from: number, token: string): number | undefined {
	const at = skipTrivia(source.text, from);
	return source.text[at] === token && /^[ \t]*$/u.test(source.text.slice(from, at)) ? at : undefined;
}

export function spacesOnly(source: SourceFile, from: number, to: number): boolean {
	return /^[ \t]*$/u.test(source.text.slice(from, to));
}

/** Checks that the row owns its line; false when other code shares the line, as in a one-line execution block. */
export function ownLineOf(source: SourceFile, node: Node, rest: RegExp): boolean {
	const start = node.getStart(source)                            ;
	const line  = source.getLineAndCharacterOfPosition(start).line ;
	if (line !== source.getLineAndCharacterOfPosition(node.getEnd() - 1).line) return false;
	if (skipTrivia(source.text, source.getPositionOfLineAndCharacter(line, 0)) !== start) return false;
	const lineEnd = source.text.indexOf("\n", node.getEnd());
	return rest.test(source.text.slice(node.getEnd(), lineEnd < 0 ? source.text.length : lineEnd).replace(/\r$/u, ""));
}

export const LINE_REST  = /^[ \t]*(?:\/\/.*)?$/u         ;

export function physicalLine(source: SourceFile, position: number): number {
	return source.getLineAndCharacterOfPosition(position).line;
}

export function onePhysicalLine(source: SourceFile, node: Node): boolean {
	return physicalLine(source, node.getStart(source)) === physicalLine(source, node.getEnd() - 1);
}

export function syntaxKindName(node: Node): string {
	return SyntaxKind[node.kind] ?? `Kind${String(node.kind)}`;
}

/** Returns a trailing `//` note on the same line after the terminator as the comment axis boundary. */
export function trailingComment(source: SourceFile, after: number): RowBoundary | undefined {
	const lineEnd = source.text.indexOf("\n", after)                                     ;
	const rest    = source.text.slice(after, lineEnd < 0 ? source.text.length : lineEnd) ;
	const match   = /^[ \t]+(\/\/.*)$/u.exec(rest)                                       ;
	if (!match) return undefined;
	const at = after + match.index! + match[0].indexOf("//");
	return { axis: "comment", from: at, at, insert: true };
}

/**
 * True when the row's lines hold a comment outside the opaque cell that the row does not report as its comment axis,
 * so its lookup key would hide it. Only the text around the cell is scanned: the cell may hold regular expressions and
 * templates, which a bare scan misreads as comments.
 */
export function hasUnreportedComment(source: SourceFile, row: DetectedRow, cell: Node): boolean {
	const start    = source.getPositionOfLineAndCharacter(source.getLineAndCharacterOfPosition(row.node.getStart(source)).line, 0) ;
	const lineEnd  = source.text.indexOf("\n", row.node.getEnd())                                                                  ;
	const end      = lineEnd < 0 ? source.text.length : lineEnd                                                                    ;
	const reported = new Set(row.boundaries.filter(boundary => boundary.axis === "comment").map(boundary => boundary.at))          ;
	for (const [from, to] of [[start, cell.getStart(source)], [cell.getEnd(), end]] as const) {
		const scanner = createScanner(false, undefined, source.text.slice(from, to));
		for (let token = scanner.scan(); token !== SyntaxKind.EndOfFile; token = scanner.scan()) {
			const comment = token === SyntaxKind.SingleLineCommentTrivia || token === SyntaxKind.MultiLineCommentTrivia;
			if (comment && !reported.has(from + scanner.getTokenStart())) return true;
		}
	}
	return false;
}

export type BoundaryRole =
	| "type-annotation-colon"
	| "object-literal-colon"
	| "ternary-colon"
	| "call-arg-comma"
	| "array-comma"
	| "object-comma"
	| "statement-semicolon"
	| "block-brace"
	| "object-literal-brace"
	| "array-bracket"
	| "call-paren";

export interface Boundary {
	readonly role  : BoundaryRole ;
	readonly start : number       ;
	readonly end   : number       ;
}

function tokenAt(role: BoundaryRole, start: number, length = 1): Boundary {
	return { role, start, end: start + length };
}

function charTokenAt(role: BoundaryRole, source: SourceFile, position: number, char: string): Boundary | undefined {
	return source.text[position] === char ? tokenAt(role, position) : undefined;
}

/** Returns the ternary `:` and the property/parameter/object-literal `:` as different roles. Only same-role tokens share a table. */
export function colonOf(node: Node, source: SourceFile): Boundary | undefined {
	if (isConditionalExpression(node)                                      ) {
		return tokenAt("ternary-colon", node.colonToken.getStart(source), node.colonToken.getEnd() - node.colonToken.getStart(source));
	}
	if (isParameterDeclaration(node)                                       ) {
		const gapStart = (node.questionToken ?? node.name).getEnd();
		return charTokenAt("type-annotation-colon", source, skipTrivia(source.text, gapStart), ":");
	}
	if (isPropertySignatureDeclaration(node) || isPropertyDeclaration(node)) {
		const gapStart = (node.postfixToken ?? node.name).getEnd();
		return charTokenAt("type-annotation-colon", source, skipTrivia(source.text, gapStart), ":");
	}
	if (isPropertyAssignment(node)                                         ) {
		const gapStart = (node.postfixToken ?? node.name).getEnd();
		return charTokenAt("object-literal-colon", source, skipTrivia(source.text, gapStart), ":");
	}
	return undefined;
}

/** Terminating `;`. Statements without a semicolon (ASI) return undefined and are excluded from alignment. */
export function semicolonOf(node: Node, source: SourceFile): Boundary | undefined {
	if (isExpressionStatement(node)) {
		return charTokenAt("statement-semicolon", source, skipTrivia(source.text, node.expression.getEnd()), ";");
	}
	if (isVariableStatement(node)) {
		return charTokenAt("statement-semicolon", source, skipTrivia(source.text, node.declarationList.getEnd()), ";");
	}
	return undefined;
}

/** The `,` between call arguments, array elements or object properties. The role differs per container kind. */
export function commasOf(node: Node, source: SourceFile): readonly Boundary[] {
	const [role, items] = isCallExpression(node) ? (["call-arg-comma", node.arguments] as const)
		: isArrayLiteralExpression(node) ? (["array-comma", node.elements] as const)
		: isObjectLiteralExpression(node) ? (["object-comma", node.properties] as const)
		: (["array-comma", []] as const);
	const boundaries: Boundary[] = [];
	for (let index = 0; index < items.length - 1; index += 1) {
		const boundary = charTokenAt(role, source, skipTrivia(source.text, items[index].getEnd()), ",");
		if (boundary) boundaries.push(boundary);
	}
	return boundaries;
}

/** Opening/closing boundary pair enclosing one cell. For block/object literal/array literal, the node's own start and end are the tokens. */
export function bracketsOf(node: Node, source: SourceFile): { readonly open: Boundary; readonly close: Boundary } | undefined {
	if (isBlock(node)                  ) return pairAt("block-brace", source, node);
	if (isObjectLiteralExpression(node)) return pairAt("object-literal-brace", source, node);
	if (isArrayLiteralExpression(node) ) return pairAt("array-bracket", source, node);
	if (isCallExpression(node)) {
		const open  = charTokenAt(
			"call-paren"                                     ,
			source                                           ,
			skipTrivia(source.text, node.expression.getEnd()),
			"("
		);
		const close = charTokenAt("call-paren", source, node.getEnd() - 1, ")");
		return open && close ? { open, close } : undefined;
	}
	return undefined;
}

function pairAt(role: BoundaryRole, source: SourceFile, node: Node): { readonly open: Boundary; readonly close: Boundary } {
	return { open: tokenAt(role, node.getStart(source)), close: tokenAt(role, node.getEnd() - 1) };
}

/**
 * Collects only the names of boundary axes actually present. A summary for group reports, not the grouping basis.
 * `:` and `;` are boundaries of the row itself, while `,` belongs to the container holding the rows — array elements
 * and call arguments have no comma in the row itself, only in the enclosing node, so the two are treated separately.
 */
export function boundaryAxesOf(container: Node, row: Node, source: SourceFile): readonly BoundaryRole[] {
	const axes: BoundaryRole[] = []                   ;
	const colon                = colonOf(row, source) ;
	if (colon) axes.push(colon.role);
	const semicolon = semicolonOf(row, source);
	if (semicolon) axes.push(semicolon.role);
	const commas = commasOf(container, source);
	if (commas.length > 0) axes.push(commas[0].role);
	return axes;
}
