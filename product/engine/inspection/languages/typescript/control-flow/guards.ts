import      {
              isBlock            ,
              isIfStatement      ,
              isSourceFile
                                   } from "typescript/unstable/ast"                                         ;
import type { Node, SourceFile     } from "typescript/unstable/ast"                                         ;
import      {
              LINE_REST          ,
              ownLineOf          ,
              syntaxKindName     ,
              tokenAfter         ,
              trailingComment    ,
                                   } from "@/engine/inspection/languages/typescript/core/11_grid-tokens.ts" ;
import type { RowBoundary, RowKind } from "@/engine/inspection/languages/typescript/core/13_grid-kinds.ts"  ;

/**
 * A guard row: a one-line `if (…) { …; continue; }` whose block ends in `continue`, with no `else`. Aligned cells
 * are the condition's closing `)` (hugging the widest condition), the first statement's `;` (hugging the widest
 * first statement) and the `continue` column; the statements in between stay as written.
 */
export function detectGuard(source: SourceFile, node: Node): readonly RowBoundary[] | undefined {
	if (
		   !isIfStatement(node)
		||  node.elseStatement !== undefined
		|| !ownLineOf(source, node, LINE_REST)
	) return undefined;
	const closeParen = tokenAfter(source, node.expression.getEnd(), ")");
	if (closeParen === undefined)                  return undefined;
	const thenStatement = node.thenStatement                                    ;
	if (syntaxKindName(thenStatement) !== "Block") return undefined             ;
	const statements = (thenStatement as unknown as { readonly statements: readonly Node[] }).statements;
	if (statements.length < 2)                     return undefined;
	// A statement node includes its `;`, so the padding anchor is the first statement's expression.
	const first          = statements[0]!                                       ;
	if (syntaxKindName(first) !== "ExpressionStatement") return undefined       ;
	const firstExpression = (first as unknown as { readonly expression: Node }).expression ;
	const firstSemicolon  = tokenAfter(source, firstExpression.getEnd(), ";")              ;
	if (firstSemicolon === undefined)                    return undefined                          ;
	const last = statements.at(-1)!                                             ;
	if (syntaxKindName(last) !== "ContinueStatement")    return undefined          ;
	const boundaries: RowBoundary[] = [
		{ axis : "guard-close-paren" , from : node.expression.getEnd() , at : closeParen            , insert : true },
		{ axis : "guard-semi1"       , from : firstExpression.getEnd() , at : firstSemicolon        , insert : true },
		{ axis : "guard-continue"    , from : last.getStart(source)    , at : last.getStart(source) , insert : true },
	];
	const comment = trailingComment(source, node.getEnd());
	if (comment) boundaries.push(comment);
	return boundaries;
}

export const guardStatementCheck: RowKind = {
	name       : "guard-statements"                                                          ,
	gap        : "blank"                                                                     ,
	containers : node => (isSourceFile(node) || isBlock(node)) ? node.statements : undefined ,
	detect     : detectGuard                                                                 ,
};
