import      { isEnumDeclaration, isEnumMember } from "typescript/unstable/ast"                                         ;
import type { Node, SourceFile                } from "typescript/unstable/ast"                                         ;
import      {
              ownLineOf                     ,
              tokenAfter                    ,
              trailingComment
                                              } from "@/engine/inspection/languages/typescript/core/11_grid-tokens.ts" ;
import      { COMMA_REST                      } from "@/engine/inspection/languages/typescript/core/13_grid-kinds.ts"  ;
import type { RowBoundary, RowKind            } from "@/engine/inspection/languages/typescript/core/13_grid-kinds.ts"  ;

function detectEnumMember(source: SourceFile, node: Node): readonly RowBoundary[] | undefined {
	if (!isEnumMember(node)) return undefined;
	if (!ownLineOf(source, node, COMMA_REST)) return undefined;
	const nameEnd                   = node.name.getEnd()                                              ;
	const boundaries: RowBoundary[] = []                                                              ;
	const equals                    = node.initializer ? tokenAfter(source, nameEnd, "=") : undefined ;
	if (equals) boundaries.push({ axis: "equals", from: nameEnd, at: equals });
	const valueEnd = node.initializer ? node.initializer.getEnd() : nameEnd ;
	const comma    = tokenAfter(source, valueEnd, ",")                      ;
	if (!comma) return undefined;
	boundaries.push({ axis: "comma", from: valueEnd, at: comma });
	const comment = trailingComment(source, comma + 1);
	if (comment) boundaries.push(comment);
	return boundaries;
}

export const enumMemberCheck: RowKind = {
	name       : "enum-member"                                              ,
	gap        : "comma"                                                    ,
	containers : node => isEnumDeclaration(node) ? node.members : undefined ,
	detect     : detectEnumMember                                           ,
};
