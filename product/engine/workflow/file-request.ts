import type { SkippedAlignmentGroup } from "@/engine/changes/writing/selective-align.ts" ;
import type { PublicLanguage        } from "@/engine/operations/config.ts"               ;
import type { RecoveryReport        } from "@/engine/results/recovery.ts"                ;

export interface FileWorkflowRequest {
	readonly file       : string            ;
	readonly language   : PublicLanguage    ;
	readonly dryRun     : boolean           ;
	readonly authoring  : boolean           ;
	readonly brief      : boolean           ;
	readonly sourceOnly : boolean           ;
	readonly expectAxes : readonly string[] ;
}

export class CommandError extends Error {
	constructor(readonly code: string, message: string, readonly skippedGroups?: readonly SkippedAlignmentGroup[], readonly recovery?: RecoveryReport) { super(message); }
}

export const messageOf = (value: unknown): string => value instanceof Error ? value.message : String(value);
