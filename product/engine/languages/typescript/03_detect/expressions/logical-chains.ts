import      {
              SyntaxKind                      ,
              isBinaryExpression              ,
              isCallExpression                ,
              isIdentifier                    ,
              isPrefixUnaryExpression         ,
              isPropertyAccessExpression      ,
              isIfStatement
                                                } from "typescript/unstable/ast"                              ;
import type { Node, SourceFile                  } from "typescript/unstable/ast"                                ;
import      {
              onePhysicalLine                 ,
              physicalLine                    ,
              tokenAfter                      ,
              syntaxKindName
                                                } from "@/engine/languages/typescript/03_detect/grid-tokens.ts" ;
import      {
              OUTLIER_GAP                     ,
              COMPARISON_OPERATORS            ,
              displayColumn                   ,
              nestedExpressionBoundaries
                                                } from "@/engine/languages/typescript/03_detect/grid-kinds.ts"  ;
import type { DetectedRow, RowBoundary, RowKind } from "@/engine/languages/typescript/03_detect/grid-kinds.ts"  ;

function binaryOperator(source: SourceFile, node: Node): string | undefined {
	if (!isBinaryExpression(node)) return undefined;
	const token = node.operatorToken;
	return source.text.slice(token.getStart(source), token.getEnd());
}

function hasMixedLogical(source: SourceFile, node: Node, operator: string): boolean {
	let mixed = false;
	const visit = (current: Node): void => {
		const currentOperator = binaryOperator(source, current);
		if ((currentOperator === "&&" || currentOperator === "||") && currentOperator !== operator) mixed = true;
		current.forEachChild(child => { visit(child); return undefined; });
	};
	visit(node);
	return mixed;
}

/** Split only the matching binary operator. Parentheses and other expressions own their contents. */
function flattenLogicalOperands(source: SourceFile, node: Node, operator: string): readonly Node[] {
	const operands: Node[] = [];
	const visit = (current: Node): void => {
		if (isBinaryExpression(current) && binaryOperator(source, current) === operator) {
			visit(current.left);
			visit(current.right);
		} else {
			operands.push(current);
		}
	};
	visit(node);
	return operands;
}

/** The ordered alternatives that enter a single if body, independent of their physical layout. */
export function ifDisjunctionOperands(source: SourceFile, node: Node): readonly Node[] | undefined {
	if (binaryOperator(source, node) !== "||") return undefined;
	const parent = node.parent;
	if (!isIfStatement(parent) || parent.expression !== node) return undefined;

	return flattenLogicalOperands(source, node, "||");
}

function logicalOperands(node: Node): readonly Node[] | undefined {
	const source   = node.getSourceFile()             ;
	const operator = binaryOperator    (source, node) ;
	if (operator !== "&&" && operator !== "||") return undefined;
	const parent = node.parent;
	if (binaryOperator(source, parent) === operator || onePhysicalLine(source, node)) return undefined;

	// A multiline conjunction inside an if alternative cannot supply a partial table of its own.
	if (operator === "&&" && binaryOperator(source, parent) === "||") {
		let outer = parent;
		while (binaryOperator(source, outer.parent) === "||") outer = outer.parent;
		if (isIfStatement(outer.parent) && outer.parent.expression === outer) return undefined;
	}

	let operands = ifDisjunctionOperands(source, node);
	if (operands === undefined) {
		if (hasMixedLogical(source, node, operator)) return undefined;
		operands = flattenLogicalOperands(source, node, operator);
		if (operands.some(operand => operand.kind === SyntaxKind.ParenthesizedExpression)) return undefined;
	}
	if (operands.length < 3 || operands.some(operand => !onePhysicalLine(source, operand))) return undefined;
	const lines = operands.map(operand => physicalLine(source, operand.getStart(source)));
	if (new Set(lines).size !== operands.length)                                            return undefined;

	for (const [index, operand] of operands.entries()) {
		const line         = lines[index]!;
		const lineStart    = source.getPositionOfLineAndCharacter(line, 0);
		const prefix       = source.text.slice(lineStart, operand.getStart(source));
		const continuation = operator === "||" ? /^[ \t]*\|\|[ \t]+$/u : /^[ \t]*&&[ \t]+$/u;
		if (index === 0 ? !/[ \t]$/u.test(prefix) : !continuation.test(prefix)) return undefined;
	}
	return operands;
}

function whitespaceStart(text: string, position: number): number {
	let start = position;
	while (start > 0 && (text[start - 1] === " " || text[start - 1] === "\t")) start -= 1;
	return start;
}

function afterLeadingTabs(text: string, lineStart: number): number {
	let end = lineStart;
	while (text[end] === "\t") end += 1;
	return end;
}

/** One already-leading logical operand row, including virtual first-row operator/not slots. */
function detectLogicalRow(source: SourceFile, node: Node): readonly RowBoundary[] | undefined {
	if (!onePhysicalLine(source, node))         return undefined;
	let parent = node.parent;
	let siblings: readonly Node[] | undefined;
	while (parent !== undefined) {
		const operands = logicalOperands(parent);
		if (operands?.includes(node)) { siblings = operands; break; }
		if (binaryOperator(source, parent) !== "&&" && binaryOperator(source, parent) !== "||") break;
		parent = parent.parent;
	}
	if (siblings === undefined)                 return undefined;
	const start     = node.getStart(source);
	const line      = physicalLine(source, start);
	const lineStart = source.getPositionOfLineAndCharacter(line, 0);
	const prefix    = source.text.slice(lineStart, start);
	const leading   = /^[ \t]*(\|\||&&)[ \t]+$/u.exec(prefix);
	const firstGap  = whitespaceStart(source.text, start);
	const indentEnd = afterLeadingTabs(source.text, lineStart);
	if (leading === null && firstGap === start) return undefined;

	let operand = node;
	let bang: number | undefined;
	if (syntaxKindName(node) === "PrefixUnaryExpression") {
		const unary = node as unknown as { readonly operator: number; readonly operand: Node };
		if (SyntaxKind[unary.operator] !== "ExclamationToken" || syntaxKindName(unary.operand) === "PrefixUnaryExpression") return undefined;
		bang = node.getStart(source);
		operand = unary.operand;
	}
	const operatorStart             = leading === null ? undefined : lineStart + prefix.indexOf(leading[1]!);
	const prefixStart               = operatorStart === undefined ? Math.max(firstGap, indentEnd) : operatorStart + 2;
	const operandStart              = operand.getStart(source);
	const notStart                  = bang ?? operandStart;
	const boundaries: RowBoundary[] = [];
	if (operatorStart !== undefined) boundaries.push({ axis: "logical-operator", from: indentEnd, at: operatorStart, insert: true, alignAt: true });
	else boundaries.push({ axis: "logical-operator", from: prefixStart, at: notStart, insert: true, alignAt: true, alignColumn: Math.max(0, displayColumn(source, operandStart) - 4), measureOnly: true });
	boundaries.push(
		{ axis: "logical-not", from: prefixStart, at: notStart, insert: true, alignAt: true, alignColumn: bang === undefined ? displayColumn(source, operandStart) - 1 : undefined, minimumGap: 1 },
		{ axis: "logical-operand", from: bang === undefined ? operandStart : bang + 1, at: operandStart, insert: true, alignAt: true },
	);
	const nested = nestedExpressionBoundaries(source, operand, 1);
	if (nested.length > 0) {
		const guard = isIfStatement(parent.parent) && binaryOperator(source, parent) === "||";
		if (!guard || siblings.some(sibling => sibling !== node && COMPARISON_OPERATORS.has(binaryOperator(source, sibling) ?? ""))) {
			boundaries.push(...nested.map(boundary => ({ ...boundary, layer: undefined })));
		}
	}
	return boundaries;
}

/** A negated predicate over one field can share its parentheses with like predicates. */
function predicateColumns(source: SourceFile, node: Node): RowBoundary[] | undefined {
	if (!isPrefixUnaryExpression(node) || node.operator !== SyntaxKind.ExclamationToken)                 return;
	const call = node.operand;
	if (!isCallExpression(call) || !isIdentifier(call.expression) || call.arguments.length !== 1)        return;
	const field = call.arguments[0]!;
	if (!isPropertyAccessExpression(field) || !isIdentifier(field.expression) || field.questionDotToken) return;
	const end   = call.expression.getEnd()                            ;
	const open  = tokenAfter            (source, end, "("           ) ;
	const close = tokenAfter            (source, field.getEnd(), ")") ;
	if (open === undefined || close !== call.getEnd() - 1)                                               return;
	if (field.getStart(source) !== open + 1 || /\/[*/]/u.test(node.getText(source)))                     return;
	return [
		{ axis: "call-open-paren", from: end, at: open, insert: true },
		{ axis: "call-close-paren", from: field.getEnd(), at: close, insert: true },
	];
}

/** Logical chains form one complete table, with the same operator across all rows. */
function logicalRuns(source: SourceFile, siblings: readonly Node[]): readonly (readonly DetectedRow[])[] {
	const rows: DetectedRow[] = [];
	for (const node of siblings) {
		const boundaries = detectLogicalRow(source, node);
		if (boundaries === undefined) return [];
		rows.push({ node, boundaries });
	}
	// Compare operand widths without existing alignment padding or leading operators.
	const widths = rows.flatMap(({ node, boundaries }) => {
		const operator = boundaries.find(boundary => boundary.axis === "comparison-operator1-1");
		return operator ? [displayColumn(source, operator.from) - displayColumn(source, node.getStart(source))] : [];
	});
	if (widths.length > 1 && Math.max(...widths) - Math.min(...widths) >= OUTLIER_GAP) {
		return [rows.map(row => ({
			node: row.node,
			boundaries: row.boundaries.map(boundary => boundary.axis.startsWith("comparison-")
				? { ...boundary, compact: true, minimumGap: 1 }
				: boundary),
		}))];
	}

	const predicates = rows.map(row => predicateColumns(source, row.node));
	if (predicates.some(columns => columns === undefined)) return [rows];
	return [rows.map((row, index) => ({ ...row, boundaries: [...row.boundaries, ...predicates[index]!] }))];
}

export const logicalChainCheck: RowKind = {
	name       : "logical-chains"              ,
	gap        : "blank"                       ,
	containers : node => logicalOperands(node) ,
	detect     : detectLogicalRow              ,
	selectRuns : logicalRuns                   ,
};
