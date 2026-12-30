import      { INTERFACE_RULE          } from "@/engine/rules/approval/approval-bundle.ts"   ;
import type { ApprovalResult          } from "@/engine/rules/registry/registry.ts"          ;
import type { FileResult, ResultGroup } from "@/engine/contracts/file-result.ts"     ;
import type { SkippedAlignmentGroup   } from "@/engine/contracts/alignment.ts" ;

export type RecoveryCategory = "alignment" | "approval" | "structural-prerequisite" | "safety" | "syntax" | "unsupported" | "tool";

/** A finding routes work; it never grants approval or expands an authoring request. */
export interface RecoveryIssue {
	readonly file      : string                           ;
	readonly startLine : number                           ;
	readonly endLine   : number                           ;
	readonly kind      : string                           ;
	readonly category  : RecoveryCategory                 ;
	readonly reason    : string                           ;
	readonly owner     : "agent" | "human" | "maintainer" ;
	readonly next      : string                           ;
	/** Exact automatic-write lookup key, when approval was evaluated. */
	readonly key?: string;
}

export interface RecoveryReport {
	readonly issues: readonly RecoveryIssue[];
	readonly omitted: number;
}

const LIMIT = 20;

export function boundedRecovery(issues: readonly RecoveryIssue[]): RecoveryReport {
	return {
		issues: issues.slice(0, LIMIT).map(issue => ({ ...issue, reason: issue.reason.slice(0, 500) })),
		omitted: Math.max(0, issues.length - LIMIT),
	};
}

export function mergeRecovery(reports: readonly RecoveryReport[]): RecoveryReport {
	const bounded = boundedRecovery(reports.flatMap(report => report.issues));
	return { issues: bounded.issues, omitted: bounded.omitted + reports.reduce((sum, report) => sum + report.omitted, 0) };
}

export function groupRecovery(file: string, group: ResultGroup): RecoveryIssue | undefined {
	const location = { file, startLine: group.startLine, endLine: group.endLine, kind: group.kind };
	if (group.kind === "interface-members-compressed") return {
		...location, category: "structural-prerequisite", reason: "interface members share one physical line", owner: "agent",
		next: "Within an independently authorized Write/Refactor request, expand the members, verify behavior and source Check, then retry Align. An Align-only request needs structural-edit authorization first.",
	};
	if (group.kind === "syntax-validation-error") return {
		...location, category: "tool", reason: group.reason ?? "source parser failed", owner: "maintainer",
		next: "Repair the parser/runtime failure and rerun Check; do not treat unavailable syntax validation as a source pass.",
	};
	if (group.state === "REFUSE") return {
		...location, category: group.kind === "syntax" ? "syntax" : "safety", reason: group.reason ?? "lossless alignment could not be verified", owner: "agent",
		next: "Inspect the source and specific refusal; repair only within the authorized scope and rerun Check. Preserve the safety gate; escalate an isolated valid-source reproduction to the maintainer.",
	};
	if (group.state === "SUGGEST") return {
		...location, category: "unsupported", reason: group.reason ?? "advisory shape outside automatic alignment coverage", owner: "agent",
		next: "Review the reported shape within authorized Write/Refactor, verify it separately, or retain it unchanged. Detection does not grant automatic-write approval.",
	};
	if (group.state === "FIXABLE") return {
		...location, category: "alignment", reason: "detected rows require alignment", owner: "agent",
		next: "Continue independently authorized Write/Refactor and verify source Check; use automatic Align only after exact approval and a successful preview.",
	};
	return undefined;
}

/** A supported key is only a candidate. The host must still verify the source and obtain explicit consent. */
function approvalNext(key: string, reasons: readonly string[], aligned = false): string {
	const authoring = "Continue independently authorized Write/Refactor with separate verification.";
	if (aligned) return "These rows are already aligned. No alignment request is needed. " + authoring;

	if (key !== INTERFACE_RULE.key) return "Keep these rows unchanged. Host rule registration is unavailable for this pattern. " + authoring;
	if (reasons.includes("no matching convention") || reasons.includes("exact convention is approved for a different file scope")) {
		return "Ask BoxBox in host chat to check this file for interface rule registration. A verified example and explicit form approval are required. Registration alone does not edit the file.";
	}
	return "Keep these rows unchanged and review the existing project rule before retrying. " + authoring;
}

export function skippedRecovery(file: string, groups: readonly SkippedAlignmentGroup[]): RecoveryReport {
	return boundedRecovery(groups.map(({ kind, category, key, startLine, endLine, reasons }) => {
		const reason   = reasons.join(", ")                              ;
		const location = { file, kind, key, startLine, endLine, reason } ;
		if (category === "approval") return {
			...location, category, owner: "human",
			next: approvalNext(key, reasons),
		};
		if (category === "structural") return {
			...location, category: "structural-prerequisite", owner: "agent",
			next: "Change the row structure only within independently authorized Write/Refactor, verify the result, then preview Align.",
		};
		return { ...location, category: "safety", owner: "agent", next: "Review the skipped range within the authorized scope and rerun Check before previewing Align." };
	}));
}

export function approvalRecovery(file: string, group: ResultGroup, key: string, approval: ApprovalResult): RecoveryIssue {
	return {
		file, startLine: group.startLine, endLine: group.endLine, kind: group.kind, key,
		category: "approval", reason: `${approval.status}: ${approval.reasons.join("; ")}`, owner: "human",
		next: approvalNext(key, approval.reasons, group.state === "PASS"),
	};
}

export function resultRecovery(result: FileResult, file = result.file): RecoveryReport {
	const issues = result.groups.flatMap(group => {
		const issue = groupRecovery(file, group);
		return issue ? [issue] : [];
	});
	for (const entry of result.unsupported ?? []) issues.push({
		file, startLine: entry.line, endLine: entry.line, kind: "unsupported", category: "unsupported", reason: entry.reason, owner: "maintainer",
		next: "Retain the unsupported source or verify an independently authorized authoring change; report a minimized coverage case separately.",
	});
	return boundedRecovery(issues);
}

export function diagnosticLine(message: string): number {
	const line = Number(/^(?:\+ )?(\d+):/u.exec(message)?.[1] ?? /\b(?:line |L)(\d+)\b/iu.exec(message)?.[1]);
	return Number.isSafeInteger(line) && line > 0 ? line : 1;
}

export function operationRecovery(file: string, category: "syntax" | "safety" | "tool" | "unsupported", reason: string): RecoveryReport {
	const line = category === "syntax" || category === "safety" ? diagnosticLine(reason) : 1;
	return boundedRecovery([{
		file, startLine: line, endLine: line, kind: "operation", category, reason, owner: category === "tool" || category === "unsupported" ? "maintainer" : "agent",
		next: category === "unsupported" ? "Retain the source or review this coverage with the maintainer." : category === "tool" ? "Inspect the tool/runtime failure and retry only after its cause is understood; preserve source bytes and approval requirements." : "Repair the reported source or safety precondition within the authorized scope, then rerun Check and preview without bypassing the gate.",
	}]);
}

export class PipelineError extends Error {
	readonly recovery: RecoveryReport;

	constructor(message: string, recovery: RecoveryReport) {
		super(`${message}${recovery.issues.length ? `; ${renderRecovery(recovery)}` : ""}`);
		this.recovery = recovery;
	}
}

/** A failed preservation or scope check, before its caller attaches the public file path. */
export class PipelineSafetyError extends Error {}

export function errorRecovery(file: string, error: unknown): RecoveryReport {
	if (error instanceof PipelineError) return error.recovery;
	const category = error instanceof PipelineSafetyError ? "safety" : "tool";
	return operationRecovery(file, category, error instanceof Error ? error.message : String(error));
}

/** A writer failure remains actionable even if a tool returns no usable JSON report. */
export function typeScriptWriteFailure(report: string | FileResult, file: string, code: number): PipelineError {
	const message = `BoxBox alignment failed with exit code ${code}`;
	try {
		const result   = typeof report === "string" ? JSON.parse(report).results[0] as FileResult : report                                                                           ;
		const groups   = result.groups.filter(group => group.state === "SUGGEST" || group.state === "REFUSE")                                  ;
		const recovery = resultRecovery({ ...result, groups }, file)                                                                           ;
		const findings = groups.slice(0, 5).map(group => `L${group.startLine}-${group.endLine} ${group.kind}: ${group.reason ?? group.state}`) ;
		const omitted  = groups.length - findings.length                                                                                       ;
		const detail   = findings.length ? ` (${findings.join("; ")}${omitted ? `; +${omitted} groups` : ""})` : ""                            ;
		return new PipelineError(`${message}${detail}`, recovery.issues.length ? recovery : operationRecovery(file, "safety", `TypeScript writer verification failed with exit code ${code}`));
	} catch {
		return new PipelineError(message, operationRecovery(file, "tool", `TypeScript writer returned exit code ${code} without a readable result report`));
	}
}

export function renderRecovery(report: RecoveryReport): string {
	return report.issues.map(issue => `${issue.file}:${issue.startLine}-${issue.endLine} [${issue.category}] ${issue.reason}; owner=${issue.owner}; next=${issue.next}`).join("\n")
		+ (report.omitted ? `\n${report.omitted} further findings omitted; inspect the complete source report.` : "");
}
