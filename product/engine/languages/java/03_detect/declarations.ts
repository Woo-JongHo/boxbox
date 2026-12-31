/** @file Identify initializer gaps without merging field declarations and local variables. */

import type { CstNode, ConstantDeclarationCstNode, FieldDeclarationCstNode, LocalVariableDeclarationStatementCstNode } from "java-parser";
import type { Candidate } from "@/engine/languages/java/types.ts";

/** Fields, interface constants and local statements expose a common list of variable declarators. */
type Declaration = ConstantDeclarationCstNode | FieldDeclarationCstNode | LocalVariableDeclarationStatementCstNode;

/** Returns the gap before a single initializer or a reason the declaration must stay unchanged. */
export function declarationCandidate(node: Declaration, ancestors: readonly CstNode[]): Candidate | string {
	const field       = node.name !== "localVariableDeclarationStatement";
	const declaration = field ? node : node.children.localVariableDeclaration[0]!;
	const variables   = declaration.children.variableDeclaratorList[0]!.children.variableDeclarator;
	if (variables.length !== 1) return "multiple Java declarators share the same statement";

	const variable = variables[0]!.children ;
	const equals   = variable.Equals?.[0]   ;
	if (!equals)                return "Java declaration has no initializer";

	const owner = ancestors.findLast(parent => field
		? ["classBody", "enumBodyDeclarations", "recordBody", "interfaceBody", "annotationInterfaceBody"].includes(parent.name)
		: parent.name === "blockStatements");
	if (!owner)                 return "unrecognized Java declaration owner";

	return {
		context  : field ? "field" : "local" ,
		owner                                ,
		start    : node.location.startOffset                                ,
		end      : node.location.endOffset                                  ,
		gapStart : variable.variableDeclaratorId[0]!.location.endOffset + 1 ,
		gapEnd   : equals.startOffset                                       ,
	};
}
