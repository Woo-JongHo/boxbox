import      { isCallExpression     } from "typescript/unstable/ast"                                         ;
import type { Node, SourceFile     } from "typescript/unstable/ast"                                         ;
import      {
              onePhysicalLine    ,
              physicalLine       ,
              tokenAfter
                                   } from "@/engine/inspection/languages/typescript/core/11_grid-tokens.ts" ;
import type { RowBoundary, RowKind } from "@/engine/inspection/languages/typescript/core/13_grid-kinds.ts"  ;

function verticalCallArguments(source: SourceFile, node: Node): readonly Node[] | undefined {
	if (!isCallExpression(node) || node.arguments.length < 3)                return undefined;
	const calleeLine = physicalLine      (source, node.expression.getEnd()                           ) ;
	const lines      = node.arguments.map(argument => physicalLine(source, argument.getStart(source))) ;
	if (lines[0] === calleeLine || new Set(lines).size !== lines.length)     return undefined;
	if (node.arguments.some(argument => !onePhysicalLine(source, argument))) return undefined;
	const closeLine = physicalLine(source, node.getEnd() - 1);
	if (closeLine <= lines.at(-1)!)                                          return undefined;
	return [...node.arguments];
}

function detectVerticalCallArgument(source: SourceFile, node: Node): readonly RowBoundary[] | undefined {
	if (!onePhysicalLine(source, node)) return undefined;
	const parent = (node as unknown as { readonly parent?: Node }).parent;
	if (parent === undefined || verticalCallArguments(source, parent)?.includes(node) !== true) return undefined;
	const comma = tokenAfter(source, node.getEnd(), ",");
	return comma === undefined ? [] : [{ axis: "vertical-call-comma", from: node.getEnd(), at: comma, insert: true }];
}

// Compare kinds, not names: SyntaxKind's reverse lookup returns aliases such as FirstLiteralToken.

export const verticalCallArgumentCheck: RowKind = {
	name       : "vertical-call-arguments"                                                                      ,
	gap        : "comma"                                                                                        ,
	containers : node => isCallExpression(node) ? verticalCallArguments(node.getSourceFile(), node) : undefined ,
	detect     : detectVerticalCallArgument                                                                     ,
};
