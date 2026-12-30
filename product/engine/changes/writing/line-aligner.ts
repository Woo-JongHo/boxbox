import { comparePythonStructure } from "@/engine/languages/python/06_verify/structure.ts";
/**
 * CLI for the line-based grouping and alignment entrypoints.
 * Usage: <language-aligner> --file <target file>... [--write] [--min-rows 3] [--explain <line>] [--json]
 *        <language-grouper> --file <target file>... [--min-rows 3]
 * Fails with exit code 1 when anything is misaligned and --write is absent. --json prints the shared versioned
 * result (result-json.ts) instead of the text report.
 */
import      { readFileSync                         } from "node:fs"                                              ;
import      { relative, resolve                    } from "node:path"                                            ;
import      { compareParse                         } from "@/engine/languages/python/02_parse/diagnostics.ts"    ;
import      { PipelineSafetyError                  } from "@/engine/results/recovery.ts"                         ;
import      { updateFileAtomicallySync, writeStage } from "@/engine/pipeline/07_apply.ts"                        ;
import      { alignSource                          } from "@/engine/inspection/planning/table-engine.ts"         ;
import type {
              AlignOptions                       ,
              AlignResult                        ,
              DetectedTable                      ,
              LineProfiler                       ,
                                                   } from "@/engine/inspection/planning/table-engine.ts"       ;
import      { envelope                             } from "@/engine/contracts/file-result.ts"                    ;
import      {
              alignOnly                          ,
              decodeSource                       ,
              invalidSourceRun                   ,
              toFileResult
                                                   } from "@/engine/languages/python/03_detect/inspection.ts"    ;
import type { FileRun, AlignSettings               } from "@/engine/languages/python/03_detect/inspection.ts"    ;
import type { FileResult,                          } from "@/engine/contracts/file-result.ts"                    ;
import      { PythonSourceSyntaxError              } from "@/engine/languages/python/06_verify/string-ranges.ts" ;

/** Re-exported so CodeSyntax can also be imported from this module. */
export type { CodeSyntax } from "@/engine/inspection/grouping/code-text.ts";

export interface AlignCliResult {
	readonly report : string;
	readonly code   : number;
}

function readOptionValue(args: readonly string[], name: string): string | undefined {
	const index = args.indexOf(name);
	return index >= 0 ? args[index + 1] : undefined;
}

function readNumberOption(args: readonly string[], name: string, fallback: number): number {
	const value = Number(readOptionValue(args, name) ?? fallback);
	return Number.isFinite(value) ? value : fallback;
}

function readOptionValues(args: readonly string[], name: string, fallback: readonly string[]): readonly string[] {
	const values = args.flatMap((argument, index) => argument === name ? [args[index + 1]] : []);
	return values.length > 0 ? values : fallback;
}

/** The first operand is a literal path. Additional paths stop at the next option. */
function splitFileOptions(args: readonly string[]) {
	const files   : string[] = [] ;
	const options : string[] = [] ;
	for (let index = 0; index < args.length; index += 1) {
		if (args[index] !== "--file") {
			options.push(args[index]!);
			continue;
		}
		if (index + 1 >= args.length) continue;
		files.push(args[++index]!);
		while (index + 1 < args.length && !args[index + 1]!.startsWith("--")) files.push(args[++index]!);
	}
	return { files, options };
}

function readNumberOptions(args: readonly string[], name: string, fallback: readonly number[]): readonly number[] {
	const values = readOptionValues(args, name, []).map(Number).filter(value => Number.isFinite(value));
	return values.length > 0 ? values : fallback;
}

function readBoolOption(args: readonly string[], name: string, fallback: boolean | undefined): boolean {
	return fallback === true || args.includes(name);
}

type WidePolicy = NonNullable<AlignOptions["wideCharacters"]>;

function readWidePolicy(args: readonly string[]): WidePolicy {
	return readOptionValues(args, "--wide-characters", []).at(-1) === "east-asian-width" ? "east-asian-width" : "refuse";
}

interface CliOptions {
	readonly files      : readonly string[] ;
	readonly minRows    : number            ;
	readonly wide       : WidePolicy        ;
	readonly explain    : readonly number[] ;
	readonly groupsOnly : boolean           ;
	readonly json       : boolean           ;
	readonly write      : boolean           ;
}

function readCliOptions(args: readonly string[], overrides: { readonly groupsOnly?: boolean }): CliOptions {
	const { files, options } = splitFileOptions(args);
	const groupsOnly = readBoolOption(options, "--groups", overrides.groupsOnly) ;
	const writeFlag  = readBoolOption(options, "--write" , false               ) ;

	return {
		files,
		minRows    : readNumberOption (options, "--min-rows", 3         ) ,
		wide       : readWidePolicy(options)                              ,
		explain    : readNumberOptions(options, "--explain" , []        ) ,
		groupsOnly : groupsOnly                                           ,
		json       : readBoolOption   (options, "--json"    , false     ) ,
		write      : writeFlag && !groupsOnly                             ,
	};
}

interface FileReport {
	readonly result  : FileResult        ;
	readonly reports : readonly string[] ;
	readonly failed  : boolean           ;
}

function alignStage(aligner: LineProfiler, working: string, settings: AlignSettings, initial: Buffer): FileRun {
	const source = decodeSource(aligner, initial);
	let result: AlignResult;
	try {
		result = alignSource(source, aligner, { ...settings, apply: true });
	} catch (error) {
		if (aligner.language !== "python" || !(error instanceof PythonSourceSyntaxError)) throw error;
		return invalidSourceRun(source);
	}
	if (result.misaligned === 0) return { source, result, parsed: { status: "not-run", tool: "" }, parseLines: [] };

	const parse = verifyLineOutput(aligner.language, source, result.output);
	if (parse.status === "ok") writeStage(working, initial, result.output);
	return {
		source, result,
		parsed     : { status: parse.status, tool: parse.tool },
		parseLines : [`  parse=${parse.status} tool=${parse.tool}${parse.delta.map(line => `\n    ${line}`).join("")}`],
	};
}

function verifyLineOutput(language: string, before: string, after: string) {
	const diagnostics = compareParse(language, before, after);
	return language === "python" && diagnostics.status === "ok" ? comparePythonStructure(before, after) : diagnostics;
}

/** Use approved edits from this cycle. Never reuse the independent parser and AST checks. */
export function writePythonStage(file: string, before: string, output: string): void {
	if (before === output) return;
	const parse = verifyLineOutput("python", before, output);
	if (parse.status !== "ok") throw new PipelineSafetyError(`BoxBox alignment failed: parse=${parse.status} tool=${parse.tool}${parse.delta.map(line => `\n    ${line}`).join("")}\n`);
	writeStage(file, before, output);
}

function alignAndWrite(aligner: LineProfiler, absolute: string, settings: AlignSettings): FileRun {
	let run!: FileRun;
	updateFileAtomicallySync(absolute, ({ initial, working }) => {
		run = alignStage(aligner, working, settings, initial);
	});
	return run;
}

function runFile(aligner: LineProfiler, file: string, options: CliOptions): FileReport {
	const absolute  = resolve(file);
	const label     = relative(process.cwd(), absolute).replaceAll("\\", "/");
	const alignFile = options.write ? alignAndWrite : alignOnly;

	const { source, result, parsed, parseLines } = alignFile(aligner, absolute, { minRows: options.minRows, wideCharacters: options.wide });
	return {
		result  : toFileResult(aligner, label, options.write, result, parsed)                                                                                                         ,
		reports : [formatFileReport(aligner, label, source, result, options.groupsOnly), ...parseLines, ...options.explain.map(line => formatLineExplanation(aligner, result, line))] ,
		failed  : parsed.status === "changed" || (result.misaligned > 0 && !options.write)                                                                                            ,
	};
}

export function runAlignCli(aligner: LineProfiler, args: readonly string[], overrides: { readonly groupsOnly?: boolean } = {}): AlignCliResult {
	const options = readCliOptions(args, overrides);
	if (options.files.length === 0) return { report: "usage: --file <target file>... [--write] [--min-rows 3] [--explain <line>] [--groups]", code: 2 };

	const runs    = options.files.map(file => runFile(aligner, file, options)) ;
	const reports = runs.flatMap     (run => run.reports                     ) ;
	const results = runs.map         (run => run.result                      ) ;
	const failed  = runs.some        (run => run.failed                      ) ;

	return { report: options.json ? JSON.stringify(envelope(results), null, 2) : reports.join("\n"), code: failed ? 1 : 0 };
}

function refusalText(table: DetectedTable): string {
	return table.refusal === "wide-characters"
		? "a column would follow Hangul, Han or Kana text, whose display width differs between viewers"
		: "the edit would change more than whitespace between tokens";
}

function formatFileReport(aligner: LineProfiler, label: string, source: string, result: AlignResult, groupsOnly: boolean): string {
	const command = groupsOnly ? "group-regions" : "align-tables";

	const stats = [
		["file"      , label                ],
		["groups"    , result.groups        ],
		["tables"    , result.tables        ],
		["misaligned", result.misaligned    ],
		["edits"     , result.edits         ],
		["refused"   , result.refused.length],
	] as const;
	const head = [command, ...stats.map(([name, value]) => `${name}=${value}`)].join(" ");

	const rowHead = (item: { readonly startLine: number; readonly endLine: number; readonly rows: number }): string => `  ${padRange(item.startLine, item.endLine)}  rows=${item.rows}` ;
	const detail  = groupsOnly ? (table: DetectedTable): string => `axes=${table.axes.join(">")}` : (table: DetectedTable): string => `widths=${table.widths.join(",")}`                ;

	const detailLines      = result.details.map(table => `${rowHead(table)} ${detail(table)}`                                                                                    );
	const pairLines        = result.pairs  .map(pair  => `${rowHead(pair)} pair — ${pair.rows} rows are promoted to a table only when the user confirms the comparison is useful`);
	const refusedLines     = result.refused.map(table => `${rowHead(table)} refused — ${refusalText(table)}`                                                                     );
	const unsupportedLines = (result.unsupported ?? []).map(row => `  unsupported line=${row.line}: ${row.reason}`);

	const sourceLines = source.split("\n").length;
	const suggestions = (result.suggestions ?? []).map(group => `  ${padRange(group.startLine, group.endLine)} SUGGEST ${group.semanticKind}: ${group.reason}`);
	const coverage    = result.assignmentCoverage;
	const census      = coverage ? [`  assignments=${coverage.statements} grouped=${coverage.grouped} single=${coverage.single} unsupported=${coverage.unsupported}`] : [];
	return [head, ...detailLines, ...pairLines, ...refusedLines, ...unsupportedLines, ...suggestions, ...census, `  lines=${sourceLines} language=${aligner.language}`].join("\n");
}

function formatLineExplanation(aligner: LineProfiler, result: AlignResult, line: number): string {
	const table = result.details.find(candidate => candidate.startLine <= line && line <= candidate.endLine);
	if (!table) return `explain ${line}: no table — the ${aligner.language} profile did not accept a row candidate or the section was broken`;
	const edit = table.edits.find(candidate => candidate.index === line - 1);
	return [
		`explain ${line}: rows=${table.rows} axes=${table.axes.join(">")} widths=${table.widths.join(",")}`,
		edit ? `  before: ${JSON.stringify(edit.before)}` : `  before: (aligned)` ,
		edit ? `  after : ${JSON.stringify(edit.after)}`  : ""                     ,
	].filter(part => part !== "").join("\n");
}

function padRange(start: number, end: number): string {
	const text = start === end ? `${start}` : `${start}-${end}`;
	return text.padStart(10);
}
