import      { CommandError, messageOf } from "@/engine/workflow/file-request.ts"           ;
import type { CheckReport             } from "@/engine/workflow/check.ts"                  ;
import type { formatFile              } from "@/engine/changes/writing/format-file.ts"     ;
import type { guideFile               } from "@/engine/workflow/guide.ts"                  ;
import type { SkippedAlignmentGroup   } from "@/engine/changes/writing/selective-align.ts" ;
import      { renderRecovery          } from "@/engine/results/recovery.ts"                ;
import type { RecoveryReport          } from "@/engine/results/recovery.ts"                ;

interface CommandErrorEnvelope {
	readonly schemaVersion : 1                                                                                                                                                  ;
	readonly tool          : "boxbox"                                                                                                                                           ;
	readonly command       : string                                                                                                                                             ;
	readonly ok            : false                                                                                                                                              ;
	readonly error         : { readonly code: string; readonly message: string; readonly skippedGroups?: readonly SkippedAlignmentGroup[]; readonly recovery?: RecoveryReport } ;
}

export function emitJson(value: unknown): void {
	console.log(JSON.stringify(value));
}

export function fail(command: string, json: boolean, error: unknown): number {
	const known = error instanceof CommandError ? error : new CommandError("INTERNAL_ERROR", messageOf(error));
	if (json) {
		const envelope: CommandErrorEnvelope = { schemaVersion: 1, tool: "boxbox", command, ok: false, error: { code: known.code, message: known.message, ...(known.skippedGroups ? { skippedGroups: known.skippedGroups } : {}), ...(known.recovery ? { recovery: known.recovery } : {}) } };
		emitJson(envelope);
	} else {
		console.error(`boxbox ${command}: ${known.message}`);
		const details = known.recovery && renderRecovery(known.recovery);
		if (details && !known.message.includes(details)) console.error(details);
	}
	return 2;
}

export function printCheck(report: CheckReport): void {
	const result      = report.results[0]!     ;
	const syntax      = report.syntax          ;
	const readiness   = report.formatReadiness ;
	const expectation = report.axisExpectation ;
	const outcome = syntax.status === "error" ? "tool-error"
		: syntax.status === "invalid" ? "syntax-invalid"
		: result.summary.refused ? "safety-refusal"
		: result.summary.misaligned ? "alignment-needed"
		: report.coverage === "limited" ? "limited-coverage"
		: report.coverage === "no-groups-detected" ? "no-groups"
		: result.summary.suggested ? "suggestions" : "detected-groups-aligned";
	const approval = readiness.approvalFacts.some(fact => fact.status === "rejected" || fact.status === "conflict") ? "denied"
		: readiness.approvalFacts.some(fact => !fact.proofComplete) ? "missing"
		: readiness.approvalFacts.length ? "verified"
		: result.groups.some(group => group.state === "PASS" || group.state === "FIXABLE") ? "unavailable" : "not-applicable";

	console.log(`check file=${result.file} status=${outcome} coverage=${report.coverage} approval=${approval} groups=${result.summary.groups} misaligned=${result.summary.misaligned} refused=${result.summary.refused} suggested=${result.summary.suggested} unsupported=${result.unsupported?.length ?? 0}`);

	if (report.authoringReadiness) {
		console.log(`authoring status=${report.authoringReadiness.status} scope=${report.authoringReadiness.scope}`);
		console.log(report.authoringReadiness.next);
	}

	for (const unsupported of result.unsupported ?? []) console.log(`unsupported line=${unsupported.line}: ${unsupported.reason}`);
	for (const group of result.groups) if (group.semanticKind) console.log(`group ${group.semanticKind} kind=${group.kind} lines=${group.startLine}-${group.endLine} rows=${group.rows} state=${group.state}`);
	for (const group of result.groups) if (group.separators?.length) console.log(`group ${group.kind} separators=${group.separators.map(separator => `L${separator.line}:C${separator.column}`).join(",")}`);
	for (const group of result.groups) if (group.state === "SUGGEST" && group.reason) console.log(`suggest ${group.kind} line=${group.startLine} rows=${group.rows}: ${group.reason}`);
	console.log(`syntax status=${syntax.status} tool=${syntax.tool} diagnostics=${syntax.diagnostics.length}`);
	for (const diagnostic of syntax.diagnostics) console.log(`syntax: ${diagnostic}`);
	console.log(`format mode=${readiness.mode} approval-eligible=${readiness.approvalEligible} verification=${readiness.verification} fixable-groups=${readiness.fixableGroups} approved-fixable-groups=${readiness.approvedFixableGroups}`);
	const explained = new Set<string>();
	for (const fact of readiness.approvalFacts) {
		if (fact.proofComplete) continue;

		const ranges    = fact.locations.slice(0, 3).map(range => `L${range.startLine}-${range.endLine} ${range.kind}`) ;
		const remaining = fact.locations.length - ranges.length                                                         ;
		console.log(`format: ${ranges.join(", ")}${remaining > 0 ? ` (+${remaining} groups)` : ""} ${fact.key}: ${fact.reasons.join(", ")}`);
		for (const reason of fact.reasons) explained.add(reason);
	}
	for (const reason of readiness.reasons) if (!explained.has(reason)) console.log(`format: ${reason}`);
	const recovery = renderRecovery(readiness.recovery);
	if (recovery) console.log(recovery);
	console.log(readiness.next);
	if (expectation) {
		console.log(`expect-axis requested=${expectation.requested.join(",")} covered=${expectation.covered.map(entry => `${entry.axis}x${entry.groups}`).join(",")} missing=${expectation.missing.join(",")} unknown=${expectation.unknown.join(",")}`);
	}
	if (report.canonical) {
		const canonical = report.canonical;
		console.log(`canonical basis=${canonical.basis} verification=${canonical.verification}${canonical.result ? ` changed=${canonical.result.canonicalChanged} formatter-changed=${canonical.result.formatterChanged} boxbox-changed=${canonical.result.boxboxChanged} fixed-point=${canonical.result.fixedPoint}` : ` error=${canonical.error}`}`);
	}
}

export function printGuide(output: Awaited<ReturnType<typeof guideFile>>, file: string): void {
	if ("brief" in output) {
		const { columns, guidance, rules } = output;
		console.log(guidance);
		if (!rules.length) console.log("No approved authoring guidance applies.");
		for (const [index, rule] of rules.entries()) console.log(`approved ${rule.id} (${columns[index]!.kind}) ${columns[index]!.columns.join(" | ")}`);
	} else if ("basis" in output) {
		console.log(`guide file=${file} basis=authoring rules=${output.rules.length} verification=not-run write-authorized=false`);
		for (const rule of output.rules) {
			console.log(`[${rule.id}] ${rule.key}\n${rule.contract}`);
			for (const example of rule.examples) console.log(`[${example.id}] approved example\n${example.after}`);
			for (const example of rule.counterexamples) console.log(`[${example.id}] counterexample: preserve the before form\n${example.before}`);
		}
		for (const item of output.unavailable) console.log(`unavailable ${item.key}: ${item.reasons.join("; ")}`);
		for (const set of output.columnSets) console.log(`column-set ${set.kind} approved=${set.approved}: ${set.columns.join(" | ")}`);
	} else if (!output.ok) console.log(`guide file=${file}: no verified approved guidance applies`);
	else {
		console.log(`guide file=${file} conventions=${output.conventions.join(",")}`);
		for (const example of output.guides) console.log(`[${example.id}]\n${example.after}`);
	}
}

export function printFormat(output: Awaited<ReturnType<typeof formatFile>>, dryRun: boolean): void {
	const { command } = output;
	console.log(`${command} file=${output.file} mode=${output.formatMode} dry-run=${dryRun} written=${output.written} formatter-changed=${output.formatterChanged} boxbox-changed=${output.boxboxChanged} fixed-point=${output.fixedPoint} approvals=${output.approvals.join(",")}`);
	if (output.skippedGroups?.length) {
		const groups   = output.skippedGroups                                                                                                ;
		const examples = groups.slice(0, 3).map(group => `L${group.startLine}-${group.endLine} ${group.kind} (${group.reasons.join(", ")})`) ;
		console.log(`skipped ${groups.length} group(s). ${examples.join("; ")}`);
		if (output.recovery) console.log(renderRecovery(output.recovery));
	}
	for (const edit of output.alignmentEdits ?? []) console.log(`line ${edit.line}\n- ${edit.before}\n+ ${edit.after}`);
	for (const warning of output.warnings) console.log(`warning: ${warning}`);
}
