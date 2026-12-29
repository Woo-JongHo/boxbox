import { lstatSync, readFileSync } from "node:fs"                             ;
import { digest                  } from "@/engine/workflow/session/baseline.ts" ;

export type EditRows = Record<string, string[]>;

const maxBytes = 1024 * 1024 ;
const maxLines = 20_000      ;

/** Keep fingerprints in the single-use tool token. Never save untracked source text. */
function rows(file: string, expected: string): string[] | undefined {
	const stat = lstatSync(file, { throwIfNoEntry: false });
	if (!stat)                                                                   return expected === "" ? [] : undefined;
	if (!stat.isFile() || stat.nlink !== 1 || stat.size > maxBytes || !expected) return undefined;

	const bytes = readFileSync(file);
	if (digest(bytes) !== expected)                                              return undefined;
	const source = bytes.toString("utf8");
	if (!Buffer.from(source).equals(bytes))                                      return undefined;
	const lines = source.split(/\r\n|[\r\n\u2028\u2029]/u);
	return lines.length <= maxLines ? lines.map(digest) : undefined;
}

export function captureEditRows(file: string, expected: string): string[] | undefined {
	try { return rows(file, expected); }
	catch { return undefined; }
}

/** A moved or ambiguous duplicate row cannot by itself authorize aligning an old group. */
export function newEditLines(file: string, before: string[], expected: string): ReadonlySet<number> {
	const known   = new Set(before)                       ;
	const current = captureEditRows(file, expected) ?? [] ;
	const changed = new Set<number>()                     ;
	for (const [index, hash] of current.entries()) {
		if (!known.has(hash)) changed.add(index + 1);
	}
	return changed;
}
