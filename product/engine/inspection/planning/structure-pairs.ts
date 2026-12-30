import {
	isArrowFunction,
	isBlock,
	isCallExpression,
	isContinueStatement,
	isExpressionStatement,
	isIfStatement,
	isReturnStatement,
} from "typescript/unstable/ast";
import type { Node, SourceFile } from "typescript/unstable/ast";

function callback(source: SourceFile, node: Node) {
	if (!isExpressionStatement(node) || !isCallExpression(node.expression))   return;
	const call   = node.expression                        ;
	const arrows = call.arguments.filter(isArrowFunction) ;
	if (arrows.length !== 1)                                                  return;

	const arrow = arrows[0]! ;
	const body  = arrow.body ;
	if (!isBlock(body) || body.statements.length !== 2)                       return;
	const first = body.statements[0]! ;
	const last  = body.statements[1]! ;
	if (!isExpressionStatement(last) && !isReturnStatement(last))             return;
	if (!isExpressionStatement(first) || !isCallExpression(first.expression)) return;

	return {
		callee : call.expression.getText(source) ,
		index  : call.arguments.indexOf(arrow)   ,
		first  : first.getText(source)           ,
		start  : body.getStart(source)           ,
	};
}

export function pairedBlocks(source: SourceFile): Set<number> {
	const keep = new Set<number>()                                                         ;
	const line = (position: number) => source.getLineAndCharacterOfPosition(position).line ;
	function pair(left: Node, right: Node) {
		if (line(left.getEnd()) + 1 !== line(right.getStart(source))) return;
		if (line(left.getStart(source)) !== line(left.getEnd())     ) return;
		if (line(right.getStart(source)) !== line(right.getEnd())   ) return;

		if (isIfStatement(left) && isIfStatement(right) && !left.elseStatement && !right.elseStatement) {
			const body = left.thenStatement;
			if (!isBlock(body) || body.statements.length !== 2 || !isContinueStatement(right.thenStatement)) return;
			if (!isExpressionStatement(body.statements[0]!)) return;
			const exit = body.statements[1]!;
			if (isContinueStatement(exit) && !exit.label && !right.thenStatement.label) keep.add(body.getStart(source));
			return;
		}

		const a = callback(source, left);
		if (!a) return;
		const b = callback(source, right);
		if (!b || a.callee !== b.callee || a.index !== b.index || a.first !== b.first) return;
		keep.add(a.start);
		keep.add(b.start);
	}
	function visit(node: Node) {
		const statements = isBlock(node) ? node.statements : node === source ? source.statements : undefined;
		if (statements) {
			for (let i = 1; i < statements.length; i++) pair(statements[i - 1]!, statements[i]!);
		}
		node.forEachChild(visit);
	}
	visit(source);
	return keep;
}
