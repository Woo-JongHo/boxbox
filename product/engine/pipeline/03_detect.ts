import      { adapters                 } from "@/engine/pipeline/languages.ts"                            ;
import      { validateSyntax           } from "@/engine/pipeline/02_parse.ts"                             ;
import type { SyntaxValidation         } from "@/engine/pipeline/02_parse.ts"                             ;
import type { PublicLanguage           } from "@/engine/operations/config.ts"                             ;
import type { FileResult               } from "@/engine/contracts/file-result.ts"                         ;
import      { diagnosticLine           } from "@/engine/results/recovery.ts"                              ;
import      { withTypeScriptInspection } from "@/engine/languages/typescript/core/15_load-source-file.ts" ;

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

/** Validate and inspect one target. TypeScript can reuse the AST from syntax validation. */
export function inspectFile(parsed: InspectionTarget, root: string): Promise<{ readonly syntax: SyntaxValidation; readonly result: FileResult }> {
	const inspect = async () => {
		const syntax = await validateSyntax({ root, file: parsed.file, language: parsed.language });
		const result = syntax.status === "valid" ? await adapters[parsed.language].inspect(root, parsed.file) : syntaxRefusal(parsed, syntax);
		return { syntax, result };
	};

	return parsed.language === "typescript" ? withTypeScriptInspection(inspect) : inspect();
}
