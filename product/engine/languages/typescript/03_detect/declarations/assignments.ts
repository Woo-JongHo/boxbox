import      {
              isBlock               ,
              isExpressionStatement ,
              isSourceFile
                                      } from "typescript/unstable/ast"                              ;
import type { Node, SourceFile        } from "typescript/unstable/ast"                              ;
import      {
              LINE_REST             ,
              ownLineOf             ,
              syntaxKindName        ,
              tokenAfter            ,
              trailingComment       ,
                                      } from "@/engine/languages/typescript/03_detect/grid-tokens.ts" ;
import      { unwrapExpression        } from "@/engine/languages/typescript/03_detect/grid-kinds.ts"  ;
import type { RowBoundary, RowKind    } from "@/engine/languages/typescript/03_detect/grid-kinds.ts"  ;

function detectAssignments(source: SourceFile, node: Node): readonly RowBoundary[] | undefined {
	if (!isExpressionStatement(node))                                                                    return undefined;
	if (!ownLineOf(source, node, LINE_REST))                                                             return undefined;
	const expression = unwrapExpression(node.expression);
	if (syntaxKindName(expression) !== "BinaryExpression")                                               return undefined;
	const binary = expression as unknown as { operatorToken: Node; left: Node; right: Node };
	if (source.text.slice(binary.operatorToken.getStart(source), binary.operatorToken.getEnd()) !== "=") return undefined;
	const boundaries: RowBoundary[] = [];
	const equals                    = tokenAfter(source, binary.left.getEnd(), "=");
	if (equals === undefined)                                                                            return undefined;
	boundaries.push({ axis: "equals", from: binary.left.getEnd(), at: equals });
	const semicolon = tokenAfter(source, binary.right.getEnd(), ";");
	if (!semicolon)                                                                                      return undefined;
	boundaries.push({ axis: "semicolon", from: binary.right.getEnd(), at: semicolon });
	const comment = trailingComment(source, semicolon + 1);
	if (comment) boundaries.push(comment);
	return boundaries;
}

export const assignmentCheck: RowKind = {
	name       : "assignments"                                                               ,
	gap        : "blank"                                                                     ,
	containers : node => (isSourceFile(node) || isBlock(node)) ? node.statements : undefined ,
	detect     : detectAssignments                                                           ,
};
