import      {
              collectFileGroups  ,
              resultGroup        ,
              structuralFindings
                                   } from "@/engine/languages/typescript/core/12_align.ts"            ;
import      { loadSourceFile       } from "@/engine/languages/typescript/core/15_load-source-file.ts" ;
import type { TablePlan            } from "@/engine/contracts/language.ts"                            ;

export async function planTypeScriptAlignment(root: string, file: string): Promise<readonly TablePlan[]> {
	const { source                         } = await loadSourceFile(root, file) ;
	const { result, inlineGuards, refusals } = collectFileGroups(source, 3)     ;
	return [
		...result.groups.map(group => ({
			group    : resultGroup(group, refusals.get(group)) ,
			edits    : group.edits                             ,
			vertical : group.vertical > 0                      ,
		})),
		...structuralFindings(result, inlineGuards).map(group => ({ group, edits: [], vertical: false })),
	].sort((left, right) => left.group.startLine - right.group.startLine);
}
