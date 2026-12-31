/** @file Identify same-role rows among method declarations, block assignments and switch rules. */

import type {
	CstNode,
	ExpressionStatementCstNode,
	InterfaceMethodDeclarationCstNode,
	MethodDeclarationCstNode,
	SwitchRuleCstNode,
} from "java-parser";

import type { Candidate } from "@/engine/languages/java/types.ts";

/** Class and interface methods share a result and name boundary but expose different modifier lists. */
type Method = MethodDeclarationCstNode | InterfaceMethodDeclarationCstNode;
/** A complete syntax node that may own one method name, assignment operator or switch arrow. */
type Statement = Method | ExpressionStatementCstNode | SwitchRuleCstNode;

/** Selects complete declarations, expression statements and arrow rules before testing their line spans. */
function isStatement(node: CstNode): node is Statement {
	return node.name === "methodDeclaration" || node.name === "interfaceMethodDeclaration"
		|| node.name === "expressionStatement" || node.name === "switchRule";
}

/** Keeps static and instance methods separate and splits declarations from methods with bodies. */
function signature(node: Method, ancestors: readonly CstNode[]): Candidate | undefined {
	const owner = ancestors.findLast(parent =>
		parent.name === "classBody" || parent.name === "interfaceBody" || parent.name === "recordBody" || parent.name === "enumBody"
	);
	if (!owner) return;

	const modifiers = node.name === "methodDeclaration" ? node.children.methodModifier : node.children.interfaceMethodModifier;
	const header    = node.children.methodHeader[0].children;
	const result    = header.result[0];
	const name      = header.methodDeclarator[0].children.Identifier[0];
	if (modifiers?.some(modifier => modifier.children.annotation) || header.annotation) return;

	const receiver = modifiers?.some(modifier => modifier.children.Static) ? "static" : "instance" ;
	const body     = node.children.methodBody[0].children.block ? "body" : "declaration"           ;

	return {
		context  : "signature" ,
		owner                  ,
		family   : `${receiver}-${body}`         ,
		start    : node.location.startOffset     ,
		end      : node.location.endOffset       ,
		gapStart : result.location.endOffset + 1 ,
		gapEnd   : name.startOffset              ,
	};
}

/** Accepts only simple assignments to bare names or direct members of this, in separate groups. */
function assignment(node: ExpressionStatementCstNode, ancestors: readonly CstNode[]): Candidate | undefined {
	// Only direct block statements are peers. A braceless conditional body belongs to its own control flow.
	const owner = ancestors.at(-4);
	if (owner?.name !== "blockStatements")                                                                      return;

	const expression  = node.children.statementExpression[0].children.expression[0];
	const conditional = expression.children.conditionalExpression?.[0].children;
	const binary      = conditional?.binaryExpression[0].children;
	const operator    = binary?.AssignmentOperator?.[0];
	if (!binary || conditional?.QuestionMark || operator?.image !== "=" || binary.unaryExpression.length !== 1) return;

	const left    = binary.unaryExpression[0]         ;
	const primary = left.children.primary[0].children ;
	const prefix  = primary.primaryPrefix[0].children ;
	const suffix  = primary.primarySuffix             ;
	const name    = prefix.fqnOrRefType?.[0].children ;
	if (left.children.UnaryPrefixOperator || left.children.UnarySuffixOperator)                                 return;

	const identifier = name?.fqnOrRefTypePartFirst[0].children.fqnOrRefTypePartCommon[0].children.Identifier?.[0];
	const bare       = identifier && identifier.startOffset === left.location.startOffset && identifier.endOffset === left.location.endOffset;
	const member     = prefix.This && suffix?.length === 1 && suffix[0].children.Dot && suffix[0].children.Identifier;
	if (!bare && !member)                                                                                       return;

	return {
		context  : "assignment" ,
		owner                   ,
		family   : member ? "this" : "bare"    ,
		start    : node.location.startOffset   ,
		end      : node.location.endOffset     ,
		gapStart : left.location.endOffset + 1 ,
		gapEnd   : operator.startOffset        ,
	};
}

/** Uses the arrow immediately following a switch label so nested lambda arrows remain untouched. */
function switchRule(node: SwitchRuleCstNode, owner: CstNode | undefined): Candidate | undefined {
	if (owner?.name !== "switchBlock") return;

	return {
		context  : "switch" ,
		owner               ,
		start    : node.location.startOffset                           ,
		end      : node.location.endOffset                             ,
		gapStart : node.children.switchLabel[0].location.endOffset + 1 ,
		gapEnd   : node.children.Arrow[0].startOffset                  ,
	};
}

/** Requires the entire statement or method to fit on one line before selecting its editable gap. */
export function statementCandidate(node: CstNode, ancestors: readonly CstNode[]): Candidate | undefined {
	if (!isStatement(node) || node.location.startLine !== node.location.endLine) return;

	switch (node.name) {
		case "methodDeclaration"         :
		case "interfaceMethodDeclaration": return signature (node, ancestors);
		case "expressionStatement"       : return assignment(node, ancestors);
		case "switchRule"                : return switchRule(node, ancestors.at(-1));
	}
}
