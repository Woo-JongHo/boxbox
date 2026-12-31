import      { resolve     } from "node:path"                       ;
import      { readUtf8    } from "@/engine/pipeline/01_load.ts"    ;
import      { adapters    } from "@/engine/pipeline/languages.ts"  ;
import      { checkSyntax } from "@/engine/verification/source.ts" ;
import type { PublicLanguage, SyntaxValidation } from "@/engine/contracts/language.ts";
export type { SyntaxValidation, SyntaxValidationStatus } from "@/engine/contracts/language.ts";

export interface SyntaxValidationInput {
	readonly root     : string         ;
	readonly file     : string         ;
	readonly language : PublicLanguage ;
}

export interface SyntaxValidationDependencies {
	readonly diagnose?: (root: string, file: string, source: string) => Promise<readonly string[]>;
}

/** Resolve the project path and select the parser for this language. */
export async function parseSource(input: SyntaxValidationInput, dependencies: SyntaxValidationDependencies = {}): Promise<{ syntax: SyntaxValidation; source?: string }> {
	const absolute = resolve(input.root, input.file);
	const { tool, parse } = adapters[input.language];
	return checkSyntax(input.root, absolute, tool, dependencies.diagnose ?? parse, readUtf8);
}

export async function validateSyntax(input: SyntaxValidationInput, dependencies: SyntaxValidationDependencies = {}): Promise<SyntaxValidation> {
	return (await parseSource(input, dependencies)).syntax;
}
