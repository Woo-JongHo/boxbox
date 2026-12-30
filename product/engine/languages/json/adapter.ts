import      { documentAdapter   } from "@/engine/inspection/planning/document.ts" ;
import { analyzeStructured, preservesStructured, structuredDiagnostics } from "@/engine/inspection/planning/structured.ts";
import      { structuredOptions } from "@/engine/operations/config.ts"            ;

export const jsonAdapter = documentAdapter({
	tool    : "JSON.parse"                                                                             ,
	parse   : (_root, _file, source) => structuredDiagnostics(source, "json")                          ,
	analyze : (root, file, source) => analyzeStructured(source, "json", file, structuredOptions(root)) ,
	verify  : (before, after) => preservesStructured(before, after, "json")                            ,
});
