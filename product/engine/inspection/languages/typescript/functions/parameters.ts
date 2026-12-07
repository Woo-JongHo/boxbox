import      {
              SyntaxKind             ,
              isFunctionDeclaration  ,
              isIdentifier           ,
              isParameterDeclaration ,
                                       } from "typescript/unstable/ast"                                         ;
import type { Node, SourceFile         } from "typescript/unstable/ast"                                         ;
import      {
              ownLineOf              ,
              physicalLine           ,
              tokenAfter
                                       } from "@/engine/inspection/languages/typescript/core/11_grid-tokens.ts" ;
import type { RowBoundary, RowKind     } from "@/engine/inspection/languages/typescript/core/13_grid-kinds.ts"  ;
import      { skipTrivia               } from "typescript/unstable/ast/scanner"                                 ;

const PARAMETER_LITERAL_KINDS = new Set<SyntaxKind>([
	SyntaxKind.StringLiteral                 ,
	SyntaxKind.RegularExpressionLiteral      ,
	SyntaxKind.NoSubstitutionTemplateLiteral ,
	SyntaxKind.TemplateHead                  ,
	SyntaxKind.TemplateMiddle                ,
	SyntaxKind.TemplateTail                  ,
	SyntaxKind.JsxText                       ,
]);

/** Validate the whole list before exposing rows, so one unsupported parameter cannot leave an alignable subset. */
function verticalFunctionParameters(source: SourceFile, node: Node): readonly Node[] | undefined {
	if (!isFunctionDeclaration(node) || node.parameters.length < 3)                                        return undefined;

	const parameters = node.parameters                                                      ;
	const open       = parameters.pos - 1                                                   ;
	const tail       = skipTrivia(source.text, parameters.end)                              ;
	const close      = source.text[tail] === "," ? skipTrivia(source.text, tail + 1) : tail ;
	if (source.text[open] !== "(" || source.text[close] !== ")")                                           return undefined;

	const lines = parameters.map(parameter => physicalLine(source, parameter.getStart(source)));
	if (lines[0]! !== physicalLine(source, open) + 1 || physicalLine(source, close) !== lines.at(-1)! + 1) return undefined;
	if (lines.some((line, index) => index > 0 && line !== lines[index - 1]! + 1))                          return undefined;
	if (parameters.some(parameter =>   !isIdentifier(parameter.name)
		                            ||  parameter.dotDotDotToken !== undefined
		                            ||  (parameter.modifiers?.length ?? 0) > 0
		                            || !ownLineOf(source, parameter, /^[ \t]*,?[ \t]*$/u))) return undefined;

	// The AST disambiguates regex literals from division after TypeScript assertions; punctuation scanning cannot.
	const literals: Node[] = [];
	const visit = (current: Node): void => {
		if (PARAMETER_LITERAL_KINDS.has(current.kind)) { literals.push(current); return; }

		current.forEachChild(child => { visit(child); return undefined; });
	};

	parameters.forEach(visit);

	let cursor = parameters.pos;

	for (const literal of literals) {
		const start = literal.kind === SyntaxKind.JsxText ? literal.pos : literal.getStart(source);
		if (start < cursor || /\/[/*]/u.test(source.text.slice(cursor, start))) return undefined;

		cursor = literal.getEnd();
	}

	if (/\/[/*]/u.test(source.text.slice(cursor, close))) return undefined;

	return [...parameters];
}

interface UnsupportedParameterList {
	readonly startLine : number ;
	readonly endLine   : number ;
	readonly rows      : number ;
	readonly reason    : string ;
}

/** Reports a vertical candidate whose whole list is deliberately outside the supported parameter boundary. */
export function unsupportedFunctionParameters(source: SourceFile, node: Node): UnsupportedParameterList | undefined {
	if (!isFunctionDeclaration(node) || node.parameters.length < 3) return undefined;

	const lines = node.parameters.map(parameter => physicalLine(source, parameter.getStart(source)));
	if (new Set(lines).size < 3 || verticalFunctionParameters(source, node) !== undefined) return undefined;

	return {
		startLine : lines[0]! + 1                                                                                                                ,
		endLine   : physicalLine(source, node.parameters.at(-1)!.getEnd() - 1) + 1                                                               ,
		rows      : node.parameters.length                                                                                                       ,
		reason    : "unsupported function parameter layout: requires contiguous single-line identifier rows without rest, modifiers or comments" ,
	};
}

function detectVerticalFunctionParameter(source: SourceFile, node: Node): readonly RowBoundary[] | undefined {
	if (!isParameterDeclaration(node) || !isIdentifier(node.name)) return undefined;

	const nameEnd    = (node.questionToken ?? node.name).getEnd() ;
	const colon      = tokenAfter(source, nameEnd, ":")           ;
	const equalsFrom = node.type?.getEnd() ?? nameEnd             ;
	const equals     = tokenAfter(source, equalsFrom, "=")        ;
	const comma      = tokenAfter(source, node.getEnd(), ",")     ;

	const boundaries: RowBoundary[] = [];

	if (colon !== undefined)  boundaries.push({ axis: "parameter-colon", from: nameEnd, at: colon });
	if (equals !== undefined) boundaries.push({ axis: "parameter-equals", from: equalsFrom, at: equals });
	if (comma !== undefined)  boundaries.push({ axis: "parameter-comma", from: node.getEnd(), at: comma });

	return boundaries;
}

export const verticalFunctionParameterCheck: RowKind = {
	name       : "vertical-function-parameters"                                 ,
	gap        : "comma"                                                        ,
	containers : node => verticalFunctionParameters(node.getSourceFile(), node) ,
	detect     : detectVerticalFunctionParameter                                ,
};
