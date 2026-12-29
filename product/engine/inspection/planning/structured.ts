import      {
              displayWidth          ,
              hasAmbiguousWidth     ,
              hasWideCharacters
                                      } from "@/engine/inspection/measurement/display-width.ts" ;
import      { summarize               } from "@/engine/contracts/file-result.ts"                ;
import type { FileResult, ResultGroup } from "@/engine/contracts/file-result.ts"                ;

import type {
              StructuredLanguage    ,
              Parsed                ,
              Row                   ,
              StructuredRefusal
                                      } from "@/engine/contracts/mapping.ts"                    ;
import      { parseJson               } from "@/engine/languages/json/02_parse.ts"              ;
import      { parseYaml               } from "@/engine/languages/yaml/02_parse.ts"              ;
export type { StructuredLanguage, StructuredRefusal } from "@/engine/contracts/mapping.ts";

interface Run {
	readonly rows  : readonly Row[]    ;
	readonly edits : number            ;
	readonly axes  : readonly string[] ;
}

/** A commented row whose code is this much wider than the median commented row keeps its comment attached. */
const COMMENT_OUTLIER_GAP = 20;

export interface StructuredOptions {
	/** `east-asian-width` lets a comment column follow Hangul, Han or Kana values measured as two columns. */
	readonly wideCharacters? : "refuse" | "east-asian-width" ;
}

const parse = (source: string, language: StructuredLanguage): Parsed => language === "json" ? parseJson(source) : parseYaml(source);

function runsOf(rows: readonly Row[]): readonly Row[][] {
	const runs  : Row[][] = [] ;
	let current : Row[]   = [] ;
	for (const row of rows) {
		const previous = current.at(-1);
		if (
			   previous
			&& row.line   === previous.line + 1
			&& row.parent === previous.parent
			&& row.indent === previous.indent
		) current.push(row);
		else { if (current.length >= 3) runs.push(current); current = [row]; }
	}
	if (current.length >= 3) runs.push(current);
	return runs;
}

/**
 * A YAML region keeps the `key : value` house style when its widest key already has exactly one space before the
 * colon and most of its rows put space there; otherwise the colon attaches to the widest key. The widest row never
 * moves, so the decision is stable across runs. The style is part of the reported axes, so an approval of one style
 * never writes the other.
 */
function spacedColon(region: readonly Row[], language: StructuredLanguage, width: number): boolean {
	if (language !== "yaml") return false;
	const spaced = region.filter(row => row.beforeColon !== "").length;
	return region.every(row => displayWidth(row.key) < width || row.beforeColon === " ") && spaced * 2 > region.length;
}

/** A trailing YAML comment split from the value: the gap before `#` and the comment itself. */
function trailingComment(row: Row): { readonly gap: string; readonly text: string } | null {
	const match = /^(?<gap>[ \t]+)(?<text>#.*)$/u.exec(row.suffix);
	return match?.groups ? { gap: match.groups.gap!, text: match.groups.text! } : null;
}

/**
 * YAML compares the runs of one block mapping as one region: runs separated by a nested collection, block scalar,
 * comment or a single scalar pair share the widest key among the mapping's single-line scalar pairs, so a split run
 * does not shrink below its siblings. JSON keeps run widths.
 */
function regionOf(run: readonly Row[], rows: readonly Row[], language: StructuredLanguage): readonly Row[] {
	const first = run[0]!;
	return language === "yaml" ? rows.filter(row => row.parent === first.parent && row.indent === first.indent) : run;
}

function codeOf(row: Row, width: number, spaced: boolean): string {
	return `${row.indent}${row.key}${" ".repeat(width - displayWidth(row.key))}${spaced ? " " : ""}: ${row.tail}`;
}

/** The lower middle value, so an even count never averages two widths into a column no row has. */
function lowerMedian(values: readonly number[]): number {
	return [...values].sort((left, right) => left - right)[Math.floor((values.length - 1) / 2)]!;
}

/**
 * The `#` column of a run: one space after the widest commented code. A row wider than the median commented row by
 * COMMENT_OUTLIER_GAP keeps its comment attached and does not set the column. A remaining value whose width the
 * wide-character policy cannot state leaves the whole run's comments unchanged.
 */
function commentColumn(rows: readonly Row[], width: number, spaced: boolean, options: StructuredOptions): { readonly column: number; readonly rows: ReadonlySet<Row> } | null {
	const measured = rows
		.filter(row => trailingComment(row) !== null                          )
		.map   (row => ({ row, width: displayWidth(codeOf(row, width, spaced)) }));
	if (measured.length < 2) return null;
	const median   = lowerMedian(measured.map(entry => entry.width));
	const kept     = measured.filter(entry => entry.width - median < COMMENT_OUTLIER_GAP);
	const unstated = options.wideCharacters === "east-asian-width" ? hasAmbiguousWidth : hasWideCharacters;
	if (kept.length < 2 || kept.some(entry => unstated(entry.row.tail))) return null;
	return { column: Math.max(...kept.map(entry => entry.width)) + 1, rows: new Set(kept.map(entry => entry.row)) };
}

function alignedLine(row: Row, width: number, spaced: boolean, comments: ReturnType<typeof commentColumn>): string {
	const code    = codeOf(row, width, spaced);
	const comment = comments?.rows.has(row) ? trailingComment(row) : null;
	if (!comment) return `${code}${row.suffix}${row.eol}`;
	return `${code}${" ".repeat(comments!.column - displayWidth(code))}${comment.text}${row.eol}`;
}

export function structuredDiagnostics(source: string, language: StructuredLanguage): readonly string[] {
	try { parse(source, language); return []; }
	catch (error) { return [error instanceof Error ? error.message : String(error)]; }
}

export function analyzeStructured(source: string, language: StructuredLanguage, file = "input", options: StructuredOptions = {}): { result: FileResult; output: string; refusals: readonly StructuredRefusal[] } {
	let parsed: Parsed;
	try { parsed = parse(source, language); }
	catch (error) {
		const refusals = [{ line: 1, reason: error instanceof Error ? error.message : String(error) }] ;
		const groups: ResultGroup[] = [{
			kind      : "mapping"                                    ,
			startLine : 1                                            ,
			endLine   : 1                                            ,
			rows      : 0                                            ,
			axes      : ["key-colon", "value"]                       ,
			state     : "REFUSE"                                     ,
			edits     : 0                                            ,
			context   : language === "json" ? "object" : "block-map" ,
			depth     : 0
		}] ;

		return {
			output : source ,
			refusals        ,
			result : {
				file                        ,
				language                    ,
				mode    : "check"           ,
				groups                      ,
				summary : summarize(groups) ,
				parse   : { status: "skipped", tool: language === "json" ? "JSON.parse" : "yaml@2.9.1" }
			}
		};
	}

	const lines = source.split("\n"), runs: Run[] = runsOf(parsed.rows).map(rows => {
		const region   = regionOf     (rows, parsed.rows, language                  );
		const width    = Math.max     (...region.map(row => displayWidth(row.key)));
		const spaced   = spacedColon  (region, language, width                      );
		const comments = commentColumn(rows, width, spaced, options                 );
		let edits      = 0;
		for (const row of rows) { const after = alignedLine(row, width, spaced, comments); if (after !== lines[row.line]) { lines[row.line] = after; edits += 1; } }
		const axes = [...(spaced ? ["key", "colon"] : ["key-colon"]), "value", ...(comments ? ["comment"] : [])];
		return { rows, edits, axes };
	});
	const output = lines.join("\n");
	if (!preservesStructured(source, output, language)) throw new Error("structured alignment escaped verified horizontal gap ranges");
	const groups: ResultGroup[] = runs.map(run => ({
		kind      : "mapping"                                    ,
		startLine : run.rows[0]!.line + 1                        ,
		endLine   : run.rows.at(-1)!.line + 1                    ,
		rows      : run.rows.length                              ,
		axes      : run.axes                                     ,
		state     : run.edits > 0 ? "FIXABLE" : "PASS"           ,
		edits     : run.edits                                    ,
		context   : language === "json" ? "object" : "block-map" ,
		depth     : Math.floor(run.rows[0]!.indent.length / 2)
	}));
	return {
		output                     ,
		refusals : parsed.refusals ,
		result   : {
			file          ,
			language      ,
			mode: "check" ,
			groups        ,
			summary     : summarize(groups) ,
			unsupported : parsed.refusals   ,
			parse       : { status: "not-run", tool: language === "json" ? "JSON.parse" : "yaml@2.9.1" }
		}
	};
}

/** The gap before a trailing comment is horizontal whitespace like the colon gaps, so it is masked too. */
function rowSkeleton(row: Row): string { return `${row.indent}${row.key}\u0000:\u0000${row.tail}${row.suffix.replace(/^[ \t]+(?=#)/u, "\u0000")}${row.eol}`; }

export function preservesStructured(before: string, after: string, language: StructuredLanguage): boolean {
	try {
		parse(after, language);
		const beforeLines = before.split("\n"), afterLines = after.split("\n");
		if (beforeLines.length !== afterLines.length) return false;
		const beforeRows = new Map(parse(before, language).rows.map(row => [row.line, row])) ;
		const afterRows  = new Map(parse(after, language).rows.map(row => [row.line, row]) ) ;
		return beforeLines.every((line, index) => {
			if (line === afterLines[index]) return true;
			const output = afterLines[index]!;
			const beforeRow = beforeRows.get(index), afterRow = afterRows.get(index);
			if (
				   !beforeRow
				|| !afterRow
				|| !/^[ \t]*$/u.test(beforeRow.beforeColon)
				|| !/^[ \t]*$/u.test(beforeRow.afterColon)
				|| !/^[ \t]*$/u.test(afterRow.beforeColon)
				|| !/^[ \t]*$/u.test(afterRow.afterColon)
			)
				return false;
			if (
				line.match(/^[ \t]*/u)![0] !== output.match(/^[ \t]*/u)![0]
				|| line.match(/[ \t]*\r?$/u)![0] !== output.match(/[ \t]*\r?$/u)![0]
			)
				return false;
			if (line.replace(/[ \t]/gu, "") !== output.replace(/[ \t]/gu, ""))
				return false;
			return rowSkeleton(beforeRow) === rowSkeleton(afterRow);
		});
	} catch { return false; }
}
