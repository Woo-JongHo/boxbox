import      { adapters                          } from "@/engine/pipeline/languages.ts"        ;
import      { verifyEncoding                    } from "@/engine/verification/source.ts"       ;
import      { verifySourceHash                  } from "@/engine/verification/freshness.ts"    ;
import      { verifyAlignment                   } from "@/engine/verification/preservation.ts" ;
import type { ApprovalSelection                 } from "@/engine/contracts/alignment.ts"       ;
import type { PreservationCheck, PublicLanguage } from "@/engine/contracts/language.ts"        ;

export { verifyCandidate, verifyProvenance } from "@/engine/verification/freshness.ts" ;
export { verifyFixedPoint } from "@/engine/verification/fixed-point.ts" ;

/** Use the originating parser's check when it retained state from the first pass. */
export function assertAlignmentOnly(before: Buffer, after: Buffer, language: PublicLanguage, verify: PreservationCheck = adapters[language].verify): void {
	verifyAlignment(before, after, verify);
}

export function verifySource(initial: Buffer, language: PublicLanguage, selection?: ApprovalSelection): void {
	verifySourceHash(initial, selection);
	verifyEncoding(initial, adapters[language]);
}

/** Check each pass against its immediate input, including proposal-only passes. */
export async function preservationFailure(language: PublicLanguage, root: string, file: string, before: string, after: string): Promise<string | undefined> {
	return adapters[language].verifyStructure?.(root, file, before, after);
}
