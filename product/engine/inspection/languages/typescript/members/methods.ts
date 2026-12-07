import      {
              isClassDeclaration           ,
              isInterfaceDeclaration       ,
              isMethodDeclaration          ,
              isMethodSignatureDeclaration ,
                                             } from "typescript/unstable/ast"                                         ;
import type { Node, SourceFile               } from "typescript/unstable/ast"                                         ;
import      {
              LINE_REST                    ,
              ownLineOf                    ,
              tokenAfter                   ,
              trailingComment              ,
                                             } from "@/engine/inspection/languages/typescript/core/11_grid-tokens.ts" ;
import type { RowBoundary, RowKind           } from "@/engine/inspection/languages/typescript/core/13_grid-kinds.ts"  ;

function detectMethod(source: SourceFile, node: Node): readonly RowBoundary[] | undefined {
	if (!isMethodSignatureDeclaration(node) && !isMethodDeclaration(node)) return undefined;
	if (!ownLineOf(source, node, LINE_REST))                               return undefined;
	const nameEnd = node.name.getEnd()                     ;
	const open    = tokenAfter      (source, nameEnd, "(") ;
	if (!open)                                                             return undefined;
	const parameters    = node.parameters                                        ;
	const hasParameters = parameters.length > 0                                  ;
	const closeAnchor   = hasParameters ? parameters.at(-1)!.getEnd() : open + 1 ;
	const close         = tokenAfter(source, closeAnchor, ")")                   ;
	if (!close)                                                            return undefined;
	const boundaries: RowBoundary[] = [{ axis: "open-paren", from: nameEnd, at: open, insert: true }];
	// Empty parameter lists stay attached as () — the closing paren is not aligned to the table width; padding goes outside.
	if (hasParameters) boundaries.push({ axis: "close-paren", from: closeAnchor, at: close, insert: true });
	const typeColon = node.type ? tokenAfter(source, close + 1, ":") : undefined;
	// The return-type `:` remains attached when no padding is needed.
	if (typeColon) boundaries.push({ axis: "colon", from: close + 1, at: typeColon, insert: true });
	const commentAnchor = node.type ? node.type.getEnd() : node.getEnd() ;
	const comment       = trailingComment(source, commentAnchor)         ;
	if (comment) boundaries.push(comment);
	return boundaries;
}

export const methodSignatureCheck: RowKind = {
	name       : "method-signature"                                              ,
	gap        : "blank"                                                         ,
	containers : node => isInterfaceDeclaration(node) ? node.members : undefined ,
	detect     : detectMethod                                                    ,
};

export const classMethodCheck: RowKind = {
	name       : "class-method"                                              ,
	gap        : "blank"                                                     ,
	containers : node => isClassDeclaration(node) ? node.members : undefined ,
	detect     : detectMethod                                                ,
};
