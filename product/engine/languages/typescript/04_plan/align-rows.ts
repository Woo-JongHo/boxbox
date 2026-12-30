/** Resolve axis precedence and horizontal whitespace without choosing groups or writing files. */
import type { SourceFile               } from "typescript/unstable/ast"                               ;
import type { DetectedRow, RowBoundary } from "@/engine/languages/typescript/03_detect/grid-kinds.ts" ;
import      { displayColumn            } from "@/engine/languages/typescript/03_detect/grid-kinds.ts" ;

import type { Edit                     } from "@/engine/contracts/language.ts"                        ;
export type { Edit } from "@/engine/contracts/language.ts";

export interface AlignedRows {
	readonly compactTargets? : ReadonlyMap<RowBoundary, number> ;
	readonly axes            : readonly string[]                ;
	readonly skipped         : readonly string[]                ;
	readonly targets         : ReadonlyMap<string, number>      ;
	readonly edits           : readonly Edit[]                  ;
	readonly conflict?       : string                           ;
}

function boundaryLine(source: SourceFile, boundary: { readonly from: number; readonly at: number }): number | undefined {
	const from = source.getLineAndCharacterOfPosition(boundary.from).line ;
	const at   = source.getLineAndCharacterOfPosition(boundary.at).line   ;
	return from === at ? from : undefined;
}

function mergeInsertions(source: SourceFile, edits: readonly Edit[]): { readonly edits: readonly Edit[]; readonly conflict?: string } {
	const ordered = [...edits].sort((left, right) => left.start - right.start || left.end - right.end);

	const merged: Edit[] = [];

	for (const edit of ordered) {
		const previous = merged.at(-1);
		if (previous !== undefined && previous.end === edit.start) {
			merged[merged.length - 1] = { start: previous.start, end: edit.end, text: `${previous.text}${edit.text}` };
			continue;
		}

		if (previous !== undefined && previous.end > edit.start) return { edits: [], conflict: "alignment edits overlap" };

		merged.push(edit);
	}

	return { edits: merged.filter(edit => source.text.slice(edit.start, edit.end) !== edit.text) };
}

export function alignRows(source: SourceFile, rows: readonly DetectedRow[]): AlignedRows {
	// Axis processing order must follow the actual source order within a row. Some rows have `:` before `=`
	// and some have only `=`, so collect the precedence of adjacent boundary pairs into a topological order.
	// If this order breaks, shifts from later-axis edits leak into earlier-axis contracts and never converge.
	const edges = new Map<string, Set<string>>();

	for (const row of rows) {
		const byLine = new Map<number | undefined, RowBoundary[]>();

		for (const boundary of row.boundaries) {
			const line = boundaryLine(source, boundary);

			byLine.set(line, [...(byLine.get(line) ?? []), boundary]);
		}
		if (byLine.has(undefined)) return {
			axes     : []        ,
			skipped  : []        ,
			targets  : new Map() ,
			edits    : []        ,
			conflict : "an alignment boundary crosses physical lines"
		};

		for (const sequence of byLine.values()) {
			sequence.sort((left, right) => left.from - right.from || left.at - right.at);
			for (let index = 0; index + 1 < sequence.length; index += 1) {
				const before = sequence[index]!.axis     ;
				const after  = sequence[index + 1]!.axis ;
				if (before === after) continue;

				if (!edges.has(before)) edges.set(before, new Set());
				edges.get(before)!.add(after);
			}
		}
	}

	const minFromOfAxis = new Map<string, number>();

	for (const row of rows)
		for (const boundary of row.boundaries) {
			minFromOfAxis.set(
				boundary.axis,
				Math.min(
					minFromOfAxis.get(boundary.axis) ?? Number.MAX_SAFE_INTEGER,
					displayColumn(source, boundary.from)
				)
			);
		}

	const indegree = new Map<string, number>([...minFromOfAxis.keys()].map(axis => [axis, 0]));

	for (const next of edges.values())
		for (const axis of next)
			indegree.set(axis, (indegree.get(axis) ?? 0) + 1);

	const ready = [...indegree].filter(([, count]) => count === 0).map(([axis]) => axis);

	const axisOrder: string[] = [];

	while (ready.length > 0) {
		ready.sort((left, right) => minFromOfAxis.get(left)! - minFromOfAxis.get(right)! || left.localeCompare(right));

		const axis = ready.shift()!;

		axisOrder.push(axis);
		for (const next of edges.get(axis) ?? []) {
			const count = indegree.get(next)! - 1;

			indegree.set(next, count);
			if (count === 0) ready.push(next);
		}
	}
	if (axisOrder.length !== indegree.size) return {
		axes     : []        ,
		skipped  : []        ,
		targets  : new Map() ,
		edits    : []        ,
		conflict : "alignment axis order contains a cycle"
	};

	const shifts         = new Map<number, number>()      ;
	const compactTargets = new Map<RowBoundary, number>() ;

	const edits: Edit[] = [];

	const axes    : string[]            = []        ;
	const skipped : string[]            = []        ;
	const targets : Map<string, number> = new Map() ;

	// Compact gaps affect only later columns. Applying them all up front shifts earlier operands.
	for (const axis of axisOrder) {
		const column = rows.flatMap((row, index) =>
			row.boundaries
				.filter(boundary => boundary.axis === axis)
				.map(boundary => ({ row, index, boundary, line: boundaryLine(source, boundary)! }))
		);
		for (const { boundary, line } of column) {
			if (!boundary.compact) continue;
			const text = source.text.slice(boundary.from, boundary.at);
			if (!/^[ \t]*$/u.test(text)) return {
				axes, skipped, targets, edits: [], conflict: `compact axis ${axis} contains non-whitespace`
			};
			const gap = " ".repeat(boundary.minimumGap ?? 0);
			if (axis === "semicolon") compactTargets.set(boundary, displayColumn(source, boundary.from) + (shifts.get(line) ?? 0));
			if (text === gap) continue;
			edits.push({ start: boundary.from, end: boundary.at, text: gap });
			const oldWidth = displayColumn(source, boundary.at) - displayColumn(source, boundary.from);
			shifts.set(line, (shifts.get(line) ?? 0) + gap.length - oldWidth);
		}

		const entries = column.filter(entry => !entry.boundary.compact);
		if (entries.length < 2) {
			// Compact dots have no shared target, but member calls must never inherit direct-call approval.
			if (axis === "semicolon" && entries.length === 0) axes.push("compact-semicolon");
			if (axis === "comparison-operator1-1" && entries.length === 0) axes.push("compact-comparison");
			if (axis === "call-member-dot" && entries.length === 0) axes.push("compact-member-dot");
			// A lone axis is not aligned, but it stays in the report so the approval key can tell the row apart; only a lone
			// call close is part of an approved key's documented scope. Unknown axes therefore fail closed.
			if (axis !== "call-envelope-close" && entries.length === 1) axes.push(`${axis}=${displayColumn(source, entries[0]!.boundary.at)}`);
			continue;
		}

		// The target column is set by the farthest anchor (from). Gap axes keep at least one space;
		// insert axes align at the existing column — an aligned table is never pushed right again.
		const alignAt = entries.some(entry => entry.boundary.alignAt);
		if (alignAt && entries.some(entry => !entry.boundary.alignAt)) return {
			axes          ,
			skipped       ,
			targets       ,
			edits    : [] ,
			conflict : `axis ${axis} mixes physical token and gap anchors`
		};

		const minimums = entries.map(entry => entry.boundary.minimumGap ?? (entry.boundary.insert ? 0 : 1));

		const target = Math.max(
			...entries.map((entry, index) => {
				const shift = shifts.get(entry.line) ?? 0;
				const from  = displayColumn(source, entry.boundary.from) + shift;

				const anchor = (
					entry.boundary.alignColumn
					?? displayColumn(source, entry.boundary.alignAt ? entry.boundary.at : entry.boundary.from)
				) + shift;

				return alignAt ? Math.max(anchor, from + minimums[index]!) : from + minimums[index]!;
			})
		);

		const pads = entries.map(entry =>
			target - displayColumn(source, entry.boundary.from) - (shifts.get(entry.line) ?? 0)
		);
		if (pads.some((pad, index) => !entries[index]!.boundary.measureOnly && pad < minimums[index]!)) {
			skipped.push(axis);
			continue;
		}

		axes.push(`${axis}=${target}`);
		targets.set(axis, target);
		for (const [position, entry] of entries.entries()) {
			const boundary = entry.boundary  ;
			const pad      = pads[position]! ;
			if (boundary.measureOnly) continue;

			const text = " ".repeat(pad);
			if (source.text.slice(boundary.from, boundary.at) !== text) edits.push({ start: boundary.from, end: boundary.at, text });

			const oldWidth = displayColumn(source, boundary.at) - displayColumn(source, boundary.from);

			shifts.set(entry.line, (shifts.get(entry.line) ?? 0) + pad - oldWidth);
		}
	}

	const normalized = mergeInsertions(source, edits);

	return { axes, skipped, targets, compactTargets, edits: normalized.edits, conflict: normalized.conflict };
}
