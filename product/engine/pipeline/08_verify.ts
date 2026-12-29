import      { createHash              } from "node:crypto"                                                  ;
import      { readFileSync            } from "node:fs"                                                      ;
import type { ApprovalSelection       } from "@/engine/pipeline/07_approve.ts"                              ;
import      { comparePythonStructure  } from "@/engine/changes/preservation/parse-check.ts"                 ;
import      { compareTypeScriptLayout } from "@/engine/languages/typescript/core/17_layout-preservation.ts" ;
import      { preservesTokens         } from "@/engine/languages/typescript/core/16_token-preservation.ts"  ;
import      { PYTHON_SYNTAX           } from "@/engine/languages/python/core/03_profile.ts"                 ;
import      {
              PipelineError         ,
              PipelineSafetyError   ,
              operationRecovery
                                      } from "@/engine/results/recovery.ts"                                 ;
import      { changedLines            } from "@/engine/changes/preservation/preservation.ts"                ;
import type { PublicLanguage          } from "@/engine/operations/config.ts"                                ;
import      { preservesStructured     } from "@/engine/inspection/planning/structured.ts"                   ;
import      { preservesCss            } from "@/engine/languages/css/04_layout.ts"                          ;
import type { SourceFile              } from "typescript/unstable/ast"                                      ;

/** Align changes only spaces and tabs between existing tokens, never the file's physical layout. */
export function assertAlignmentOnly(before: Buffer, after: Buffer, language: PublicLanguage, parsed?: SourceFile): void {
	const original  = before.toString("utf8");
	const candidate = after.toString("utf8");
	const refuse    = (): never => { throw new PipelineSafetyError("alignment-only refusal: candidate changes more than horizontal whitespace between tokens"); };

	// Decoding invalid UTF-8 must not hide a byte change behind replacement characters.
	if (!Buffer.from(original).equals(before) || !Buffer.from(candidate).equals(after)) refuse();
	const left  = original.split (/(\r\n|[\r\n\u2028\u2029])/u) ;
	const right = candidate.split(/(\r\n|[\r\n\u2028\u2029])/u) ;

	if (left.length !== right.length) refuse();
	for (let index = 0; index < left.length; index += 1) {
		const source = left[index]!  ;
		const output = right[index]! ;
		if (index % 2 === 1) {
			if (source !== output) refuse();
			continue;
		}
		if (source.replace(/[ \t]/gu, "") !== output.replace(/[ \t]/gu, "")) refuse();
		if (source.match(/^\uFEFF?[ \t]*/u)![0] !== output.match(/^\uFEFF?[ \t]*/u)![0]) refuse();
		if (source.match(/[ \t]*$/u)![0] !== output.match(/[ \t]*$/u)![0]) refuse();
	}
	// The layout check cannot distinguish code gaps from spaces inside strings, regexes or comments.
	const preservedBy = {
		typescript : () => preservesTokens(original, candidate, parsed)                  ,
		python     : () => changedLines(original, candidate, PYTHON_SYNTAX).length === 0 ,
		json       : () => preservesStructured(original, candidate, "json")              ,
		yaml       : () => preservesStructured(original, candidate, "yaml")              ,
		css        : () => preservesCss(original, candidate)                             ,
	}[language];
	const preserved = preservedBy();

	if (!preserved) refuse();
}

export function verifySource(initial: Buffer, language: PublicLanguage, selection?: ApprovalSelection): void {
	if (selection && `sha256:${createHash("sha256").update(initial).digest("hex")}` !== selection.sourceHash) throw new PipelineSafetyError("Approval source changed before alignment");
	if (language === "python") {
		const source = initial.toString("utf8");
		if (!Buffer.from(source, "utf8").equals(initial) || source.startsWith("\uFEFF") || /\r(?!\n)/u.test(source)) {
			throw new PipelineSafetyError("Unsupported Python source encoding or line endings");
		}
	}
}

export function verifyCandidate(firstOutput: Buffer, selection?: ApprovalSelection): void {
	if (selection && `sha256:${createHash("sha256").update(firstOutput).digest("hex")}` !== selection.candidateHash) throw new PipelineSafetyError("Alignment differs from the approved preview");
}

export function verifyFixedPoint(working: string, firstOutput: Buffer, display: string): void {
	if (!readFileSync(working).equals(firstOutput)) throw new PipelineError("format pipeline did not reach a byte fixed point", operationRecovery(display, "safety", "The verified pipeline output is not stable"));
}

export function verifyProvenance(options: { readonly provenance?: () => string }, initialProvenance: string | undefined): void {
	if (options.provenance && options.provenance() !== initialProvenance) throw new PipelineSafetyError("configuration or approval provenance changed before commit");
}

/** Check each pass against its immediate input, including proposal-only passes. */
export async function preservationFailure(language: PublicLanguage, root: string, file: string, before: string, after: string): Promise<string | undefined> {
	if (language === "typescript") {
		const layout = await compareTypeScriptLayout(root, file, before, after);
		if (layout.status !== "preserved") return `layout preservation failed: ${layout.reason}`;
	}
	if (language === "python") {
		const structure = comparePythonStructure(before, after);
		if (structure.status !== "ok") return `Python AST preservation failed: ${structure.delta.join(", ")}`;
	}
	return undefined;
}
