import      {
              isClassDeclaration             ,
              isInterfaceDeclaration         ,
              isPropertyDeclaration          ,
              isPropertySignatureDeclaration ,
              isTypeLiteralNode              ,
                                               } from "typescript/unstable/ast"                                         ;
import type {
              Node                           ,
              SourceFile
                                               } from "typescript/unstable/ast"                                         ;
import      {
              LINE_REST                      ,
              ownLineOf                      ,
              tokenAfter                     ,
              trailingComment                ,
                                               } from "@/engine/inspection/languages/typescript/core/11_grid-tokens.ts" ;
import type {
              RowBoundary                    ,
              RowKind
                                               } from "@/engine/inspection/languages/typescript/core/13_grid-kinds.ts"  ;

export function detectMember(source: SourceFile, node: Node): readonly RowBoundary[] | undefined {
	if (!isPropertySignatureDeclaration(node) && !isPropertyDeclaration(node)) return undefined;
	if (!ownLineOf(source, node, LINE_REST)) return undefined;
	const nameEnd                   = (node.postfixToken ?? node.name).getEnd() ;
	const boundaries: RowBoundary[] = []                                        ;
	const colon                     = tokenAfter(source, nameEnd, ":")          ;
	if (colon) boundaries.push({ axis: "colon", from: nameEnd, at: colon });
	const equalsAnchor = node.type ? node.type.getEnd() : nameEnd                                                            ;
	const equals       = isPropertyDeclaration(node) && node.initializer ? tokenAfter(source, equalsAnchor, "=") : undefined ;
	if (equals) boundaries.push({ axis: "equals", from: equalsAnchor, at: equals });
	const contentEnd = (node.initializer ?? node.type)?.getEnd() ?? nameEnd ;
	const semicolon  = tokenAfter(source, contentEnd, ";")                  ;
	if (!semicolon) return undefined;
	boundaries.push({ axis: "semicolon", from: contentEnd, at: semicolon });
	const comment = trailingComment(source, semicolon + 1);
	if (comment) boundaries.push(comment);
	return boundaries;
}

export const typeMemberCheck: RowKind = {
	name       : "type-members"                                             ,
	gap        : "blank"                                                    ,
	containers : node => isTypeLiteralNode(node) ? node.members : undefined ,
	detect     : detectMember                                               ,
};

export const interfaceMemberCheck: RowKind = {
	name              : "interface-members"                                             ,
	gap               : "blank"                                                         ,
	containers        : node => isInterfaceDeclaration(node) ? node.members : undefined ,
	detect            : detectMember                                                    ,
	ignoreClaimedRows : true                                                            ,
};

export const classMemberCheck: RowKind = {
	name       : "class-members"                                             ,
	gap        : "blank"                                                     ,
	containers : node => isClassDeclaration(node) ? node.members : undefined ,
	detect     : detectMember                                                ,
};
