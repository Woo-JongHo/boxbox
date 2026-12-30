import      { readFileSync            } from "node:fs"                                              ;
import      { relative, resolve       } from "node:path"                                            ;
import      { PythonSourceSyntaxError } from "@/engine/languages/python/06_verify/string-ranges.ts" ;
import      { alignSource             } from "@/engine/inspection/planning/table-engine.ts"         ;
import type {
              AlignOptions          ,
              AlignResult           ,
              DetectedTable         ,
              LineProfiler          ,
              PairGroup
                                      } from "@/engine/inspection/planning/table-engine.ts"       ;
import      { indentDepth             } from "@/engine/inspection/grouping/signature.ts"            ;
import      { summarize               } from "@/engine/contracts/file-result.ts"                    ;
import type {
              FileResult            ,
              GroupState            ,
              ResultGroup           ,
              ResultParse
                                      } from "@/engine/contracts/file-result.ts"                  ;

export type AlignSettings = Pick<AlignOptions, "minRows" | "wideCharacters">;

export interface FileRun {
	readonly source     : string            ;
	readonly result     : AlignResult       ;
	readonly parsed     : ResultParse       ;
	readonly parseLines : readonly string[] ;
}

/** A parser-confirmed syntax rejection never creates candidate edits or guessed ranges. */
export function invalidSourceRun(source: string): FileRun {
	const result: AlignResult = { output: source, groups: 0, tables: 0, misaligned: 0, edits: 0, details: [], pairs: [], refused: [] };
	return { source, result, parsed: { status: "changed", tool: "python3" }, parseLines: ["  parse=changed tool=python3\n    Python source is invalid"] };
}

export function decodeSource(aligner: LineProfiler, bytes: Uint8Array): string {
	if (aligner.language !== "python") return Buffer.from(bytes).toString("utf8");
	try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); }
	catch { throw new Error("Unsupported Python source encoding: expected UTF-8"); }
}

export function alignOnly(aligner: LineProfiler, absolute: string, settings: AlignSettings): FileRun {
	const source = decodeSource(aligner, readFileSync(absolute));
	try {
		return {
			source     : source                                                      ,
			result     : alignSource(source, aligner, { ...settings, apply: false }) ,
			parsed     : { status: "not-run", tool: "" }                             ,
			parseLines : []                                                          ,
		};
	} catch (error) {
		if (aligner.language !== "python" || !(error instanceof PythonSourceSyntaxError)) throw error;
		return invalidSourceRun(source);
	}
}

/** Inspects a single file using explicit project scope and the shared line-engine result. */
export function inspectLineFile(aligner: LineProfiler, root: string, file: string, settings: AlignSettings): FileResult {
	const absolute = resolve(root, file);
	const label    = relative(root, absolute).replaceAll("\\", "/");
	const { result, parsed } = alignOnly(aligner, absolute, settings);

	return toFileResult(aligner, label, false, result, parsed);
}

export function toTableGroup(table: DetectedTable, state: GroupState): ResultGroup {
	return {
		kind      : "table"                   ,
		startLine : table.startLine           ,
		endLine   : table.endLine             ,
		rows      : table.rows                ,
		axes      : table.axes                ,
		state     : state                     ,
		edits     : table.edits.length        ,
		depth     : indentDepth(table.indent) ,
		...(table.refusal ? { reason: table.refusal } : {}),
		...(table.rowLines === undefined ? {} : { rowLines: table.rowLines }),
		...(table.semanticKind === undefined ? {} : { semanticKind: table.semanticKind }),
		...(table.sourceContext === undefined ? {} : { sourceContext: table.sourceContext }),
	};
}

function toPairGroup(pair: PairGroup): ResultGroup {
	return {
		kind      : "pair"                                         ,
		startLine : pair.startLine                                 ,
		endLine   : pair.endLine                                   ,
		rows      : pair.rows                                      ,
		axes      : pair.signature.split("|")[1]?.split(">") ?? [] ,
		state     : "SUGGEST"                                      ,
		edits     : 0                                              ,
		...(pair.semanticKind === undefined ? {} : { semanticKind: pair.semanticKind }),
		...(pair.sourceContext === undefined ? {} : { sourceContext: pair.sourceContext }),
	};
}

/** Maps an engine result to the shared result: tables PASS/FIXABLE, pairs SUGGEST, refused tables REFUSE. */
export function toFileResult(aligner: LineProfiler, file: string, write: boolean, result: AlignResult, parse: ResultParse): FileResult {
	const groups: ResultGroup[] = [
		...result.details.map(table => toTableGroup(table, table.edits.length > 0 ? "FIXABLE" : "PASS")),
		...result.pairs  .map(pair  => toPairGroup (pair)                                               ),
		...result.refused.map(table => toTableGroup(table, "REFUSE")                                    ),
		...(result.suggestions ?? []),
	].sort((left, right) => left.startLine - right.startLine);
	return {
		file     : file                      ,
		language : aligner.language          ,
		mode     : write ? "write" : "check" ,
		summary  : summarize(groups)         ,
		groups   : groups                    ,
		parse    : parse                     ,
		...(result.unsupported?.length ? { unsupported: result.unsupported } : {}),
		...(result.assignmentCoverage === undefined ? {} : { assignmentCoverage: result.assignmentCoverage }),
	};
}
