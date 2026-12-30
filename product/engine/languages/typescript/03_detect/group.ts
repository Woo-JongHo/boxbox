import type { Node, SourceFile              } from "typescript/unstable/ast"                               ;
import      { withLayers                    } from "@/engine/languages/typescript/03_detect/grid-kinds.ts" ;
import type { DetectedRow, GapRule, RowKind } from "@/engine/languages/typescript/03_detect/grid-kinds.ts" ;

const ROW_GAPS: Readonly<Record<GapRule, RegExp>> = {
	blank: /^[ \t]*\r?\n[ \t]*$/u,
	comma: /^[ \t]*,?[ \t]*\r?\n[ \t]*$/u,
};

/** Group ordinary contiguous rows using the selected check's syntax and layout policies. */
export function runsOf(source: SourceFile, siblings: readonly Node[], kind: RowKind): readonly (readonly DetectedRow[])[] {
	if (kind.selectRuns) return kind.selectRuns(source, siblings);

	const gapPattern = typeof kind.gap === "string" ? ROW_GAPS[kind.gap] : kind.gap;
	const refineRun  = kind.refineRun ?? withLayers;

	const runs      : DetectedRow[][] = [] ;
	let current     : DetectedRow[]   = [] ;
	let currentKey  : string | undefined   ;
	let previousEnd : number | undefined   ;
	for (const sibling of siblings) {
		const boundaries = kind.detect(source, sibling);
		const gap        = previousEnd === undefined || boundaries === undefined ? undefined : source.text.slice(previousEnd, sibling.getStart(source));
		const key        = boundaries === undefined ? undefined : kind.runKey?.(source, sibling);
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
