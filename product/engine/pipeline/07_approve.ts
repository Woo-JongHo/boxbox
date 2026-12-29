import      { lookupKeyOf                        } from "@/engine/inspection/grouping/signature.ts" ;
import type { FileResult, ResultGroup            } from "@/engine/contracts/file-result.ts"         ;
import      {
              approvalRecovery                 ,
              boundedRecovery                  ,
              operationRecovery                ,
              PipelineError                    ,
              resultRecovery
                                                 } from "@/engine/results/recovery.ts"              ;
import      { evaluateApproval                   } from "@/engine/rules/registry/registry.ts"       ;
import type { ApprovalRegistry, DocumentResolver } from "@/engine/rules/registry/registry.ts"       ;

export interface ApprovalSelection {
	readonly key           : string ;
	readonly sourceHash    : string ;
	readonly candidateHash : string ;
}

export function approvedGroups(result: FileResult, registry: ApprovalRegistry, resolveDocument: DocumentResolver, originalPath: string): readonly string[] {
	const candidates = result.groups.filter(group => group.state === "PASS" || group.state === "FIXABLE");
	const refused    = result.groups.filter(group => group.state === "REFUSE");
	if (refused.length) {
		const findings = refused.slice(0, 5).map(group => `L${group.startLine}-${group.endLine} ${group.kind}: ${group.reason ?? "safety refusal"}`);
		throw new PipelineError(`BoxBox safety refusal prevents formatting (${findings.join("; ")})`, resultRecovery({ ...result, groups: refused }, originalPath));
	}
	if (candidates.length === 0) {
		const recovery = resultRecovery(result, originalPath)             ;
		const reason   = "no verified approval rule applies to this file" ;
		throw new PipelineError(reason, recovery.issues.length ? recovery : operationRecovery(originalPath, "unsupported", reason));
	}
	const approvals = candidates.map((group: ResultGroup) => evaluateApproval(registry, {
		key  : lookupKeyOf(result.language, group.context, group.kind, group.axes) ,
		file : originalPath                                                        ,
	}, resolveDocument));
	const denied = approvals.flatMap((approval, index) => approval.writable && approval.status === "approved"
		? []
		: [{ group: candidates[index]!, approval, reason: approval.reasons.join(", ") }]);

	if (denied.length > 0) {
		const findings  = denied.slice(0, 5).map(({ group, reason }) => `L${group.startLine}-${group.endLine} ${group.kind}: ${reason}`);
		const remaining = denied.length - findings.length;
		const recovery  = denied.map(({ group, approval }) => approvalRecovery(originalPath, group, lookupKeyOf(result.language, group.context, group.kind, group.axes), approval));
		throw new PipelineError(`approval denied: ${denied[0]!.reason} (${findings.join("; ")}${remaining ? `; +${remaining} groups` : ""})`, boundedRecovery(recovery));
	}
	return [...new Set(approvals.map(approval => approval.conventionId!))].sort();
}
