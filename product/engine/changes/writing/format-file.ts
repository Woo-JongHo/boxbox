import      { createHash                                        } from "node:crypto"                                ;
import      { resolveMode                                       } from "@/engine/operations/mode.ts"                ;
import      { readFileSync                                      } from "node:fs"                                    ;
import      {
              detectFormatters                                ,
              formatterAffects                                ,
              formatterConfigured                             ,
              formatterWarning
                                                                } from "@/engine/operations/formatter-detection.ts" ;
import      { runFormatPipeline                                 } from "@/engine/changes/writing/apply.ts"                  ;
import      { AlignmentSelectionError                           } from "@/engine/changes/writing/selective-align.ts"        ;
import      { validateSyntax                                    } from "@/engine/pipeline/02_parse.ts"              ;
import      { resolveConfig                                     } from "@/engine/operations/config.ts"              ;
import      { errorRecovery, operationRecovery, skippedRecovery } from "@/engine/results/recovery.ts"               ;
import type { FileWorkflowRequest                               } from "@/engine/workflow/file-request.ts"          ;
import      { CommandError, messageOf                           } from "@/engine/workflow/file-request.ts"          ;
import      {
              assertRoot                                      ,
              projectForFile                                  ,
              insideRoot                                      ,
              resolveFileTarget
                                                                } from "@/engine/workflow/targets.ts"               ;
import      { preparedPipelineContext                           } from "@/engine/rules/approval/approval-context.ts"         ;

import type { Comparison                                        } from "@/engine/results/comparison.ts"             ;

/** Hook alignment uses the same approved horizontal-only pipeline as explicit Align, with no formatter or secondary stdout. */
export async function alignApprovedHook(root: string, file: string, edit?: { lines: ReadonlySet<number>; hash: string }): Promise<{ readonly written: boolean; readonly edits: number; readonly comparisons?: readonly Comparison[] }> {
	const scope   = projectForFile(assertRoot(root), file) ;
	const project = scope.root                             ;
	const parsed  = resolveFileTarget(project, scope.file) ;
	const config  = resolveConfig(project)                 ;
	if (!config.effective.languages.includes(parsed.language)) throw new CommandError("LANGUAGE_DISABLED", `${parsed.language} is not enabled by the effective configuration`);
	const context = preparedPipelineContext(project, config.fingerprint) ;
	const target  = insideRoot             (project, parsed.file       ) ;
	const initial = readFileSync           (target                     ) ;
	if (edit && (createHash("sha256").update(initial).digest("hex") !== edit.hash
		|| config.effective.formatters[parsed.language]
		|| detectFormatters(project).some(item => formatterAffects(item, parsed.language)))) return { written: false, edits: 0 };
	const unchanged = (): void => {
		if (!readFileSync(target).equals(initial)) throw new Error("Source changed after alignment preview");
		if (edit && (resolveMode(root) !== "auto" || detectFormatters(project).some(item => formatterAffects(item, parsed.language)))) {
			throw new Error("Automatic alignment policy changed");
		}
	};
	const options = { ...context, editedLines: edit?.lines, root: project, file: parsed.file, language: parsed.language, alignmentOnly: true, beforeCommit: unchanged } ;
	// Preserve the explicit full-file preview and its source drift check.
	if (!edit) {
		const preview = await runFormatPipeline({ ...options, dryRun: true });
		unchanged();
		context.provenance?.();
		if (!preview.canonicalChanged) return { written: false, edits: 0 };
		if (!preview.alignmentEdits?.length) throw new Error("Alignment preview did not report changed physical lines");
	}
	// Count actual candidate edits inside the guarded transaction. The pipeline still verifies both passes.
	let edits                              = 0  ;
	let comparisons: readonly Comparison[] = [] ;
	const applied = await runFormatPipeline({
		...options,
		countEditedLines   : count => { edits = count; }        ,
		collectComparisons : items => { comparisons = items; } ,
	});
	if (!applied.written) unchanged();
	return {
		written: applied.written,
		edits: applied.written ? edits : 0,
		...(comparisons.length ? { comparisons } : {}),
	};
}

export async function formatFile(parsed: FileWorkflowRequest, root: string, alignmentOnly = false) {
	const command   = alignmentOnly ? "align" : "format"                           ;
	const errorCode = alignmentOnly ? "ALIGN_NOT_ELIGIBLE" : "FORMAT_NOT_ELIGIBLE" ;
	const resolved  = resolveConfig(root)                                          ;
	if (!resolved.effective.languages.includes(parsed.language)) throw new CommandError("LANGUAGE_DISABLED", `${parsed.language} is not enabled by the effective configuration`);
	const formatter = alignmentOnly ? undefined : resolved.effective.formatters[parsed.language] ;
	const context   = preparedPipelineContext(root, resolved.fingerprint)                        ;
	if (context.registry.conventions.length === 0) throw new CommandError(errorCode, `${command} refused: approval registry is empty`);
	if (!alignmentOnly && formatter) {
		const syntax = await validateSyntax({ root, file: parsed.file, language: parsed.language });
		if (syntax.status !== "valid") throw new CommandError(errorCode, `format refused: syntax ${syntax.status}: ${syntax.diagnostics.join("; ")}`, undefined, operationRecovery(parsed.file, syntax.status === "invalid" ? "syntax" : "tool", syntax.diagnostics.join("; ")));
	}
	const warnings = detectFormatters(root).filter(detected => formatterAffects(detected, parsed.language) && !formatterConfigured(detected, formatter)).map(formatterWarning);
	try {
		const result = await runFormatPipeline({
			root                       ,
			file     : parsed.file     ,
			language : parsed.language ,
			...(formatter ? { formatter } : {}),
			registry        : context.registry        ,
			resolveDocument : context.resolveDocument ,
			dryRun          : parsed.dryRun           ,
			alignmentOnly                        ,
			provenance      : context.provenance ,
		});
		const output = { schemaVersion: 1, tool: "boxbox", command, ok: true, dryRun: parsed.dryRun, formatEligible: true, ...result, warnings,
			...(alignmentOnly ? { mode: "align", horizontalWhitespaceOnly: true } : {}),
			...(result.skippedGroups?.length ? { recovery: skippedRecovery(parsed.file, result.skippedGroups) } : {}),
		};
		return output;
	} catch (error) {
		const skippedGroups = error instanceof AlignmentSelectionError ? error.skippedGroups : undefined;
		const recovery = skippedGroups ? skippedRecovery(parsed.file, skippedGroups)
			: errorRecovery(parsed.file, error);
		throw new CommandError(errorCode, `${command} refused: ${messageOf(error)}`, skippedGroups, recovery);
	}
}
