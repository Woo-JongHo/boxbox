import type { Comparison            } from "@/engine/results/comparison.ts"        ;
import type { SkippedAlignmentGroup } from "@/engine/contracts/alignment.ts"       ;
import type { PipelineProcessResult } from "@/engine/changes/writing/formatter.ts" ;
import type { FileResult            } from "@/engine/contracts/file-result.ts"     ;
import type { SyntaxValidation      } from "@/engine/contracts/language.ts"        ;

export interface FormatPipelineResult {
	readonly comparison?       : Comparison                       ;
	readonly file              : string                           ;
	readonly formatterChanged  : boolean                          ;
	readonly boxboxChanged     : boolean                          ;
	readonly canonicalChanged  : boolean                          ;
	readonly fixedPoint        : true                             ;
	readonly written           : boolean                          ;
	readonly formatter         : PipelineProcessResult | null     ;
	readonly formatterExecuted : boolean                          ;
	readonly formatMode        : "standalone" | "formatter"       ;
	readonly approvals         : readonly string[]                ;
	readonly skippedGroups?    : readonly SkippedAlignmentGroup[] ;
	/** Exact changed physical lines, present only for alignment-only previews. Line numbers are 1-based. */
	readonly alignmentEdits?   : readonly { readonly line: number; readonly before: string; readonly after: string }[];
	readonly safety           : {
		readonly atomic           : true        ;
		readonly approvalChecked  : true        ;
		readonly parserChecked    : true        ;
		readonly executableStable : true | null ;
	};
}

/** Only the transaction owner calls this after both cycles and the provenance checks. */
export function formatReport(result: Omit<FormatPipelineResult, "safety" | "fixedPoint" | "formatterExecuted" | "formatMode">): FormatPipelineResult {
	const { file, written, canonicalChanged, comparison, alignmentEdits, skippedGroups } = result;
	return {
		...(comparison ? { comparison } : {}),
		file                                       ,
		formatterChanged : result.formatterChanged ,
		boxboxChanged    : result.boxboxChanged    ,
		canonicalChanged                           ,
		fixedPoint       : true                    ,
		written                                    ,
		formatter         : result.formatter                              ,
		formatterExecuted : result.formatter !== null                     ,
		formatMode        : result.formatter ? "formatter" : "standalone" ,
		approvals         : result.approvals                              ,
		...(alignmentEdits === undefined ? {} : { alignmentEdits }),
		...(skippedGroups === undefined ? {} : { skippedGroups }),
		safety            : { atomic: true, approvalChecked: true, parserChecked: true, executableStable: result.formatter ? true : null },
	};
}

/** Invalid syntax has no inspection coverage. Preserve the public no-results shape. */
export function sourceReport(parsed: Pick<FileResult, "file" | "language">, syntax: SyntaxValidation, inspected: FileResult) {
	const result: FileResult = syntax.status === "valid"
		? inspected
		: { file: parsed.file, language: parsed.language, mode: "check" as const, summary: { groups: 0, misaligned: 0, edits: 0, refused: 0, suggested: 0 }, groups: [], parse: { status: "not-run" as const, tool: "" } };
	const coverage = syntax.status !== "valid" ? "not-inspected"
		: result.unsupported?.length ? "limited"
		: result.groups.length ? "groups-detected" : "no-groups-detected";
	return { result, coverage };
}
