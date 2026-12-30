import {
	SyntaxKind,
	isBinaryExpression,
	isBlock,
	isElementAccessExpression,
	isExpressionStatement,
	isFunctionLikeDeclaration,
	isIdentifier,
	isIfStatement,
	isNumericLiteral,
	isParenthesizedExpression,
	isPrefixUnaryExpression,
	isPropertyAccessExpression,
	isReturnStatement,
	isSourceFile,
	isVariableDeclaration,
	isVariableStatement,
} from "typescript/unstable/ast";
import type { Node, SourceFile } from "typescript/unstable/ast";

interface Review {
	readonly rule   : "compound-condition" | "repeated-reference" | "declaration-boundary" ;
	readonly line   : number                                                               ;
	readonly reason : string                                                               ;
}

function compoundCondition(condition: Node): boolean {
	let and          = 0     ;
	let or           = 0     ;
	let negatedGroup = false ;

	function visit(node: Node): void {
		if (isParenthesizedExpression(node)) return visit(node.expression);
		if (isPrefixUnaryExpression(node) && node.operator === SyntaxKind.ExclamationToken) {
			const before = and + or;
			visit(node.operand);
			if (and + or - before >= 2) negatedGroup = true;
			return;
		}
		if (!isBinaryExpression(node)) return;
		if (node.operatorToken.kind === SyntaxKind.AmpersandAmpersandToken) and++;
		else if (node.operatorToken.kind === SyntaxKind.BarBarToken) or++;
		else return;

		visit(node.left);
		visit(node.right);
	}
	visit(condition);
	return and + or >= 3 && (negatedGroup || (and > 0 && or > 0));
}

function repeatedReference(source: SourceFile, expression: Node): Node | undefined {
	const counts = new Map<string, { first: Node; count: number }>();
	let found: Node | undefined;

	function visit(node: Node): void {
		if (found || isFunctionLikeDeclaration(node)) return;
		if ((isPropertyAccessExpression(node) || (isElementAccessExpression(node) && isNumericLiteral(node.argumentExpression)))
			&& !node.questionDotToken && isPropertyAccessExpression(node.expression)
			&& !node.expression.questionDotToken && isIdentifier(node.expression.expression)) {
			const key   = source.text.slice(node.getStart(source), node.getEnd()) ;
			const entry = counts.get(key) ?? { first: node, count: 0 }            ;
			entry.count++;
			counts.set(key, entry);
			if (entry.count === 3) found = entry.first;
		}
		node.forEachChild(visit);
	}
	visit(expression);
	return found;
}

export function reviewStructure(source: SourceFile): Review[] {
	const reviews: Review[] = []                                                                        ;
	const lineAt            = (offset: number) => source.getLineAndCharacterOfPosition(offset).line + 1 ;

	function visit(node: Node): void {
		if (isBlock(node) || isSourceFile(node)) {
			for (let index = 1; index < node.statements.length; index++) {
				const previous = node.statements[index - 1]! ;
				const current  = node.statements[index    ]! ;
				if (!isVariableStatement(previous) || !(isExpressionStatement(current) || isReturnStatement(current))) continue;
				const line = lineAt(current.getStart(source));
				if (line === lineAt(previous.getEnd())) {
					reviews.push({ rule: "declaration-boundary", line, reason: "A declaration and the following action share a line. Review the boundary without moving either statement." });
				}
			}
		}
		if (isIfStatement(node) && compoundCondition(node.expression)) {
			reviews.push({ rule: "compound-condition", line: lineAt(node.getStart(source)), reason: "Review the logical groups and preserve short-circuit evaluation." });
		}
		const expression = isReturnStatement(node) ? node.expression : isVariableDeclaration(node) ? node.initializer : undefined;
		if (expression) {
			const repeated = repeatedReference(source, expression);
			if (repeated) reviews.push({ rule: "repeated-reference", line: lineAt(repeated.getStart(source)), reason: "The same property path occurs at least three times. Check getters and evaluation order before extracting it." });
		}
		node.forEachChild(visit);
	}
	visit(source);
	return reviews.sort((a, b) => a.line - b.line);
}
