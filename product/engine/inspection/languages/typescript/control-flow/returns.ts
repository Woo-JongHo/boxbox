import      {
              isBlock           ,
              isIfStatement     ,
              isReturnStatement ,
              isSourceFile
                                  } from "typescript/unstable/ast"                                         ;
import type { Node, SourceFile    } from "typescript/unstable/ast"                                         ;

import      {
              LINE_REST         ,
              onePhysicalLine   ,
              ownLineOf         ,
              spacesOnly        ,
              syntaxKindName    ,
              tokenAfter        ,
                                  } from "@/engine/inspection/languages/typescript/core/11_grid-tokens.ts" ;
import type {
              DetectedRow       ,
              RowBoundary       ,
              RowKind
                                  } from "@/engine/inspection/languages/typescript/core/13_grid-kinds.ts"  ;

/** A one-line, unbraced early return; only the space before `return` belongs to this axis. */
function detectReturnGuard(source: SourceFile, node: Node): readonly RowBoundary[] | undefined {
	if (!isIfStatement(node) || node.elseStatement !== undefined || !isReturnStatement(node.thenStatement)) return undefined;
	if (!ownLineOf(source, node, LINE_REST))                                                                return undefined;

	const close = tokenAfter                 (source, node.expression.getEnd(), ")") ;
	const start = node.thenStatement.getStart(source                               ) ;
	if (close === undefined || !spacesOnly(source, close + 1, start))                                       return undefined;

	return [{ axis: "guard-return", from: close + 1, at: start }];
}

/** Terminal statements and unrelated declaration/control-flow forms end a guard region. */
function guardRegionBarrier(node: Node): boolean {
	return [
		"IfStatement",
		"ReturnStatement",
		"ThrowStatement",
		"BreakStatement",
		"ContinueStatement",
		"FunctionDeclaration",
		"ClassDeclaration",
	].includes(syntaxKindName(node));
}

/** Inspect immediate siblings only: ordinary statements bridge guards, while comments and explicit section barriers split them. */
function returnGuardRuns(source: SourceFile, siblings: readonly Node[]): readonly (readonly DetectedRow[])[] {
	const runs      : DetectedRow[][] = [] ;
	let current     : DetectedRow[]   = [] ;
	let previousEnd : number | undefined   ;

	for (const sibling of siblings) {
		const boundaries = detectReturnGuard(source, sibling)                                                        ;
		const gap        = previousEnd === undefined ? "" : source.text.slice(previousEnd, sibling.getStart(source)) ;
		const barrier    = boundaries === undefined && guardRegionBarrier(sibling)                                   ;
		if (!/^[ \t\r\n]*$/u.test(gap) || barrier) {
			if (current.length > 0) runs.push(current);
			current = [];
		}
		if (boundaries !== undefined) current.push({ node: sibling, boundaries });
		previousEnd = sibling.getEnd();
	}
	if (current.length > 0) runs.push(current);

	return runs;
}

function detectReturnIfHeader(source: SourceFile, node: Node): readonly RowBoundary[] | undefined {
	if (!isIfStatement(node) || node.elseStatement !== undefined || !onePhysicalLine(source, node.expression)) return undefined;
	const close = tokenAfter(source, node.expression.getEnd(), ")");
	if (close === undefined)                                                                                   return undefined;
	if (!isReturnStatement(node.thenStatement) || !onePhysicalLine(source, node))                              return undefined;
	const start = node.thenStatement.getStart(source);
	if (!spacesOnly(source, close + 1, start))                                                                 return undefined;
	return [
		{ axis: "if-close-paren", from: node.expression.getEnd(), at: close, insert: true },
		{ axis: "if-return", from: close + 1, at: start },
	];
}

export const returnChecks: readonly RowKind[] = [
	{
		name       : "if-headers-return"                                                         ,
		gap        : "blank"                                                                     ,
		containers : node => (isSourceFile(node) || isBlock(node)) ? node.statements : undefined ,
		detect     : detectReturnIfHeader                                                        ,
		claim      : "rows"                                                                      ,
	},
	{
		name              : "return-guards"                                     ,
		gap               : "blank"                                             ,
		containers        : node => isBlock(node) ? node.statements : undefined ,
		detect            : detectReturnGuard                                   ,
		selectRuns        : returnGuardRuns                                     ,
		ignoreClaimedRows : true                                                ,
		recordRowLines    : true                                                ,
	},
];
