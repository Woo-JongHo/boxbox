/** @file Connect Java inspection to the shared document pipeline. */

import      { documentAdapter            } from "@/engine/inspection/planning/document.ts"          ;
import      { JAVA_TOOL, javaDiagnostics } from "@/engine/languages/java/02_parse/source.ts"        ;
import      { analyzeJava                } from "@/engine/languages/java/04_plan/alignment.ts"      ;
import      { preservesJava              } from "@/engine/languages/java/06_verify/preservation.ts" ;

export { analyzeJava };

/** Provides syntax diagnostics, proposed edits and preservation checks for a single Java source file. */
export const javaAdapter = documentAdapter({
	tool    : JAVA_TOOL                                          ,
	parse   : (_root, _file, source) => javaDiagnostics(source)  ,
	analyze : (_root, file, source) => analyzeJava(source, file) ,
	verify  : preservesJava                                      ,
});
