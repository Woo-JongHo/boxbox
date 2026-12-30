import      { documentAdapter   } from "@/engine/inspection/planning/document.ts" ;
import { analyzeStructured, preservesStructured, structuredDiagnostics } from "@/engine/inspection/planning/structured.ts";
import      { structuredOptions } from "@/engine/operations/config.ts"            ;

export const yamlAdapter = documentAdapter({
	tool    : "yaml@2.9.1"                                                                             ,
	parse   : (_root, _file, source) => structuredDiagnostics(source, "yaml")                          ,
	analyze : (root, file, source) => analyzeStructured(source, "yaml", file, structuredOptions(root)) ,
	verify  : (before, after) => preservesStructured(before, after, "yaml")                            ,
});
