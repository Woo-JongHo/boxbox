/** @file Establish the Java source forms and parser failures that inspection can classify safely. */

/** Identifies the grammar version behind each Java syntax result. */
export const JAVA_TOOL = "java-parser@3.0.1";

/** Returns tokens and a syntax tree with offsets into the original source. Unsupported line or escape forms throw. */
export function parseJava(source: string) {
	// Java expands Unicode escapes before lexing, including inside comments.
	if (/\\u+[0-9a-fA-F]{4}/u.test(source)) throw new Error("Java Unicode escapes are outside safe parser coverage");
	if (/\r(?!\n)/u.test(source)) throw new Error("Standalone CR line endings are unsupported");

	// Avoid initializing the Java grammar when inspecting other languages.
	const parser: typeof import("java-parser") = require("java-parser");
	return parser.lexAndParse(source);
}

/** Keeps the first parser message within 500 characters and omits the grammar call stack. */
export function diagnostic(error: unknown): string {
	const message = error instanceof Error ? error.message : String(error);
	return message.replace(/^Sad sad panda, /u, "").split("!\n\t->")[0]!.slice(0, 500);
}

/** Reports grammar and lexer errors as invalid syntax. Parser limitations and runtime failures propagate. */
export function javaDiagnostics(source: string): readonly string[] {
	try { parseJava(source); return []; }
	catch (error) {
		if (!(error instanceof Error) || !/^(?:Sad sad panda, )?(?:lexing|parsing) errors detected/u.test(error.message)) throw error;
		return [diagnostic(error)];
	}
}
