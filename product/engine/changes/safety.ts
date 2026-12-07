import      { createHash                         } from "node:crypto"                             ;
import      { readFileSync, realpathSync         } from "node:fs"                                 ;
import      { relative, resolve                  } from "node:path"                               ;

import      { lookupKeyOf                        } from "@/engine/inspection/tables/signature.ts" ;
import type { PublicLanguage                     } from "@/engine/operations/config.ts"           ;
import type { FileResult, ResultGroup            } from "@/engine/results/file-result.ts"         ;
import      {
              approvalRecovery                 ,
              boundedRecovery                  ,
              operationRecovery                ,
              PipelineError                    ,
              PipelineSafetyError              ,
              resultRecovery
                                                 } from "@/engine/results/recovery.ts"            ;
import      { escapesRoot, evaluateApproval      } from "@/engine/rules/registry.ts"              ;
import type { ApprovalRegistry, DocumentResolver } from "@/engine/rules/registry.ts"              ;

export interface ApprovalSelection {
	readonly key           : string ;
	readonly sourceHash    : string ;
	readonly candidateHash : string ;
}

export function targetOf(root: string, file: string): { readonly absolute: string; readonly display: string } {
	const absoluteRoot = realpathSync(resolve(root))                            ;
	const absolute     = resolve(absoluteRoot, file)                            ;
	const display      = relative(absoluteRoot, absolute).replaceAll("\\", "/") ;
	if (display === "" || escapesRoot(display)) throw new PipelineSafetyError(`file escapes project root: ${file}`);
	const physical = relative(absoluteRoot, realpathSync(absolute)).replaceAll("\\", "/");
	if (escapesRoot(physical)) throw new PipelineSafetyError(`file resolves outside project root: ${file}`);
	return { absolute, display };
}

export function approvedGroups(result: FileResult, registry: ApprovalRegistry, resolveDocument: DocumentResolver, originalPath: string): readonly string[] {
	const candidates = result.groups.filter(group => group.state === "PASS" || group.state === "FIXABLE") ;
	const refused    = result.groups.filter(group => group.state === "REFUSE")                            ;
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
		const findings  = denied.slice(0, 5).map(({ group, reason }) => `L${group.startLine}-${group.endLine} ${group.kind}: ${reason}`)                                            ;
		const remaining = denied.length - findings.length                                                                                                                           ;
		const recovery  = denied.map(({ group, approval }) => approvalRecovery(originalPath, group, lookupKeyOf(result.language, group.context, group.kind, group.axes), approval)) ;
		throw new PipelineError(`approval denied: ${denied[0]!.reason} (${findings.join("; ")}${remaining ? `; +${remaining} groups` : ""})`, boundedRecovery(recovery));
	}
	return [...new Set(approvals.map(approval => approval.conventionId!))].sort();
}

export function verifySource(initial: Buffer, language: PublicLanguage, selection?: ApprovalSelection): void {
	if (selection && `sha256:${createHash("sha256").update(initial).digest("hex")}` !== selection.sourceHash) throw new PipelineSafetyError("Approval source changed before alignment");
	if (language === "python") {
		const source = initial.toString("utf8");
		if (!Buffer.from(source, "utf8").equals(initial) || source.startsWith("\uFEFF") || /\r(?!\n)/u.test(source)) {
			throw new PipelineSafetyError("Unsupported Python source encoding or line endings");
		}
	}
}

export function verifyCandidate(firstOutput: Buffer, selection?: ApprovalSelection): void {
	if (selection && `sha256:${createHash("sha256").update(firstOutput).digest("hex")}` !== selection.candidateHash) throw new PipelineSafetyError("Alignment differs from the approved preview");
}

export function verifyFixedPoint(working: string, firstOutput: Buffer, display: string): void {
	if (!readFileSync(working).equals(firstOutput)) throw new PipelineError("format pipeline did not reach a byte fixed point", operationRecovery(display, "safety", "The verified pipeline output is not stable"));
}

export function verifyProvenance(options: { readonly provenance?: () => string }, initialProvenance: string | undefined): void {
	if (options.provenance && options.provenance() !== initialProvenance) throw new PipelineSafetyError("configuration or approval provenance changed before commit");
}
