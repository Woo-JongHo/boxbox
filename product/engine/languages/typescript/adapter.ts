import type { LanguageAdapter         } from "@/engine/contracts/language.ts"                                 ;
import      { preservesTokens         } from "@/engine/languages/typescript/06_verify/token-preservation.ts"  ;
import      { compareTypeScriptLayout } from "@/engine/languages/typescript/06_verify/layout-preservation.ts" ;
import type { TablePlan               } from "@/engine/contracts/language.ts"                                 ;
import      {
              collectFileGroups      ,
              resultGroup            ,
              structuralFindings     ,
              fileResult
                                       } from "@/engine/languages/typescript/04_plan/align.ts"            ;
import      { loadSourceFile, syntacticDiagnostics, withTypeScriptInspection } from "@/engine/languages/typescript/02_parse/load-source-file.ts" ;
import type { Analysis                } from "@/engine/contracts/language.ts"                                 ;

/** Keep the native parser snapshot private to this read. */
async function detectTypeScript(root: string, file: string, text?: string): Promise<Analysis> {
	const { source, relative } = await loadSourceFile(root, file);
	if (text !== undefined && source.text !== text && !(text.startsWith("\uFEFF") && source.text === text.slice(1))) {
		throw new Error("TypeScript source differs from the working copy");
	}
	const grid = collectFileGroups(source, 3);
	return {
		result : fileResult(relative, grid, "check", { status: "not-run", tool: "typescript" }) ,
		plan   : () => planGroups(grid)                                                         ,
		verify : (before, after) => preservesTokens(before, after, source)                      ,
	};
}

export async function planTypeScriptAlignment(root: string, file: string): Promise<readonly TablePlan[]> {
	return (await detectTypeScript(root, file)).plan();
}

function planGroups({ result, inlineGuards, refusals }: ReturnType<typeof collectFileGroups>): readonly TablePlan[] {
	return [
		...result.groups.map(group => ({
			group    : resultGroup(group, refusals.get(group)) ,
			edits    : group.edits                             ,
			vertical : group.vertical > 0                      ,
		})),
		...structuralFindings(result, inlineGuards).map(group => ({ group, edits: [], vertical: false })),
	].sort((left, right) => left.group.startLine - right.group.startLine);
}

export const typescriptAdapter = {
	tool            : "typescript"                                                                ,
	detect          : detectTypeScript                                                            ,
	parse           : (root, file, source) => syntacticDiagnostics(root, file, source, "message") ,
	verify          : preservesTokens                                                             ,
	withInspection  : withTypeScriptInspection                                                    ,
	lineSeparator   : /\r\n|[\r\n\u2028\u2029]/u                                                  ,
	invalidEncoding : "Unsupported TypeScript source encoding: expected UTF-8 without BOM"        ,
	acceptsSource   : source => !source.startsWith("\uFEFF")                                      ,
	async verifyStructure(root, file, before, after) {
		const layout = await compareTypeScriptLayout(root, file, before, after);
		if (layout.status !== "preserved") return `layout preservation failed: ${layout.reason}`;
	},
} satisfies LanguageAdapter;
