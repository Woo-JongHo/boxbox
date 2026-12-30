import      { analyzePython                         } from "@/engine/languages/python/02_parse/analyzer.ts"          ;
import type { PythonRow, PythonRowKind, PythonToken } from "@/engine/languages/python/02_parse/types.ts"             ;
import      { describePythonGroup                   } from "@/engine/languages/python/03_detect/vocabulary.ts"          ;
import      { assignment                            } from "@/engine/languages/python/03_detect/assignment-envelope.ts" ;
import      { assignmentCoverage, layoutProjections } from "@/engine/languages/python/03_detect/outer-layout.ts"        ;
import      { collectInitializationProfiles         } from "@/engine/languages/python/03_detect/assignments.ts"         ;
import      { profilePython                         } from "@/engine/languages/python/03_detect/classify.ts"            ;
import      {
              UNSUPPORTED_FROM_IMPORT             ,
              UNSUPPORTED_IMPORT                  ,
              UNSUPPORTED_RETURN_GUARD
                                                    } from "@/engine/languages/python/03_detect/structure.ts"           ;

export function preparePython(source: string) {
	const analysis              = analyzePython(source);
	const lines                 = source.split("\n");
	const codeStarts : number[] = [];
	const indents    : string[] = [];
	let offset                  = 0;
	for (const line of lines) {
		const indent = /^[ \t]*/u.exec(line)![0];

		indents.push(indent);
		codeStarts.push(offset + indent.length);

		offset += line.length + 1;
	}
	// Cache unique row ownership by physical line and grammar kind once per source.
	const owners      = new Map<string, string | null>() ;
	const commaOwners = new Map<number, string | null>() ;
	const rowsByLine  = new Map<number, PythonRow[]>()   ;
	for (const row of analysis.rows) {
		const sameLine = rowsByLine.get(row.line) ?? [];

		sameLine.push(row);
		rowsByLine.set(row.line, sameLine);

		if (row.kind === "dictionary" && row.start !== codeStarts[row.line]) continue;

		const key = `${row.line}:${row.kind}`;

		owners.set(key, owners.has(key) ? null : `${row.kind}:${row.owner}`);

		// Unsupported comma runs belong to the line-leading expression or parameter, never its nested arguments.
		if ((row.kind === "positional" || row.kind === "parameter") && row.start === codeStarts[row.line]) {
			const region = `${row.kind}:${row.owner}`;

			commaOwners.set(row.line, commaOwners.has(row.line) && commaOwners.get(row.line) !== region ? null : region);
		}
	}
	const owner                  = (index: number, kind: PythonRowKind): string | null => owners.get(`${index}:${kind}`) ?? null;
	const initializationProfiles = collectInitializationProfiles(source, analysis.rows, lines, codeStarts, indents);
	const outerProfiles          = layoutProjections(source, analysis.layout);
	const imports                = new Set<number>();
	const specialRows            = new Map<number, string>();
	const commaRows              = new Map<number, string>();
	const markers                = new Map<number, string>();
	const documentedFields       = new Set<number>();
	const tokenByLine            = new Map<number, PythonToken[]>();
	const lineStarts             = codeStarts.map((start, index) => start - indents[index]!.length);
	const hasFieldDocs           = lines.some(line => /^[ \t]*#:/u.test(line));
	const fieldDocs              = new Map<number, { readonly owner: number; readonly lines: number[] }>();
	let tokenLine                = 0;
	if (hasFieldDocs) for (const token of analysis.tokens) {
		while (tokenLine + 1 < lineStarts.length && lineStarts[tokenLine + 1]! <= token.start) tokenLine += 1;
		const entries = tokenByLine.get(tokenLine);
		if (entries) entries.push(token);
		else tokenByLine.set(tokenLine, [token]);
	}
	if (hasFieldDocs) for (const row of analysis.rows) {
		if (row.kind !== "statement" || row.ownerType !== "ClassDef" || row.start !== codeStarts[row.line]) continue;
		const physical = lines[row.line]!.replace(/\r$/u, "") ;
		const profile  = profilePython(physical, physical)    ;
		if (profile?.slots.map(slot => slot.axis).join(">") !== "name>colon>type") continue;
		const lineStart = lineStarts[row.line]!       ;
		const lineEnd   = lineStart + physical.length ;
		if (!/^[ \t]*$/u.test(source.slice(row.end, lineEnd))) continue;
		const docLines: number[] = []           ;
		let index                = row.line - 1 ;
		while (index >= 0 && indents[index] === indents[row.line] && /^[ \t]*#:/u.test(lines[index]!)) {
			const start  = codeStarts[index]!;
			const end    = lineStarts[index]! + lines[index]!.replace(/\r$/u, "").length;
			const tokens = tokenByLine.get(index) ?? [];
			if (!tokens.some(token => token.start === start && token.end === end && source.slice(token.start, token.end).startsWith("#:"))) break;
			docLines.push(index);
			index -= 1;
		}
		if (docLines.length > 0) fieldDocs.set(row.line, { owner: row.owner, lines: docLines });
	}
	const documentedRows                     = [...fieldDocs].sort(([left], [right]) => left - right);
	let documentedRun: typeof documentedRows = [];
	const flushDocumented = (): void => {
		if (documentedRun.length >= 2) for (const [line, docs] of documentedRun) {
			documentedFields.add(line);
			for (const index of docs.lines) markers.set(index, `statement:${docs.owner}`);
		}
		documentedRun = [];
	};
	for (const entry of documentedRows) {
		const previous = documentedRun.at(-1);
		if (previous && entry[1].owner !== previous[1].owner) flushDocumented();
		documentedRun.push(entry);
	}
	flushDocumented();
	// Retain stable first-on-line order, exactly as the former stable sorted lookups did.
	const params   = analysis.rows.filter(row => row.kind === "parameter").sort((a, b) => a.line - b.line);
	const distinct = params.filter((row, index) => index === 0 || params[index - 1]!.line !== row.line);
	let cursor     = 0;
	for (const [index, line] of lines.entries()) {
		while (cursor < distinct.length && distinct[cursor]!.line < index) cursor += 1;
		if (!/^[ \t]*[*/][ \t]*,[ \t]*\r?$/u.test(line)) continue;
		const before = distinct[cursor - 1] ;
		const after  = distinct[cursor    ] ;
		if (
		       before
		    && after
		    && after.line > index
		    && before.owner === after.owner
		) markers.set(index, `parameter:${before.owner}`);
	}
	return {
		protectedRanges    : analysis.formatted                                                             ,
		suggestions        : analysis.layout.suggestions                                                    ,
		assignmentCoverage : (covered: ReadonlySet<number>) => assignmentCoverage(analysis.layout, covered) ,
		row(index: number, code: string, masked: string) {
			const special = (rowsByLine.get(index) ?? []).filter(row => row.kind === "import-from" || row.kind === "return-guard");
			for (const row of special) specialRows.set(index, row.kind === "import-from"
				? UNSUPPORTED_FROM_IMPORT
				: UNSUPPORTED_RETURN_GUARD);
			if (special.length > 0) {
				const row    = special.length === 1 ? special[0] : undefined ;
				const region = row ? owner(index, row.kind) : null           ;
				if (!row?.slots || row.start !== codeStarts[index] || region === null) return null;
				const slots = row.slots.map((slot, position) => ({
					axis      : slot.axis                                                                     ,
					text      : source.slice(slot.start, slot.end)                                            ,
					gapBefore : position === 0 ? "" : source.slice(row.slots![position - 1]!.end, slot.start) ,
				}));
				return { profile: { indent: /^[ \t]*/u.exec(code)![0], slots }, region };
			}

			if (/^\s*(?:import|from)\b/u.test(masked) && (rowsByLine.get(index) ?? []).some(row => row.kind === "statement" && row.start === codeStarts[index])) imports.add(index);

			const commaOwner = commaOwners.get(index) ?? owner(index, "bundle");

			if (commaOwner !== null && /,\s*$/u.test(masked)) commaRows.set(index, commaOwner);

			const baseProfile = profilePython(code, masked)                             ;
			const profile     = baseProfile && documentedFields.has(index) ? {
				...baseProfile,
				slots: baseProfile.slots.map(slot => slot.axis === "type" ? { ...slot, axis: "documented-type" } : slot),
			} : baseProfile;
			if (!profile) return null;
			const axes = profile.slots.map(slot => slot.axis);
			const kind: PythonRowKind = axes[0] === "key" ? "dictionary"
				: axes[0]?.startsWith("open") ? "bundle"
				: axes.at(-1) === "comma" ? axes.includes("colon") ? "parameter" : "keyword"
				: "statement";
			const region = owner(index, kind);
			return region === null ? null : { profile, region };
		},
		project(index: number, code: string) {
			const initialization = initializationProfiles.get(index) ;
			const outer          = outerProfiles.get         (index) ;
			if (outer && !initialization) return outer;
			const profile = initialization ?? assignment(code) ;
			const region  = owner(index, "statement")          ;
			return profile && region !== null ? { profile, region } : null;
		},
		transparent(index: number) { return markers.get(index) ?? null; },
		// Bracket owners (arguments, literals, parameters) are one comparison region; a statement block is not.
		sharesColumns(region: string) { return !region.startsWith("statement:"); },
		sharesLeadingColumns(_index: number, code: string) {
			const value = assignment(code)?.slots[2]?.text;
			return value !== undefined && /^[A-Za-z_][A-Za-z0-9_.]*[ \t]*\(.*\)$/u.test(value);
		},
		unsafeEditLines: analysis.unsafeEditLines,
		describeGroup: (rowIndexes: readonly number[], axes: readonly string[]) => describePythonGroup(rowIndexes.flatMap(index => rowsByLine.get(index) ?? []), rowIndexes, axes),
		unsupported(covered: ReadonlySet<number>) {
			const unsupported = [
				...analysis.layout.assignments.filter(row => row.slots === null && !covered.has(row.line))
					.map(row => ({ line: row.line + 1, reason: row.reason })),
				...[...imports].filter(index => !covered.has(index)).map(index => ({ line: index + 1, reason: UNSUPPORTED_IMPORT })),
				...[...specialRows].filter(([index]) => !covered.has(index)).map(([index, reason]) => ({ line: index + 1, reason })),
			];
			let run: number[] = []                                                                                                ;
			const flush = () => {
				if (run.length >= 3) unsupported.push(...run.map(index => ({ line: index + 1, reason: "Python comma-row layout is not supported" })));

				run = [];
			};
			for (const [index, region] of commaRows) {
				const previous = run.at(-1);
				if (covered.has(index) || previous !== undefined && (index !== previous + 1 || region !== commaRows.get(previous))) flush();
				if (!covered.has(index)) run.push(index);
			}
			flush();

			return unsupported.sort((left, right) => left.line - right.line);
		},
	};
}
