/** Shared TypeScript row contracts, grouping and nested layout calculations. */
import      {
              NodeFlags                  ,
              SyntaxKind                 ,
              isArrayLiteralExpression   ,
              isAwaitExpression          ,
              isCallExpression           ,
              isExpressionStatement      ,
              isIdentifier               ,
              isNewExpression            ,
              isObjectLiteralExpression  ,
              isPropertyAccessExpression ,
              isPropertyAssignment       ,
              isVariableStatement        ,
                                           } from "typescript/unstable/ast"                                           ;
import type {
              Node                       ,
              ObjectLiteralExpression    ,
              PropertyAssignment         ,
              SourceFile                 ,
                                           } from "typescript/unstable/ast"                                           ;
import      {
              hasUnreportedComment       ,
              spacesOnly                 ,
              syntaxKindName             ,
              tokenAfter                 ,
                                           } from "@/engine/inspection/languages/typescript/core/11_grid-tokens.ts"   ;
import      {
              TYPESCRIPT_LAYOUT_POLICY   ,
              validateLayoutAxisNotes
                                           } from "@/engine/inspection/languages/typescript/core/14_layout-policy.ts" ;
import      { displayWidth                 } from "@/engine/inspection/tables/display-width.ts"                       ;

export interface RowBoundary {
	readonly axis : string ;
	readonly from : number ;
	readonly at   : number ;
	/** true for an insert axis with no minimum gap (`(`, `)`, `):`, `":`, `//`, layer `,`); false for a gap axis that keeps at least one space. */
	readonly insert? : boolean;
	/** Align the token currently at `at`, while replacing the whitespace interval from `from` (used by physical-line prefixes). */
	readonly alignAt?: boolean;
	/** Virtual display column used by an absent fixed-width slot such as unary `!`. */
	readonly alignColumn?: number;
	/** Contributes a virtual anchor to the target column without owning an editable whitespace interval. */
	readonly measureOnly?: boolean;
	/** Removes whitespace at this boundary without adding an alignment column to the group. */
	readonly compact?: boolean;
	/** Per-boundary minimum display-width gap; defaults to zero for insert axes and one for ordinary gap axes. */
	readonly minimumGap?: number;
	/** The nested cell this boundary belongs to: `"call"`, or a named literal list (`list:value`, `list:arg2`, `list:matcher-arg1`). A layer is kept only when every row of the run has it in the same shape. */
	readonly layer?  : LayerTag;
}

/** Which nested cell a boundary belongs to: the compatible call layer, an outer call envelope, a subscript, or a named list slot. */
export type LayerTag = "call" | "call-envelope" | "nested-expression" | "subscript" | `list:${string}`;

/** One literal list a list slot may align: the open bracket position, the item nodes, the close bracket position. */
export interface ListCell {
	readonly open  : number          ;
	readonly items : readonly Node[] ;
	readonly close : number          ;
}

export type GapRule = "blank" | "comma";

export interface RowKind {
	readonly name       : string                                                                 ;
	readonly gap        : GapRule | RegExp                                                       ;
	readonly containers : (node: Node, seen: ReadonlySet<Node>) => readonly Node[] | undefined   ;
	readonly detect     : (source: SourceFile, node: Node) => readonly RowBoundary[] | undefined ;
	/** Optional structural key that splits adjacent detected rows into compatible subgroups. */
	readonly runKey?    : (source: SourceFile, node: Node) => string | undefined;
	/** Changes the reported name depending on the detected rows (e.g. declaration-equals when aligning the `=` axis). */
	readonly groupName? : (run: readonly DetectedRow[]) => string;
	/** Row floor for this run when it differs from the general floor (user-confirmed: `=` declaration tables from 2 rows). */
	readonly minRows?   : (run: readonly DetectedRow[]) => number | undefined;
	/** The row's nested call (declaration value, call-statement subject argument) whose `(`, `,`, `)` form the call layer. */
	readonly layerCall? : (node: Node) => Node | undefined;
	/** Custom grouping for syntax that requires more than consecutive sibling rows. */
	readonly selectRuns?: (source: SourceFile, siblings: readonly Node[]) => readonly (readonly DetectedRow[])[];
	/** Whether a consecutive run qualifies for this check. */
	readonly acceptRun?: (source: SourceFile, run: readonly DetectedRow[]) => boolean;
	/** Specializes the nested boundaries for a run before measuring it. */
	readonly refineRun?: (source: SourceFile, kind: RowKind, run: readonly DetectedRow[]) => readonly DetectedRow[];
	/** Exclude rows that a higher-priority check already owns. */
	readonly ignoreClaimedRows?: true;
	/** Report exact participating lines for runs that may bridge other statements. */
	readonly recordRowLines?: true;
	/** Claim candidate rows before the size check, or accepted rows or their owner afterward. */
	readonly claim?: "candidates" | "rows" | "container";
}

export function displayColumn(source: SourceFile, position: number): number {
	const { line } = source.getLineAndCharacterOfPosition(position);
	return displayWidth(source.text.slice(source.getPositionOfLineAndCharacter(line, 0), position));
}

export const COMMA_REST = /^[ \t]*,?[ \t]*(?:\/\/.*)?$/u ;
/** A call or `new` expression with at least one argument, looking through `await`; undefined otherwise. */
function callWithArguments(node: Node | undefined): Node | undefined {
	if (node === undefined)                                               return undefined;
	const current = isAwaitExpression(node) ? node.expression : node;
	if (isCallExpression(current) && current.arguments.length > 0)        return current;
	if (isNewExpression(current) && (current.arguments?.length ?? 0) > 0) return current;
	return undefined;
}

export function callArguments(call: Node): readonly Node[] {
	return (call as unknown as { readonly arguments?: readonly Node[] }).arguments ?? [];
}

/** The call a declaration's value consists of, as in `const STATES = new Set([...]) ;`. */
export function declarationCall(node: Node): Node | undefined {
	if (!isVariableStatement(node)) return undefined;
	return callWithArguments(node.declarationList.declarations[0]?.initializer);
}

/** The call inside a call statement's subject, as `preservesTokens(a, b)` in `expect(preservesTokens(a, b)).toBe(false);`. */
export function subjectCall(node: Node): Node | undefined {
	if (!isExpressionStatement(node))                                                        return undefined;

	const expression = unwrapExpression(node.expression);
	if (!isCallExpression(expression) || !isPropertyAccessExpression(expression.expression)) return undefined;

	let subject: Node = expression.expression.expression;

	while (isPropertyAccessExpression(subject)) subject = subject.expression;
	if (!isCallExpression(subject) || subject.arguments.length !== 1)                        return undefined;

	const argument = subject.arguments[0]!;

	return isCallExpression(argument) && argument.arguments.length > 0 ? argument : undefined;
}

/**
 * Layer 2 — the call cell: `(` at its column, each top-level argument `,` right after the widest argument, one
 * space before the next argument, and `)` right after the widest last argument. Undefined when the call carries
 * type arguments, a trailing comma or anything but spaces between the tokens.
 */
export function callLayer(source: SourceFile, call: Node): readonly RowBoundary[] | undefined {
	if ((call as unknown as { readonly typeArguments?: unknown }).typeArguments) return undefined;

	const callee = (call as unknown as { readonly expression: Node }).expression ;
	const open   = tokenAfter(source, callee.getEnd(), "(")                      ;
	const items  = callArguments(call)                                           ;
	if (open === undefined || items.length === 0)                                return undefined;

	const boundaries: RowBoundary[] = [{ axis: "call-open-paren", from: open, at: open, insert: true, layer: "call" }];

	for (let index = 0; index + 1 < items.length; index += 1) {
		const end   = items[index]!.getEnd()             ;
		const comma = tokenAfter(source, end, ",")       ;
		const next  = items[index + 1]!.getStart(source) ;
		if (comma === undefined || !spacesOnly(source, comma + 1, next)) return undefined;

		boundaries.push({ axis: `call-comma${index + 1}`, from: end, at: comma, insert: true, layer: "call" });
		boundaries.push({ axis: `call-arg${index + 2}`, from: comma + 1, at: next, layer: "call" });
	}

	const last  = items.at(-1)!.getEnd()        ;
	const close = tokenAfter(source, last, ")") ;
	if (close === undefined || close !== call.getEnd() - 1)                      return undefined;

	boundaries.push({ axis: "call-close-paren", from: last, at: close, insert: true, layer: "call" });

	return boundaries;
}

export const COMPARISON_OPERATORS = new Set(["==", "===", "!=", "!=="]);

/** Nested equality/conditional axes of one call argument. Parentheses are opaque and comparison tokens stay indivisible. */
export function nestedExpressionBoundaries(source: SourceFile, node: Node, argument: number): readonly RowBoundary[] {
	const boundaries: RowBoundary[] = [] ;
	let comparison                  = 0  ;
	let conditional                 = 0  ;

	const visit = (current: Node): void => {
		const kind = syntaxKindName(current);
		if (kind === "ParenthesizedExpression") return;
		if (kind === "ConditionalExpression") {
			const expression = current as unknown as {
				readonly condition     : Node ;
				readonly questionToken : Node ;
				readonly whenTrue      : Node ;
				readonly colonToken    : Node ;
				readonly whenFalse     : Node ;
			};
			conditional += 1;
			const suffix = `${argument}-${conditional}`;
			boundaries.push(
				{ axis: `conditional-question${suffix}`, from: expression.condition.getEnd(), at: expression.questionToken.getStart(source), layer: "nested-expression" },
				{ axis: `conditional-true${suffix}`, from: expression.questionToken.getEnd(), at: expression.whenTrue.getStart(source), layer: "nested-expression" }     ,
				{ axis: `conditional-colon${suffix}`, from: expression.whenTrue.getEnd(), at: expression.colonToken.getStart(source), layer: "nested-expression" }       ,
				{ axis: `conditional-false${suffix}`, from: expression.colonToken.getEnd(), at: expression.whenFalse.getStart(source), layer: "nested-expression" }      ,
			);
			visit(expression.condition);
			visit(expression.whenTrue);
			visit(expression.whenFalse);
			return;
		}
		if (kind !== "BinaryExpression") return;
		const expression = current as unknown as { readonly left: Node; readonly operatorToken: Node; readonly right: Node } ;
		const operator   = source.text.slice(expression.operatorToken.getStart(source), expression.operatorToken.getEnd())   ;
		if (!COMPARISON_OPERATORS.has(operator)) return;
		comparison += 1;
		const suffix = `${argument}-${comparison}`;
		boundaries.push(
			{ axis: `comparison-operator${suffix}`, from: expression.left.getEnd(), at: expression.operatorToken.getStart(source), layer: "nested-expression" },
			{ axis: `comparison-right${suffix}`, from: expression.operatorToken.getEnd(), at: expression.right.getStart(source), layer: "nested-expression" },
		);
	};

	visit(node);
	return boundaries;
}

/** Nested axes are exposed only through a complete same-call declaration layer. */
export function callExpressionLayers(source: SourceFile, call: Node): readonly RowBoundary[] {
	return callArguments(call).flatMap((argument, index) => nestedExpressionBoundaries(source, argument, index + 1));
}

/** A list item the list layer may pad: a string, number or boolean literal. Identifiers and calls keep the list compact. */
export function isLiteralItem(node: Node): boolean {
	return   node.kind === SyntaxKind.StringLiteral
          || node.kind === SyntaxKind.NumericLiteral
          || node.kind === SyntaxKind.TrueKeyword
          || node.kind === SyntaxKind.FalseKeyword;
}

/** An object item of the list layer: a `name: literal` property whose name text must match across rows. */
function isNamedProperty(node: Node): boolean {
	if (!isPropertyAssignment(node)) return false;
	const name = syntaxKindName((node as PropertyAssignment).name);
	return name === "Identifier" || name === "StringLiteral";
}

/** The literal list a node consists of: an array of literals or an object of literal properties; undefined otherwise. */
function literalListOf(source: SourceFile, node: Node): ListCell | undefined {
	if (isArrayLiteralExpression(node)) {
		const elements = node.elements;
		if (elements.length === 0 || !elements.every(isLiteralItem)) return undefined;
		return { open: node.getStart(source), items: [...elements], close: node.getEnd() - 1 };
	}
	const object = objectLiteralOf(node);
	if (object === undefined) return undefined;
	const properties = [...object.properties];
	if (properties.length === 0 || !properties.every(isNamedProperty)) return undefined;
	return { open: object.getStart(source), items: properties, close: object.getEnd() - 1 };
}

/**
 * Layer 3 — one list cell: the bracket at its column, each item `,` right after the widest item, the next item one
 * space later, and the closing bracket right after the widest last item. Empty when a comma, the closing bracket or
 * the spacing between them is missing (trailing comma, multi-line list).
 */
export function itemLayer(source: SourceFile, cell: ListCell, prefix: string, tag: LayerTag): readonly RowBoundary[] {
	const boundaries: RowBoundary[] = [{ axis: `${prefix}-open`, from: cell.open, at: cell.open, insert: true, layer: tag }];
	for (let index = 0; index + 1 < cell.items.length; index += 1) {
		const end   = cell.items[index]!.getEnd()             ;
		const comma = tokenAfter(source, end, ",")            ;
		const next  = cell.items[index + 1]!.getStart(source) ;
		if (comma === undefined || !spacesOnly(source, comma + 1, next)) return [];
		boundaries.push({ axis: `${prefix}-comma${index + 1}`, from: end, at: comma, insert: true, layer: tag });
		boundaries.push({ axis: `${prefix}-el${index + 2}`, from: comma + 1, at: next, layer: tag });
	}
	const last  = cell.items.at(-1)!.getEnd()                       ;
	const close = tokenAfter(source, last, source.text[cell.close]) ;
	if (close === undefined || close !== cell.close) return [];
	boundaries.push({ axis: `${prefix}-close`, from: last, at: close, insert: true, layer: tag });
	return boundaries;
}

/** The nested call of a row by kind name — the same call `layerCall` selects. */
export function kindLayerCall(kindName: string, node: Node): Node | undefined {
	if (kindName === "declaration") return declarationCall(node)      ;
	if (kindName === "call-statements") return subjectCall(node)      ;
	return undefined                                                  ;
}

/** The right-hand matcher call of a call statement, as `.toBe(false)` in `expect(x).toBe(false);`. */
function matcherCallOf(node: Node): Node | undefined {
	if (!isExpressionStatement(node)) return undefined                 ;
	const expression = unwrapExpression(node.expression)               ;
	return isCallExpression(expression) && isPropertyAccessExpression(expression.expression) ? expression : undefined;
}

/** The declaration's own value when it is a literal list, as `const STATES = ["PASS", "FIXABLE"] ;`. */
function declarationValueList(source: SourceFile, node: Node): ListCell | undefined {
	if (!isVariableStatement(node)) return undefined                        ;
	const initializer = node.declarationList.declarations[0]?.initializer   ;
	return initializer === undefined ? undefined : literalListOf(source, initializer);
}

/** The literal list slots of one row: each layered-call argument, the declaration value itself, and the matcher arguments. */
export function rowListCells(source: SourceFile, kindName: string, node: Node): ReadonlyMap<LayerTag, ListCell> {
	const cells = new Map<LayerTag, ListCell>();
	if (kindName === "call-statements") {
		const matcher = matcherCallOf(node);
		if (matcher) for (const [index, argument] of callArguments(matcher).entries()) {
			const cell = literalListOf(source, argument)                             ;
			if (cell) cells.set(`list:matcher-arg${index + 1}`, cell)                ;
		}
	}
	const call = kindLayerCall(kindName, node);
	if (call) {
		for (const [index, argument] of callArguments(call).entries()) {
			const cell = literalListOf(source, argument)                             ;
			if (cell) cells.set(`list:arg${index + 1}`, cell)                        ;
		}
		return cells;
	}
	if (kindName === "declaration") {
		const cell = declarationValueList(source, node)                              ;
		if (cell) cells.set("list:value", cell)                                      ;
	}
	return cells;
}

/** The boundary axis prefix of a list slot tag: `list:arg2` → `list-arg2`. */
export function listAxisPrefix(tag: string): string {
	return tag.replace(/^list:/u, "list-");
}

/** The subscript a declaration's value consists of, as `chars[index + 1]` in `const next = chars[index + 1] ;` — a leading `!` is fine. */
function subscriptPartsOf(source: SourceFile, node: Node): { readonly object: string; readonly index: Node; readonly close: number } | undefined {
	if (!isVariableStatement(node))                              return undefined;
	const declared = node.declarationList.declarations[0]?.initializer;
	if (declared === undefined)                                  return undefined;
	const unwrapped = syntaxKindName(declared) === "NonNullExpression" ? (declared as unknown as { readonly expression: Node }).expression : declared;
	if (syntaxKindName(unwrapped) !== "ElementAccessExpression") return undefined;
	const parts  = unwrapped as unknown as { readonly expression: Node; readonly argumentExpression: Node } ;
	const object = source.text.slice(parts.expression.getStart(source), parts.expression.getEnd())          ;
	return { object, index: parts.argumentExpression, close: unwrapped.getEnd() - 1 };
}

/** Callee text (whitespace-collapsed, `new`/`await` included) and arity; rows share the call layer only when these match. */
export function callSignature(source: SourceFile, call: Node): string {
	const callee = (call as unknown as { readonly expression: Node }).expression;
	return `${source.text.slice(call.getStart(source), callee.getEnd()).replace(/\s+/gu, " ")}/${callArguments(call).length}`;
}

/** Nested value boundaries supplement the outer declaration row. */
export function declarationValueLayers(source: SourceFile, node: Node, hasInitializer: boolean): readonly RowBoundary[] {
	const boundaries: RowBoundary[] = [];

	const call = hasInitializer ? declarationCall(node) : undefined;
	if (call) {
		boundaries.push(...callLayer(source, call) ?? []);
		boundaries.push(...callExpressionLayers(source, call));
	}
	for (const [tag, cell] of rowListCells(source, "declaration", node)) boundaries.push(...itemLayer(source, cell, listAxisPrefix(tag), tag));
	const subscript = hasInitializer && !call ? subscriptPartsOf(source, node) : undefined;
	if (subscript) {
		const closeBracket = tokenAfter(source, subscript.index.getEnd(), "]");
		if (closeBracket !== undefined && closeBracket === subscript.close) {
			boundaries.push({ axis: "subscript-close", from: subscript.index.getEnd(), at: closeBracket, insert: true, layer: "subscript" });
		}
	}

	return boundaries;
}

/** Strips parentheses to reach the actual expression. */
export function unwrapExpression(node: Node): Node {
	let current = node;
	while (syntaxKindName(current) === "ParenthesizedExpression") current = (current as unknown as { expression: Node }).expression;
	return current;
}

/** Strips `x as const`, parentheses and non-null to return the inner object literal; undefined if it is not an object. */
export function objectLiteralOf(node: Node): ObjectLiteralExpression | undefined {
	let current = node;
	for (;;) {
		const name = syntaxKindName(current);
		if (name === "AsExpression" || name === "ParenthesizedExpression" || name === "NonNullExpression") {
			current = (current as unknown as { expression: Node }).expression;
			continue;
		}
		return isObjectLiteralExpression(current) ? current : undefined;
	}
}

/** Human-readable description of which syntax boundary each axis name means. Fill it in when registering a new axis. */
export const AXIS_NOTES: Readonly<Record<string, string>> = {
	"call-member-dot"        :
		"final receiver/method dot of a supported member call; inner receiver dots remain inside the receiver cell",
	"colon"                  :
		"`:` separating a name or identifier from its type or expression",
	"member-type"            :
		"start of the opaque type cell in a documented data-field record",
	"equals"                 :
		"`=` of a declaration, alias or enum member",
	"semicolon"              :
		"statement-terminating `;`",
	"comma"                  :
		"row-separating `,` of an enum member, object property, or scalar literal array item (a last row without one is left out of the column)",
	"comment"                :
		"start column of a trailing `//` note",
	"open-paren"             :
		"parameter-opening `(` (after the name width)",
	"close-paren"            :
		"parameter-closing `)` (after the minimum inner width)",
	"case-colon"             :
		"`:` of a case label",
	"call-paren"             :
		"opening `(` of the first call in a case row",
	"subject-close-paren"    :
		"`)` closing the subject argument cell of a call statement",
	"matcher-dot"            :
		"`.` before the right-hand matcher of a call statement",
	"matcher-open-paren"     :
		"`(` opening the matcher argument cell",
	"matcher-close-paren"    :
		"`)` closing the matcher argument cell",
	"return-tail"            :
		"start column of a bare `return;` at the end of a case row",
	"value"                  :
		"start column of a registration-object expression",
	"property"               :
		"start column of the property name at each position in an object row",
	"jsx-expression-close"   :
		"closing brace of a single-line JSX attribute expression",
	"jsx-value"              :
		"initializer after the equals sign of a vertical JSX attribute",
	"jsx-attribute"          :
		"start of a spread or handler attribute in a sibling JSX element",
	"jsx-close"              :
		"self-closing JSX delimiter",
	"jsx-arrow"              :
		"arrow of a direct JSX callback",
	"jsx-handler"            :
		"call in a JSX callback",
	"tuple-open"             :
		"opening bracket of a state tuple",
	"tuple-setter"           :
		"setter identifier after the state tuple comma",
	"tuple-close"            :
		"closing bracket of a state tuple",
	"tuple-call"             :
		"start of the unchanged state initializer",
	"binding-start"          :
		"first binding name or rest token in an object binding row",
	"open-brace"             :
		"opening `{` of an object row",
	"close-brace"            :
		"closing `}` of an object row",
	"tail"                   :
		"tail after an object row's `}` (`,` `;` `)` `as const`)",
	"call-open-paren"        :
		"`(` of the nested call cell (same callee and arity in every row)",
	"call-comma"             :
		"top-level argument `,` of the nested call cell, right after the widest argument",
	"call-arg"               :
		"start column of the next argument of the nested call cell",
	"call-close-paren"       :
		"`)` of the nested call cell, right after the widest last argument",
	"list-value-open"        :
		"opening `[` or `{` of a declaration value list",
	"list-value-comma"       :
		"`,` of a declaration value list, right after the widest item",
	"list-value-el"          :
		"start column of the next item of a declaration value list",
	"list-value-close"       :
		"closing `]` or `}` of a declaration value list, right after the widest last item",
	"list-arg-open"          :
		"opening `[` or `{` of a list inside a nested call argument",
	"list-arg-comma"         :
		"`,` of a list inside a nested call argument, right after the widest item",
	"list-arg-el"            :
		"start column of the next item of a list inside a nested call argument",
	"list-arg-close"         :
		"closing `]` or `}` of a list inside a nested call argument, right after the widest last item",
	"list-matcher-arg-open"  :
		"opening `[` or `{` of a list inside a matcher argument",
	"list-matcher-arg-comma" :
		"`,` of a list inside a matcher argument, right after the widest item",
	"list-matcher-arg-el"    :
		"start column of the next item of a list inside a matcher argument",
	"list-matcher-arg-close" :
		"closing `]` or `}` of a list inside a matcher argument, right after the widest last item",
	"subscript-close"        :
		"`]` of a declaration's subscript value, right after the widest index",
	"guard-return"           :
		"start column of an unbraced early return in the same block",
	"call-envelope-open"     :
		"opening `(` of compatible direct-call declaration values with different signatures",
	"call-envelope-close"    :
		"closing `)` of a nonempty direct-call value; its arguments remain one opaque cell",
	"guard-close-paren"      :
		"`)` of a guard row's condition, right after the widest condition",
	"guard-semi1"            :
		"first statement's `;` of a guard row, right after the widest first statement",
	"guard-continue"         :
		"start column of the trailing `continue;` in a guard row",
	"property-colon"         :
		"`:` after a property name in an extended object-property region",
	"property-value"         :
		"value start in a legacy-compatible ordinary-property subtable of an extended object region",
	"property-comma"         :
		"existing trailing `,` of a single-line property or shorthand row",
	"logical-operator"       :
		"leading homogeneous `||` or `&&` token on a continuation line",
	"logical-not"            :
		"optional single unary `!` slot of a leading logical operand",
	"logical-operand"        :
		"operand start after the logical operator and optional unary slot",
	"comparison-operator"    :
		"indivisible equality operator (`==`, `===`, `!=` or `!==`) inside a comparable expression",
	"comparison-right"       :
		"right operand start of a comparable equality expression",
	"conditional-question"   :
		"`?` of a comparable conditional expression",
	"conditional-true"       :
		"true-branch start of a comparable conditional expression",
	"conditional-colon"      :
		"`:` of a comparable conditional expression",
	"conditional-false"      :
		"false-branch start of a comparable conditional expression",
	"if-close-paren"         :
		"`)` closing a one-line condition in an adjacent if-header family",
	"if-open-brace"          :
		"existing `{` opening a braced if body",
	"if-return"              :
		"start of the immediate return in an unbraced if-header family",
	"vertical-call-comma"    :
		"existing `,` after one physical row of an already-vertical call",
	"parameter-colon"        :
		"existing `:` before a one-line function parameter type",
	"parameter-equals"       :
		"existing `=` before a one-line function parameter default",
	"parameter-comma"        :
		"existing separator `,` after a one-line function parameter; an absent final comma stays absent",
};

validateLayoutAxisNotes(TYPESCRIPT_LAYOUT_POLICY, AXIS_NOTES);

/**
 * Axis contract per kind — the single basis shared by authoring time (prompts, doc examples) and check time
 * (06_align-tables). gap axes keep at least one space; insert axes preserve existing conventions (`):`, `":`,
 * `//`) and only align the column. `{i}` marks per-property-position axes of object rows.
 */
export const KIND_AXES: Readonly<Record<string, { readonly gap: readonly string[]; readonly insert: readonly string[] }>> = TYPESCRIPT_LAYOUT_POLICY.kinds;

export interface DetectedRow {
	readonly node       : Node;
	readonly boundaries : readonly RowBoundary[];
	/** The nested call to render as the vertical form (declaration outlier rows). Such rows leave the horizontal column math. */
	readonly vertical?  : Node;
}

const ROW_GAPS: Readonly<Record<GapRule, RegExp>> = {
	blank: /^[ \t]*\r?\n[ \t]*$/u,
	comma: /^[ \t]*,?[ \t]*\r?\n[ \t]*$/u,
};

/** Group ordinary contiguous rows using the selected check's syntax and layout policies. */
export function runsOf(source: SourceFile, siblings: readonly Node[], kind: RowKind): readonly (readonly DetectedRow[])[] {
	if (kind.selectRuns) return kind.selectRuns(source, siblings);

	const gapPattern = typeof kind.gap === "string" ? ROW_GAPS[kind.gap] : kind.gap ;
	const refineRun  = kind.refineRun ?? withLayers                                 ;

	const runs      : DetectedRow[][] = [] ;
	let current     : DetectedRow[]   = [] ;
	let currentKey  : string | undefined   ;
	let previousEnd : number | undefined   ;
	for (const sibling of siblings) {
		const boundaries = kind.detect(source, sibling)                                                                                                 ;
		const gap        = previousEnd === undefined || boundaries === undefined ? undefined : source.text.slice(previousEnd, sibling.getStart(source)) ;
		const key        = boundaries === undefined ? undefined : kind.runKey?.(source, sibling)                                                        ;
		const continues  = boundaries !== undefined
			&& (current.length === 0 || kind.runKey === undefined || key === currentKey)
			&& (previousEnd === undefined || gapPattern.test(gap ?? ""));
		if (continues) current.push({ node: sibling, boundaries });
		else {
			if (current.length > 0) runs.push(current);
			current = boundaries ? [{ node: sibling, boundaries }] : [];
		}
		currentKey = boundaries === undefined ? undefined : key;
		previousEnd = sibling.getEnd();
	}
	if (current.length > 0) runs.push(current);
	return runs
		.filter(run => run.length > 0)
		.filter(run => kind.acceptRun?.(source, run) ?? true)
		.map(run => refineRun(source, kind, run));
}

/** Identifier/property references only: optional chains, computed access and call-produced receivers stay opaque. */
export function simpleReference(node: Node): boolean {
	if (isIdentifier(node)) return true;
	if (!isPropertyAccessExpression(node) || node.questionDotToken !== undefined) return false;

	return simpleReference(node.expression);
}

/** A direct call may carry one trailing non-null assertion; await/new/type arguments are separate contracts. */
function envelopeCall(node: Node): Node | undefined {
	if (!isVariableStatement(node) || (node.declarationList.flags & NodeFlags.Using) !== 0) return undefined;

	const value = node.declarationList.declarations[0]?.initializer;
	const call = value !== undefined && syntaxKindName(value) === "NonNullExpression"
		? (value as unknown as { readonly expression: Node }).expression : value;
	if (
            call                  === undefined
        || !isCallExpression(call)
        ||  call.questionDotToken !== undefined
        ||  call.typeArguments    !== undefined
	)
		return undefined;

	return simpleReference(call.expression) ? call : undefined;
}

/** The outer call is one cell; commas and nested expressions inside that cell are deliberately not edited. */
function envelopeBoundaries(source: SourceFile, call: Node): readonly RowBoundary[] | undefined {
	const callee = (call as unknown as { readonly expression: Node }).expression ;
	const open   = tokenAfter(source, callee.getEnd(), "(")                      ;
	const items  = callArguments(call)                                           ;
	if (open === undefined) return undefined;

	const end   = items.at(-1)?.getEnd() ?? open + 1 ;
	const close = tokenAfter(source, end, ")")       ;
	if (close === undefined || close !== call.getEnd() - 1) return undefined;

	const boundaries: RowBoundary[] = [];
	if (isPropertyAccessExpression(callee)) {
		const receiverEnd = callee.expression.getEnd()                         ;
		const dot         = tokenAfter              (source, receiverEnd, ".") ;
		if (dot === undefined || !spacesOnly(source, dot + 1, callee.name.getStart(source))) return undefined;
		boundaries.push({ axis: "call-member-dot", from: receiverEnd, at: dot, insert: true, layer: "call-envelope" });
	}
	boundaries.push({ axis: "call-envelope-open", from: callee.getEnd(), at: open, insert: true, layer: "call-envelope" });
	// Empty calls retain (), including their zero inner width.
	if (items.length === 0 && close !== open + 1) return undefined;
	if (items.length > 0) boundaries.push({ axis: "call-envelope-close", from: end, at: close, insert: true, layer: "call-envelope" });

	return boundaries;
}

/** A member-dot column is comparable only when the final receiver has the same identifier root and access depth. */
function memberReceiverShape(source: SourceFile, call: Node): string | undefined {
	const callee = (call as unknown as { readonly expression: Node }).expression ;
	if (!isPropertyAccessExpression(callee)) return undefined;

	let receiver : Node = callee.expression ;
	let depth           = 1                 ;
	while (isPropertyAccessExpression(receiver)) {
		depth += 1;
		receiver = receiver.expression;
	}
	return isIdentifier(receiver) ? `${receiver.getText(source)}/${depth}` : undefined;
}

/** Inner receiver dots are never alignment columns, but a compact mixed envelope repairs their existing whitespace. */
function compactInnerMemberDots(source: SourceFile, call: Node): readonly RowBoundary[] | undefined {
	const callee = (call as unknown as { readonly expression: Node }).expression ;
	if (!isPropertyAccessExpression(callee)) return [];

	const boundaries : RowBoundary[] = []     ;
	let member       : Node          = callee ;
	let depth                        = 1      ;
	while (isPropertyAccessExpression(member)) {
		const receiverEnd = member.expression.getEnd()                         ;
		const dot         = tokenAfter              (source, receiverEnd, ".") ;
		if (dot === undefined || !spacesOnly(source, dot + 1, member.name.getStart(source))) return undefined;
		if (member !== callee) boundaries.push({ axis: `compact-member-dot-${depth}`, from: receiverEnd, at: dot, insert: true, compact: true, layer: "call-envelope" });
		boundaries.push({ axis: `compact-member-dot-gap-${depth}`, from: dot + 1, at: member.name.getStart(source), insert: true, compact: true, layer: "call-envelope" });
		member = member.expression;
		depth += 1;
	}
	return boundaries;
}

/** Existing direct same-call argument layers keep their key; empty calls and non-null wrappers use the new envelope contract. */
function withCallEnvelope(source: SourceFile, run: readonly DetectedRow[]): readonly DetectedRow[] {
	if (run.length < 2)                                                         return run;

	const calls = run.map(row => envelopeCall(row.node));
	if (calls.some(call => call === undefined))                                 return run;

	const legacyCalls = run.map(row => declarationCall(row.node))                ;
	const signatures  = new Set(calls.map(call => callSignature(source, call!))) ;
	if (signatures.size === 1 && legacyCalls.every(call => call !== undefined)) return run;

	// The argument list is one opaque cell, so only comments outside the call are hidden from the key.
	if (run.some((row, index) => hasUnreportedComment(source, row, calls[index]!))) return run;

	const envelopes = calls.map(call => envelopeBoundaries(source, call!));
	if (envelopes.some(boundaries => boundaries === undefined))                     return run;
	const receiverShapes = new Set(calls.map(call => memberReceiverShape(source, call!)))                                                           ;
	const keepMemberDot  = receiverShapes.size === 1 && !receiverShapes.has(undefined)                                                              ;
	const bareCalls      = receiverShapes.size === 1 && receiverShapes.has(undefined)                                                               ;
	const keepOpenParen  = bareCalls || keepMemberDot || !calls.every(call => callArguments(call!).length === 0)                                    ;
	const innerDots      = keepMemberDot ? calls.map(() => [] as readonly RowBoundary[]) : calls.map(call => compactInnerMemberDots(source, call!)) ;
	if (innerDots.some(boundaries => boundaries === undefined))                     return run;

	return run.map((row, index) => ({
		node: row.node,
		boundaries: [
			...row.boundaries.filter(boundary => boundary.layer === undefined),
			...envelopes[index]!.map(boundary => ({
				...boundary,
				compact: (!keepMemberDot && boundary.axis === "call-member-dot")
					|| (!keepOpenParen && boundary.axis === "call-envelope-open"),
			})),
			...innerDots[index]!,
		],
	}));
}

/** An argument cell this much wider than the second widest in its column is an outlier (import rule B); the layer is not applied. */
const OUTLIER_GAP = 20;

/** Declaration calls can go vertical before settling on a narrower shared envelope. */
export function withDeclarationLayers(source: SourceFile, kind: RowKind, run: readonly DetectedRow[]): readonly DetectedRow[] {
	return withCallEnvelope(source, withLayers(source, kind, run, true));
}

/**
 * Keeps the call layer only when every row calls the same callee with the same arity and no argument column has an
 * outlier; keeps a list slot only when every row has the same literal list there (same shape, no outlier column).
 * In declaration tables the outlier rows go vertical instead, and the rest keep the call layer when no outlier is
 * left among them. Dropping the call layer drops the list slots inside its arguments; matcher slots survive.
 */
function withLayers(source: SourceFile, kind: RowKind, run: readonly DetectedRow[], verticalOutliers = false): readonly DetectedRow[] {
	const tags = new Set(run.flatMap(row => row.boundaries.filter(boundary => boundary.layer !== undefined).map(boundary => boundary.layer!)));
	if (tags.size === 0) return run;
	const keep       = new Set<string>()                                                                        ;
	let rows         = run                                                                                      ;
	const calls      = run.map(row => kind.layerCall?.(row.node))                                               ;
	const signatures = new Set(calls.map(call => call === undefined ? undefined : callSignature(source, call))) ;
	const complete   = run.every(row => row.boundaries.some(boundary => boundary.axis === "call-close-paren"))  ;
	const sameCall   =     tags.has("call")
                       &&  complete
                       &&  signatures.size === 1
                       && !signatures.has(undefined)      ;
	if (sameCall                                         ) {
		const widths = itemWidths(source, calls.map(call => callArguments(call!))) ;
		if (!hasOutlierWidths(widths)) keep.add("call")                            ;
		else if (verticalOutliers) rows = withVerticalOutliers(run, keep, calls as readonly Node[], widths);
	}
	if (tags.has("nested-expression") && keep.has("call")) {
		const shapes = run.map(row => row.boundaries
			.filter(boundary => boundary.layer === "nested-expression")
			.map(boundary => boundary.axis)
			.join("|"));
		if (shapes[0] !== "" && new Set(shapes).size === 1) keep.add("nested-expression");
	}
	if (tags.has("subscript")                            ) {
		const parts    = run.map  (row => subscriptPartsOf(source, row.node)                                  ) ;
		const complete = run.every(row => row.boundaries.some(boundary => boundary.axis === "subscript-close")) ;
		if (
                complete
            &&  parts.every(part => part !== undefined)
            &&  new Set(parts.map(part => part!.object)).size === 1
            && !hasOutlierWidths(itemWidths(source, parts.map(part => [part!.index])))
		) keep.add("subscript");
	}
	for (const tag of tags) {
		if (!tag.startsWith("list:")) continue                                   ;
		if (tag.startsWith("list:arg") && !keep.has("call")) continue            ;
		const cells = run.map(row => rowListCells(source, kind.name, row.node).get(tag));
		if (cells.some(cell => cell === undefined)) continue                     ;
		if (!sameShape(source, cells as readonly ListCell[])) continue           ;
		if (hasOutlierWidths(itemWidths(source, cells.map(cell => (cell as ListCell).items)))) continue;
		keep.add(tag);
	}
	if (keep.size === tags.size) return rows;
	return rows.map(row => ({ node: row.node, vertical: row.vertical, boundaries: row.boundaries.filter(boundary => boundary.layer === undefined || keep.has(boundary.layer)) }));
}

/**
 * Marks the row whose argument is the outlier of a column (import rule B) for the vertical form — only when the
 * call has two or more arguments, so the render actually shortens the row. The remaining rows keep the call layer
 * when no outlier is left among them; otherwise they fall back to one flat layer.
 */
function withVerticalOutliers(run: readonly DetectedRow[], keep: Set<string>, calls: readonly Node[], widths: readonly (readonly number[])[]): readonly DetectedRow[] {
	const arity  = widths[0]!.length    ;
	const marked = run.map(() => false) ;
	if (arity >= 2) {
		for (let index = 0; index < arity; index += 1) {
			const order = widths.map((row, position) => ({ width: row[index] ?? 0, position })).sort((left, right) => right.width - left.width);
			if (order[0]!.width - (order[1]?.width ?? 0) < OUTLIER_GAP) continue    ;
			if (callArguments(calls[order[0]!.position]!).length < 2) continue      ;
			marked[order[0]!.position] = true                                       ;
		}
	}
	if (!marked.some(Boolean)) return run;
	const remaining = widths.filter((_, position) => !marked[position]);
	if (remaining.length > 0 && !hasOutlierWidths(remaining)) keep.add("call");
	return run.map((row, position) => marked[position] ? { node: row.node, boundaries: row.boundaries, vertical: calls[position]! } : row);
}

/** An item cell this much wider than the second widest in its column is an outlier (import rule B); the layer is not applied. */
function hasOutlierWidths(widthsPerRow: readonly (readonly number[])[]): boolean {
	const columns = widthsPerRow[0]!.map((_, index) => widthsPerRow.map(widths => widths[index]!));
	return columns.some(widths => {
		const [widest = 0, second = 0] = [...widths].sort((left, right) => right - left);
		return widest - second >= OUTLIER_GAP;
	});
}

/** The display widths of every item cell per row, the input of the outlier rule. */
function itemWidths(source: SourceFile, itemsPerRow: readonly (readonly Node[])[]): readonly (readonly number[])[] {
	return itemsPerRow.map(items => items.map(item => displayWidth(source.text.slice(item.getStart(source), item.getEnd()))));
}

/**
 * The vertical form of a declaration outlier row: the call's arguments one per line under the opening `(`, each
 * non-last argument comma right after the widest argument (the horizontal call-layer rule), and the closing `);`
 * on the statement's indentation — with the `=` at the table's `=` column. The trailing `//` note and everything
 * after the statement stay in place. Only whitespace and inserted line breaks change.
 */
export function verticalCallText(source: SourceFile, row: DetectedRow, equalsTarget: number, newline: string): string {
	const call      = row.vertical!                                                                                                                                             ;
	const node      = row.node                                                                                                                                                  ;
	const start     = node.getStart(source)                                                                                                                                     ;
	const lineStart = source.getPositionOfLineAndCharacter(source.getLineAndCharacterOfPosition(start).line, 0)                                                                 ;
	const indent    = source.text.slice(lineStart, start)                                                                                                                       ;
	const equals    = row.boundaries.find(boundary => boundary.axis === "equals")!                                                                                              ;
	const callee    = (call as unknown as { readonly expression: Node }).expression                                                                                             ;
	const texts     = callArguments(call).map(item => source.text.slice(item.getStart(source), item.getEnd()))                                                                  ;
	const widest    = Math.max(...texts.map(text => displayWidth(text)))                                                                                                        ;
	const pad       = Math.max(1, equalsTarget - displayColumn(source, equals.from))                                                                                            ;
	const lines     = [`${source.text.slice(lineStart, equals.from)}${" ".repeat(pad)}= ${source.text.slice(callee.getStart(source), callee.getEnd()).replace(/\s+/gu, " ")}(`] ;
	lines.push(...texts.map((text, index) => `${indent}\t${index + 1 < texts.length ? `${text}${" ".repeat(widest - displayWidth(text))},` : text}`));
	lines.push(`${indent});`);
	return lines.join(newline);
}

/** Rows keep a list slot only when every list there has the same items: equal arity for arrays, equal property names for objects. */
function sameShape(source: SourceFile, cells: readonly ListCell[]): boolean {
	const first = cells[0]!;
	return cells.every(cell => cell.items.length === first.items.length && cell.items.every((item, index) => itemName(source, item) === itemName(source, first.items[index]!)));
}

/** The name that must match across rows: the property name of an object item; array items have none. */
function itemName(source: SourceFile, item: Node): string {
	const name = (item as unknown as { readonly name?: Node }).name;
	return name === undefined ? "" : source.text.slice(name.getStart(source), name.getEnd());
}
