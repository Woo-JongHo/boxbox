/** @file Adapt whole-document analysis to the common read-only language contract. */
import type { FileResult      } from "@/engine/contracts/file-result.ts" ;
import type { LanguageAdapter } from "@/engine/contracts/language.ts"    ;
import      { linePlans       } from "@/engine/languages/shared/plan.ts" ;

/** Adapters own syntax, preservation and their original analysis result. */
interface DocumentSpec extends Pick<LanguageAdapter, "tool" | "parse" | "verify"> {
	analyze(root: string, file: string, source: string): { readonly result: FileResult; readonly output: string };
}

/** One layout supplies the report, selectable groups and full-file candidate. */
export function documentAdapter({ tool, parse, verify, analyze }: DocumentSpec): LanguageAdapter {
	return {
		tool, parse, verify,
		detect(root, file, source) {
			const layout = analyze(root, file, source);
			return {
				result : layout.result                   ,
				plan   : () => linePlans(source, layout) ,
				format : () => layout.output             ,
			};
		},
	};
}
