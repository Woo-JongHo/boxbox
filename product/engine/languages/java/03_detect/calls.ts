/** @file Locate opening parentheses in enum constants, method statements and fluent chains. */

import type {
	CstNode,
	EnumConstantCstNode,
	IToken,
	PrimaryCstNode,
} from "java-parser";

import type { Candidate } from "@/engine/languages/java/types.ts";

/** Distinguishes a whole enum entry from the calls nested in its arguments. */
function isEnumConstant(node: CstNode): node is EnumConstantCstNode {
	return node.name === "enumConstant";
}

/** Requires the expression that owns the full suffix sequence of a possible call chain. */
function isPrimary(node: CstNode | undefined): node is PrimaryCstNode {
	return node?.name === "primary";
}

/** Accepts a parenthesized enum entry only when it has no modifiers or constant-specific class body. */
function enumEntry(node: EnumConstantCstNode, owner: CstNode): Candidate | undefined {
	const { Identifier, LBrace, RBrace, classBody, enumConstantModifier } = node.children;
	const name  = Identifier[0] ;
	const open  = LBrace?.[0]   ;
	const close = RBrace?.[0]   ;

	if (!name || !open || !close || classBody || enumConstantModifier) return;

	return {
		context: "enum", owner, start: name.startOffset, end: close.endOffset,
		gapStart: name.endOffset + 1, gapEnd: open.startOffset,
	};
}

/** Returns the enclosing block only when the call spans the statement expression and starts its block statement. */
function statementOwner(primary: PrimaryCstNode, ancestors: readonly CstNode[]) {
	const expression = ancestors.findLast(node => node.name === "statementExpression") ;
	const statement  = ancestors.findLast(node => node.name === "blockStatement"     ) ;

	if (!expression || !statement)                                                                      return;
	const { startOffset, endOffset } = primary.location;
	if (statement.location.startOffset !== startOffset)                                                 return;
	if (expression.location.startOffset !== startOffset || expression.location.endOffset !== endOffset) return;

	return ancestors.findLast(node => node.name === "blockStatements");
}

/** Separates the receiver from the first method name, whose dot may start a continuation line. */
function qualifiedName(primary: PrimaryCstNode) {
	const qualified = primary.children.primaryPrefix[0].children.fqnOrRefType?.[0].children;
	if (!qualified || qualified.dims) return;

	const first           = qualified.fqnOrRefTypePartFirst[0];
	const rest            = qualified.fqnOrRefTypePartRest ?? [];
	const parts: IToken[] = [];

	for (const part of [first, ...rest]) {
		const common = part.children.fqnOrRefTypePartCommon[0].children ;
		const token  = common.Identifier?.[0] ?? common.Super?.[0]      ;
		if (!token || part.location.startOffset !== token.startOffset || part.location.endOffset !== token.endOffset) return;

		parts.push(token);
	}

	const name   = parts.pop();
	const dot    = qualified.Dot?.at(-1);
	const family = parts.map(token => token.image).join(".");

	return { name, dot, family };
}

/** Groups continuation lines by their primary expression and standalone calls by their block and receiver. */
function invocation(primary: PrimaryCstNode, suffix: CstNode, ancestors: readonly CstNode[]): Candidate | undefined {
	const suffixes = primary.children.primarySuffix;
	if (!suffixes)               return;

	const index = suffixes.findIndex(item => item === suffix);
	if (index < 0)               return;

	const previous = suffixes[index - 1]?.children;
	if (previous?.typeArguments) return;

	const call = index === 0 ? qualifiedName(primary) : {
		name: previous?.Identifier?.[0], dot: previous?.Dot?.[0], family: "this",
	};
	if (!call?.name)             return;

	const gapStart = call.name.endOffset + 1     ;
	const gapEnd   = suffix.location.startOffset ;
	const end      = suffix.location.endOffset   ;

	if (call.dot && call.dot.startLine > primary.location.startLine) {
		return { context: "chain", owner: primary, start: call.dot.startOffset, end, gapStart, gapEnd };
	}

	if (index !== suffixes.length - 1)                                                    return;
	if (index !== 0 && (index !== 1 || !primary.children.primaryPrefix[0].children.This)) return;

	const owner = statementOwner(primary, ancestors);
	if (!owner)                                                                           return;

	return { context: "statement", owner, start: primary.location.startOffset, end, gapStart, gapEnd, family: call.family };
}

/** Pairs a callable name with its argument list only under the corresponding list or expression owner. */
export function callCandidate(node: CstNode, ancestors: readonly CstNode[]): Candidate | undefined {
	const parent = ancestors.at(-1);
	if (isEnumConstant(node) && parent?.name === "enumConstantList") return enumEntry(node, parent);
	if (node.name === "primarySuffix" && node.children.methodInvocationSuffix && isPrimary(parent)) {
		return invocation(parent, node, ancestors);
	}
}
