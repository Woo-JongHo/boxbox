import      {
              isBlock                ,
              isSourceFile           ,
              isTypeAliasDeclaration
                                       } from "typescript/unstable/ast"                                         ;
import type { Node, SourceFile         } from "typescript/unstable/ast"                                         ;
import      {
              LINE_REST              ,
              ownLineOf              ,
              tokenAfter             ,
              trailingComment        ,
                                       } from "@/engine/inspection/languages/typescript/core/11_grid-tokens.ts" ;
import type { RowBoundary, RowKind     } from "@/engine/inspection/languages/typescript/core/13_grid-kinds.ts"  ;

function detectTypeAlias(source: SourceFile, node: Node): readonly RowBoundary[] | undefined {
	if (!isTypeAliasDeclaration(node))       return undefined;
	if (!ownLineOf(source, node, LINE_REST)) return undefined;
	const anchor = node.typeParameters ? (node.typeParameters as unknown as { readonly end: number }).end : node.name.getEnd() ;
	const equals = tokenAfter(source, anchor, "=")                                                                             ;
	if (!equals)                             return undefined;
	const semicolon = tokenAfter(source, node.type.getEnd(), ";");
	if (!semicolon)                          return undefined;
	const boundaries: RowBoundary[] = [
		{ axis: "equals"   , from: anchor, at: equals },
		{ axis: "semicolon", from: node.type.getEnd(), at: semicolon },
	];
	const comment = trailingComment(source, semicolon + 1);
	if (comment) boundaries.push(comment);
	return boundaries;
}

export const typeAliasCheck: RowKind = {
	name       : "type-alias"                                                                ,
	gap        : "blank"                                                                     ,
	containers : node => (isSourceFile(node) || isBlock(node)) ? node.statements : undefined ,
	detect     : detectTypeAlias                                                             ,
};
