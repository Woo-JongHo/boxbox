import      { validateSyntax           } from "@/engine/inspection/syntax.ts"                                        ;
import type { SyntaxValidation         } from "@/engine/inspection/syntax.ts"                                        ;
import type { PublicLanguage           } from "@/engine/operations/config.ts"                                        ;
import type { FileResult               } from "@/engine/results/file-result.ts"                                      ;
import      { diagnosticLine           } from "@/engine/results/recovery.ts"                                         ;
import      { inspectCssFile           } from "@/engine/inspection/languages/css/inspect.ts"                         ;
import      { inspectPythonFile        } from "@/engine/inspection/languages/python/inspect.ts"                      ;
import      { inspectStructuredFile    } from "@/engine/inspection/languages/structured/inspect.ts"                  ;
import      { withTypeScriptInspection } from "@/engine/inspection/languages/typescript/core/15_load-source-file.ts" ;
import      { inspectTypeScriptFile    } from "@/engine/inspection/languages/typescript/inspect.ts"                  ;

interface InspectionTarget {
	readonly file: string;
	readonly language: PublicLanguage;
}

function syntaxRefusal(parsed: InspectionTarget, syntax: SyntaxValidation): FileResult {
	const kind   = syntax.status === "error" ? "syntax-validation-error" : "syntax"                                          ;
	const reason = syntax.diagnostics.join("; ")                                                                             ;
	const line   = syntax.status === "invalid" ? diagnosticLine(reason) : 1                                                  ;
	const groups = [{ kind, reason, startLine: line, endLine: line, rows: 0, axes: [], state: "REFUSE" as const, edits: 0 }] ;
	return { file: parsed.file, language: parsed.language, mode: "check", summary: { groups: 1, misaligned: 0, edits: 0, refused: 1, suggested: 0 }, groups, parse: { status: "skipped", tool: syntax.tool } };
}

/** Validate and inspect one target. TypeScript can reuse the AST from syntax validation. */
export function inspectFile(parsed: InspectionTarget, root: string): Promise<{ readonly syntax: SyntaxValidation; readonly result: FileResult }> {
	const inspect = async () => {
		const syntax = await validateSyntax({ root, file: parsed.file, language: parsed.language })                     ;
		const result = syntax.status === "valid" ? await inspectValidFile(parsed, root) : syntaxRefusal(parsed, syntax) ;
		return { syntax, result };
	};

	return parsed.language === "typescript" ? withTypeScriptInspection(inspect) : inspect();
}

function inspectValidFile(parsed: InspectionTarget, root: string): FileResult | Promise<FileResult> {
	switch (parsed.language) {
		case "typescript":
			return inspectTypeScriptFile(root, parsed.file);
		case "python":
			return inspectPythonFile(root, parsed.file);
		case "json":
		case "yaml":
			return inspectStructuredFile(root, parsed.file, parsed.language);
		case "css":
			return inspectCssFile(root, parsed.file);
	}
}
