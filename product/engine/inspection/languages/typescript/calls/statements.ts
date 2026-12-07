import      {
              isBlock                    ,
              isCallExpression           ,
              isExpressionStatement      ,
              isPropertyAccessExpression ,
              isSourceFile               ,
                                           } from "typescript/unstable/ast"                                         ;
import type { Node, SourceFile             } from "typescript/unstable/ast"                                         ;
import      {
              LINE_REST                  ,
              ownLineOf                  ,
              tokenAfter                 ,
              trailingComment            ,
                                           } from "@/engine/inspection/languages/typescript/core/11_grid-tokens.ts" ;
import      {
              callLayer                  ,
              itemLayer                  ,
              kindLayerCall              ,
              listAxisPrefix             ,
              rowListCells               ,
              subjectCall                ,
              unwrapExpression           ,
                                           } from "@/engine/inspection/languages/typescript/core/13_grid-kinds.ts"  ;
import type { RowBoundary, RowKind         } from "@/engine/inspection/languages/typescript/core/13_grid-kinds.ts"  ;

function detectCallStatement(source: SourceFile, node: Node): readonly RowBoundary[] | undefined {
	if (!isExpressionStatement(node))                                              return undefined;
	if (!ownLineOf(source, node, LINE_REST))                                       return undefined;
	const expression = unwrapExpression(node.expression);
	if (!isCallExpression(expression))                                             return undefined;
	const matcher = expression.expression;
	if (!isPropertyAccessExpression(matcher) || expression.arguments.length !== 1) return undefined;
	let subject: Node = matcher.expression;
	while (isPropertyAccessExpression(subject)) subject = subject.expression;
	if (!isCallExpression(subject) || subject.arguments.length !== 1)              return undefined;
	const subjectClose = subject.getEnd() - 1;
	if (source.text[subjectClose] !== ")")                                         return undefined;
	const matcherDot = tokenAfter(source, matcher.expression.getEnd(), ".");
	if (matcherDot === undefined)                                                  return undefined;
	const matcherOpen = tokenAfter(source, matcher.getEnd(), "(");
	if (matcherOpen === undefined)                                                 return undefined;
	const matcherClose = expression.getEnd() - 1;
	if (source.text[matcherClose] !== ")")                                         return undefined;
	const semicolon = tokenAfter(source, expression.getEnd(), ";");
	if (semicolon === undefined)                                                   return undefined;
	const boundaries: RowBoundary[] = [
		{ axis : "subject-close-paren" , from : subject.arguments[0]!.getEnd() , at : subjectClose , insert : true },
		{ axis : "matcher-dot"         , from : matcherDot                     , at : matcherDot   , insert : true },
		{ axis : "matcher-open-paren"  , from : matcherOpen                    , at : matcherOpen  , insert : true },
		{ axis : "matcher-close-paren" , from : matcherClose                   , at : matcherClose , insert : true },
		{ axis : "semicolon"           , from : expression.getEnd()            , at : semicolon                    },
	];
	const inner = subjectCall(node);
	if (inner) boundaries.push(...callLayer(source, inner) ?? []);
	for (const [tag, cell] of rowListCells(source, "call-statements", node)) boundaries.push(...itemLayer(source, cell, listAxisPrefix(tag), tag));
	const comment = trailingComment(source, semicolon + 1);
	if (comment) boundaries.push(comment);
	return boundaries;
}

export const callStatementCheck: RowKind = {
	name       : "call-statements"                                                           ,
	gap        : "blank"                                                                     ,
	containers : node => (isSourceFile(node) || isBlock(node)) ? node.statements : undefined ,
	detect     : detectCallStatement                                                         ,
	layerCall  : node => kindLayerCall("call-statements", node)                              ,
};
