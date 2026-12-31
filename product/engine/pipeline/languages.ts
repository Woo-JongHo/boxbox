import type { Analysis, LanguageAdapter, PublicLanguage } from "@/engine/contracts/language.ts";
import      { writeStage           } from "@/engine/pipeline/07_apply.ts"                  ;
import      { PipelineSafetyError  } from "@/engine/results/recovery.ts"                   ;
import      { writeTypeScriptStage } from "@/engine/changes/writing/typescript-aligner.ts" ;
import      { writePythonStage     } from "@/engine/changes/writing/line-aligner.ts"       ;
import      { typescriptAdapter    } from "@/engine/languages/typescript/adapter.ts"       ;
import      { pythonAdapter        } from "@/engine/languages/python/adapter.ts"           ;
import      { jsonAdapter          } from "@/engine/languages/json/adapter.ts"             ;
import      { yamlAdapter          } from "@/engine/languages/yaml/adapter.ts"             ;
import      { cssAdapter           } from "@/engine/languages/css/adapter.ts"              ;
import      { javaAdapter          } from "@/engine/languages/java/adapter.ts"             ;

interface Adapter extends LanguageAdapter {
	writeStage(root: string, file: string, display: string, before: string, analysis: Analysis): void | Promise<void>;
}

function plannedWriter(adapter: LanguageAdapter, write: (file: string, before: string, output: string) => void): Adapter {
	return {
		...adapter,
		writeStage(_root, file, _display, before, analysis) {
			if (!analysis.format) throw new PipelineSafetyError("Missing full-file plan");
			write(file, before, analysis.format());
		},
	};
}

function documentWriter(adapter: LanguageAdapter): Adapter {
	return plannedWriter(adapter, (file, before, output) => {
		if (!adapter.verify(before, output)) throw new PipelineSafetyError("BoxBox alignment failed: document preservation refusal");
		if (output !== before) writeStage(file, before, output);
	});
}

/** The only place a language gains staging authority. */
export const adapters: Readonly<Record<PublicLanguage, Adapter>> = {
	typescript : { ...typescriptAdapter, writeStage: writeTypeScriptStage } ,
	python     : plannedWriter(pythonAdapter, writePythonStage)             ,
	json       : documentWriter(jsonAdapter)                                ,
	yaml       : documentWriter(yamlAdapter)                                ,
	css        : documentWriter(cssAdapter)                                 ,
	java       : documentWriter(javaAdapter)                                ,
};
