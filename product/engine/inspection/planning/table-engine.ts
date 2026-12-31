/**
 * Language-agnostic table engine. Once a profiler decomposes a row into a sequence of axes (a signature),
 * this engine groups contiguous rows into a spreadsheet-like table and aligns each column axis at the
 * minimum width required by the actual longest cell.
 *
 * Safety rules:
 * 1. Reassemble the profile slots with their original gaps; if the result differs from the code part, refuse the row (no lossy decomposition).
 * 2. Blank lines, comment lines, block comment interiors and rows refused by both primary and optional outer profiles break a region.
 *    Detailed tables retain exclusive row ownership; projection never joins separate sections or retries refused tables.
 * 3. Runs shorter than minRows are reported as pairs but not aligned. Automatic fixes never apply to fewer than
 *    3 rows: a lower minRows is raised to 3 (a 2-row table needs a recorded human decision, not a flag).
 * 4. The candidate output is compared with the source by changedLines (preservation.ts). A table whose edits change
 *    anything but horizontal whitespace between tokens is refused as a whole and reported in `refused`.
 */
import      { changedLines                                } from "@/engine/changes/preservation/preservation.ts" ;
import      {
              displayWidth                  ,
              hasAmbiguousWidth             ,
              hasWideCharacters
                                              } from "@/engine/core/measurement/display-width.ts" ;
import      { maskSource                                  } from "@/engine/inspection/grouping/code-text.ts"     ;
import type { CodeSyntax                                  } from "@/engine/inspection/grouping/code-text.ts"     ;
import type { AssignmentCoverage, ResultGroup             } from "@/engine/contracts/file-result.ts"             ;

import type { AcceptedRow, LeadingColumns, PlanPolicy, RowProfile         } from "@/engine/contracts/plan.ts"                    ;
import      { contiguousRuns, longestProfile, signatureOf } from "@/engine/core/grouping/runs.ts"                ;
import      { columnWidths, planRun                       } from "@/engine/core/planning/plan-run.ts"            ;
import      { rebuildCode                                 } from "@/engine/core/rendering/line.ts"               ;

export type { AcceptedRow, LeadingColumns, RowProfile, Slot } from "@/engine/contracts/plan.ts";

/** Re-exported so profilers can import CodeSyntax directly from table-engine. */
export type { CodeSyntax };

/** A source-confirmed row and an internal region identity; the identity never enters approval keys. */
export interface PreparedRow {
	readonly profile: RowProfile;
	readonly region: string;
}

/** Display-only source labels, excluded from grouping and approval identity. */
export interface GroupDescription {
	readonly semanticKind?: string;
	readonly sourceContext?: string;
}

/** One invocation's source analysis and edit safety checks. */
export interface PreparedSource {
	/** Read-only structural findings, excluded from alignment edit plans. */
	readonly suggestions?: readonly ResultGroup[];
	/** Account for assignment statements after actual group selection. */
	assignmentCoverage?(coveredLines: ReadonlySet<number>): AssignmentCoverage;
	/** Opaque original-source spans consumed by the shared mask. */
	readonly protectedRanges: readonly { readonly start: number; readonly end: number }[];
	/** Decompose a physical row only when the source owner admits it. */
	row(index: number, code: string, masked: string): PreparedRow | null;
	/** Offer a lower-priority outer row in its original region. */
	project(index: number, code: string, masked: string): PreparedRow | null;
	/** Return the marker's owning region, or null when it is not transparent. */
	transparent(index: number, masked: string): string | null;
	/** Identify edits that fail the original-source preservation proof. */
	unsafeEditLines(edits: readonly TableEdit[]): readonly number[];
	/** Report candidates outside the selected zero-based row indexes; returned line numbers are one-based. */
	unsupported?(coveredLines: ReadonlySet<number>): readonly { readonly line: number; readonly reason: string }[];
	/** Describe an already selected run using its actual zero-based rows, including noncontiguous rows. */
	describeGroup?(rowIndexes: readonly number[], axes: readonly string[]): GroupDescription;
	/**
	 * Whether same-shape tables of one region compare as one table. A bracket region (call arguments, a literal,
	 * parameters) answers true, so a multiline argument or an unsupported row does not split its columns.
	 */
	sharesColumns?(region: string): boolean;
	/** Whether this projection participates in shared leading columns. */
	sharesLeadingColumns?(index: number, code: string): boolean;
}

export interface LineProfiler extends PlanPolicy {
	/** Prepare one source document; absent for legacy profilers. */
	prepareSource?(source: string): PreparedSource;
	planLeadingColumns?(tables: readonly AcceptedRow[][], projections: readonly AcceptedRow[], minimumRows: number): LeadingColumns;
	readonly language: string;
	readonly syntax: CodeSyntax;
	/** Returns the decomposition if the line is a table row, otherwise null. code is the source with the trailing comment cut; masked is the mask at the same coordinates. */
	profile(code: string, masked: string): RowProfile | null;
	/**
	 * Rows whose axes are a prefix of the run's longest axes join that run (`name : type` beside `name : type = value`).
	 * Off by default; each language opts in only where a shorter row is the same role with fewer trailing cells.
	 */
	readonly prefixRuns?: boolean;
	/**
	 * Axes that close a row (a parameter list's `,`). In a prefix run whose rows all end with the same terminal axis,
	 * prefixes are compared without it and it forms its own column after the longest row, like a trailing comment.
	 */
	readonly terminalAxes?: readonly string[];
	/** Marker lines that sit inside a table without cells of their own (a parameter list's `*,`); they do not break a run. */
	transparentRow?(masked: string): boolean;
	/** Optional outer rows by zero-based physical line. Detailed tables keep priority; every projection must reconstruct its original code exactly. */
	project?(source: string): ReadonlyMap<number, RowProfile>;
}

export interface TableEdit {
	readonly index  : number ;
	readonly before : string ;
	readonly after  : string ;
}

export interface DetectedTable extends GroupDescription {
	readonly startLine : number ;
	readonly endLine   : number ;
	readonly rows      : number ;
	/** Exact membership when transparent rows fall inside the span. */
	readonly rowLines? : readonly number[] ;
	/** The shared indentation of the run — the line engine's nesting signal (design §6 L2). */
	readonly indent : string               ;
	readonly axes   : readonly string[]    ;
	readonly widths : readonly number[]    ;
	readonly edits  : readonly TableEdit[] ;
	/** Why a refused table was refused: its edits changed more than whitespace, or a column would follow wide characters. */
	readonly refusal? : "whitespace-only" | "wide-characters";
}

export interface PairGroup extends GroupDescription {
	readonly startLine : number ;
	readonly endLine   : number ;
	readonly rows      : number ;
	readonly signature : string ;
}

export interface AlignResult {
	readonly suggestions?        : readonly ResultGroup[] ;
	readonly assignmentCoverage? : AssignmentCoverage     ;
	readonly output              : string                 ;
	/** Number of contiguous same-signature runs of 2+ rows. */
	readonly groups     : number                  ;
	/** Number of tables actually aligned (minRows or more). */
	readonly tables     : number                  ;
	/** Number of rows that alignment would change. */
	readonly misaligned : number                  ;
	/** Number of rows actually changed when apply=true. */
	readonly edits   : number                   ;
	readonly details : readonly DetectedTable[] ;
	readonly pairs   : readonly PairGroup[]     ;
	/** Tables whose edits failed the whitespace-only check or whose columns would follow wide characters; never applied. */
	readonly refused    : readonly DetectedTable[];
	/** Valid source candidates outside the profiler's supported shapes; never rewritten. */
	readonly unsupported?: readonly { readonly line: number; readonly reason: string }[];
}

export interface AlignOptions {
	readonly minRows: number;
	/** When false, only report and leave output identical to the source. */
	readonly apply: boolean;
	/** Optional read-only observation of the selected rows and actual alignment plan. */
	readonly observe?: (groups: readonly PlannedMeasurement[]) => void;
	/** `east-asian-width` aligns after Hangul, Han and Kana measured as two columns; the default refuses those runs. */
	readonly wideCharacters?: "refuse" | "east-asian-width";
}

/** Read-only observation of one selected line-engine run. */
export interface PlannedMeasurement {
	readonly rows         : readonly { readonly line: number; readonly profile: RowProfile }[] ;
	readonly alignedCodes : readonly string[] | null                                           ;
	readonly edits        : readonly TableEdit[]                                               ;
	/** Explains a pair or preservation refusal when no safe plan is available. */
	readonly reason?: string;
}

/** Both primary and projected rows must reconstruct the same original code with whitespace-only gaps. */
function losslessProfile(profile: RowProfile, code: string): boolean {
	return   /^[ \t]*$/u.test(profile.indent)
          && profile.slots.every(slot => /^[ \t]*$/u.test(slot.gapBefore))
          && profile.indent + profile.slots.map((slot, position) => position === 0 ? slot.text : slot.gapBefore + slot.text).join("") === code;
}

/** A row's cells before its last one, and every cell when a trailing comment follows, decide later columns. */
function columnsFollowWideText(row: AcceptedRow, policy: AlignOptions["wideCharacters"]): boolean {
	const last    = row.profile.slots.length - 1;
	const refuses = policy === "east-asian-width" ? hasAmbiguousWidth : hasWideCharacters;
	return row.profile.slots.some((slot, position) => (position < last || row.comment !== null) && refuses(slot.text));
}

/**
 * Tables of one shared region with the same shape measure their columns together, so one bracket keeps one set of
 * columns although a multiline argument or an unsupported row splits its rows into several runs. A same-shape pair in
 * that region contributes its widths but is not rewritten.
 */
function regionMeasures(runs: readonly AcceptedRow[][], minRows: number, prepared: PreparedSource | undefined, policy: AlignOptions["wideCharacters"]): ReadonlyMap<readonly AcceptedRow[], readonly AcceptedRow[]> {
	const families = new Map<string, AcceptedRow[][]>();
	for (const run of runs) {
		const region = run[0].region;
		if (region === null || !run.every(row => row.region === region) || !prepared?.sharesColumns?.(region)) continue;
		if (run.some(row => columnsFollowWideText(row, policy))) continue;
		const key = `${region}\u0000${run[0].profile.indent}\u0000${signatureOf(longestProfile(run))}`;
		families.set(key, [...families.get(key) ?? [], run]);
	}
	const measures = new Map<readonly AcceptedRow[], readonly AcceptedRow[]>();
	for (const family of families.values()) {
		if (family.length < 2) continue;
		for (const run of family) if (run.length >= minRows) measures.set(run, family.flat());
	}
	return measures;
}

/** Select one owner per row. A primary table remains reserved even if the preservation gate later refuses it. */
function projectedRuns(primary: AcceptedRow[][], projected: readonly AcceptedRow[], minRows: number, prefixRuns: boolean, terminalAxes: readonly string[], transparent: ReadonlyMap<number, string | null>): AcceptedRow[][] {
	const primaryTables  = primary.filter(run => run.length >= minRows);
	const reserved       = new Set(primaryTables.flatMap(run => run.map(row => row.index)));
	const fallback       = contiguousRuns(projected.filter(row => !reserved.has(row.index)), prefixRuns, terminalAxes, transparent);
	const fallbackTables = fallback.filter(run => run.length >= minRows);
	const claimed        = new Set(fallbackTables.flatMap(run => run.map(row => row.index)));
	const primaryPairs   = primary.filter(run => run.length < minRows && run.every(row => !claimed.has(row.index)));
	const pairRows       = new Set(primaryPairs.flatMap(run => run.map(row => row.index)));
	const fallbackPairs  = fallback.filter(run => run.length < minRows && run.every(row => !pairRows.has(row.index)));

	return [...primaryTables, ...fallbackTables, ...primaryPairs, ...fallbackPairs].sort((left, right) => left[0].index - right[0].index);
}

function tableRange(run: readonly AcceptedRow[]): Pick<DetectedTable, "startLine" | "endLine" | "rows" | "rowLines"> {
	const startLine = run[0]!.index + 1     ;
	const endLine   = run.at(-1)!.index + 1 ;
	const rows      = run.length            ;

	return endLine - startLine + 1 === rows
		? { startLine, endLine, rows }
		: { startLine, endLine, rows, rowLines: run.map(row => row.index + 1) };
}

/** Source-owned row membership, before widths, edit generation or preservation refusals. */
interface DetectedRuns {
	readonly source       : string                     ;
	readonly lines        : readonly string[]          ;
	readonly prepared     : PreparedSource | undefined ;
	readonly minRows      : number                     ;
	readonly terminalAxes : readonly string[]          ;
	readonly runs         : readonly AcceptedRow[][]   ;
	readonly linked       : readonly AcceptedRow[]     ;
}

/** Prepare and select rows exactly once; the planner consumes these same source-owned runs. */
function detectSourceRows(source: string, aligner: LineProfiler, minimumRows: number): DetectedRuns {
	const prepared    = aligner.prepareSource?.(source);
	const minRows     = Math     .max  (3, minimumRows        );
	const mask        = maskSource     (source, aligner.syntax, prepared?.protectedRanges);
	const lines       = source   .split("\n"                  );
	const maskedLines = mask.text.split("\n"                  );

	const projections               = prepared ? undefined : aligner.project?.(source);
	const accepted  : AcceptedRow[] = [];
	const transparent               = new Map<number, string | null>();
	const projected : AcceptedRow[] = [];
	const linked    : AcceptedRow[] = [];

	lines.forEach((raw, index) => {
		// CRLF files carry \r at every line end; profiling strips it and the rebuilt line gets it back, so a
		// row is never refused for trailing \r and the file's line endings stay exactly as they were.
		const hadCR      = raw.endsWith("\r");
		const line       = hadCR ? raw.slice(0, -1) : raw;
		const maskedLine = hadCR ? (maskedLines[index] ?? "").slice(0, -1) : maskedLines[index] ?? "";
		if (mask.opensInBlock[index]) return;
		const commentStart = mask.commentStarts[index];
		const codeEnd      = commentStart >= 0 ? commentStart : line.length;
		const comment      = codeEnd < line.length ? (prepared ? line.slice(codeEnd) : line.slice(codeEnd).trim()) : null;
		// Leftover spaces before a comment are replaced by the computed gap on reassembly, so strip them from the code part.
		const code       = comment !== null ? line.slice(0, codeEnd).replace(/\s+$/u, "") : line.slice(0, codeEnd)             ;
		const maskedCode = comment !== null ? maskedLine.slice(0, codeEnd).replace(/\s+$/u, "") : maskedLine.slice(0, codeEnd) ;
		if (maskedCode.trim() === "") {
			const region = prepared?.transparent(index, maskedCode);
			if (region !== null && region !== undefined) transparent.set(index, region);

			return;
		}
		const row = prepared ? prepared.row(index, code, maskedCode) : (() => {
			const profile = aligner.profile(code, maskedCode);
			return profile ? { profile, region: null } : null;
		})();
		if (row && losslessProfile(row.profile, code)) accepted.push({ index, profile: row.profile, comment, region: row.region });
		else if (comment === null) {
			const region = prepared ? prepared.transparent(index, maskedCode) : aligner.transparentRow?.(maskedCode) ? null : undefined;
			if (region !== null && region !== undefined || !prepared && region === null) transparent.set(index, region ?? null);
		}

		const projection = prepared ? prepared.project(index, code, maskedCode) : (() => {
			const profile = projections?.get(index);
			return profile ? { profile, region: null } : null;
		})();
		if (projection && losslessProfile(projection.profile, code)) {
			const outer = { index, profile: projection.profile, comment, region: projection.region };
			projected.push(outer);
			if (prepared?.sharesLeadingColumns?.(index, code)) linked.push(outer);
		}
	});

	const terminalAxes = aligner.terminalAxes ?? [];
	const prefixRuns   = aligner.prefixRuns === true;
	const primary      = contiguousRuns(accepted, prefixRuns, terminalAxes, transparent);
	const runs         = !prepared && projections === undefined ? primary : projectedRuns(primary, projected, minRows, prefixRuns, terminalAxes, transparent);

	return { source, lines, prepared, minRows, terminalAxes, runs, linked };
}

/** Measure, reconstruct and verify the selected runs without reclassifying source rows. */
function planSourceRuns(detected: DetectedRuns, aligner: LineProfiler, options: AlignOptions): AlignResult {
	const { source, lines, prepared, minRows, terminalAxes, runs, linked } = detected;

	const candidates   : DetectedTable[]                                                                                                   = [] ;
	const wideRefused  : DetectedTable[]                                                                                                   = [] ;
	const pairs        : PairGroup[]                                                                                                       = [] ;
	const observations : { run: readonly AcceptedRow[]; table?: DetectedTable; alignedCodes: readonly string[] | null; reason?: string }[] = [] ;

	const measures = regionMeasures(runs, minRows, prepared, options.wideCharacters        ) ;
	const envelope = linked.length ? aligner.planLeadingColumns?.(
		runs.filter(run => run.length >= minRows && !run.some(row => columnsFollowWideText(row, options.wideCharacters))),
		linked, minRows,
	) : undefined;

	for (const run of runs) {
		const signature   = signatureOf(longestProfile(run));
		const description = prepared?.describeGroup?.(run.map(row => row.index), longestProfile(run).slots.map(slot => slot.axis));
		const display = {
			...(description?.semanticKind === undefined ? {} : { semanticKind: description.semanticKind }),
			...(description?.sourceContext === undefined ? {} : { sourceContext: description.sourceContext }),
		};
		if (run.length < minRows) {
			if (run.some(row => envelope?.claimed.has(row.index))) continue;
			pairs.push({ startLine: run[0].index + 1, endLine: run[run.length - 1].index + 1, rows: run.length, signature, ...display });
			if (options.observe) observations.push({ run, alignedCodes: null, reason: "pair below minimum row count" });
			continue;
		}
		if (run.some(row => columnsFollowWideText(row, options.wideCharacters))) {
			if (options.observe) observations.push({ run, alignedCodes: null, reason: "wide characters" });
			wideRefused.push({
				...tableRange(run),
				indent  : run[0].profile.indent                            ,
				axes    : longestProfile(run).slots.map(slot => slot.axis) ,
				widths  : columnWidths(aligner, run)                       ,
				edits   : []                                               ,
				refusal : "wide-characters"                                ,
				...display,
			});
			continue;
		}
		const measure      = [...measures.get(run) ?? run, ...envelope?.measures.get(run) ?? []];
		const { widths, alignedCodes } = planRun(aligner, run, terminalAxes, measure);
		const commentRows  = run.map     (row => row.comment !== null);
		const commentColumn = Math.max(
			0,
			...run.map((row, position) => commentRows[position] ? displayWidth(alignedCodes[position]) : 0),
		) + (commentRows.some(Boolean) ? 1 : 0);
		const tableEdits: TableEdit[] = [];
		run.forEach((row, position) => {
			const code = alignedCodes[position];
			const after = row.comment !== null
				? code + " ".repeat(commentColumn - displayWidth(code)) + row.comment
				: code;
			// the raw line keeps its \r so CRLF files stay CRLF
			const raw    = lines[row.index];
			const withCR = raw.endsWith("\r") ? `${after}\r` : after;
			if (withCR === raw) return;
			tableEdits.push({ index: row.index, before: raw, after: withCR });
		});
		const table: DetectedTable = {
			...tableRange(run),
			indent : run[0].profile.indent                            ,
			axes   : longestProfile(run).slots.map(slot => slot.axis) ,
			widths : widths                                           ,
			edits  : tableEdits                                       ,
			...display,
		};
		candidates.push(table);
		if (options.observe) observations.push({ run, table, alignedCodes });
	}

	for (const rest of envelope?.leftovers ?? []) {
		const widths = columnWidths(aligner, [...rest.lead, ...rest.rows]);
		const edits  = rest.rows.flatMap(row => {
			const raw   = lines[row.index];
			const after = `${rebuildCode(aligner, row.profile, widths)}${raw.endsWith("\r") ? "\r" : ""}`;
			return after === raw ? [] : [{ index: row.index, before: raw, after }];
		});
		const first = rest.rows[0]!;
		candidates.push({
			...tableRange(rest.rows),
			indent : first.profile.indent                       ,
			axes   : first.profile.slots.map(slot => slot.axis) ,
			widths : widths                                     ,
			edits  : edits                                      ,
		});
	}

	const { details, refused } = refuseUnsafeTables(source, lines, candidates, aligner, prepared);
	options.observe?.(observations.map(entry => ({
		rows         : entry.run.map(row => ({ line: row.index + 1, profile: row.profile })) ,
		alignedCodes : entry.alignedCodes                                                    ,
		edits        : entry.table?.edits ?? []                                              ,
		...(entry.reason || entry.table && !details.includes(entry.table) ? { reason: entry.reason ?? "preservation refused the group" } : {}),
	})));
	const output      = options.apply ? materializeLines(lines, details) : source;
	const misaligned  = new Set(details.flatMap(table => table.edits.map(edit => edit.index))).size;
	const covered     = new Set(runs.flatMap(run => run.map(row => row.index)));
	const unsupported = prepared?.unsupported?.(covered) ?? [];
	const coverage    = prepared?.assignmentCoverage?.(covered);
	return {
		output     : output                                                                               ,
		groups     : runs.length                                                                          ,
		tables     : details.length                                                                       ,
		misaligned : misaligned                                                                           ,
		edits      : options.apply ? misaligned : 0                                                       ,
		details    : details                                                                              ,
		pairs      : pairs                                                                                ,
		refused    : [...refused, ...wideRefused].sort((left, right) => left.startLine - right.startLine) ,
		...(unsupported.length ? { unsupported } : {}),
		...(prepared?.suggestions?.length ? { suggestions: prepared.suggestions } : {}),
		...(coverage === undefined ? {} : { assignmentCoverage: coverage }),
	};
}

/** Keep the public entry point while preserving the detection/planning boundary. */
export function alignSource(source: string, aligner: LineProfiler, options: AlignOptions): AlignResult {
	return planSourceRuns(detectSourceRows(source, aligner, options.minRows), aligner, options);
}

/**
 * Applies every table's edits, then refuses the tables that own a line failing the whitespace-only check and
 * repeats until the output passes. A failure that no remaining edited line explains (an edit that broke string or
 * comment state for later lines) refuses every table that still has edits.
 */
function refuseUnsafeTables(source: string, lines: readonly string[], tables: readonly DetectedTable[], aligner: LineProfiler, prepared?: PreparedSource): { readonly details: readonly DetectedTable[]; readonly refused: readonly DetectedTable[] } {
	let kept                       = [...tables] ;
	const refused: DetectedTable[] = []          ;
	for (;;) {
		const afterByLine = new Map(kept.flatMap(table => table.edits.map(edit => [edit.index, edit.after] as const)));
		if (afterByLine.size === 0) break;
		const candidate = lines.map((line, index) => afterByLine.get(index) ?? line).join("\n");
		const changed   = new Set(prepared ? prepared.unsafeEditLines(kept.flatMap(table => table.edits)) : changedLines(source, candidate, aligner.syntax));
		if (changed.size === 0) break;
		const culprits = kept.filter(table => table.edits.some(edit => changed.has(edit.index)))                ;
		const drop     = new Set(culprits.length > 0 ? culprits : kept.filter(table => table.edits.length > 0)) ;
		refused.push(...[...drop].map(table => ({ ...table, refusal: "whitespace-only" as const })));
		kept = kept.filter(table => !drop.has(table));
	}
	return { details: kept, refused };
}

/** Rebuild only the edits that survived preservation checks. Keep line terminators intact. */
export function materializeLines(lines: readonly string[], details: readonly DetectedTable[]): string {
	const byLine = new Map(details.flatMap(table => table.edits.map(edit => [edit.index, edit.after] as const)));
	return lines.map((line, index) => byLine.get(index) ?? line).join("\n");
}
