/** @file Translate line-based adapter results into offset-addressed edit plans. */
import type { FileResult      } from "@/engine/contracts/file-result.ts" ;
import type { Edit, TablePlan } from "@/engine/contracts/language.ts"    ;

/** Record UTF-16 offsets in the original text, including one LF between lines. */
function lineOffsets(lines: readonly string[]): number[] {
	let start = 0;
	return lines.map(line => {
		const offset = start;
		start += line.length + 1;
		return offset;
	});
}

/** Address one line without consuming its following LF. */
export function lineEditor(lines: readonly string[]) {
	const offsets = lineOffsets(lines);
	return (index: number, text: string): Edit => ({
		start : offsets[index]!                        ,
		end   : offsets[index]! + lines[index]!.length ,
		text                                           ,
	});
}

/** Document adapters emit whole lines with unchanged line counts. */
export function linePlans(source: string, { result, output }: { result: FileResult; output: string }): readonly TablePlan[] {
	const lines     = source.split("\n"                                                                                     ) ;
	const editAt    = lineEditor  (lines                                                                                    ) ;
	const candidate = output.split("\n"                                                                                     ) ;
	const edits     = lines.map   ((line, index) => line === candidate[index] ? undefined : editAt(index, candidate[index]!)) ;

	return result.groups.map(group => ({
		group                                                                                                                          ,
		edits    : group.state === "FIXABLE" ? edits.slice(group.startLine - 1, group.endLine).filter(edit => edit !== undefined) : [] ,
		vertical : false                                                                                                               ,
	}));
}
