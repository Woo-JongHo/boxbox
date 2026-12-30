import      { resolve  } from "node:path"                      ;
import      { readUtf8 } from "@/engine/pipeline/01_load.ts"   ;
import      { adapters } from "@/engine/pipeline/languages.ts" ;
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

const messageOf = (value: unknown): string => value instanceof Error ? value.message : String(value);

/** Capture exactly the text handed to the parser. Faults never produce an inspectable source. */
export async function parseSource(input: SyntaxValidationInput, dependencies: SyntaxValidationDependencies = {}): Promise<{ syntax: SyntaxValidation; source?: string }> {
	const absolute = resolve(input.root, input.file);
	const { tool, parse } = adapters[input.language];
	try {
		const source      = readUtf8(absolute);
		const diagnostics = await (dependencies.diagnose ?? parse)(input.root, absolute, source);
		if (diagnostics.length) return { syntax: { status: "invalid", tool, diagnostics } };
		return { syntax: { status: "valid", tool, diagnostics }, source };
	} catch (error) {
		return { syntax: { status: "error", tool, diagnostics: [messageOf(error)] } };
	}
}

export async function validateSyntax(input: SyntaxValidationInput, dependencies: SyntaxValidationDependencies = {}): Promise<SyntaxValidation> {
	return (await parseSource(input, dependencies)).syntax;
}
