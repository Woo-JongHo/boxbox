import      {
              isArrowFunction         ,
              isCallExpression        ,
              isIdentifier            ,
              isJsxAttribute          ,
              isJsxAttributes         ,
              isJsxElement            ,
              isJsxExpression         ,
              isJsxFragment           ,
              isJsxSelfClosingElement ,
              isJsxSpreadAttribute    ,
              isJsxText               ,
              isStringLiteral         ,
                                        } from "typescript/unstable/ast"                                         ;
import type { Node, SourceFile          } from "typescript/unstable/ast"                                         ;
import      {
              onePhysicalLine         ,
              physicalLine            ,
              ownLineOf               ,
              spacesOnly              ,
              tokenAfter
                                        } from "@/engine/inspection/languages/typescript/core/11_grid-tokens.ts" ;
import      { callLayer, callSignature  } from "@/engine/inspection/languages/typescript/core/13_grid-kinds.ts"  ;
import type { RowBoundary, RowKind      } from "@/engine/inspection/languages/typescript/core/13_grid-kinds.ts"  ;
import      { displayWidth              } from "@/engine/inspection/tables/display-width.ts"                     ;
import type { ResultGroup               } from "@/engine/results/file-result.ts"                                 ;

/** Only JSX content counts. Moving text or inserting whitespace can change rendering. */
export function suggestCompressedJsx(source: SourceFile, node: Node, findings: ResultGroup[]): void {
	if (!isJsxElement(node) && !isJsxFragment(node))                                                  return;
	if (!onePhysicalLine(source, node))                                                               return;

	const line = physicalLine(source, node.getStart(source)) + 1;
	if (findings.some(group => group.kind === "jsx-children-compressed" && group.startLine === line)) return;

	const start = isJsxElement(node) ? node.openingElement.getEnd() : node.openingFragment.getEnd()                 ;
	const end   = isJsxElement(node) ? node.closingElement.getStart(source) : node.closingFragment.getStart(source) ;
	if (displayWidth(source.text.slice(start, end)) <= 120)                                           return;

	let rows = 0;
	function count(child: Node): void {
		if (isJsxAttributes(child)) return;
		if (isJsxElement(child) || isJsxSelfClosingElement(child)) rows++;
		child.forEachChild(count);
	}
	node.children.forEach(count);
	if (rows < 3) return;

	findings.push({
		kind      : "jsx-children-compressed" ,
		startLine : line                      ,
		endLine   : line                      ,
		rows,
		axes   : []                                                                                       ,
		state  : "SUGGEST"                                                                                ,
		edits  : 0                                                                                        ,
		reason : "Consider separate rows for nested JSX elements. Preserve rendered text and whitespace." ,
	});
}

/** Keep actual JSX content as a barrier. The row gap still rejects intervening blank lines. */
function siblings(node: Node) {
	if (!isJsxElement(node) && !isJsxFragment(node)) return;
	return node.children.filter(child => !isJsxText(child) || !child.containsOnlyTriviaWhiteSpaces);
}

function spreadRow(source: SourceFile, node: Node): RowBoundary[] | undefined {
	if (!isJsxSelfClosingElement(node) || node.typeArguments || !ownLineOf(source, node, /^[ \t]*$/u))    return;
	const [spread, extra] = node.attributes.properties;
	if (!spread || extra)                                                                                 return;
	if (!isJsxSpreadAttribute(spread) || !isIdentifier(spread.expression))                                return;
	const start = spread.getStart(source) ;
	const close = node.getEnd() - 2       ;
	if (!spacesOnly(source, node.tagName.getEnd(), start) || !spacesOnly(source, spread.getEnd(), close)) return;
	return [
		{ axis: "jsx-attribute", from: node.tagName.getEnd(), at: start },
		{ axis: "jsx-close", from: spread.getEnd(), at: close },
	];
}

/** A literal attribute followed by a zero-argument arrow with a direct call. */
function handler(node: Node) {
	if (!isJsxElement(node)) return;
	const tag = node.openingElement;
	const [label, event, extra] = tag.attributes.properties;
	if (!label || !event || extra                                ) return;
	if (!isJsxAttribute(label) || !isJsxAttribute(event)         ) return;
	if (!label.initializer || !isStringLiteral(label.initializer)) return;
	if (!event.initializer || !isJsxExpression(event.initializer)) return;
	const arrow = event.initializer.expression;
	if (!arrow || !isArrowFunction(arrow))                        return;
	if (arrow.parameters.length || !isCallExpression(arrow.body)) return;
	const call = arrow.body;
	if (!isIdentifier(call.expression) || call.questionDotToken)  return;
	return { tag, label, event, arrow, call };
}

function handlerRow(source: SourceFile, node: Node): RowBoundary[] | undefined {
	const row = handler(node);
	if (!row || !ownLineOf(source, node, /^[ \t]*$/u) || /\/[*/]/u.test(row.tag.getText(source))) return;
	const { label, event, arrow, call } = row;
	const layer = callLayer(source, call)                       ;
	const at    = arrow.equalsGreaterThanToken.getStart(source) ;
	const from  = arrow.getStart(source) + 2                    ;
	if (!layer || !spacesOnly(source, label.getEnd(), event.getStart(source)))                    return;
	if (!arrow.getText(source).startsWith("()") || !spacesOnly(source, from, at))                 return;
	return [
		{ axis: "jsx-attribute", from: label.getEnd(), at: event.getStart(source) },
		{ axis: "jsx-arrow", from, at },
		{ axis: "jsx-handler", from: at + 2, at: call.getStart(source) },
		...layer,
	];
}

export const jsxSpreadCheck: RowKind = {
	name       : "jsx-spread-elements" ,
	gap        : "blank"               ,
	containers : siblings              ,
	detect     : spreadRow             ,
};

export const jsxHandlerCheck: RowKind = {
	name       : "jsx-handler-elements"      ,
	gap        : "blank"                     ,
	containers : siblings                    ,
	detect     : handlerRow                  ,
	layerCall  : node => handler(node)?.call ,
	runKey(source, node) {
		const { tag, label, event, call } = handler(node)!;
		return [tag.tagName, label.name, event.name].map(item => item.getText(source)).join(" ") + " " + callSignature(source, call);
	},
};

/** Attribute gaps alone are writable. A comment or a second attribute on the line ends the run. */
function attributeRow(source: SourceFile, node: Node): RowBoundary[] | undefined {
	if (!isJsxAttribute(node) || !node.initializer || !isIdentifier(node.name))    return;
	if (!ownLineOf(source, node, /^[ \t]*$/u))                                     return;
	const start = node.getStart(source)                            ;
	const line  = source.getLineAndCharacterOfPosition(start).line ;
	if (!spacesOnly(source, source.getPositionOfLineAndCharacter(line, 0), start)) return;
	const end = node.name.getEnd();

	const equals = tokenAfter(source, end, "=");
	if (equals === undefined)                                                      return;
	const value = node.initializer.getStart(source);
	if (!spacesOnly(source, equals + 1, value))                                    return;
	return [
		{ axis: "equals", from: end, at: equals },
		{ axis: "jsx-value", from: equals + 1, at: value },
	];
}

/** Use the outer JSX brace and the direct callback token, never a nested arrow. */
function expressionColumns(source: SourceFile, node: Node) {
	if (!isJsxAttribute(node) || !node.initializer || !isJsxExpression(node.initializer)) return;
	const value      = node.initializer ;
	const expression = value.expression ;
	if (!expression || value.getText(source).includes("/*"))                              return;
	const from = expression.getEnd()                  ;
	const at   = tokenAfter       (source, from, "}") ;
	if (at !== value.getEnd() - 1)                                                        return;
	const close: RowBoundary = { axis: "jsx-expression-close", from, at, insert: true };
	if (!isArrowFunction(expression) || !/^on[A-Z]/u.test(node.name.getText(source)))     return { close };
	const token = expression.equalsGreaterThanToken ;
	const arrow = token.getStart(source)            ;
	let end     = arrow                             ;
	while (end > expression.getStart(source) && /[ \t]/u.test(source.text[end - 1]!)) end--;
	return { close, arrow: { from: end, at: arrow }, body: { from: token.getEnd(), at: expression.body.getStart(source) } };
}

export const jsxAttributeCheck: RowKind = {
	name       : "jsx-attributes"                                            ,
	gap        : "blank"                                                     ,
	containers : node => isJsxAttributes(node) ? node.properties : undefined ,
	detect     : attributeRow                                                ,
	refineRun(source, _kind, run) {
		const columns    = run.map(row => expressionColumns(source, row.node)) ;
		const alignClose = columns.filter(Boolean).length >= 3                 ;
		let group        = 0                                                   ;
		return run.map((row, index) => {
			const entry = columns[index];
			if (!entry) return row;
			const boundaries = [...row.boundaries];
			if (entry.arrow && entry.body) {
				const previous = columns[index - 1]?.arrow;
				if (!previous) group++;
				if (previous || columns[index + 1]?.arrow) {
					boundaries.push({ axis: `jsx-arrow${group}`, ...entry.arrow });
					boundaries.push({ axis: `jsx-handler${group}`, ...entry.body });
				}
			}
			if (alignClose) boundaries.push(entry.close);
			return { ...row, boundaries };
		});
	},
};
