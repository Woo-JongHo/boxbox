import { documentAdapter } from "@/engine/languages/shared/document.ts";
import { analyzeCss, cssDiagnostics, preservesCss } from "@/engine/languages/css/04_plan.ts";

export const cssAdapter = documentAdapter({
	tool    : "postcss@8.5.34"                                  ,
	parse   : (_root, _file, source) => cssDiagnostics(source)  ,
	analyze : (_root, file, source) => analyzeCss(source, file) ,
	verify  : preservesCss                                      ,
});
