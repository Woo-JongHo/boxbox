import type { FileResult, ResultGroup } from "@/engine/contracts/file-result.ts";

export const PUBLIC_LANGUAGES = ["typescript", "python", "json", "yaml", "css", "java"] as const;

export type PublicLanguage = typeof PUBLIC_LANGUAGES[number];

export type SyntaxValidationStatus = "valid" | "invalid" | "error";

export interface SyntaxValidation {
	readonly status      : SyntaxValidationStatus ;
	readonly tool        : string                 ;
	readonly diagnostics : readonly string[]      ;
}

export interface FormatterConfig {
	readonly command   : string            ;
	readonly args      : readonly string[] ;
	readonly timeoutMs : number            ;
}

export interface Edit {
	readonly start : number ;
	readonly end   : number ;
	readonly text  : string ;
}

export interface TablePlan {
	readonly group    : ResultGroup     ;
	readonly edits    : readonly Edit[] ;
	readonly vertical : boolean         ;
}

export type PreservationCheck = (before: string, after: string) => boolean;

/** One immutable input. Findings include suggestions that must never become selectable edits. */
export interface Analysis {
	readonly result: FileResult;
	plan(): readonly TablePlan[];
	/** Materialize a full-file candidate after approval. Native multi-pass writers own their own loop. */
	format?(): string;
	/** A parser-backed check may capture native state privately. */
	readonly verify?: PreservationCheck;
}

export interface LanguageAdapter {
	readonly tool             : string ;
	readonly invalidEncoding? : string ;
	readonly lineSeparator?   : RegExp ;
	acceptsSource?(source: string): boolean;
	withInspection?<T>(operation: () => Promise<T>): Promise<T>;
	parse(root: string, file: string, source: string): readonly string[] | Promise<readonly string[]>;
	detect(root: string, file: string, source: string): Analysis | Promise<Analysis>;
	readonly verify: PreservationCheck;
	verifyStructure?(root: string, file: string, before: string, after: string): Promise<string | undefined>;
}
