import      { realpathSync                                  } from "node:fs"                                    ;
import      { relative, resolve, sep                        } from "node:path"                                  ;
import      { runFormatPipeline                             } from "@/engine/changes/apply.ts"                  ;
import      { prepareAlignmentProposal                      } from "@/engine/changes/selective-align.ts"        ;
import      { approvalRequest                               } from "@/engine/workflow/conversation/approval.ts" ;
import type { ApprovalChoice, ApprovalRequest               } from "@/engine/workflow/conversation/approval.ts" ;
import      { resolveConfig                                 } from "@/engine/operations/config.ts"              ;
import type { FileWorkflowRequest                           } from "@/engine/workflow/file-request.ts"          ;
import      { CommandError                                  } from "@/engine/workflow/file-request.ts"          ;
import      { assertRoot, projectForFile, resolveFileTarget } from "@/engine/workflow/targets.ts"               ;
import      { preparedPipelineContext                       } from "@/engine/rules/approval-context.ts"         ;

interface ApprovalTarget {
	readonly project     : string ;
	readonly file        : string ;
	readonly key         : string ;
	readonly correlation : string ;
	readonly digest      : string ;
}

export async function alignmentRequest(root: string, parsed: Pick<FileWorkflowRequest, "file" | "language">, key: string, includeApproved: boolean) {
	const config = resolveConfig(root);
	if (!config.effective.languages.includes(parsed.language)) throw new CommandError("LANGUAGE_DISABLED", `${parsed.language} is not enabled by the effective configuration`);
	const context  = preparedPipelineContext(root, config.fingerprint)                                                  ;
	const display  = parsed.file.split(sep).join("/")                                                                   ;
	const options  = { ...context, root, file: parsed.file, language: parsed.language, alignmentOnly: true }            ;
	const proposal = await prepareAlignmentProposal(options, resolve(root, parsed.file), display, key, includeApproved) ;
	context.provenance?.();
	const request = approvalRequest({
		projectRoot         : root                ,
		projectRelativeFile : display             ,
		targetSha256        : proposal.sourceHash ,
		ruleKey             : proposal.key        ,
		fileScope           : display             ,
		groups              : proposal.groups     ,
		examples            : proposal.examples   ,
	});

	return { request, proposal, options };
}

export async function nativeApprovalRequest(root: string, file: string, key: string): Promise<ApprovalRequest> {
	const workspace = realpathSync     (assertRoot(root)      ) ;
	const scope     = projectForFile   (workspace, file       ) ;
	const parsed    = resolveFileTarget(scope.root, scope.file) ;
	return (await alignmentRequest(scope.root, parsed, key, true)).request;
}

export async function applyHostChoice(workspace: string, target: ApprovalTarget, choice: ApprovalChoice): Promise<string> {
	if (choice === "keep-preview") return "[boxbox] Kept the preview. No file was written.";
	if (choice !== "approve") throw new Error("Unknown BoxBox approval choice");
	const file   = relative         (workspace, resolve(target.project, target.file)) ;
	const scope  = projectForFile   (workspace, file                                ) ;
	const parsed = resolveFileTarget(scope.root, scope.file                         ) ;
	if (scope.root !== target.project || parsed.file.split(sep).join("/") !== target.file) throw new Error("Approval project scope changed");

	const { request, proposal, options } = await alignmentRequest(scope.root, parsed, target.key, true);
	if (request.digest !== target.digest) throw new Error("The approval proposal changed. Request a fresh preview.");
	const approvalSelection = { key: proposal.key, sourceHash: proposal.sourceHash, candidateHash: proposal.candidateHash };
	await runFormatPipeline({ ...options, approvalSelection, dryRun: true });
	const result = await runFormatPipeline({ ...options, approvalSelection, dryRun: false });
	return JSON.stringify({ command: "approval-align", file: result.file, digest: target.digest, correlation: target.correlation, written: result.written, comparison: result.comparison, fixedPoint: result.fixedPoint, appliedGroups: request.groups, skippedGroups: result.skippedGroups });
}

export async function nativeApprovalChoice(root: string, request: ApprovalRequest, choice: ApprovalChoice): Promise<string> {
	const target = { project: request.projectRoot, file: request.projectRelativeFile, key: request.ruleKey, digest: request.digest, correlation: request.correlation };
	return applyHostChoice(realpathSync(assertRoot(root)), target, choice);
}
