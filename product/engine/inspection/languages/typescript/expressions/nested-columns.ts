import      {
              isArrowFunction            ,
              isAwaitExpression          ,
              isBinaryExpression         ,
              isBlock                    ,
              isCallExpression           ,
              isConditionalExpression    ,
              isExpressionStatement      ,
              isIdentifier               ,
              isObjectLiteralExpression  ,
              isParenthesizedExpression  ,
              isPropertyAccessExpression ,
              isPropertyAssignment       ,
              isSourceFile               ,
              isVariableStatement        ,
                                           } from "typescript/unstable/ast"                                         ;
import type {
              CallExpression             ,
              Node                       ,
              SourceFile
                                           } from "typescript/unstable/ast"                                         ;
import      {
              LINE_REST                  ,
              onePhysicalLine            ,
              ownLineOf                  ,
              physicalLine               ,
              tokenAfter
                                           } from "@/engine/inspection/languages/typescript/core/11_grid-tokens.ts" ;
import      { displayColumn                } from "@/engine/inspection/languages/typescript/core/13_grid-kinds.ts"  ;
import type { ResultGroup                  } from "@/engine/results/file-result.ts"                                 ;

type Anchor = { label: string; position: number };
type Row = { line: number; role: string; anchors: Anchor[]; awaitedCall?: CallExpression };

const comparisons = new Set(["===", "!==", "==", "!=", "<", ">", "<=", ">="]);

/** Compare matching AST slots only. Arguments stay opaque except for callbacks. */
function anchorsOf(source: SourceFile, expression: Node): Anchor[] {
	const anchors: Anchor[] = [];
	function visit(node: Node): void {
		if (isBinaryExpression(node)) {
			const token = node.operatorToken    ;
			const label = token.getText(source) ;
			if (!comparisons.has(label) && label !== "&&" && label !== "||") return;
			visit(node.left);
			anchors.push({ label, position: token.getStart(source) });
			visit(node.right);
		} else if (isPropertyAccessExpression(node)) {
			visit(node.expression);
			if (node.questionDotToken) anchors.push({
				label: "?." + node.name.getText(source),
				position: node.questionDotToken.getStart(source),
			});
		} else if (isCallExpression(node)) {
			const open = tokenAfter(source, node.expression.getEnd(), "(");
			if (open === undefined) return;
			visit(node.expression);
			const method = isPropertyAccessExpression(node.expression) ? node.expression.name.getText(source) : "";
			anchors.push({ label: method + "(", position: open });
			for (const arg of node.arguments) {
				if (!isArrowFunction(arg)) continue;
				anchors.push({ label: "=>", position: arg.equalsGreaterThanToken.getStart(source) });
				visit(arg.body);
			}
			anchors.push({ label: method + ")", position: node.getEnd() - 1 });
		} else if (isAwaitExpression(node)) {
			visit(node.expression);
		}
	}
	visit(expression);
	return anchors;
}

/** Compare separators by ordinal so shorter calls need no placeholder arguments. */
function argumentDrift(source: SourceFile, rows: Row[]): string[] {
	const columns = new Map<string, number>() ;
	const drift   = new Set<string>()         ;
	function check(axis: string, position: number, spacing: boolean): void {
		const column = displayColumn(source, position);
		if (!columns.has(axis)) columns.set(axis, column);
		if (!spacing || columns.get(axis) !== column) drift.add(axis);
	}
	for (const row of rows) {
		const args = row.awaitedCall?.arguments;
		if (!args?.length) continue;
		const prefix = source.text.slice(row.anchors[0].position + 1, args[0].getStart(source));
		if (/^[ \t]+$/u.test(prefix)) drift.add("first-argument");
		for (let i = 1; i < args.length; i++) {
			const end   = args[i - 1].getEnd()         ;
			const comma = tokenAfter(source, end, ",") ;
			if (comma === undefined) continue;
			const start = args[i].getStart(source)            ;
			const gap   = source.text.slice(comma + 1, start) ;
			if (!/^[ \t]*$/u.test(gap)) continue;
			check(`call-comma${i}`, comma, comma > end);
			check(`call-arg${i + 1}`, start, gap === " ");
		}
	}
	return [...drift];
}

function compare(source: SourceFile, rows: Row[], findings: ResultGroup[]): void {
	for (let start = 0; start < rows.length;) {
		const first = rows[start];

		let end = start + 1;
		while (end < rows.length && rows[end].role === first.role && rows[end].line === rows[end - 1].line + 1) end++;

		const run = rows.slice(start, end);
		start = end;
		if (run.length < 2) continue;

		const drift = first.anchors.filter((anchor, slot) => {
			const column = displayColumn(source, anchor.position);
			return run.some(row => displayColumn(source, row.anchors[slot].position) !== column);
		});
		const axes = drift.map(anchor => anchor.label);
		if (first.awaitedCall) axes.push(...argumentDrift(source, run));
		if (!axes.length) continue;
		findings.push({
			kind      : "nested-expression-columns" ,
			startLine : first.line + 1              ,
			endLine   : first.line + run.length     ,
			rows      : run.length                  ,
			axes,
			state  : "SUGGEST"                                                 ,
			edits  : 0                                                         ,
			reason : `Review matching expression columns: ${axes.join(", ")}.` ,
		});
	}
}

/** A result selector and a nullish fallback do not change the callback's role. */
function callbackCall(source: SourceFile, value: Node): CallExpression | undefined {
	if (isBinaryExpression(value) && value.operatorToken.getText(source) === "??") value = value.left;
	while (isPropertyAccessExpression(value)) value = value.expression;
	if (!isCallExpression(value) || !isPropertyAccessExpression(value.expression)) return undefined;
	if (value.arguments.length !== 1 || !isArrowFunction(value.arguments[0])) return undefined;
	return value;
}

function callbackAnchors(source: SourceFile, call: CallExpression): Anchor[] {
	const callback = call.arguments[0]                                 ;
	const open     = tokenAfter(source, call.expression.getEnd(), "(") ;
	if (open === undefined || !callback || !isArrowFunction(callback)) return [];
	return [
		{ label : "("  , position : open                                             },
		{ label : "=>" , position : callback.equalsGreaterThanToken.getStart(source) },
		{ label : ")"  , position : call.getEnd() - 1                                },
	];
}

function unwrapParentheses(node: Node): Node {
	while (isParenthesizedExpression(node)) node = node.expression;
	return node;
}

/** Separating a conditional may change evaluation order, so only suggest extraction. */
function suggestConditionalObjectArguments(source: SourceFile, call: CallExpression, findings: ResultGroup[]): void {
	for (const argument of call.arguments) {
		const object = unwrapParentheses(argument);
		if (!isObjectLiteralExpression(object)) continue;

		for (const property of object.properties) {
			if (!isPropertyAssignment(property)) continue;
			const value = unwrapParentheses(property.initializer);
			if (!isConditionalExpression(value)) continue;
			if (!isObjectLiteralExpression(unwrapParentheses(value.whenTrue))
				&& !isObjectLiteralExpression(unwrapParentheses(value.whenFalse))) continue;

			const startLine = physicalLine(source, property.getStart(source)) + 1 ;
			const endLine   = physicalLine(source, property.getEnd() - 1) + 1     ;
			findings.push({
				kind    : "conditional-object-argument" ,
				context : "PropertyAssignment"          ,
				startLine                               ,
				endLine                                 ,
				rows   : endLine - startLine + 1                                                                          ,
				axes   : []                                                                                               ,
				state  : "SUGGEST"                                                                                        ,
				edits  : 0                                                                                                ,
				reason : "Consider a named value for this conditional object before the call. Preserve evaluation order." ,
			});
		}
	}
}

/** Report only the outer selector, including when its fallback is parenthesized. */
function suggestConditionalChain(source: SourceFile, node: Node, findings: ResultGroup[]): void {
	let parent = node.parent;
	while (isParenthesizedExpression(parent)) parent = parent.parent;
	if (isConditionalExpression(parent) || !onePhysicalLine(source, node))          return;

	let rows   = 0    ;
	let branch = node ;
	while (isConditionalExpression(branch)) {
		rows++;
		branch = unwrapParentheses(branch.whenFalse);
	}
	if (rows < 3)                                                                   return;

	const start = node.getStart(source);
	if (displayColumn(source, node.getEnd()) - displayColumn(source, start) <= 120) return;

	const line = physicalLine(source, start) + 1;
	findings.push({
		kind      : "conditional-chain-compressed" ,
		context   : "ConditionalExpression"        ,
		startLine : line                           ,
		endLine   : line                           ,
		rows,
		axes   : []                                                                           ,
		state  : "SUGGEST"                                                                    ,
		edits  : 0                                                                            ,
		reason : "Place each condition on its own row, preserving order and lazy evaluation." ,
	});
}

/** Each owner starts a fresh run. No edits or automatic alignment keys are produced. */
export function suggestNestedColumns(source: SourceFile, node: Node, findings: ResultGroup[]): void {
	if (isConditionalExpression(node)) return suggestConditionalChain(source, node, findings);
	if (!isSourceFile(node) && !isBlock(node) && !isBinaryExpression(node) && !isCallExpression(node)) return;
	const rows: Row[] = [];
	function add(expression: Node, context: string): void {
		if (!onePhysicalLine(source, expression)) return;
		const callback   = callbackCall(source, expression)                                         ;
		const awaited    = isAwaitExpression(expression) ? expression.expression : undefined        ;
		const directCall = awaited && isCallExpression(awaited) && isIdentifier(awaited.expression) ;
		if (!callback && !isBinaryExpression(expression) && !directCall) return;

		const anchors = callback ? callbackAnchors(source, callback) : anchorsOf(source, expression);
		if (callback && isPropertyAccessExpression(callback.expression)) {
			context += ":callback:" + callback.expression.expression.getText(source);
		}
		if (!anchors.length) return;
		const start = expression.getStart(source);

		const role = JSON.stringify([context, displayColumn(source, start), ...anchors.map(anchor => anchor.label)]);
		rows.push({ line: physicalLine(source, start), role, anchors, awaitedCall: directCall ? awaited : undefined });
	}
	if (isSourceFile(node) || isBlock(node)) {
		for (const statement of node.statements) {
			if (!ownLineOf(source, statement, LINE_REST)) continue;
			if (isVariableStatement(statement) && statement.declarationList.declarations.length === 1) {
				const value = statement.declarationList.declarations[0].initializer;
				if (value) add(value, "declaration");
			} else if (isExpressionStatement(statement) && isBinaryExpression(statement.expression)) {
				const assignment = statement.expression;
				if (assignment.operatorToken.getText(source) === "=") add(assignment.right, "assignment");
			}
		}
	} else if (isBinaryExpression(node)) {
		const operator = node.operatorToken.getText(source);
		if ((operator !== "&&" && operator !== "||") || onePhysicalLine(source, node)) return;
		if (isBinaryExpression(node.parent) && node.parent.operatorToken.kind === node.operatorToken.kind) return;
		function flatten(operand: Node): void {
			if (!isBinaryExpression(operand)) return;
			const token = operand.operatorToken.getText(source);
			if (token === operator) {
				flatten(operand.left);
				flatten(operand.right);
			} else if (comparisons.has(token)) add(operand, operator);
		}
		flatten(node);
	} else if (isCallExpression(node)) {
		suggestConditionalObjectArguments(source, node, findings);
		if (onePhysicalLine(source, node)) return;
		if (isPropertyAccessExpression(node.parent) && isCallExpression(node.parent.parent)) return;
		let call = node;
		while (isPropertyAccessExpression(call.expression)) {
			const method = call.expression                                                         ;
			const start  = method.name.getStart(source)                                            ;
			const line   = physicalLine(source, start)                                             ;
			const prefix = source.text.slice(source.getPositionOfLineAndCharacter(line, 0), start) ;
			if (call.arguments.length === 1 && line === physicalLine(source, call.getEnd() - 1) && /^[ \t]*\.$/u.test(prefix)) {
				const anchors = callbackAnchors(source, call);
				if (anchors.length) rows.push({ line, role: "callback:" + displayColumn(source, start), anchors });
			}
			if (!isCallExpression(method.expression)) break;
			call = method.expression;
		}
		rows.reverse();
	}
	compare(source, rows, findings);
}
