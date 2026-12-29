/**
 * Detects contiguous rows per registered table kind (check-order.ts), checks the axis columns
 * (`:`, `;`, `=`, `(`, `)`, `,`, `}`, `//`), and aligns them at minimum width with --write. Conditional-type `:`,
 * for-header `;`, empty statements and one-line execution blocks are not row candidates. Comments split all
 * tables; blank lines split ordinary tables, while return guards can bridge statements within one block region. --explain <line> reports which kind the line was detected as and its axes.
 * Every table's edits must pass the scanner-based whitespace-only check (16_token-preservation.ts); a table that does
 * not is refused and reported, never written. A declaration row whose call argument is the outlier of its column
 * (import rule B) takes the vertical form instead: its arguments one per line under the opening `(`, which only
 * inserts line breaks, so such a group passes the break-preserving variant of the token check.
 */
import      {
              isArrowFunction                ,
              isBlock                        ,
              isBinaryExpression             ,
              isIfStatement                  ,
              isInterfaceDeclaration         ,
              isObjectLiteralExpression      ,
              isShorthandPropertyAssignment
                                               } from "typescript/unstable/ast"                                       ;
import type { Node, SourceFile                 } from "typescript/unstable/ast"                                       ;
import      { runsOf                           } from "@/engine/languages/typescript/04_group.ts"                     ;
import      { ROW_KINDS                        } from "@/engine/languages/typescript/core/check-order.ts"             ;
import      { suggestBindingLayout             } from "@/engine/languages/typescript/declarations/object-bindings.ts" ;
import      { suggestCompressedJsx             } from "@/engine/languages/typescript/expressions/jsx.ts"              ;
import      { suggestNestedColumns             } from "@/engine/languages/typescript/expressions/nested-columns.ts"   ;
import      { ifDisjunctionOperands            } from "@/engine/languages/typescript/expressions/logical-chains.ts"   ;
import      { unsupportedFunctionParameters    } from "@/engine/languages/typescript/functions/parameters.ts"         ;

import      { displayColumn, verticalCallText, } from "@/engine/languages/typescript/core/13_grid-kinds.ts"           ;
import type { DetectedRow, RowBoundary         } from "@/engine/languages/typescript/core/13_grid-kinds.ts"           ;
import type {
              MeasurementGroup               ,
              MeasurementPoint
                                               } from "@/engine/pipeline/05_measure.ts"                               ;
import      { syntaxKindName                   } from "@/engine/languages/typescript/core/11_grid-tokens.ts"          ;
import      { summarize                        } from "@/engine/contracts/file-result.ts"                             ;
import type {
              FileResult                     ,
              ResultGroup                    ,
              ResultParse
                                               } from "@/engine/contracts/file-result.ts"                             ;
import      {
              preservesTokens                ,
              preservesTokensWithBreaks
                                               } from "@/engine/languages/typescript/core/16_token-preservation.ts"   ;

import type { Edit                             } from "@/engine/contracts/language.ts"                                ;
import      { collectTypeScriptImports         } from "@/engine/languages/typescript/imports/declarations.ts"         ;
import      { alignRows                        } from "@/engine/languages/typescript/core/18_align-rows.ts"           ;
import type { AlignedRows                      } from "@/engine/languages/typescript/core/18_align-rows.ts"           ;
export { alignRows, type AlignedRows } from "@/engine/languages/typescript/core/18_align-rows.ts";
export type { Edit } from "@/engine/contracts/language.ts";

export interface TableGroup {
	readonly kind      : string ;
	readonly startLine : number ;
	readonly endLine   : number ;
	readonly rowCount  : number ;
	/** Exact row membership for noncontiguous guard regions. */
	readonly rowLines? : readonly number[];
	/** Rows rendered as the declaration vertical form; their edits replace the whole row and may insert line breaks. */
	readonly vertical  : number            ;
	readonly axes      : readonly string[] ;
	readonly skipped   : readonly string[] ;
	readonly edits     : readonly Edit[]   ;
	readonly conflict? : string            ;
	/** The immediate AST container of the table (SourceFile, Block, InterfaceDeclaration, …) and its nesting depth. */
	readonly context   : string            ;
	readonly depth     : number            ;
}

function buildGroup(source: SourceFile, recordRowLines: boolean, groupName: string, run: readonly DetectedRow[], context: string, depth: number, observe?: (group: TableGroup, run: readonly DetectedRow[], aligned: AlignedRows) => void): TableGroup {
	const straight = run.filter(row => row.vertical === undefined) ;
	const marked   = run.filter(row => row.vertical !== undefined) ;

	const aligned = alignRows(source, straight);

	// The vertical rows take the table's `=` column; with no aligned equals axis, the widest anchor of the run sets it.
	const equalsRows = run.filter(row =>
		row.boundaries.some(boundary => boundary.axis === "equals")
	);

	const equalsTarget = aligned.targets.get("equals")
		?? Math.max(...equalsRows.map(row =>
			displayColumn(source, row.boundaries.find(boundary => boundary.axis === "equals")!.from)
		)) + 1;

	const newline = source.text.includes("\r\n") ? "\r\n" : "\n";

	// The render carries the statement's own indentation, so the edit replaces the whole line's code, from its start.
	const verticalEdits = marked.map(row => {
		const start     = row.node.getStart(source) ;
		const { line } = source.getLineAndCharacterOfPosition(start);
		const lineStart = source.getPositionOfLineAndCharacter(line, 0);

		return { start: lineStart, end: row.node.getEnd(), text: verticalCallText(source, row, equalsTarget, newline) };
	});

	const edits = [...aligned.edits, ...verticalEdits];

	if (process.env.DEBUG_ALIGN) {
		for (const row of run) {
			const line = source.getLineAndCharacterOfPosition(row.node.getStart(source)).line + 1     ;
			const text = source.text.slice(row.node.getStart(source), row.node.getEnd()).slice(0, 50) ;

			console.error(`    row line=${line} [${text}] ${row.boundaries.map(b => `${b.axis}(from=${displayColumn(source, b.from)},at=${displayColumn(source, b.at)})`).join(" ")}`);
		}
	}

	const first = run[0]!.node     ;
	const last  = run.at(-1)!.node ;

	const group: TableGroup = {
		kind : groupName,

		startLine : source.getLineAndCharacterOfPosition(first.getStart(source)).line + 1 ,
		endLine   : source.getLineAndCharacterOfPosition(last.getEnd() - 1).line + 1      ,
		rowCount  : run.length                                                            ,

		...(recordRowLines
			? { rowLines: run.map(row => source.getLineAndCharacterOfPosition(row.node.getStart(source)).line + 1) }
			: {}),

		vertical : marked.length ,
		context  : context       ,
		depth    : depth         ,

		axes     : aligned.axes     ,
		skipped  : aligned.skipped  ,
		conflict : aligned.conflict ,
		edits                       ,
	};
	observe?.(group, run, aligned);
	return group;
}

/** The gate a group's combined edit must pass: vertical rows may insert line breaks, nothing else may. */
export function groupPreserved(source: SourceFile, group: TableGroup): boolean {
	if (group.conflict !== undefined) return false;
	const after = applyEdits(source.text, group.edits);
	return group.vertical > 0 ? preservesTokensWithBreaks(source.text, after, source) : preservesTokens(source.text, after, source);
}

/** Every detected table of a loaded file, including the ones whose edits fail the token gate (the corpus census). */
export function censusGroups(source: SourceFile, minRows: number): readonly TableGroup[] {
	const result: CollectResult = { groups: [], candidates: [], compressed: [] };
	collect(source, source, minRows, new Set<Node>(), undefined, result);
	return result.groups;
}

interface CollectResult {
	readonly groups                 : TableGroup[]                                                                   ;
	readonly candidates             : Node[]                                                                         ;
	readonly compressed             : { readonly line: number; readonly members: number }[]                          ;
	readonly observe?               : (group: TableGroup, run: readonly DetectedRow[], aligned: AlignedRows) => void ;
	readonly unsupportedParameters? : ResultGroup[]                                                                  ;
}

function suggestCallbackLayout(source: SourceFile, node: Node, suggestions: ResultGroup[]): void {
	if (!isArrowFunction(node) || !isBlock(node.body) || node.body.statements.length < 2) return;
	const startLine = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 ;
	const endLine   = source.getLineAndCharacterOfPosition(node.getEnd() - 1).line + 1     ;
	if (startLine !== endLine || displayColumn(source, node.getEnd()) <= 100) return;

	const reason = "Put each statement in this long callback on its own line, preserving execution order.";
	suggestions.push({
		kind    : "compressed-callback" ,
		context : "ArrowFunction"       ,
		startLine                       ,
		endLine                         ,
		rows  : node.body.statements.length ,
		axes  : []                          ,
		state : "SUGGEST"                   ,
		edits : 0                           ,
		reason                          ,
	});
}

/** Finds same-role rows compressed onto one physical line for structural advice. */
function collectCompressed(source: SourceFile, node: Node, result: CollectResult, suggestions?: ResultGroup[]): void {
	if (isInterfaceDeclaration(node) && node.members.length >= 2) {
		const startLine = source.getLineAndCharacterOfPosition(node.getStart(source)).line ;
		const endLine   = source.getLineAndCharacterOfPosition(node.getEnd() - 1).line     ;
		if (startLine === endLine) result.compressed.push({ line: startLine + 1, members: node.members.length });
	}

	if (suggestions) {
		suggestCallbackLayout(source, node, suggestions);
		suggestBindingLayout(source, node, suggestions);
		suggestNestedColumns(source, node, suggestions);
		suggestCompressedJsx(source, node, suggestions);
	}
	if (suggestions && isObjectLiteralExpression(node) && node.properties.length >= 3
		&& node.properties.every(isShorthandPropertyAssignment)
		&& !(isBinaryExpression(node.parent) && node.parent.left === node)) {
		const startLine = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 ;
		const endLine   = source.getLineAndCharacterOfPosition(node.getEnd() - 1).line + 1     ;
		if (startLine === endLine && displayColumn(source, node.getEnd()) > 120) suggestions.push({
			kind      : "object-shorthand-compressed" ,
			context   : "ObjectLiteralExpression"     ,
			startLine : startLine                     ,
			endLine   : endLine                       ,
			rows      : node.properties.length        ,

			axes   : []                                                                       ,
			state  : "SUGGEST"                                                                ,
			edits  : 0                                                                        ,
			reason : "Place each shorthand property on its own row and group related fields." ,
		});
	}
	if (suggestions && isIfStatement(node)) {
		const condition = node.expression;

		const startLine = source.getLineAndCharacterOfPosition(condition.getStart(source)).line + 1 ;
		const endLine   = source.getLineAndCharacterOfPosition(condition.getEnd() - 1).line + 1     ;
		if (startLine === endLine) {
			const operands = ifDisjunctionOperands(source, condition);
			if (operands && operands.length >= 4) suggestions.push({
				kind      : "logical-chains" ,
				context   : "IfStatement"    ,
				startLine : startLine        ,
				endLine   : endLine          ,
				rows      : operands.length  ,

				axes   : []                                                 ,
				state  : "SUGGEST"                                          ,
				edits  : 0                                                  ,
				reason : "Place each top-level alternative on its own row." ,
			});
		}
	}
	node.forEachChild(child => {
		collectCompressed(source, child, result, suggestions);
		return undefined;
	});
}

function collect(
	source      : SourceFile         ,
	node        : Node               ,
	minRows     : number             ,
	seen        : Set<Node>          ,
	explainLine : number | undefined ,
	result      : CollectResult      ,
	path        : readonly string[] = []
): void {
	const unsupported = result.unsupportedParameters === undefined ? undefined : unsupportedFunctionParameters(source, node);
	if (unsupported) result.unsupportedParameters!.push({
		kind      : "vertical-function-parameters",
		...unsupported,
		axes    : []                    ,
		state   : "REFUSE"              ,
		edits   : 0                     ,
		context : "FunctionDeclaration" ,
	});

	const isContainer = ROW_KINDS.some(kind => kind.containers(node, seen) !== undefined) ;
	const childPath   = isContainer ? [...path, syntaxKindName(node)] : path              ;
	for (const kind of ROW_KINDS) {
		const contained = kind.containers(node, seen);
		const siblings = kind.ignoreClaimedRows && contained !== undefined
			? contained.filter(sibling => !seen.has(sibling))
			: contained;
		if (!siblings) continue;
		if (explainLine !== undefined) {
			for (const sibling of siblings) {
				if (source.getLineAndCharacterOfPosition(sibling.getStart(source)).line + 1 === explainLine) result.candidates.push(sibling);
			}
		}
		for (const run of runsOf(source, siblings, kind)) {
			if (kind.claim === "candidates") for (const row of run) seen.add(row.node);
			if (run.length < (kind.minRows?.(run) ?? minRows)) continue;
			if (kind.claim === "rows") for (const row of run) seen.add(row.node);
			if (kind.claim === "container") seen.add(node);
			result.groups.push(buildGroup(source, kind.recordRowLines === true, kind.groupName ? kind.groupName(run) : kind.name, run, syntaxKindName(node), path.length, result.observe));
		}
	}
	node.forEachChild(child => {
		collect(source, child, minRows, seen, explainLine, result, childPath);
		return undefined;
	});
}

export function applyEdits(text: string, edits: readonly Edit[]): string {
	let result = text;
	for (const edit of [...edits].sort((left, right) => right.start - left.start)) result = `${result.slice(0, edit.start)}${edit.text}${result.slice(edit.end)}`;
	return result;
}

export function editsOverlap(left: Edit, right: Edit): boolean {
	if (left.start === left.end && right.start === right.end) return left.start === right.start;
	if (left.start === left.end                             ) return left.start > right.start && left.start < right.end;
	if (right.start === right.end                           ) return right.start > left.start && right.start < left.end;
	return left.start < right.end && right.start < left.end;
}

function overlapConflicts(groups: readonly TableGroup[]): ReadonlySet<TableGroup> {
	const conflicts = new Set<TableGroup>();
	for (let left = 0; left < groups.length; left += 1) {
		for (let right = left + 1; right < groups.length; right += 1) {
			if (groups[left]!.edits.some(first => groups[right]!.edits.some(second => editsOverlap(first, second)))) {
				conflicts.add(groups[left]!);
				conflicts.add(groups[right]!);
			}
		}
	}
	return conflicts;
}

/** Read-only observation of the registered runs and plans used by the aligner. */
export function measureTypeScriptGroups(source: SourceFile, minRows = 3): readonly MeasurementGroup[] {
	const observed: {
		group   : TableGroup             ;
		run     : readonly DetectedRow[] ;
		aligned : AlignedRows            ;
	}[] = [];

	const result: CollectResult = {
		groups     : [] ,
		candidates : [] ,
		compressed : [] ,
		observe    : (group, run, aligned) => observed.push({ group, run, aligned })
	};

	collect(source, source, minRows, new Set<Node>(), undefined, result);
	collectCompressed(source, source, result);
	const overlaps = overlapConflicts(result.groups);

	function unmeasurableReason(group: TableGroup, missingTarget: boolean): string | undefined {
		if (overlaps.has(group)                                     ) return "alignment edits overlap another group";
		if (group.vertical                                          ) return "vertical outlier requires structural authoring";
		if (group.skipped.length || missingTarget                   ) return "axis has no horizontal planner target";
		if (group.edits.length > 0 && !groupPreserved(source, group)) return "preservation refused the group";

		return undefined;
	}

	const groups: MeasurementGroup[] = observed.map(({ group, run, aligned }) => {
		const axes = new Map<string, MeasurementPoint[]>();
		for (const row of run) for (const boundary of row.boundaries) {
			if (boundary.compact && boundary.axis !== "semicolon") continue;
			const axis   = boundary.compact ? "compact-semicolon" : boundary.axis;
			const points = axes.get(axis) ?? [];
			const line   = source.getLineAndCharacterOfPosition(boundary.at).line + 1;
			const target = boundary.compact ? aligned.compactTargets?.get(boundary)
				: row.vertical === undefined ? aligned.targets.get(axis) : undefined;

			points.push({
				rowLine       : line                                                                                ,
				currentColumn : boundary.alignColumn ?? displayColumn(source, boundary.at)                          ,
				targetColumn  : target ?? null                                                                      ,
				anchor        : boundary.alignColumn !== undefined || boundary.measureOnly ? "virtual" : "physical" ,
				editable      : !boundary.measureOnly                                                               ,
				...(target === undefined ? { reason: "axis has no horizontal planner target" } : {})
			});
			axes.set(axis, points);
		}

		const missing = [...axes.values()].some(points => points.some(point => point.targetColumn === null));
		const reason  = group.conflict ?? unmeasurableReason(group, missing);

		return {
			kind     : group.kind                                                                               ,
			rowLines : run.map(row => source.getLineAndCharacterOfPosition(row.node.getStart(source)).line + 1) ,
			axes     : [...axes].map(([axis, points]) => ({ axis, points }))                                    ,
			state    :
				reason             ? "UNMEASURABLE" :
				group.edits.length ? "MISMATCH"     :
				                     "MATCH",
			...(reason ? { reason } : {})
		};
	});

	const pairs: CollectResult = {
		groups     : [] ,
		candidates : [] ,
		compressed : [] ,
		observe    : (group, run) => {
			if (run.length !== 2 || observed.some(item => item.run.some(row => run.some(pair => pair.node === row.node)))) return;

			const axes = new Map<string, MeasurementPoint[]>();
			for (const row of run) for (const boundary of row.boundaries) {
				if (boundary.compact) continue;
				const points = axes.get(boundary.axis) ?? [];

				points.push({
					rowLine       : source.getLineAndCharacterOfPosition(boundary.at).line + 1                          ,
					currentColumn : boundary.alignColumn ?? displayColumn(source, boundary.at)                          ,
					targetColumn  : null                                                                                ,
					anchor        : boundary.alignColumn !== undefined || boundary.measureOnly ? "virtual" : "physical" ,
					editable      : !boundary.measureOnly                                                               ,
					reason        : "pair below minimum row count"
				});
				axes.set(boundary.axis, points);
			}

			groups.push({
				kind     : group.kind                                                                               ,
				rowLines : run.map(row => source.getLineAndCharacterOfPosition(row.node.getStart(source)).line + 1) ,
				axes     : [...axes].map(([axis, points]) => ({ axis, points }))                                    ,
				state    : "UNMEASURABLE"                                                                           ,
				reason   : "pair below minimum row count"
			});
		}
	};
	collect(source, source, 2, new Set<Node>(), undefined, pairs);
	for (const entry of result.compressed) groups.push({
		kind     : "compressed-interface" ,
		rowLines : [entry.line]           ,
		axes     : []                     ,
		state    : "UNMEASURABLE"         ,
		reason   : "interface members share one physical line"
	});
	return groups;
}

function groupRefusal(source: SourceFile, group: TableGroup, overlaps: ReadonlySet<TableGroup>): string | undefined {
	if (group.conflict !== undefined                            ) return group.conflict;
	if (overlaps.has(group)                                     ) return "alignment edits overlap another group";
	if (group.edits.length > 0 && !groupPreserved(source, group)) return "the edit would change more than whitespace between tokens";
	return undefined;
}

export function resultGroup(group: TableGroup, reason?: string): ResultGroup {
	return {
		kind      : group.kind      ,
		startLine : group.startLine ,
		endLine   : group.endLine   ,
		rows      : group.rowCount  ,
		rowLines  : group.rowLines  ,

		axes    : group.axes                                                                    ,
		state   : reason !== undefined ? "REFUSE" : group.edits.length > 0 ? "FIXABLE" : "PASS" ,
		edits   : group.edits.length                                                            ,
		context : group.context                                                                 ,
		depth   : group.depth                                                                   ,

		...(reason === undefined ? {} : { reason }),
	};
}

export function structuralFindings(result: CollectResult, inlineGuards: readonly ResultGroup[]): ResultGroup[] {
	return [
		...inlineGuards,
		...(result.unsupportedParameters ?? []),
		...result.compressed.map(({ line, members }) => ({
			kind      : "interface-members-compressed"                                         ,
			startLine : line                                                                   ,
			endLine   : line                                                                   ,
			rows      : members                                                                ,
			axes      : []                                                                     ,
			state     : "SUGGEST" as const                                                     ,
			edits     : 0                                                                      ,
			reason    : "expanding compressed interface members requires structural authoring" ,
		})),
	];
}

export function collectFileGroups(source: SourceFile, minRows: number, explainLine?: number) {
	const inlineGuards: ResultGroup[] = [];

	const result: CollectResult = { groups: [], candidates: [], compressed: [], unsupportedParameters: [] };
	collect(source, source, minRows, new Set<Node>(), explainLine, result);
	collectCompressed(source, source, result, inlineGuards);
	result.groups.push(...collectTypeScriptImports(source, inlineGuards));
	const detected = [...result.groups].sort((left, right) => left.startLine - right.startLine);
	const overlaps = overlapConflicts(detected);
	const refusals = new Map(detected.map(group => [group, groupRefusal(source, group, overlaps)]));
	const refused  = detected.filter(group => refusals.get(group) !== undefined);
	const groups   = detected.filter(group => refusals.get(group) === undefined);
	return { result, inlineGuards, refusals, refused, groups };
}

export function fileResult(file: string, checked: ReturnType<typeof collectFileGroups>, mode: FileResult["mode"], parse: ResultParse): FileResult {
	const { groups, refused, refusals, result, inlineGuards } = checked;
	const findings = [
		...groups.map(group => resultGroup(group)),
		...refused.map(group => resultGroup(group, refusals.get(group))),
		...structuralFindings(result, inlineGuards),
	].sort((left, right) => left.startLine - right.startLine);

	return { file, language: "typescript", mode, summary: summarize(findings), groups: findings, parse };
}

export function safeGroups(source: SourceFile, minRows: number): readonly TableGroup[] {
	return collectFileGroups(source, minRows).groups;
}
