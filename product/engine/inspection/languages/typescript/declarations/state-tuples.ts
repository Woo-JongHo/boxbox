import      {
              isArrayBindingPattern      ,
              isBlock                    ,
              isCallExpression           ,
              isIdentifier               ,
              isPropertyAccessExpression ,
              isSourceFile               ,
              isVariableStatement        ,
                                           } from "typescript/unstable/ast"                                         ;
import type { Node, SourceFile             } from "typescript/unstable/ast"                                         ;
import      {
              ownLineOf                  ,
              spacesOnly                 ,
              tokenAfter
                                           } from "@/engine/inspection/languages/typescript/core/11_grid-tokens.ts" ;
import type { RowBoundary, RowKind         } from "@/engine/inspection/languages/typescript/core/13_grid-kinds.ts"  ;

function stateCall(source: SourceFile, node: Node) {
	if (!isCallExpression(node) || node.questionDotToken) return false;
	const callee = node.expression;
	if (isIdentifier(callee)) return callee.getText(source) === "useState";
	return isPropertyAccessExpression(callee) && !callee.questionDotToken
		&& isIdentifier(callee.expression) && callee.expression.getText(source) === "React"
		&& callee.name.getText(source) === "useState";
}

/** Share the two binding cells only. The initializer is opaque from its first token onward. */
function stateTuple(source: SourceFile, node: Node): RowBoundary[] | undefined {
	if (!isVariableStatement(node) || node.declarationList.declarations.length !== 1) return;
	const declaration = node.declarationList.declarations[0]! ;
	const pattern     = declaration.name                      ;
	const call        = declaration.initializer               ;
	if (declaration.type || !isArrayBindingPattern(pattern) || pattern.elements.length !== 2                              ) return;
	if (!call || !stateCall(source, call) || !ownLineOf(source, node, /^[ \t]*$/u)                                        ) return;
	if (!pattern.elements.every(item => item.name && isIdentifier(item.name) && !item.dotDotDotToken && !item.initializer)) return;

	const start     = node.getStart(source)                            ;
	const line      = source.getLineAndCharacterOfPosition(start).line ;
	const lineStart = source.getPositionOfLineAndCharacter(line, 0)    ;
	if (/\/[*/]/u.test(source.text.slice(lineStart, node.getEnd()))) return;
	const open = pattern.getStart(source);
	if (!/^const[ \t]*$/u.test(source.text.slice(start, open))) return;
	const first  = pattern.elements[0]!                      ;
	const second = pattern.elements[1]!                      ;
	const comma  = tokenAfter(source, first.getEnd(), ",")   ;
	const close  = tokenAfter(source, second.getEnd(), "]")  ;
	const equals = tokenAfter(source, pattern.getEnd(), "=") ;
	if (comma === undefined || close !== pattern.getEnd() - 1 || equals === undefined) return;
	if (!spacesOnly(source, open + 1, first.getStart(source))                        ) return;
	if (!spacesOnly(source, comma + 1, second.getStart(source))                      ) return;
	if (!spacesOnly(source, equals + 1, call.getStart(source))                       ) return;
	return [
		{ axis : "tuple-open"    , from : start + "const".length , at : open                                   },
		{ axis : "binding-start" , from : open + 1               , at : first.getStart(source) , insert : true },
		{ axis : "comma"         , from : first.getEnd()         , at : comma                                  },
		{ axis : "tuple-setter"  , from : comma + 1              , at : second.getStart(source)                },
		{ axis : "tuple-close"   , from : second.getEnd()        , at : close                  , insert : true },
		{ axis : "equals"        , from : pattern.getEnd()       , at : equals                                 },
		{ axis : "tuple-call"    , from : equals + 1             , at : call.getStart(source)                  },
	];
}

export const stateTupleCheck: RowKind = {
	name       : "state-tuple-declarations"                                                ,
	gap        : "blank"                                                                   ,
	containers : node => isSourceFile(node) || isBlock(node) ? node.statements : undefined ,
	detect     : stateTuple                                                                ,
	minRows    : () => 2                                                                   ,
};
