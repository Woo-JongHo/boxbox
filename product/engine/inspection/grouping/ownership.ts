import type { ResultGroup } from "@/engine/contracts/file-result.ts";

/** A guard group may skip intervening statements. Its span alone does not confer ownership. */
export function containsLine(group: ResultGroup, line: number): boolean {
	return group.rowLines?.includes(line) ?? (group.startLine <= line && line <= group.endLine);
}

export function overlaps(left: ResultGroup, right: ResultGroup): boolean {
	if (left.startLine > right.endLine || right.startLine > left.endLine) return false;
	if (left.rowLines                                                   ) return left.rowLines.some(line => containsLine(right, line));
	if (right.rowLines                                                  ) return right.rowLines.some(line => containsLine(left, line));
	return true;
}
