/** @file Validate source encoding and classify parser diagnostics before inspection. */
import      { PipelineSafetyError               } from "@/engine/results/recovery.ts"   ;
import type { LanguageAdapter, SyntaxValidation } from "@/engine/contracts/language.ts" ;

/** Reject malformed bytes that would otherwise decode as replacement characters. */
export function decodeUtf8(raw: Buffer, message = "input is not valid UTF-8"): string {
	const text = raw.toString("utf8") ;
	if (!Buffer.from(text, "utf8").equals(raw)) throw new PipelineSafetyError(message);
	return text;
}

/** Apply the adapter's encoding restrictions before parsing or aligning a working copy. */
export function verifyEncoding(initial: Buffer, adapter: LanguageAdapter): void {
	const source = decodeUtf8(initial, adapter.invalidEncoding);
	if (adapter.acceptsSource && !adapter.acceptsSource(source)) throw new PipelineSafetyError(adapter.invalidEncoding);
}

/** Capture exactly the text handed to the parser. Faults never produce an inspectable source. */
export async function checkSyntax(
	root     : string                   ,
	absolute : string                   ,
	tool     : string                   ,
	parse    : LanguageAdapter["parse"] ,
	read     : (file: string) => string ,
): Promise<{ syntax: SyntaxValidation; source?: string }> {
	try {
		const source      = read(absolute);
		const diagnostics = await parse(root, absolute, source);
		if (diagnostics.length) return { syntax: { status: "invalid", tool, diagnostics } };
		return { syntax: { status: "valid", tool, diagnostics }, source };
	} catch (error) {
		return { syntax: { status: "error", tool, diagnostics: [error instanceof Error ? error.message : String(error)] } };
	}
}
