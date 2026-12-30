import      { adapters          } from "@/engine/pipeline/languages.ts"  ;
import      { decodeUtf8        } from "@/engine/pipeline/01_load.ts"    ;
import      { createHash        } from "node:crypto"                     ;
import      { readFileSync      } from "node:fs"                         ;
import type { ApprovalSelection } from "@/engine/contracts/alignment.ts" ;
import      {
              PipelineError         ,
              PipelineSafetyError   ,
              operationRecovery
                                      } from "@/engine/results/recovery.ts"                                 ;
import type { PublicLanguage    } from "@/engine/contracts/language.ts"  ;
import type { PreservationCheck } from "@/engine/contracts/language.ts"  ;

/** Align changes only spaces and tabs between existing tokens, never the file's physical layout. */
export function assertAlignmentOnly(before: Buffer, after: Buffer, language: PublicLanguage, verify: PreservationCheck = adapters[language].verify): void {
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
	if (!verify(original, candidate)) refuse();
}

export function verifySource(initial: Buffer, language: PublicLanguage, selection?: ApprovalSelection): void {
	if (selection && `sha256:${createHash("sha256").update(initial).digest("hex")}` !== selection.sourceHash) throw new PipelineSafetyError("Approval source changed before alignment");
	const adapter = adapters[language];
	const source  = decodeUtf8(initial, adapter.invalidEncoding);
	if (adapter.acceptsSource && !adapter.acceptsSource(source)) throw new PipelineSafetyError(adapter.invalidEncoding);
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
	return adapters[language].verifyStructure?.(root, file, before, after);
}
