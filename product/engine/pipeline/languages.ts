import type { LanguageAdapter         } from "@/engine/contracts/language.ts"             ;
import type { PublicLanguage          } from "@/engine/operations/config.ts"              ;
import      { inspectTypeScriptFile   } from "@/engine/languages/typescript/03_detect.ts" ;
import      { planTypeScriptAlignment } from "@/engine/languages/typescript/06_plan.ts"   ;
import      { inspectPythonFile       } from "@/engine/languages/python/03_detect.ts"     ;
import      { planPythonAlignment     } from "@/engine/languages/python/06_plan.ts"       ;
import      { inspectJsonFile         } from "@/engine/languages/json/03_detect.ts"       ;
import      { planJsonAlignment       } from "@/engine/languages/json/06_plan.ts"         ;
import      { inspectYamlFile         } from "@/engine/languages/yaml/03_detect.ts"       ;
import      { planYamlAlignment       } from "@/engine/languages/yaml/06_plan.ts"         ;
import      { inspectCssFile          } from "@/engine/languages/css/03_detect.ts"        ;
import      { planCssAlignment        } from "@/engine/languages/css/06_plan.ts"          ;

export const adapters: Readonly<Record<PublicLanguage, LanguageAdapter>> = {
	typescript : { inspect: inspectTypeScriptFile, plan: planTypeScriptAlignment } ,
	python     : { inspect: inspectPythonFile, plan: planPythonAlignment }         ,
	json       : { inspect: inspectJsonFile, plan: planJsonAlignment }             ,
	yaml       : { inspect: inspectYamlFile, plan: planYamlAlignment }             ,
	css        : { inspect: inspectCssFile, plan: planCssAlignment }               ,
};
