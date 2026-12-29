import      { inspectFile               } from "@/engine/inspection/inspect-file.ts"                              ;
import      { sep                       } from "node:path"                                                        ;
import      { evaluateDetected          } from "@/engine/rules/registry.ts"                                       ;
import      {
              detectFormatters        ,
              formatterAffects        ,
              formatterConfigured     ,
              formatterWarning
                                        } from "@/engine/operations/formatter-detection.ts"                       ;
import      { runFormatPipeline         } from "@/engine/changes/apply.ts"                                        ;
import type { FormatPipelineResult      } from "@/engine/changes/apply.ts"                                        ;
import      { runProjectCommand         } from "@/engine/workflow/project-files.ts"                               ;
import type { ProjectExitCode           } from "@/engine/workflow/project-files.ts"                               ;
import      { axisExpectation, baseAxis } from "@/engine/inspection/tables/axis-expectations.ts"                  ;
import      { validateSyntax            } from "@/engine/inspection/syntax.ts"                                    ;
import type { SyntaxValidation          } from "@/engine/inspection/syntax.ts"                                    ;
import      { resolveConfig             } from "@/engine/operations/config.ts"                                    ;
import type { FileResult                } from "@/engine/results/file-result.ts"                                  ;
import      { PYTHON_AXIS_NOTES         } from "@/engine/inspection/languages/python/core/08_kind-vocabulary.ts"  ;
import      { normalizeAxis             } from "@/engine/inspection/tables/signature.ts"                          ;
import      { TYPE_SCRIPT_IMPORT_AXES   } from "@/engine/inspection/languages/typescript/imports/declarations.ts" ;
import      { AXIS_NOTES                } from "@/engine/inspection/languages/typescript/core/13_grid-kinds.ts"   ;
import      {
              PipelineError           ,
              approvalRecovery        ,
              errorRecovery           ,
              mergeRecovery           ,
              operationRecovery       ,
              resultRecovery
                                        } from "@/engine/results/recovery.ts"                                     ;
import type { RecoveryReport            } from "@/engine/results/recovery.ts"                                     ;
import type { FileWorkflowRequest       } from "@/engine/workflow/file-request.ts"                                ;
import      { authoringReadiness        } from "@/engine/results/authoring-readiness.ts"                          ;
import      { CommandError, messageOf   } from "@/engine/workflow/file-request.ts"                                ;
import      {
              approvalContext         ,
              preparedPipelineContext
                                        } from "@/engine/rules/approval-context.ts"                               ;

function alignmentNext(syntax: SyntaxValidation, result: FileResult, total: number, approved: number): string {
	if (syntax.status === "invalid") return "Fix the reported syntax errors and rerun source Check.";
	if (syntax.status !== "valid")   return "Restore the parser and rerun source Check.";

	if (approved > 0)                return `Preview with align --dry-run. Approved groups: ${approved} of ${total} needing alignment. Safety checks may skip additional groups.`;
	if (total > 0)                   return "No misaligned group is eligible for Align. Review the reported ranges and keep them unchanged.";

	if (result.summary.refused || result.summary.suggested || result.unsupported?.length) {
		return "Review the reported ranges separately. No automatic alignment is proposed.";
	}
	if (!result.groups.length) return "No comparable groups detected. Check the intended file and row structure.";
	return "All detected groups are aligned. No alignment is needed.";
}

function formatReadiness(parsed: FileWorkflowRequest, root: string, result: FileResult, syntax: SyntaxValidation) {
	const mode          = resolveConfig(root).effective.formatters[parsed.language] ? "formatter" : "standalone" ;
	const eligible      = result.groups.filter(group => group.state === "PASS" || group.state === "FIXABLE")     ;
	const fixableGroups = eligible.filter(group => group.state === "FIXABLE").length                             ;
	try {
		const context = approvalContext(root);
		const groups = evaluateDetected(
			context.registry,
			eligible
				.map(group => ({
					language : result.language ,
					context  : group.context   ,
					kind     : group.kind      ,
					axes     : group.axes      ,
					file     : parsed.file
				})),
			context.resolveDocument
		);
		const locations = new Map<string, { kind: string; startLine: number; endLine: number }[]>();
		for (const [index, group] of groups.entries()) {
			const { kind, startLine, endLine } = eligible[index]!;
			const ranges = locations.get(group.query.key) ?? [];
			ranges.push({ kind, startLine, endLine });
			locations.set(group.query.key, ranges);
		}
		const approvalFacts = [...new Map(groups.map(group => [group.query.key, {
			key           : group.query.key,
			status        : group.result.status,
			...(group.result.conventionId ? { conventionId: group.result.conventionId } : {}),
			...(group.result.layer ? { layer: group.result.layer } : {}),
			proofComplete : group.result.status === "approved" && group.result.writable ,
			reasons       : group.result.reasons                                        ,
			locations     : locations.get(group.query.key)!                             ,
		}])).values()];
		const approvedFixableGroups = groups.filter(({ result }, index) => {
			const group = eligible[index]!;
			return group.state === "FIXABLE" && result.status === "approved" && result.writable;
		}).length;

		const review = syntax.status === "valid" && approvedFixableGroups === 0
			? groups.find(({ result }, index) => eligible[index]!.state === "FIXABLE" && result.status === "unknown" && !result.conventionId)
			: undefined;
		const next    = alignmentNext(syntax, result, fixableGroups, approvedFixableGroups) ;
		const reasons = [...new Set(groups.flatMap(group => group.result.reasons))]         ;

		const recovery = syntax.status !== "valid" ? operationRecovery(parsed.file, syntax.status === "invalid" ? "syntax" : "tool", syntax.diagnostics.join("; ")) : mergeRecovery([
			resultRecovery({ ...result, groups: result.groups.filter(group => group.state !== "PASS" && group.state !== "FIXABLE") }),
			...groups.map((entry, index) => {
				const group = eligible[index]!;
				if (entry.result.status !== "approved" || !entry.result.writable) return { issues: [approvalRecovery(parsed.file, group, entry.query.key, entry.result)], omitted: 0 };
				return resultRecovery({ ...result, groups: [group], unsupported: [] });
			}),
		]);
		if (syntax.status !== "valid") reasons.push(`syntax ${syntax.status}: ${syntax.diagnostics.join("; ")}`);
		for (const group of result.groups) if (group.state === "REFUSE") {
			reasons.push(`L${group.startLine}-${group.endLine} ${group.kind}: ${group.reason ?? "BoxBox safety refusal prevents formatting"}`);
		}
		if (groups.length === 0) reasons.push("no verified approval rule applies to this file");
		return {
			mode                                                                                                                ,
			approvalEligible : reasons.length === 0                                                                             ,
			verification     : "not-run"                                                                                        ,
			fixableGroups                                                                                                       ,
			approvedFixableGroups                                                                                               ,
			approvalFacts                                                                                                       ,
			recovery                                                                                                            ,
			reasons                                                                                                             ,
			next             : review ? next + " Try previewArgs for a read-only comparison. It cannot authorize edits." : next ,
			...(review ? { previewArgs: ["approval-preview", "--file", parsed.file, "--key", review.query.key, "--json"] } : {})
		};
	} catch (error) {
		return {
			mode                         ,
			approvalEligible : false     ,
			verification     : "not-run" ,
			fixableGroups                ,
			approvedFixableGroups : 0                                                        ,
			approvalFacts         : []                                                       ,
			reasons               : [messageOf(error)]                                       ,
			recovery              : operationRecovery(parsed.file, "tool", messageOf(error)) ,
			next                  : "repair approval data before formatting"
		};
	}
}

async function inspectCheck(parsed: FileWorkflowRequest, root: string) {
	if (parsed.authoring && (!parsed.sourceOnly || parsed.language !== "python")) {
		throw new CommandError("INVALID_AUTHORING_CHECK", "authoring Check requires --source and a Python target");
	}
	const config = resolveConfig(root).effective;
	if (!config.languages.includes(parsed.language)) throw new CommandError("LANGUAGE_DISABLED", `${parsed.language} is not enabled by the effective configuration`);
	const { syntax, result: inspected } = await inspectFile(parsed, root);
	const result = syntax.status === "valid"
		? inspected
		: { file: parsed.file, language: parsed.language, mode: "check" as const, summary: { groups: 0, misaligned: 0, edits: 0, refused: 0, suggested: 0 }, groups: [], parse: { status: "not-run" as const, tool: "" } };
	const coverage = syntax.status !== "valid" ? "not-inspected"
		: result.unsupported?.length ? "limited"
		: result.groups.length ? "groups-detected" : "no-groups-detected";
	const readiness                 = formatReadiness(parsed, root, result, syntax)                                                                                                                                                                                              ;
	const vocabulary                = parsed.language === "typescript" ? { ...TYPE_SCRIPT_IMPORT_AXES, ...AXIS_NOTES } : parsed.language === "python" ? PYTHON_AXIS_NOTES : undefined                                                                                            ;
	const known                     = vocabulary ? new Set(Object.keys(vocabulary).map(baseAxis)) : undefined                                                                                                                                                                    ;
	const expectedGroups            = parsed.language === "python" ? result.groups.map(group => ({ ...group, axes: group.axes.map(normalizeAxis) })) : result.groups                                                                                                             ;
	const requestedAxes             = parsed.language === "python" ? parsed.expectAxes.map(normalizeAxis) : parsed.expectAxes                                                                                                                                                    ;
	const expectation               = parsed.expectAxes.length ? axisExpectation(expectedGroups, requestedAxes, known) : undefined                                                                                                                                               ;
	const authoring                 = parsed.language === "python" ? authoringReadiness(result, syntax.status, expectation) : undefined                                                                                                                                          ;
	const report                    = { schemaVersion: 1 as const, tool: "boxbox" as const, results: [result], syntax, coverage, formatReadiness: readiness, ...(expectation ? { axisExpectation: expectation } : {}), ...(authoring ? { authoringReadiness: authoring } : {}) } ;
	const exitCode: ProjectExitCode = syntax.status !== "valid" || result.summary.refused > 0 ? 2 : result.summary.misaligned > 0 || parsed.authoring && authoring?.status !== "checked" ? 1 : 0                                                                                 ;
	return { report, exitCode };
}

interface CanonicalCheck {
	readonly basis        : "formatter-then-boxbox"         ;
	readonly verification : "passed" | "failed" | "not-run" ;
	readonly result       : FormatPipelineResult | null     ;
	readonly error        : string | null                   ;
	readonly recovery?    : RecoveryReport                  ;
}

type SourceCheck = Awaited<ReturnType<typeof inspectCheck>>;
export type CheckReport = SourceCheck["report"] & { readonly basis?: "source"; readonly canonical?: CanonicalCheck };

function canonicalReport(source: SourceCheck, result: FormatPipelineResult | null, error: string | null, recovery?: RecoveryReport): CheckReport {
	return {
		...source.report, basis: "source",
		canonical: { basis: "formatter-then-boxbox", verification: result ? "passed" : source.report.syntax.status === "valid" ? "failed" : "not-run", result, error, ...(recovery ? { recovery } : {}) },
	};
}

export async function checkReport(parsed: FileWorkflowRequest, root: string): Promise<{ readonly report: CheckReport; readonly exitCode: ProjectExitCode }> {
	const source    = await inspectCheck(parsed, root)             ;
	if (parsed.sourceOnly)                       return { report: { ...source.report, basis: "source" }, exitCode: source.exitCode };

	const config    = resolveConfig(root)                          ;
	const formatter = config.effective.formatters[parsed.language] ;
	if (!formatter)                              return source;
	if (source.report.syntax.status !== "valid") return { report: canonicalReport(source, null, `syntax ${source.report.syntax.status}`, source.report.formatReadiness.recovery), exitCode: 2 };
	try {
		const context = preparedPipelineContext(root, config.fingerprint)                                                                    ;
		const result  = await runFormatPipeline({ ...context, root, file: parsed.file, language: parsed.language, formatter, dryRun: true }) ;
		return { report: canonicalReport(source, result, null), exitCode: result.canonicalChanged ? 1 : 0 };
	} catch (error) {
		return { report: canonicalReport(source, null, messageOf(error), errorRecovery(parsed.file, error)), exitCode: 2 };
	}
}

export async function projectCommandReport(files: readonly FileWorkflowRequest[], command: "check" | "format", root: string) {
	const config = resolveConfig(root);
	for (const file of files) if (!config.effective.languages.includes(file.language)) throw new CommandError("LANGUAGE_DISABLED", `${file.language} is not enabled by the effective configuration`);
	const selected = new Map(files.map(file => [file.file.split(sep).join("/"), file])) ;
	const sources  = new Map<string, SourceCheck>()                                     ;
	const computed = await runProjectCommand({
		root, command, inputs: files.map(file => file.file), formatters: files[0]!.sourceOnly ? {} : config.effective.formatters, dryRun: files[0]!.dryRun,
		inspect: async target => {
			const source = await inspectCheck(selected.get(target.file)!, root);
			return { result: files[0]!.sourceOnly ? { ...source.report, basis: "source" } : source.report, exitCode: source.exitCode };
		},
		pipelineContext: async target => {
			const parsed  = selected.get(target.file)!                        ;
			const context = preparedPipelineContext(root, config.fingerprint) ;
			let syntax: SyntaxValidation                                      ;
			if (command === "check") {
				const source = await inspectCheck(parsed, root);
				sources.set(target.file, source);
				syntax = source.report.syntax;
			} else syntax = await validateSyntax({ root, file: parsed.file, language: parsed.language });
			if (syntax.status !== "valid") throw new PipelineError(`syntax ${syntax.status}: ${syntax.diagnostics.join("; ")}`, operationRecovery(parsed.file, syntax.status === "invalid" ? "syntax" : "tool", syntax.diagnostics.join("; ")));
			return context;
		},
	});
	const results = computed.results.map(entry => {
		const source = sources.get(entry.file);
		return source ? { ...entry, result: canonicalReport(source, entry.result as FormatPipelineResult | null, entry.error, entry.recovery) } : entry;
	});
	const warnings = command === "format" ? detectFormatters(root).filter(formatter => files.some(file => formatterAffects(formatter, file.language) && !formatterConfigured(formatter, config.effective.formatters[file.language]))).map(formatterWarning) : [] ;
	const output   = { schemaVersion: 1, tool: "boxbox", ok: computed.exitCode === 0, dryRun: command === "check" || files[0]!.dryRun, ...computed, results, warnings }                                                                                          ;

	return output;
}
