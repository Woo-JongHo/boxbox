import      {
              isBlock            ,
              isIfStatement      ,
              isSourceFile
                                   } from "typescript/unstable/ast"                                         ;
import type { Node, SourceFile     } from "typescript/unstable/ast"                                         ;
import      {
              onePhysicalLine    ,
              spacesOnly         ,
              tokenAfter
                                   } from "@/engine/inspection/languages/typescript/core/11_grid-tokens.ts" ;
import type { RowBoundary, RowKind } from "@/engine/inspection/languages/typescript/core/13_grid-kinds.ts"  ;
import      { detectGuard          } from "@/engine/inspection/languages/typescript/control-flow/guards.ts" ;

/** A guard candidate is legacy-owned only when its contiguous guard table reaches the three-row floor. */
function isValidGuardMember(source: SourceFile, node: Node): boolean {
	const parent = (node as unknown as { readonly parent?: Node }).parent;
	if (parent === undefined || (!isSourceFile(parent) && !isBlock(parent))) return false;
	let current     : Node[] = []               ;
	let previousEnd : number | undefined        ;
	const flush = (): boolean => {
		const member = current.length >= 3 && current.includes(node);
		current = [];
		return member;
	};
	for (const sibling of parent.statements) {
		const detected  = detectGuard(source, sibling) !== undefined                                                ;
		const gap       = previousEnd === undefined ? "" : source.text.slice(previousEnd, sibling.getStart(source)) ;
		const continues = detected && (current.length === 0 || /^[ \t]*\r?\n[ \t]*$/u.test(gap))                    ;
		if (continues) current.push(sibling);
		else {
			if (flush()) return true;
			if (detected) current.push(sibling);
		}
		previousEnd = sibling.getEnd();
	}
	return flush();
}

function detectBracedIfHeader(source: SourceFile, node: Node): readonly RowBoundary[] | undefined {
	if (!isIfStatement(node) || node.elseStatement !== undefined || !onePhysicalLine(source, node.expression)) return undefined;
	const close = tokenAfter(source, node.expression.getEnd(), ")");
	if (close === undefined)                                                                                   return undefined;
	if (!isBlock(node.thenStatement) || isValidGuardMember(source, node))                                      return undefined;
	const open = node.thenStatement.getStart(source);
	if (source.text[open] !== "{" || !spacesOnly(source, close + 1, open))                                     return undefined;
	return [
		{ axis: "if-close-paren", from: node.expression.getEnd(), at: close, insert: true },
		{ axis: "if-open-brace", from: close + 1, at: open },
	];
}

export const bracedIfHeaderCheck: RowKind = {
	name       : "if-headers-braced"                                                         ,
	gap        : "blank"                                                                     ,
	containers : node => (isSourceFile(node) || isBlock(node)) ? node.statements : undefined ,
	detect     : detectBracedIfHeader                                                        ,
};
