import      { containsLine, overlaps      } from "@/engine/pipeline/04_group.ts"                             ;
import      { readFileSync, writeFileSync } from "node:fs"                                                   ;
import      { createHash                  } from "node:crypto"                                               ;

import      {
              assertAlignmentOnly       ,
              preservationFailure
                                          } from "@/engine/pipeline/08_verify.ts"                            ;
import      {
              approvalRecovery          ,
              boundedRecovery           ,
              operationRecovery         ,
              PipelineError             ,
              PipelineSafetyError
                                          } from "@/engine/results/recovery.ts"                              ;
import      { evaluateApproval            } from "@/engine/rules/registry/registry.ts"                       ;
import      { lookupKeyOf                 } from "@/engine/inspection/grouping/signature.ts"                 ;
import      { validateSyntax              } from "@/engine/pipeline/02_parse.ts"                             ;

import type { FormatPipelineOptions       } from "@/engine/changes/writing/apply.ts"                         ;
import type { PublicLanguage              } from "@/engine/operations/config.ts"                             ;
import type { ResultGroup                 } from "@/engine/contracts/file-result.ts"                         ;

import      { loadSourceFile              } from "@/engine/languages/typescript/core/15_load-source-file.ts" ;

import      { applyPlans, plansFor        } from "@/engine/pipeline/06_plan.ts"                              ;
import type { TablePlan                   } from "@/engine/contracts/plan.ts"                                ;

type SkipCategory = "approval" | "structural" | "safety" | "overlap" | "outside-request";

export interface SkippedAlignmentGroup {
	readonly kind      : string            ;
	readonly startLine : number            ;
	readonly endLine   : number            ;
	readonly key       : string            ;
	readonly category  : SkipCategory      ;
	readonly reasons   : readonly string[] ;
}

export class AlignmentSelectionError extends Error {
	readonly skippedGroups: readonly SkippedAlignmentGroup[];

	constructor(message: string, skippedGroups: readonly SkippedAlignmentGroup[]) {
		super(message);
		this.skippedGroups = skippedGroups;
	}
}

export interface AlignmentProposal {
	readonly key           : string                                                                                                   ;
	readonly groups        : readonly { readonly startLine: number; readonly endLine: number; readonly kind: string }[]               ;
	readonly examples      : readonly { readonly label: "fixed" | "preservation"; readonly before: string; readonly after: string }[] ;
	readonly candidateHash : string                                                                                                   ;
	readonly sourceHash    : string                                                                                                   ;
}

/** Builds a read-only proposal only from an exact fixable engine selection on the current source bytes. */
export async function prepareAlignmentProposal(options: FormatPipelineOptions, working: string, display: string, key: string, includeApproved = false): Promise<AlignmentProposal> {
	const source = readFileSync   (working) ;
	const text   = source.toString("utf8" ) ;
	if (!Buffer.from(text, "utf8").equals(source)) throw new Error("approval preview requires valid UTF-8 source bytes");
	await requireValidSyntax(options, working, display);

	const plans    = await plansFor(options, working, text);
	const matching = plans.filter(plan => lookupKeyOf(options.language, plan.group.context, plan.group.kind, plan.group.axes) === key);
	if (matching.length === 0) throw new Error("exact rule key does not match a detected group");
	if (matching.some(plan => plan.group.state === "REFUSE" || plan.group.state === "SUGGEST" || plan.vertical)) throw new Error("exact rule key includes a refused or structural group");
	const selected = matching.filter(plan => plan.group.state === "FIXABLE" && plan.edits.length > 0);
	if (selected.length === 0) throw new Error("exact rule key has no fixable edit");
	if (selected.some(plan => plans.some(other => other !== plan && overlaps(plan.group, other.group)))) throw new Error("exact rule key overlaps another detected group");

	const approval = evaluateApproval(options.registry, { key, file: display }, options.resolveDocument);
	if (!includeApproved && approval.status === "approved" && approval.writable) throw new Error("exact rule key is already approved for this file");
	if (approval.status === "rejected" || approval.status === "conflict") throw new Error(`exact rule key cannot be proposed: ${approval.reasons.join(", ")}`);

	const candidate = applyPlans(text, selected);
	const parsed    = options.language === "typescript" ? (await loadSourceFile(options.root, working)).source : undefined;
	assertAlignmentOnly(source, Buffer.from(candidate), options.language, parsed);
	verifyOwnedLines(text, candidate, options.language, selected);
	const failure = await preservationFailure(options.language, options.root, working, text, candidate);
	if (failure) throw new Error(failure);

	const lines     = text.split     (/\r\n|[\r\n\u2028\u2029]/u) ;
	const nextLines = candidate.split(/\r\n|[\r\n\u2028\u2029]/u) ;
	const fixed = selected.map(({ group }) => ({
		label  : "fixed" as const                                               ,
		before : lines.slice(group.startLine - 1, group.endLine).join("\n")     ,
		after  : nextLines.slice(group.startLine - 1, group.endLine).join("\n") ,
	}));
	const excerptGroup = selected[0]!.group;
	const excerptStart = Math.max(0, excerptGroup.startLine - 2);
	const excerptEnd   = Math.min(lines.length, excerptStart + 5);
	const before       = lines.slice(excerptStart, excerptEnd);
	const after        = nextLines.slice(excerptStart, excerptEnd);
	const unchanged    = before.filter((line, index) => line.trim() !== "" && line === after[index]).join("\n");
	if (!readFileSync(working).equals(source)) throw new Error("source changed while preparing the approval proposal");

	return {
		key,
		groups        : selected.map(({ group }) => ({ startLine: group.startLine, endLine: group.endLine, kind: group.kind }))             ,
		examples      : [...fixed, { label: "preservation", before: unchanged || before.join("\n"), after: unchanged || after.join("\n") }] ,
		candidateHash : `sha256:${createHash("sha256").update(candidate).digest("hex")}`                                                    ,
		sourceHash    : `sha256:${createHash("sha256").update(source).digest("hex")}`                                                       ,
	};
}

function verifyOwnedLines(before: string, after: string, language: PublicLanguage, selected: readonly TablePlan[]): void {
	const separator = language === "typescript" ? /\r\n|[\r\n\u2028\u2029]/u : "\n";
	const left      = before.split(separator);
	const right     = after .split(separator);

	for (let index = 0; index < left.length; index += 1) {
		if (left[index] === right[index]) continue;
		if (!selected.some(({ group }) => containsLine(group, index + 1))) throw new PipelineSafetyError(`alignment changed a line outside the approved selection: L${index + 1}`);
	}
}

function description(group: SkippedAlignmentGroup): string {
	return `L${group.startLine}-${group.endLine} ${group.kind} (${group.reasons.join(", ")})`;
}

async function requireValidSyntax(options: FormatPipelineOptions, working: string, display: string): Promise<void> {
	const syntax = await validateSyntax({ root: options.root, file: working, language: options.language });
	if (syntax.status !== "valid") throw new PipelineError(`input does not parse (${syntax.tool}): ${syntax.diagnostics.join(", ")}`, operationRecovery(display, syntax.status === "invalid" ? "syntax" : "tool", syntax.diagnostics.join("; ")));
}

/** Applies only the original approved groups and proves that their identities survive each pass. */
export async function alignApproved(options: FormatPipelineOptions, working: string, display: string) {
	const source = readFileSync   (working) ;
	const text   = source.toString("utf8" ) ;

	await requireValidSyntax(options, working, display);

	const plans                                   = await plansFor(options, working, text);
	const selection                               = new Map<string, TablePlan>();
	const approvals                               = new Set<string>();
	const skippedGroups : SkippedAlignmentGroup[] = [];

	const keyOf    = (group: ResultGroup) => lookupKeyOf(options.language, group.context, group.kind, group.axes)                                    ;
	const identity = (group: ResultGroup) => JSON.stringify([keyOf(group), group.startLine, group.endLine, group.rowLines, group.rows, group.depth]) ;
	const inScope = (group: ResultGroup) => {
		const lines = options.editedLines;
		if (!lines) return true;
		if (group.rowLines) return group.rowLines.some(line => lines.has(line));
		for (let line = group.startLine; line <= group.endLine; line++) if (lines.has(line)) return true;
		return false;
	};
	const proofFor  = (group: ResultGroup) => evaluateApproval(options.registry, { key: keyOf(group), file: display }, options.resolveDocument)    ;
	const conflicts = (plan: TablePlan, others: readonly TablePlan[]) => others.some(other => other !== plan && overlaps(plan.group, other.group)) ;

	const skip = (group: ResultGroup, category: SkipCategory, reasons: readonly string[]) => {
		const { kind, startLine, endLine } = group;
		skippedGroups.push({ kind, startLine, endLine, key: keyOf(group), category, reasons });
	};

	for (const plan of plans) {
		const { group } = plan;
		if (!inScope(group)) continue;
		if (options.approvalSelection && keyOf(group) !== options.approvalSelection.key) {
			if (group.state !== "PASS") skip(group, "outside-request", ["outside the requested rule"]);
			continue;
		}
		if (group.state === "SUGGEST" || group.state === "REFUSE") {
			skip(group, group.state === "SUGGEST" ? "structural" : "safety", [group.reason ?? "engine safety refusal"]);
			continue;
		}

		const approval = proofFor(group);
		if (approval.status !== "approved" || !approval.writable) {
			if (group.state === "FIXABLE") skip(group, "approval", approval.reasons);
			continue;
		}
		if (plan.vertical                                       ) {
			skip(group, "structural", ["alignment-only refusal: requires vertical layout"]);
			continue;
		}
		if (group.state === "FIXABLE" && conflicts(plan, plans) ) {
			skip(group, "overlap", ["rows overlap another detected group"]);
			continue;
		}

		approvals.add(approval.conventionId!);
		if (group.state === "FIXABLE") selection.set(identity(group), plan);
	}

	if (approvals.size === 0) {
		if (skippedGroups.length === 0) {
			const reason  = "no verified approval rule applies to this file";
			const missing = plans.map(({ group }) => approvalRecovery(display, group, keyOf(group), proofFor(group)));
			throw new PipelineError(reason, missing.length ? boundedRecovery(missing) : operationRecovery(display, "unsupported", reason));
		}
		const first   = skippedGroups[0]!;
		const visible = skippedGroups.slice(0, 5).map(description);
		const rest    = skippedGroups.length - visible.length;
		const message = first.category === "approval" ? "approval denied" : "no eligible groups";

		throw new AlignmentSelectionError(`${message}: ${first.reasons.join(", ")}. ${visible.join("; ")}${rest ? `; +${rest} groups` : ""}`, skippedGroups);
	}
	const originalTypeScriptSource = options.language === "typescript" ? (await loadSourceFile(options.root, working)).source : undefined;

	let current    = text                    ;
	const original = [...selection.values()] ;
	const selected = [...original]           ;
	for (let pass = 0; pass < 5 && selected.some(plan => plan.edits.length > 0); pass += 1) {
		const candidate = applyPlans(current, selected)                                                                        ;
		assertAlignmentOnly(source, Buffer.from(candidate), options.language, originalTypeScriptSource);
		verifyOwnedLines(text, candidate, options.language, original);

		const failure = await preservationFailure(options.language, options.root, working, current, candidate);
		if (failure) throw new PipelineSafetyError(failure);

		writeFileSync(working, candidate);
		current = candidate;

		await requireValidSyntax(options, working, display);
		const verified = await plansFor(options, working, candidate);
		for (const [index, [id, initial]] of [...selection].entries()) {
			const same = verified.filter(plan => identity(plan.group) === id);
			const plan = same[0];
			if (
			       !plan
			    ||  same.length      !== 1
			    ||  plan.group.state === "REFUSE"
			    ||  plan.group.state === "SUGGEST"
			    ||  plan.vertical
			    ||  conflicts(plan, verified)
			) {
				throw new PipelineSafetyError(`alignment selection changed at L${initial.group.startLine}-${initial.group.endLine}`);
			}
			selected[index] = plan;
		}

		// An edit may expose a newly eligible shape outside the selected ranges.
		const nextEligible = verified.some(plan => {
			const { group } = plan;
			if (!inScope(group)                                                                                          ) return false;
			if (options.approvalSelection && keyOf(group) !== options.approvalSelection.key                              ) return false;
			if (group.state !== "FIXABLE" || selection.has(identity(group)) || plan.vertical || conflicts(plan, verified)) return false;

			const approval = proofFor(group);
			return approval.status === "approved" && approval.writable;
		});
		if (nextEligible) throw new PipelineSafetyError("alignment introduced a newly eligible group");
	}

	if (selected.some(plan => plan.edits.length > 0)) throw new PipelineSafetyError("alignment did not reach a byte fixed point");
	return { groups: original.map(plan => plan.group), approvals: [...approvals].sort(), skippedGroups, boxboxChanged: current !== text, originalTypeScriptSource };
}
