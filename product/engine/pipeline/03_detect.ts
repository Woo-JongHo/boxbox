import      { adapters                 } from "@/engine/pipeline/languages.ts"    ;
import      { parseSource              } from "@/engine/pipeline/02_parse.ts"     ;
import type { SyntaxValidation         } from "@/engine/contracts/language.ts"    ;
import      { resolve                  } from "node:path"                         ;
import      { readUtf8                 } from "@/engine/pipeline/01_load.ts"      ;
import      { PipelineSafetyError      } from "@/engine/results/recovery.ts"      ;
import type { PublicLanguage, Analysis } from "@/engine/contracts/language.ts"    ;
import type { FileResult               } from "@/engine/contracts/file-result.ts" ;
import      { diagnosticLine           } from "@/engine/results/recovery.ts"      ;

interface InspectionTarget {
	readonly file: string;
	readonly language: PublicLanguage;
}

function syntaxRefusal(parsed: InspectionTarget, syntax: SyntaxValidation): FileResult {
	const kind   = syntax.status === "error" ? "syntax-validation-error" : "syntax";
	const reason = syntax.diagnostics.join("; ");
	const line   = syntax.status === "invalid" ? diagnosticLine(reason) : 1;
	const groups = [{ kind, reason, startLine: line, endLine: line, rows: 0, axes: [], state: "REFUSE" as const, edits: 0 }];
	return { file: parsed.file, language: parsed.language, mode: "check", summary: { groups: 1, misaligned: 0, edits: 0, refused: 1, suggested: 0 }, groups, parse: { status: "skipped", tool: syntax.tool } };
}

/** One parser scope per input version. Neither Check nor Format reopens the file to plan. */
export async function analyzeFile(parsed: InspectionTarget, root: string, expected?: string): Promise<{
	readonly syntax    : SyntaxValidation ;
	readonly result    : FileResult       ;
	readonly analysis? : Analysis         ;
}> {
	const adapter = adapters[parsed.language];
	const inspect = async () => {
		const { syntax, source } = await parseSource({ root, language: parsed.language, file: parsed.file });
		if (source === undefined) return { syntax, result: syntaxRefusal(parsed, syntax) };
		if (expected !== undefined && source !== expected) throw new PipelineSafetyError("working copy changed before inspection");
		const analysis = await adapter.detect(root, parsed.file, source);
		if (readUtf8(resolve(root, parsed.file)) !== source) throw new PipelineSafetyError("source changed during inspection");
		return { syntax, result: analysis.result, analysis };
	};
	return adapter.withInspection ? adapter.withInspection(inspect) : inspect();
}

export async function inspectFile(parsed: InspectionTarget, root: string) {
	const { syntax, result } = await analyzeFile(parsed, root);
	return { syntax, result };
}
