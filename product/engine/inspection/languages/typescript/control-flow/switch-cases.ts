import      {
              isAwaitExpression  ,
              isCallExpression   ,
              isCaseClause       ,
              isReturnStatement  ,
              isSwitchStatement  ,
                                   } from "typescript/unstable/ast"                                         ;
import type { Node, SourceFile     } from "typescript/unstable/ast"                                         ;
import      {
              LINE_REST          ,
              ownLineOf          ,
              tokenAfter
                                   } from "@/engine/inspection/languages/typescript/core/11_grid-tokens.ts" ;
import type { RowBoundary, RowKind } from "@/engine/inspection/languages/typescript/core/13_grid-kinds.ts"  ;

/** Finds the outermost call expression in a statement (strips await and targets the first CallExpression). */
function firstCallOf(node: Node): Node | undefined {
	let found: Node | undefined;
	const visit = (current: Node): void => {
		if (found) return;
		const unwrapped = isAwaitExpression(current) ? current.expression : current;
		if (isCallExpression(unwrapped)) { found = unwrapped; return; }
		unwrapped.forEachChild(child => visit(child));
	};
	visit(node);
	return found;
}

function detectCaseClause(source: SourceFile, node: Node): readonly RowBoundary[] | undefined {
	if (!isCaseClause(node))                 return undefined;
	if (!ownLineOf(source, node, LINE_REST)) return undefined;
	const colon = tokenAfter(source, node.expression.getEnd(), ":");
	if (!colon)                              return undefined;
	// The label `:` is an insert axis, preserving the compact `case "a":` convention.
	const boundaries: RowBoundary[] = [{ axis: "case-colon", from: node.expression.getEnd(), at: colon, insert: true }] ;
	const statements                = node.statements                                                                   ;
	if (statements.length > 0) {
		const call = firstCallOf(statements[0]!);
		if (call) {
			const paren = tokenAfter(source, (call as unknown as { expression: Node }).expression.getEnd(), "(");
			if (paren !== undefined) boundaries.push({ axis: "call-paren", from: paren, at: paren, insert: true });
		}
		const last = statements.at(-1)!;
		if (isReturnStatement(last) && last.expression === undefined) {
			boundaries.push({ axis: "return-tail", from: last.getStart(source), at: last.getStart(source), insert: true });
		}
	}
	return boundaries;
}

export const caseClauseCheck: RowKind = {
	name       : "case-clause"                                                        ,
	gap        : "blank"                                                              ,
	containers : node => isSwitchStatement(node) ? node.caseBlock.clauses : undefined ,
	detect     : detectCaseClause                                                     ,
};
