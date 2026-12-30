import type { ApprovalSelection                  } from "@/engine/contracts/alignment.ts"     ;
import type { FormatterConfig, PublicLanguage    } from "@/engine/contracts/language.ts"      ;
import type { Comparison                         } from "@/engine/results/comparison.ts"      ;
import type { ApprovalRegistry, DocumentResolver } from "@/engine/rules/registry/registry.ts" ;

export interface FormatPipelineOptions {
	/** Auto only. A group must intersect a new row of the current direct edit. */
	readonly editedLines? : ReadonlySet<number>;
	readonly countEditedLines? : (count: number) => void;
	/** In-memory hook feedback only. Never include these excerpts in receipts. */
	readonly collectComparisons? : (items: readonly Comparison[]) => void ;
	readonly root                : string                                 ;
	readonly file                : string                                 ;
	readonly language            : PublicLanguage                         ;
	readonly formatter?          : FormatterConfig                        ;
	/** Restricts edits to horizontal whitespace between tokens and prohibits external formatters. */
	readonly alignmentOnly?  : boolean          ;
	readonly registry        : ApprovalRegistry ;
	/** Constrain a one-time host reply to the exact proposed rule and input/output bytes. */
	readonly approvalSelection?: ApprovalSelection;
	readonly resolveDocument : DocumentResolver ;
	/** Runs the same working-copy verification but restores the working copy before replacing the original. */
	readonly dryRun?         : boolean           ;
	/** Fingerprint built by rereading the config and approval files. If it differs between start and just before commit, nothing is written. */
	readonly provenance?       : () => string       ;
	readonly beforeCommit?     : () => void         ;
}

export type AlignmentOptions = Pick<FormatPipelineOptions,
	"root" | "language" | "registry" | "resolveDocument" | "editedLines" | "approvalSelection"
>;
