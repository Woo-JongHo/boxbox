import      { readFileSync      } from "node:fs"                                    ;
import      { resolve           } from "node:path"                                  ;
import      { analyzeStructured } from "@/engine/inspection/planning/structured.ts" ;
import      { structuredOptions } from "@/engine/operations/config.ts"              ;
import type { FileResult        } from "@/engine/contracts/file-result.ts"          ;

export function inspectYamlFile(root: string, file: string): FileResult {
	const source = readFileSync(resolve(root, file), "utf8");
	return analyzeStructured(source, "yaml", file, structuredOptions(root)).result;
}
