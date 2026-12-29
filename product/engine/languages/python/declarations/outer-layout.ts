import type { AssignmentCoverage, ResultGroup } from "@/engine/contracts/file-result.ts"                           ;
import type { PreparedRow                     } from "@/engine/inspection/planning/table-engine.ts"                ;

import      { assignment                      } from "@/engine/languages/python/core/04_assignment-envelope.ts"    ;
import      { PYTHON_STRUCTURE_KINDS          } from "@/engine/languages/python/control-flow/structural-layout.ts" ;

/** Outer assignment statements, including candidates outside horizontal layout support. */
export interface PythonAssignment {
	readonly line    : number                   ;
	readonly endLine : number                   ;
	readonly owner   : number                   ;
	readonly start   : number                   ;
	readonly end     : number                   ;
	readonly reason  : string                   ;
	readonly slots   : readonly number[] | null ;
}

export interface PythonLayout {
	readonly assignments : readonly PythonAssignment[];
	readonly suggestions : readonly ResultGroup[];
}

/** Read source-backed diagnostics in the existing analysis process; never execute user code. */
export const PYTHON_LAYOUT_CHECK = String.raw`layout_assignments = []
layout_suggestions = []
semicolon_lines = set()

def layout_statement(n, owner):
	if not isinstance(n, (ast.Assign, ast.AnnAssign, ast.AugAssign)): return

	a, b = loc(n)
	slots = None
	reason = 'Python assignment target or statement form is outside outer alignment coverage'
	if n.lineno != n.end_lineno:
		reason = 'Python assignment spans physical lines; retain it or review its structure in Refactor'
	elif isinstance(n, ast.Assign) and len(n.targets) == 1 and isinstance(n.targets[0], ast.Name):
		target = n.targets[0]
		ta, tb = loc(target)
		va, vb = loc(n.value)
		items = line_tokens.get(n.lineno, [])
		equals = [t for t in items if tb <= t[2] and t[3] <= va and t[:2] == (token.OP, '=')]
		whole_line = not any(t[2] < a or t[3] > b for t in items)
		if len(equals) == 1 and whole_line and ta == a and vb == b:
			equal = equals[0]
			slots = [ta, tb, equal[2], equal[3], va, vb]
			reason = ''
		else:
			reason = ('Python assignment shares a physical line with another statement; split it in Refactor'
				if not whole_line else 'Python assignment has unsupported surrounding delimiters; retain it unchanged')

	layout_assignments.append([n.lineno - 1, n.end_lineno - 1, owner, a, b, reason, slots])

def layout_suite(nodes):
	by_line = {}
	for n in nodes:
		if isinstance(n, ast.stmt) and hasattr(n, 'lineno'):
			by_line.setdefault(n.lineno, []).append(n)
	for line, siblings in by_line.items():
		if len(siblings) < 2 or line in semicolon_lines: continue
		if not any(t[:2] == (token.OP, ';') for t in line_tokens.get(line, [])): continue

		semicolon_lines.add(line)
		layout_suggestions.append([line - 1, line - 1, len(siblings), 'semicolon-statements', 'Split semicolon-separated statements into ordered physical rows in Refactor; Align preserves their tokens and lines'])

def layout_call(n):
	if not isinstance(n, ast.Call): return
	keywords = sum(k.arg is not None for k in n.keywords)
	count = len(n.args) + len(n.keywords)
	if n.lineno != n.end_lineno:
		if keywords >= 2 and count >= 3:
			fields = [(item.lineno, item.col_offset, item.end_lineno, item) for item in [*n.args, *n.keywords]]
			structure_packed(fields, 'compact-keyword-call', 'Put this call owner\'s packed arguments on individual rows in Refactor; preserve argument order, evaluation, unpacking, comments and final comma presence')
		return
	if keywords < 2 or not (count >= 3 or len(lines[n.lineno - 1].rstrip('\r\n')) > 120): return

	layout_suggestions.append([n.lineno - 1, n.end_lineno - 1, count, 'compact-keyword-call', 'Consider one argument per row and local keyword columns in Refactor; preserve argument order, unpacking, comments and final comma presence'])`;

/** Validate the internal wire response before admitting ranges into grouping or reporting. */
export function parsePythonLayout(source: string, value: any, owners: readonly any[]): PythonLayout {
	const lines   = source.split("\n") ;
	const offsets = [0]                ;
	for (const line of lines) offsets.push(offsets.at(-1)! + line.length + 1);

	const fail     = (): never => { throw new Error("Python source analysis returned invalid layout evidence"); } ;
	const integer  = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0                   ;
	const interval = (a: unknown, b: unknown): boolean => integer(a) && integer(b) && a < b && b <= source.length ;

	if (!Array.isArray(value.assignments) || !Array.isArray(value.suggestions)) fail();

	const assignments: PythonAssignment[] = value.assignments.map((row: any) => {
		if (!Array.isArray(row) || row.length !== 7) fail();
		const [line, endLine, owner, start, end, reason, slots] = row;
		if (!integer(line) || !integer(endLine) || line > endLine || endLine >= lines.length
			|| !integer(owner) || owners[owner]?.[3] !== "statement" || !interval(start, end)
			|| start < offsets[line]! || start >= offsets[line + 1]! || end > offsets[endLine + 1]! - 1
			|| typeof reason !== "string" || slots === null && reason === "") fail();
		if (slots !== null) {
			if (
			       !Array.isArray(slots)
			    ||  slots.length !== 6
			    ||  line         !== endLine
			    ||  reason       !== ""
			) fail();
			const [ta, tb, ea, eb, va, vb] = slots;
			if (!interval(ta, tb) || !interval(ea, eb) || !interval(va, vb)
				|| ta !== start || vb !== end || tb > ea || eb > va
				|| !/^[_\p{ID_Start}][_\p{ID_Continue}]*$/u.test(source.slice(ta, tb))
				|| source.slice(ea, eb) !== "="
				|| !/^[ \t]*$/u.test(source.slice(tb, ea)) || !/^[ \t]*$/u.test(source.slice(eb, va))) fail();
		}
		return { line, endLine, owner, start, end, reason, slots };
	});

	const suggestions: ResultGroup[] = value.suggestions.map((row: any) => {
		if (!Array.isArray(row) || row.length !== 5) fail();
		const [line, endLine, rows, semanticKind, reason] = row;
		if (!integer(line) || !integer(endLine) || line > endLine || endLine >= lines.length
			|| !integer(rows) || rows < 2 || !["semicolon-statements", "compact-keyword-call", ...PYTHON_STRUCTURE_KINDS].includes(semanticKind)
			|| typeof reason !== "string" || reason === "") fail();
		return { kind: "structure", startLine: line + 1, endLine: endLine + 1, rows, axes: [], state: "SUGGEST", edits: 0, semanticKind, reason };
	});

	return { assignments, suggestions };
}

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
