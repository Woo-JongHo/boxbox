import { formatReport, type FormatPipelineResult } from "@/engine/pipeline/08_report.ts";
import      { targetOf                                        } from "@/engine/pipeline/01_load.ts"                ;
import      { analyzeFile                                     } from "@/engine/pipeline/03_detect.ts"              ;
import      { adapters                                        } from "@/engine/pipeline/languages.ts"              ;
import      { approvedGroups                                  } from "@/engine/pipeline/05_approve.ts"             ;
import { assertAlignmentOnly, verifyCandidate, verifyFixedPoint, verifyProvenance, verifySource } from "@/engine/pipeline/06_verify.ts";
import      { readStage, updateFileAtomically, writeStage     } from "@/engine/pipeline/07_apply.ts"               ;
import      { readFileSync, realpathSync                      } from "node:fs"                                     ;
import      { resolve                                         } from "node:path"                                   ;
import      { resolveFormatterExecutable, runFormatterProcess } from "@/engine/changes/writing/formatter.ts"       ;
import type { PipelineProcessResult                           } from "@/engine/changes/writing/formatter.ts"       ;
import      { alignApproved                                   } from "@/engine/changes/writing/selective-align.ts" ;
import type { SkippedAlignmentGroup                           } from "@/engine/contracts/alignment.ts"             ;
import type { FormatPipelineOptions                           } from "@/engine/pipeline/options.ts"                ;
import { PipelineError, PipelineSafetyError, operationRecovery } from "@/engine/results/recovery.ts";
import      { alignmentComparisons, representative            } from "@/engine/results/comparison.ts"              ;
import type { Comparison                                      } from "@/engine/results/comparison.ts"              ;

export type { PipelineProcessResult } from "@/engine/changes/writing/formatter.ts";
export type { FormatPipelineResult } from "@/engine/pipeline/08_report.ts";

async function cycle(options: FormatPipelineOptions, working: string, display: string): Promise<{ readonly formatter: PipelineProcessResult | null; readonly formatterChanged: boolean; readonly boxboxChanged: boolean; readonly approvals: readonly string[] }> {
	const adapter                               = adapters[options.language];
	const beforeFormatter                       = readStage(working);
	let formatter: PipelineProcessResult | null = null;
	if (options.formatter) {
		const executable = resolveFormatterExecutable(options.formatter.command, options.root);
		formatter = await runFormatterProcess(executable.path, options.formatter, working, options.root);
		if (formatter.timedOut) throw new Error(`formatter timed out after ${options.formatter.timeoutMs}ms`);
		if (formatter.exitCode !== 0) throw new Error(`formatter failed with exit code ${String(formatter.exitCode)}${formatter.signal ? ` signal ${formatter.signal}` : ""}`);
		if (resolveFormatterExecutable(options.formatter.command, options.root).fingerprint !== executable.fingerprint) throw new PipelineSafetyError("formatter executable changed during operation");
	}
	const afterFormatter = readStage(working);
	verifySource(afterFormatter, options.language);
	const before = afterFormatter.toString("utf8");
	const { syntax, result: checked, analysis } = await analyzeFile({ file: working, language: options.language }, options.root, before);
	if (!analysis) {
		const detail = syntax.diagnostics.join(",");
		throw new PipelineError(`formatter output does not parse: ${detail}`, operationRecovery(display, syntax.status === "error" ? "tool" : "syntax", detail));
	}
	const approvals = approvedGroups(checked, options.registry, options.resolveDocument, display) ;
	if (!readStage(working).equals(afterFormatter)) throw new PipelineSafetyError("working copy changed during approval");
	await adapter.writeStage(options.root, working, display, before, analysis);
	return {
		formatter                                                     ,
		formatterChanged : !beforeFormatter.equals(afterFormatter)    ,
		boxboxChanged    : !afterFormatter.equals(readStage(working)) ,
		approvals                                                     ,
	};
}

/** Applies the optional formatter and BoxBox twice to the working copy to prove a fixed point, then replaces the original exactly once. */
export async function runFormatPipeline(given: FormatPipelineOptions): Promise<FormatPipelineResult> {
	if (given.approvalSelection && !given.alignmentOnly) throw new PipelineSafetyError("An approval request requires alignment-only mode");
	if (given.alignmentOnly && given.formatter) throw new PipelineSafetyError("alignment-only mode cannot execute an external formatter");
	// The working-copy path resolves to its real path, so resolve the root once too and use the same base in every step.
	const options = { ...given, root: realpathSync(resolve(given.root)) };
	if (options.formatter && options.formatter.args.filter(argument => argument === "{file}").length !== 1) throw new Error("formatter args must contain exactly one {file}");
	if (options.formatter && (!Number.isInteger(options.formatter.timeoutMs) || options.formatter.timeoutMs < 1 || options.formatter.timeoutMs > 60_000)) throw new Error("formatter timeoutMs must be an integer from 1 to 60000");
	const { absolute, display } = targetOf(options.root, options.file);
	const initialProvenance     = options.provenance?.();
	let first!: Awaited<ReturnType<typeof cycle>>;
	let comparisons    : Comparison[] = []                      ;
	let expectedOutput!: Buffer                     ;
	let canonicalChanged              = false                   ;
	let alignmentEdits : FormatPipelineResult["alignmentEdits"] ;
	let skippedGroups  : FormatPipelineResult["skippedGroups"]  ;
	const written = await updateFileAtomically(absolute, async ({ initial, working }) => {
		verifySource(initial, options.language, options.approvalSelection);
		const aligned = options.alignmentOnly ? await alignApproved(options, working, display) : undefined;
		if (aligned) {
			skippedGroups = aligned.skippedGroups;
			first = { formatter: null, formatterChanged: false, approvals: aligned.approvals, boxboxChanged: aligned.boxboxChanged };
		} else first = await cycle(options, working, display);
		const firstOutput = readStage(working);
		verifyCandidate(firstOutput, options.approvalSelection);
		canonicalChanged = !firstOutput.equals(initial);
		if (aligned) assertAlignmentOnly(initial, firstOutput, options.language, aligned.originalVerifier);
		if (aligned && !options.dryRun && canonicalChanged) {
			comparisons = alignmentComparisons(display, initial.toString("utf8"), firstOutput.toString("utf8"), aligned.groups);
		}
		if (options.alignmentOnly && (options.dryRun || options.countEditedLines)) {
			const originalLines  = initial.toString("utf8").split(/\r\n|[\r\n\u2028\u2029]/u)     ;
			const candidateLines = firstOutput.toString("utf8").split(/\r\n|[\r\n\u2028\u2029]/u) ;

			const edits = originalLines.flatMap((before, index) => before === candidateLines[index]
				? []
				: [{ line: index + 1, before, after: candidateLines[index]! }]);
			if (options.dryRun) alignmentEdits = edits;
			if (options.countEditedLines && canonicalChanged && !edits.length) throw new PipelineSafetyError("No changed lines for automatic alignment");
			options.countEditedLines?.(edits.length);
		}
		if (options.alignmentOnly) await alignApproved(options, working, display);
		else await cycle(options, working, display);
		verifyFixedPoint(working, firstOutput, display);
		verifyProvenance(options, initialProvenance);
		expectedOutput = options.dryRun ? initial : firstOutput;
		if (options.dryRun) writeStage(working, firstOutput, initial);
	}, {
		expectedOutput: () => expectedOutput,
		beforeCommit: () => {
			options.beforeCommit?.();
			verifyProvenance(options, initialProvenance);
		},
	});
	// A concurrent editor can replace the file after the atomic rename. Omit stale evidence.
	if (written && comparisons.length) {
		try {
			if (!readFileSync(absolute).equals(expectedOutput)) comparisons = [];
		} catch {
			// The write already succeeded. An unavailable target cannot supply a verified example.
			comparisons = [];
		}
	}
	const comparison = written ? representative(comparisons) : undefined;
	if (written) options.collectComparisons?.(comparisons);

	return formatReport({ ...first, file: display, canonicalChanged, written, comparison, alignmentEdits, skippedGroups });
}
