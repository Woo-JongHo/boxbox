import      { analyzeFile    } from "@/engine/pipeline/03_detect.ts" ;
import type { PublicLanguage } from "@/engine/contracts/language.ts" ;
import type { TablePlan      } from "@/engine/contracts/language.ts" ;
import      { PipelineSafetyError, PipelineError, operationRecovery } from "@/engine/results/recovery.ts"   ;

interface PlanTarget {
	readonly root: string;
	readonly language: PublicLanguage;
}

/** One read scope per version. No parser snapshot survives a stage write. */
export async function inspectPlans(options: PlanTarget, working: string, display: string, text: string) {
	const { syntax, analysis } = await analyzeFile({ file: working, language: options.language }, options.root, text);
	if (!analysis) throw new PipelineError(`input does not parse (${syntax.tool}): ${syntax.diagnostics.join(", ")}`, operationRecovery(display, syntax.status === "invalid" ? "syntax" : "tool", syntax.diagnostics.join("; ")));
	return { plans: analysis.plan(), verifier: analysis.verify };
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
