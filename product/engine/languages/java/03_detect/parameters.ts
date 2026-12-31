/** @file Locate name and equals columns in Java parameter, component and annotation lists. */

import type {
	ElementValuePairCstNode,
	FormalParameterCstNode,
	RecordComponentCstNode,
	CstNode,
} from "java-parser";
import type { Candidate } from "@/engine/languages/java/types.ts";

/** A list element with either a type followed by a name or an annotation key followed by an equals sign. */
type Parameter = FormalParameterCstNode | RecordComponentCstNode | ElementValuePairCstNode;

/** Restricts inspection to whole list entries so nested identifiers cannot create extra rows. */
function isParameter(node: CstNode): node is Parameter {
	return node.name === "formalParameter" || node.name === "recordComponent" || node.name === "elementValuePair";
}

/** Binds each gap to its own list and distinguishes constructor parameters from method parameters. */
export function parameterCandidate(node: CstNode, ancestors: readonly CstNode[]): Candidate | undefined {
	if (!isParameter(node)) return;

	const owner = ancestors.at(-1)       ;
	const host  = ancestors.at(-2)?.name ;
	if (!owner) return;

	const start = node.location.startOffset ;
	const end   = node.location.endOffset   ;
	if (node.name === "elementValuePair") {
		if (owner.name !== "elementValuePairList" || host !== "annotation") return;

		const gapStart = node.children.Identifier[0].endOffset + 1 ;
		const gapEnd   = node.children.Equals[0].startOffset       ;

		return { context: "annotation", owner, start, end, gapStart, gapEnd };
	}

	if (node.name === "recordComponent") {
		if (owner.name !== "recordComponentList" || host !== "recordHeader") return;

		const spread = node.children.variableArityRecordComponent?.[0].children ;
		const name   = spread?.Identifier[0] ?? node.children.Identifier?.[0]   ;
		if (!name) return;

		const gapStart = (spread?.DotDotDot[0].endOffset ?? node.children.unannType[0].location.endOffset) + 1;
		return { context: "record", owner, start, end, gapStart, gapEnd: name.startOffset };
	}

	if (owner.name !== "formalParameterList" || (host !== "methodDeclarator" && host !== "constructorDeclarator")) return;

	const regular = node.children.variableParaRegularParameter?.[0].children;
	const spread  = node.children.variableArityParameter?.[0].children;
	const name    = spread?.Identifier[0] ?? regular?.variableDeclaratorId[0].children.Identifier?.[0];
	const left    = spread?.DotDotDot[0].endOffset ?? regular?.unannType[0].location.endOffset;
	if (!name || left === undefined) return;

	const context = host === "methodDeclarator" ? "method" : "constructor";
	return { context, owner, start, end, gapStart: left + 1, gapEnd: name.startOffset };
}
