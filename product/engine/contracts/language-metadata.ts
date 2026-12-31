import { PUBLIC_LANGUAGES, type PublicLanguage } from "@/engine/contracts/language.ts";

interface LanguageMetadata {
	readonly extensions: readonly string[];
}

/** Discovery extensions; individual tools retain their explicit coverage subsets. */
export const LANGUAGE_METADATA: Readonly<Record<PublicLanguage, LanguageMetadata>> = {
	typescript : { extensions: [".ts", ".tsx", ".mts", ".cts"] } ,
	python     : { extensions: [".py"]                         } ,
	json       : { extensions: [".json"]                       } ,
	yaml       : { extensions: [".yaml", ".yml"]               } ,
	css        : { extensions: [".css"]                        } ,
	java       : { extensions: [".java"]                       } ,
};

/** Reject ambiguous discovery ownership, including duplicate declarations by one language. */
export function buildLanguageExtensions(metadata: Readonly<Record<PublicLanguage, LanguageMetadata>>): ReadonlyMap<string, PublicLanguage> {
	const extensions = new Map<string, PublicLanguage>();
	for (const language of PUBLIC_LANGUAGES) {
		for (const extension of metadata[language].extensions) {
			if (extensions.has(extension)) throw new Error(`duplicate language extension: ${extension}`);
			extensions.set(extension, language);
		}
	}
	return extensions;
}

const LANGUAGE_EXTENSIONS = buildLanguageExtensions(LANGUAGE_METADATA);

export function languageForExtension(extension: string): PublicLanguage | undefined {
	return LANGUAGE_EXTENSIONS.get(extension.toLowerCase());
}

export function isPublicLanguage(value: string): value is PublicLanguage {
	return PUBLIC_LANGUAGES.some(language => language === value);
}
