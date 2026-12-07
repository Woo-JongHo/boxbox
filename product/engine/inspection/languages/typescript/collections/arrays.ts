import      {
              NodeFlags                ,
              isArrayLiteralExpression ,
              isVariableStatement
                                         } from "typescript/unstable/ast"                                         ;
import type { Node, SourceFile           } from "typescript/unstable/ast"                                         ;
import      {
              onePhysicalLine          ,
              ownLineOf                ,
              physicalLine             ,
              syntaxKindName           ,
              tokenAfter               ,
                                         } from "@/engine/inspection/languages/typescript/core/11_grid-tokens.ts" ;
import      { COMMA_REST, isLiteralItem  } from "@/engine/inspection/languages/typescript/core/13_grid-kinds.ts"  ;
import type { RowBoundary, RowKind       } from "@/engine/inspection/languages/typescript/core/13_grid-kinds.ts"  ;

/** A vertical array of scalar literals is a row table; compact and mixed-value arrays stay with their parent syntax. */
function literalArrayRows(node: Node): readonly Node[] | undefined {
	if (!isArrayLiteralExpression(node))
		return undefined;
	const items = [...node.elements];
	if (items.length === 0 || !items.every(isLiteralItem))
		return undefined;
	const source    = node.getSourceFile()                                   ;
	const assertion = (node as unknown as { readonly parent?: Node }).parent ;
	if (assertion === undefined || syntaxKindName(assertion) !== "AsExpression")
		return undefined;
	const asserted = assertion as unknown as { readonly parent?: Node; readonly type: Node; readonly expression: Node };
	if (
		   syntaxKindName(asserted.type)                                             !== "TypeReference"
		|| source.text.slice(asserted.type.getStart(source), asserted.type.getEnd()) !== "const"
		|| asserted.expression                                                       !== node
	)
		return undefined;
	const declaration = asserted.parent as unknown as (Node & { readonly parent?: Node; readonly initializer?: unknown }) | undefined;
	if (
		   declaration                 === undefined
		|| syntaxKindName(declaration) !== "VariableDeclaration"
		|| declaration.initializer     !== assertion
	)
		return undefined;
	const declarationList = declaration.parent as unknown as (Node & { readonly parent?: Node; readonly flags?: number }) | undefined;
	if (declarationList === undefined || ((declarationList.flags ?? 0) & NodeFlags.Const) === 0)
		return undefined;
	if (declarationList.parent === undefined || !isVariableStatement(declarationList.parent))
		return undefined;
	const open  = node.getStart(source) ;
	const close = node.getEnd() - 1     ;
	if (physicalLine(source, open) === physicalLine(source, items[0]!.getStart(source)))
		return undefined;
	if (physicalLine(source, close) === physicalLine(source, items.at(-1)!.getEnd() - 1))
		return undefined;
	if (items.some(item => !onePhysicalLine(source, item) || !ownLineOf(source, item, COMMA_REST)))
		return undefined;
	return items;
}

function detectLiteralArrayRow(source: SourceFile, node: Node): readonly RowBoundary[] | undefined {
	if (!isLiteralItem(node) || !onePhysicalLine(source, node) || !ownLineOf(source, node, COMMA_REST)) return undefined;
	const parent = (node as unknown as { readonly parent?: Node }).parent;
	if (parent === undefined || !isArrayLiteralExpression(parent) || !parent.elements.some(item => item === (node as unknown as typeof item))) return undefined;
	const comma = tokenAfter(source, node.getEnd(), ",");
	return comma === undefined ? [] : [{ axis: "comma", from: node.getEnd(), at: comma }];
}

export const literalArrayRowCheck: RowKind = {
	name       : "literal-array-rows"  ,
	gap        : "comma"               ,
	containers : literalArrayRows      ,
	detect     : detectLiteralArrayRow ,
};
