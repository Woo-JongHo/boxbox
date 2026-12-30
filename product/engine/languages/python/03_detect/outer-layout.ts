import type { AssignmentCoverage             } from "@/engine/contracts/file-result.ts"                          ;
import type { PreparedRow                    } from "@/engine/inspection/planning/table-engine.ts"               ;
import type { PythonAssignment, PythonLayout } from "@/engine/languages/python/02_parse/types.ts"                ;
import      { assignment                     } from "@/engine/languages/python/03_detect/assignment-envelope.ts" ;

/** Add a new exact outer shape only where the legacy projection cannot describe a contiguous block. */
export function layoutProjections(source: string, layout: PythonLayout): ReadonlyMap<number, PreparedRow> {
	const lines    = source.split("\n")             ;
	const profiles = new Map<number, PreparedRow>() ;

	let run: PythonAssignment[] = [];

	const indent = (row: PythonAssignment): string => /^[ \t]*/u.exec(lines[row.line]!)![0];
	const flush  = (): void => {
		if (run.some(row => !assignment(source.slice(row.start, row.end)))) {
			for (const row of run) {
				const [ta, tb, ea, eb, va, vb] = row.slots!;
				profiles.set(row.line, {
					region: `statement:${row.owner}:outer:${run[0]!.start}`,
					profile: { indent: indent(row), slots: [
						{ axis : "name"             , text : source.slice(ta, tb) , gapBefore : ""                   },
						{ axis : "equal"            , text : source.slice(ea, eb) , gapBefore : source.slice(tb, ea) },
						{ axis : "expression-value" , text : source.slice(va, vb) , gapBefore : source.slice(eb, va) },
					] },
				});
			}
		}
		run = [];
	};
	for (const row of [...layout.assignments].sort((left, right) => left.start - right.start)) {
		const previous  = run.at(-1);
		const commented = previous && source.slice(previous.end).split("\n", 1)[0]!.trimStart().startsWith("#");

		if (previous && (commented || row.line !== previous.line + 1 || row.owner !== previous.owner || indent(row) !== indent(previous))) flush();
		if (!row.slots) { flush(); continue; }
		run.push(row);
	}
	flush();
	return profiles;
}

/** Census counts statements, not physical lines; ungrouped eligible single rows are not violations. */
export function assignmentCoverage(layout: PythonLayout, covered: ReadonlySet<number>): AssignmentCoverage {
	let grouped     = 0 ;
	let single      = 0 ;
	let unsupported = 0 ;
	for (const row of layout.assignments) {
		if (row.line === row.endLine && covered.has(row.line)) grouped += 1;
		else if (row.slots !== null) single += 1;
		else unsupported += 1;
	}
	return { statements: layout.assignments.length, grouped, single, unsupported };
}
