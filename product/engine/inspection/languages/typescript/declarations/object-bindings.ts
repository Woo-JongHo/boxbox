import      {
              isBindingElement       ,
              isBlock                ,
              isIdentifier           ,
              isObjectBindingPattern ,
              isSourceFile           ,
              isVariableDeclaration  ,
              isVariableStatement    ,
                                       } from "typescript/unstable/ast"                                         ;
import type { Node, SourceFile         } from "typescript/unstable/ast"                                         ;
import      { displayWidth             } from "@/engine/inspection/tables/display-width.ts"                     ;
import type { ResultGroup              } from "@/engine/results/file-result.ts"                                 ;
import      {
              LINE_REST              ,
              onePhysicalLine        ,
              ownLineOf              ,
              physicalLine           ,
              spacesOnly             ,
              tokenAfter
                                       } from "@/engine/inspection/languages/typescript/core/11_grid-tokens.ts" ;
import      { COMMA_REST, displayColumn } from "@/engine/inspection/languages/typescript/core/13_grid-kinds.ts"  ;
import type { RowBoundary, RowKind     } from "@/engine/inspection/languages/typescript/core/13_grid-kinds.ts"  ;

/** Only plain names and a final rest binding participate. Never rewrite the expression being read. */
function simpleBinding(node: Node) {
	if (!isObjectBindingPattern(node) || !isVariableDeclaration(node.parent) || node.parent.name !== node) return false;
	return node.elements.length > 0 && node.elements.every(element =>
		element.name && isIdentifier(element.name) && !element.propertyName && !element.initializer);
}

/** Ignore padding from a previous alignment when deciding whether to suggest a split. */
function singleLineBinding(source: SourceFile, node: Node) {
	if (!isVariableStatement(node) || node.declarationList.declarations.length !== 1)                          return;
	const declaration = node.declarationList.declarations[0]! ;
	const name        = declaration.name                      ;
	if (!isObjectBindingPattern(name) || !simpleBinding(name) || !declaration.initializer || declaration.type) return;
	if (!ownLineOf(source, node, LINE_REST) || name.getText(source).includes("/*"))                            return;

	const width = displayWidth(name.elements.map(element => element.getText(source)).join(", "));
	return { list: node.declarationList, name, long: name.elements.length > 1 && width > 80 };
}

function verticalBindings(source: SourceFile, node: Node) {
	if (!isObjectBindingPattern(node) || !simpleBinding(node) || node.elements.length < 3 || onePhysicalLine(source, node)) return;
	if (/\/[*/]/u.test(node.getText(source)) || !node.elements.every(element => ownLineOf(source, element, COMMA_REST))) return;
	const starts = node.elements.map(element => displayColumn(source, element.getStart(source)));
	return { elements: node.elements, aligned: new Set(starts).size === 1 };
}

export function suggestBindingLayout(source: SourceFile, node: Node, suggestions: ResultGroup[]) {
	const binding  = singleLineBinding(source, node) ;
	const vertical = verticalBindings (source, node) ;
	if (!binding?.long && (!vertical || vertical.aligned)) return;
	suggestions.push({
		kind      : vertical ? "object-binding-indentation" : "object-binding-compressed" ,
		context   : vertical ? "ObjectBindingPattern" : "VariableStatement"               ,
		startLine : physicalLine(source, node.getStart(source)) + 1                       ,
		endLine   : physicalLine(source, node.getEnd() - 1) + 1                           ,
		rows      : vertical?.elements.length ?? 1                                        ,
		axes      : []                                                                    ,
		state     : "SUGGEST"                                                             ,
		edits     : 0                                                                     ,
		reason: vertical
			? "Align binding names and the rest element at the same left edge."
			: "Place each binding on its own line and keep the rest element last.",
	});
}

function declaration(source: SourceFile, node: Node): RowBoundary[] | undefined {
	const binding = singleLineBinding(source, node);
	if (!binding || binding.long)                                                                 return;
	const { list, name } = binding;
	const keyword = list.getStart(source)                  ;
	const open    = name.getStart(source)                  ;
	const first   = name.elements[0]!.getStart(source)     ;
	const close   = name.getEnd() - 1                      ;
	const last    = name.elements.at(-1)!.getEnd()         ;
	const equals  = tokenAfter(source, name.getEnd(), "=") ;
	const semi    = tokenAfter(source, list.getEnd(), ";") ;
	const prefix  = source.text.slice(keyword, open)       ;
	if (!/^(?:const|let|var)[ \t]*$/u.test(prefix) || equals === undefined || semi === undefined) return;
	const tail = tokenAfter(source, last, ",")        ;
	const end  = tail === undefined ? last : tail + 1 ;
	if (!spacesOnly(source, open + 1, first) || !spacesOnly(source, end, close))                  return;
	return [
		{ axis : "open-brace"    , from : keyword + prefix.trimEnd().length , at : open   },
		{ axis : "binding-start" , from : open + 1                          , at : first  },
		{ axis : "close-brace"   , from : end                               , at : close  },
		{ axis : "equals"        , from : name.getEnd()                     , at : equals },
		{ axis : "semicolon"     , from : list.getEnd()                     , at : semi   },
	];
}

export const objectBindingCheck: RowKind = {
	name       : "object-binding-declarations"                                             ,
	gap        : "blank"                                                                   ,
	containers : node => isSourceFile(node) || isBlock(node) ? node.statements : undefined ,
	detect     : declaration                                                               ,
	minRows    : () => 2                                                                   ,
};

/** A rest element has a start column but never gains a trailing comma. */
function verticalElement(source: SourceFile, node: Node): RowBoundary[] | undefined {
	if (!isBindingElement(node)) return;
	const start                     = node.getStart(source)                                                  ;
	const comma                     = tokenAfter(source, node.getEnd(), ",")                                 ;
	const boundaries: RowBoundary[] = [{ axis: "binding-start", from: start, at: start, measureOnly: true }] ;
	if (comma !== undefined) boundaries.push({ axis: "comma", from: node.getEnd(), at: comma });
	return boundaries;
}

export const verticalBindingCheck: RowKind = {
	name       : "vertical-object-bindings" ,
	gap        : "comma"                    ,
	containers : node => {
		if (!isObjectBindingPattern(node)) return;
		const vertical = verticalBindings(node.getSourceFile(), node);
		return vertical?.aligned ? vertical.elements : undefined;
	},
	detect     : verticalElement            ,
};
