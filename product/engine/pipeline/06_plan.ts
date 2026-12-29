import      { adapters            } from "@/engine/pipeline/languages.ts" ;
import type { PublicLanguage      } from "@/engine/operations/config.ts"  ;
import type { TablePlan           } from "@/engine/contracts/language.ts" ;
import      { PipelineSafetyError } from "@/engine/results/recovery.ts"   ;

interface PlanTarget {
	readonly root: string;
	readonly language: PublicLanguage;
}

export async function plansFor(target: PlanTarget, working: string, source: string): Promise<readonly TablePlan[]> {
	return adapters[target.language].plan(target.root, working, source);
}

export function applyPlans(source: string, plans: readonly TablePlan[]): string {
	const edits = plans.flatMap(plan => plan.edits).sort((left, right) => left.start - right.start);

	let cursor             = 0  ;
	const chunks: string[] = [] ;

	for (const edit of edits) {
		if (cursor > edit.start) throw new PipelineSafetyError("selected alignment edits overlap");

		chunks.push(source.slice(cursor, edit.start), edit.text);
		cursor = edit.end;
	}
	chunks.push(source.slice(cursor));
	return chunks.join("");
}
