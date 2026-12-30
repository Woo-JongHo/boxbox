import      {
              NodeFlags                             ,
              SyntaxKind                            ,
              isAwaitExpression                     ,
              isBlock                               ,
              isIdentifier                          ,
              isNewExpression                       ,
              isSourceFile                          ,
              isVariableStatement                   ,
                                                      } from "typescript/unstable/ast"                                ;
import type { Node, SourceFile                        } from "typescript/unstable/ast"                                ;
import      {
              LINE_REST                             ,
              hasUnreportedComment                  ,
              ownLineOf                             ,
              tokenAfter                            ,
              trailingComment                       ,
                                                      } from "@/engine/languages/typescript/03_detect/grid-tokens.ts"   ;
import      {
              OUTLIER_GAP                           ,
              displayColumn                         ,
              callExpressionLayers                  ,
              callLayer                             ,
              callSignature                         ,
              declarationCall                       ,
              declarationValueLayers                ,
              kindLayerCall                         ,
              withDeclarationLayers                 ,
                                                      } from "@/engine/languages/typescript/03_detect/grid-kinds.ts"    ;
import type { DetectedRow, RowBoundary, RowKind       } from "@/engine/languages/typescript/03_detect/grid-kinds.ts"    ;
import      { TYPESCRIPT_LAYOUT_POLICY, minimumRowsOf } from "@/engine/languages/typescript/04_plan/layout-policy.ts" ;

function detectDeclaration(
	source      : SourceFile ,
	node        : Node       ,
	valueLayers : (source: SourceFile, node: Node, hasInitializer: boolean) => readonly RowBoundary[]
): readonly RowBoundary[] | undefined {
	if (!isVariableStatement(node))          return undefined;
	const declarations = node.declarationList.declarations;
	if (declarations.length !== 1)           return undefined;
	const declaration = declarations[0]!;
	if (!isIdentifier(declaration.name))     return undefined;
	if (!ownLineOf(source, node, LINE_REST)) return undefined;
	const nameEnd                   = declaration.name.getEnd();
	const boundaries: RowBoundary[] = [];
	const colon                     = tokenAfter(source, nameEnd, ":");
	if (colon) boundaries.push({ axis: "colon", from: nameEnd, at: colon });
	const equalsAnchor = declaration.type ? declaration.type.getEnd() : nameEnd ;
	const equals       = tokenAfter(source, equalsAnchor, "=")                  ;
	if (equals) boundaries.push({ axis: "equals", from: equalsAnchor, at: equals });
	if (!colon && !equals) return undefined;
	boundaries.push(...valueLayers(source, node, Boolean(equals)));
	const contentEnd = node.declarationList.getEnd()                        ;
	const semicolon  = tokenAfter                 (source, contentEnd, ";") ;
	if (!semicolon) return undefined;
	boundaries.push({ axis: "semicolon", from: contentEnd, at: semicolon });
	const comment = trailingComment(source, semicolon + 1);
	if (comment) boundaries.push(comment);
	return boundaries;
}

const VALUE_INITIALIZERS = new Set<number>([SyntaxKind.StringLiteral, SyntaxKind.NumericLiteral, SyntaxKind.TrueKeyword, SyntaxKind.FalseKeyword, SyntaxKind.NullKeyword]);
const SIGN_OPERATORS     = new Set<number>([SyntaxKind.MinusToken, SyntaxKind.PlusToken]);

/** A string, number, boolean or null, including a signed number; everything else keeps the wider declaration-equals key. */
function simpleValueInitializer(node: Node): Node | undefined {
	const value = isVariableStatement(node) ? node.declarationList.declarations[0]?.initializer : undefined;
	if (value === undefined || value.kind !== SyntaxKind.PrefixUnaryExpression) return value !== undefined && VALUE_INITIALIZERS.has(value.kind) ? value : undefined;

	const unary = value as unknown as { readonly operator: number; readonly operand: Node };
	return SIGN_OPERATORS.has(unary.operator) && unary.operand.kind === SyntaxKind.NumericLiteral ? value : undefined;
}

function declarationGroupName(run: readonly DetectedRow[]): string {
	if (run.some(row => row.boundaries.some(boundary => boundary.layer === "nested-expression"))) return "declaration-call-expressions";
	if (run.some(row => row.boundaries.some(boundary => boundary.layer === "call-envelope"))    ) return "declaration-call-envelope";
	if (!run.some(row => row.boundaries.some(boundary => boundary.axis === "equals"))           ) return "declaration";
	const extended = run.some(row => {
		if (!isVariableStatement(row.node)) return false;
		const declaration = row.node.declarationList                 ;
		const initializer = declaration.declarations[0]?.initializer ;
		return (declaration.flags & NodeFlags.Using) !== 0 || (initializer !== undefined && (isAwaitExpression(initializer) || isNewExpression(initializer)));
	});
	const values = run.every(row => {
		const value = simpleValueInitializer(row.node);
		return value !== undefined && !hasUnreportedComment(row.node.getSourceFile(), row, value);
	});
	return extended ? "declaration-extended-equals" : values ? "declaration-values" : "declaration-equals";
}

function detectDeclarationWithLayers(source: SourceFile, node: Node): readonly RowBoundary[] | undefined {
	return detectDeclaration(source, node, declarationValueLayers);
}

/** Keep resource declarations and awaited/constructor initializers outside direct-call approval keys. */
interface DeclarationCallSubgroup {
	readonly boundaries : readonly RowBoundary[] ;
	readonly key        : string                 ;
}

/** A direct-call declaration whose call arguments expose at least one recursive expression axis. */
function declarationCallSubgroup(source: SourceFile, node: Node): DeclarationCallSubgroup | undefined {
	const call = declarationCall(node);
	if (call === undefined)           return undefined;
	const callBoundaries = callLayer(source, call);
	if (callBoundaries === undefined) return undefined;
	const nested = callExpressionLayers(source, call);
	if (nested.length === 0)          return undefined;
	const boundaries = [...callBoundaries, ...nested];
	return { boundaries, key: `${callSignature(source, call)}|${boundaries.map(boundary => boundary.axis).join(">")}` };
}

/** Contiguous declaration rows before layers are filtered by the outer table's heterogeneous shape. */
function rawDeclarationRuns(source: SourceFile, siblings: readonly Node[]): readonly (readonly Node[])[] {
	const runs      : Node[][] = []      ;
	let current     : Node[]   = []      ;
	let previousEnd : number | undefined ;
	for (const sibling of siblings) {
		const detected  = detectDeclarationWithLayers(source, sibling) !== undefined;
		const gap       = previousEnd === undefined ? "" : source.text.slice(previousEnd, sibling.getStart(source));
		const continues = detected && (current.length === 0 || /^[ \t]*\r?\n[ \t]*$/u.test(gap));
		if (continues) current.push(sibling);
		else {
			if (current.length > 0) runs.push(current);
			current = detected ? [sibling] : [];
		}
		previousEnd = sibling.getEnd();
	}
	if (current.length > 0) runs.push(current);
	return runs;
}

/**
 * Internal two-row call-expression tables are collected only when they are a proper subset of a larger declaration
 * run. Exact homogeneous declaration runs remain owned once by the existing declaration detector.
 */
function declarationCallSubgroupMembers(node: Node): readonly Node[] | undefined {
	if (!isSourceFile(node) && !isBlock(node)) return undefined;
	const source           = node.getSourceFile();
	const policy           = TYPESCRIPT_LAYOUT_POLICY.rowKinds["declaration-call-expressions"];
	const members : Node[] = [];
	for (const outer of rawDeclarationRuns(source, node.statements)) {
		let current    : Node[]             = []        ;
		let currentKey : string | undefined = undefined ;
		const flush = (): void => {
			if (current.length >= policy.minRows.value && current.length < outer.length) members.push(...current);
			current = [];
			currentKey = undefined;
		};
		for (const declaration of outer) {
			const subgroup = declarationCallSubgroup(source, declaration);
			if (subgroup === undefined || (currentKey !== undefined && subgroup.key !== currentKey)) flush();
			if (subgroup !== undefined) {
				current.push(declaration);
				currentKey = subgroup.key;
			}
		}
		flush();
	}
	return members.length > 0 ? members : undefined;
}

function detectDeclarationCallSubgroup(source: SourceFile, node: Node): readonly RowBoundary[] | undefined {
	return declarationCallSubgroup(source, node)?.boundaries;
}

export const declarationCallExpressionCheck: RowKind = {
	name       : "declaration-call-expressions"                                                                                                                         ,
	gap        : TYPESCRIPT_LAYOUT_POLICY.rowKinds["declaration-call-expressions"].gap                                                                                  ,
	containers : node => declarationCallSubgroupMembers(node)                                                                                                           ,
	detect     : detectDeclarationCallSubgroup                                                                                                                          ,
	runKey     : (source, node) => declarationCallSubgroup(source, node)?.key                                                                                           ,
	minRows    : run => minimumRowsOf(TYPESCRIPT_LAYOUT_POLICY.rowKinds["declaration-call-expressions"], run.map(row => row.boundaries.map(boundary => boundary.axis))) ,
	layerCall  : declarationCall                                                                                                                                        ,
};

/** Keep the assignment column without stretching short expressions to a distant terminator. */
function declarationLayout(source: SourceFile, kind: RowKind, run: readonly DetectedRow[]): readonly DetectedRow[] {
	const rows = withDeclarationLayers(source, kind, run);
	if (rows.length < 2 || declarationGroupName(rows) === "declaration-values") return rows;
	// Nested call subgroups have their own approval. Preserve the enclosing declaration key.
	const nested = run.filter(row => row.boundaries.some(boundary => boundary.layer === "nested-expression"));
	if (nested.length >= TYPESCRIPT_LAYOUT_POLICY.rowKinds["declaration-call-expressions"].minRows.value) return rows;

	const widths: number[] = [];
	for (const { boundaries, vertical } of rows) {
		if (vertical || boundaries.some(boundary => !["colon", "equals", "semicolon"].includes(boundary.axis))) return rows;
		const equals = boundaries.find(boundary => boundary.axis === "equals") ;
		const end    = boundaries.at  (-1                                    ) ;
		if (!equals || end?.axis !== "semicolon") return rows;
		widths.push(displayColumn(source, end.from) - displayColumn(source, equals.at));
	}
	if (Math.max(...widths) - Math.min(...widths) < OUTLIER_GAP) return rows;

	return rows.map(row => ({
		...row,
		boundaries: row.boundaries.map(boundary => boundary.axis === "semicolon" ? { ...boundary, compact: true } : boundary),
	}));
}

export const declarationCheck: RowKind = {
	name       : "declaration"                                                                                                                      ,
	gap        : TYPESCRIPT_LAYOUT_POLICY.rowKinds.declaration.gap                                                                                  ,
	containers : node => (isSourceFile(node) || isBlock(node)) ? node.statements : undefined                                                        ,
	detect     : detectDeclarationWithLayers                                                                                                        ,
	groupName  : declarationGroupName                                                                                                               ,
	minRows    : run => minimumRowsOf(TYPESCRIPT_LAYOUT_POLICY.rowKinds.declaration, run.map(row => row.boundaries.map(boundary => boundary.axis))) ,
	layerCall  : node => kindLayerCall("declaration", node)                                                                                         ,
	refineRun  : declarationLayout                                                                                                                  ,
};
