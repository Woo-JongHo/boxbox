/** Compare argument widths and render only the outliers selected by the call layer. */
import type { Node, SourceFile } from "typescript/unstable/ast"                      ;
import type { DetectedRow      } from "@/engine/languages/typescript/core/13_grid-kinds.ts"                    ;
import      { displayWidth     } from "@/engine/inspection/measurement/display-width.ts" ;

/** An argument cell this much wider than the second widest in its column is an outlier (import rule B); the layer is not applied. */
export const OUTLIER_GAP = 20;

export function displayColumn(source: SourceFile, position: number): number {
	const { line } = source.getLineAndCharacterOfPosition(position);
	return displayWidth(source.text.slice(source.getPositionOfLineAndCharacter(line, 0), position));
}

export function callArguments(call: Node): readonly Node[] {
	return (call as unknown as { readonly arguments?: readonly Node[] }).arguments ?? [];
}

/**
 * Marks the row whose argument is the outlier of a column (import rule B) for the vertical form — only when the
 * call has two or more arguments, so the render actually shortens the row. The remaining rows keep the call layer
 * when no outlier is left among them; otherwise they fall back to one flat layer.
 */
export function withVerticalOutliers(run: readonly DetectedRow[], keep: Set<string>, calls: readonly Node[], widths: readonly (readonly number[])[]): readonly DetectedRow[] {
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
export function hasOutlierWidths(widthsPerRow: readonly (readonly number[])[]): boolean {
	const columns = widthsPerRow[0]!.map((_, index) => widthsPerRow.map(widths => widths[index]!));
	return columns.some(widths => {
		const [widest = 0, second = 0] = [...widths].sort((left, right) => right - left);
		return widest - second >= OUTLIER_GAP;
	});
}

/** The display widths of every item cell per row, the input of the outlier rule. */
export function itemWidths(source: SourceFile, itemsPerRow: readonly (readonly Node[])[]): readonly (readonly number[])[] {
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
