import      { readFileSync, existsSync                           } from "node:fs"                                         ;
import      { join                                 } from "node:path"                                       ;
import      { snapshot, changed, SnapshotTimeout                    } from "@/engine/workflow/guarded-run.ts"                ;
import type { Snapshot                             } from "@/engine/workflow/guarded-run.ts"                ;
import type { FileResult                           } from "@/engine/results/file-result.ts"                 ;
import      { resolveMode                          } from "@/engine/operations/mode.ts"                     ;
import type { Mode                                 } from "@/engine/operations/mode.ts"                     ;
import type { Workflow, SessionInput               } from "@/engine/workflow/session/state.ts"              ;
import      {
              missingPath                        ,
              sessionRoot                        ,
              stateDirectory                     ,
              sessionKey                         ,
              readWorkflow                       ,
              pluginData                         ,
              sessionIdentity
                                                   } from "@/engine/workflow/session/state.ts"              ;
import      {
              authorComparisons                  ,
              sessionRanges                      ,
              snapshotExclusions                 ,
              sessionChanges
                                                   } from "@/engine/workflow/session/baseline.ts"           ;
import type { Inspection                           } from "@/engine/inspection/cache/session-inspection.ts" ;
import      { currentFileHash, inspectSessionFiles } from "@/engine/inspection/cache/session-inspection.ts" ;
import      { recordInspection                     } from "@/engine/results/receipts.ts"                    ;
import      { summarizeInspection                  } from "@/engine/results/summary.ts"                     ;
import type { HookResponse                         } from "@/engine/results/feedback.ts"                    ;
import      { alignmentSummary, claimMarker, sessionFeedback } from "@/engine/results/feedback.ts"           ;
import type { FormatPipelineResult                 } from "@/engine/changes/apply.ts"                        ;

import { representative, type Comparison } from "@/engine/results/comparison.ts";

export interface LifecycleHookOptions {
	readonly previewAlignment? : (root: string, file: string) => Promise<FormatPipelineResult | undefined>      ;
	readonly editHashes?       : Snapshot                                                                       ;
	readonly selectedFiles?    : readonly string[]                                                              ;
	readonly onTimeout?        : () => HookResponse                                                             ;
	readonly approvalReply?    : (root: string, session: string, prompt: string) => Promise<string | undefined> ;
	/** Complete engine/runtime/parser/config/proof identity; null or absence disables reuse. */
	readonly inspectionContext?    : (root: string, files: readonly string[]) => string | null | Promise<string | null>                                                           ;
	readonly conversationFeedback? : boolean                                                                                                                                      ;
	readonly scopedSnapshot?       : (root: string, directory: string, exclusions: ReadonlySet<string>) => Snapshot                                                               ;
	readonly align?                : (root: string, file: string) => Promise<{ readonly written: boolean; readonly edits: number; readonly comparisons?: readonly Comparison[] }> ;
}

type SessionMode = "approval" | "post" | "stop";

export async function runSessionEvent(
	mode      : SessionMode        ,
	event     : string             ,
	given     : string | undefined ,
	readInput : () => SessionInput ,
	inspect   : Inspection         ,
	options   : LifecycleHookOptions
): Promise<HookResponse> {
	const progress : InspectionProgress = { aligned: [], comparisons: [], workflow: "quiet" } ;
	let setting    : Mode               = "check"                                             ;

	try {
		const input = readInput();
		if (mode === "approval" && (input.event !== "UserPromptSubmit" || typeof input.prompt !== "string" || !input.prompt.startsWith("BoxBox "))) {
			return {};
		}
		const identity = sessionIdentity(given, input)                                                    ;
		const root     = options.scopedSnapshot ? identity.root : sessionRoot(identity.root, identity.id) ;
		const id       = identity.id                                                                      ;
		setting = resolveMode(root);
		if (setting === "off") return {};

		if (mode === "approval") {
			const detail = await options.approvalReply?.(root, sessionKey(id), input.prompt as string);
			return detail ? { context: detail } : {};
		}

		const directory  = stateDirectory    (root, id) ;
		const exclusions = snapshotExclusions(root    ) ;

		const baseline = join(directory, "baseline.json");
		return await inspectSessionChanges(
			{ root, directory, exclusions, baseline, setting, event, mode },
			input, inspect, options, progress
		);
	} catch (error) {
		if (mode === "approval") {
			const message = error instanceof Error ? error.message : String(error);
			return { context: `[boxbox] Approval request refused: ${message}` };
		}
		if (error instanceof SnapshotTimeout && options.onTimeout) {
			const response = options.onTimeout()                 ;
			const summary  = alignmentSummary (progress.aligned) ;
			return summary ? { ...response, systemMessage: summary } : response;
		}
		const reason  = `[boxbox] hook error: ${error instanceof Error ? error.message : String(error)}` ;
		const summary = alignmentSummary(progress.aligned)                                               ;
		if (summary) return { systemMessage: summary, context: reason };
		// Explicit modes report infrastructure failures.
		const silent = setting === "auto" && (progress.workflow === "quiet" || mode === "stop");
		if (silent) return {};
		return mode === "stop" ? { systemMessage: reason } : { context: reason };
	}
}

interface SessionPaths {
	readonly root       : string              ;
	readonly directory  : string              ;
	readonly exclusions : ReadonlySet<string> ;
	readonly baseline   : string              ;
	readonly setting    : Mode                ;
	readonly event      : string              ;
}

interface InspectionProgress {
	readonly comparisons : Comparison[]                      ;
	readonly aligned     : { file: string; edits: number }[] ;
	workflow             : Workflow                          ;
}

async function applyApprovedAlignments(
	root           : string                                     ,
	checked        : { file: string; result: FileResult }[]     ,
	after          : Snapshot                                   ,
	progress       : InspectionProgress                         ,
	align          : NonNullable<LifecycleHookOptions["align"]> ,
	inspectCurrent : (file: string, allowCache: boolean) => Promise<FileResult>
): Promise<void> {
	for (const item of checked) {
		if (!item.result.summary.misaligned) continue;
		if (currentFileHash(root, item.file) !== after[item.file]) throw new Error("Source changed before alignment");
		const initial = readFileSync(join(root, item.file), "utf8").split(/\r\n|[\r\n\u2028\u2029]/u);
		let outcome: Awaited<ReturnType<NonNullable<LifecycleHookOptions["align"]>>>;
		try { outcome = await align(root, item.file); }
		catch {
			// A refused public pipeline leaves bytes unchanged; the existing failed check remains the result.
			if (currentFileHash(root, item.file) !== after[item.file]) throw new Error("Source changed during alignment");

			continue;
		}
		if (!outcome.written) continue;
		if (!Number.isSafeInteger(outcome.edits) || outcome.edits < 1) throw new Error(`Alignment callback reported a write without a positive changed-line count for ${item.file}; re-read it`);
		const fingerprint = currentFileHash(root, item.file);
		if (fingerprint === after[item.file]) throw new Error(`Alignment callback reported a write but bytes are unchanged: ${item.file}`);

		progress.aligned.push({ file: item.file, edits: outcome.edits });
		if (outcome.comparisons?.length) {
			const saved = readFileSync(join(root, item.file), "utf8").split(/\r\n|[\r\n\u2028\u2029]/u);
			for (const example of outcome.comparisons) {
				const { startLine, endLine } = example;
				if (example.actor !== "BoxBox" || example.file !== item.file || startLine < 1 || endLine < startLine) continue;
				if (!Number.isSafeInteger(startLine) || !Number.isSafeInteger(endLine) || endLine > saved.length) continue;
				if (endLine - startLine >= 12 || !example.before || example.before.length + example.after.length > 1600) continue;
				if (initial.slice(startLine - 1, endLine).join("\n") !== example.before) continue;
				if (saved.slice(startLine - 1, endLine).join("\n") !== example.after || example.before === example.after) continue;
				progress.comparisons.push(example);
			}
		}
		// Accept only the file the approved callback wrote, never a whole fresh snapshot that could bless another writer.
		after[item.file] = fingerprint;
		item.result = await inspectCurrent(item.file, false);
	}
}

async function inspectSessionChanges(
	session  : SessionPaths & { readonly mode: "post" | "stop" } ,
	input    : SessionInput                                      ,
	inspect  : Inspection                                        ,
	options  : LifecycleHookOptions                              ,
	progress : InspectionProgress
): Promise<HookResponse> {
	const { root, directory, exclusions, baseline, setting, event, mode } = session  ;
	const { aligned                                                     } = progress ;

	if (!existsSync(baseline)) throw new Error("Missing SessionStart baseline. Start a new host session after enabling hooks.");

	if (setting === "auto") progress.workflow = readWorkflow(directory, options.conversationFeedback ? "author" : "quiet");
	const current = () => options.scopedSnapshot ? options.scopedSnapshot(root, directory, exclusions) : snapshot(root, "", {}, [], exclusions);
	// Retry only the read phase, once. Never replay an alignment or publish stale findings.
	const readChanges = async (retry: boolean) => {
		const changes = sessionChanges(root, baseline, exclusions, current, options.selectedFiles);
		const { before, after, files } = changes;
		const inspection = await inspectSessionFiles(root, directory, mode, setting, before, after, files, inspect, options.inspectionContext) ;
		const latest     = current()                                                                                                           ;
		const drift      = changed(after, latest)                                                                                              ;
		if (retry && drift.length && drift.every(file => after[file] && !latest[file])) return null;
		if (drift.length) throw new Error("Source changed during check");

		return { ...changes, inspection };
	};
	const first = await readChanges(true).catch(error => {
		if (missingPath(error)) return null;
		throw error;
	});
	const stable = first ?? await readChanges(false);
	if (!stable) throw new Error("Source changed during check");

	const { before, after, files, inspection                            } = stable     ;
	const { checked, unsupported, deleted, syntaxByFile, inspectCurrent } = inspection ;

	if (setting === "align" && mode === "post" && options.align                                            ) {
		await applyApprovedAlignments(root, checked, after, progress, options.align, inspectCurrent);
		if (changed(after, current()).length) throw new Error("Source changed during alignment");
	}
	if (aligned.length && await inspection.refreshAlignedDependencies(aligned)                             ) {
		if (changed(after, current()).length) throw new Error("Source changed during alignment recheck");
	}
	if (mode === "post" && options.editHashes && (setting === "refactor" || progress.workflow === "author")) {
		for (const { file, result } of checked) {
			const captured = options.editHashes[join(root, file)];
			if (captured === undefined || captured !== (before[file] ?? "") || !after[file]) continue;
			const syntax = syntaxByFile.get(file);
			if (syntax && syntax.status !== "valid") continue;
			progress.comparisons.push(...authorComparisons(root, directory, file, before[file], after[file]!, result.groups));
		}
	}
	const metrics = await inspection.finish();
	if (changed(after, current()).length) throw new Error("Source changed during check");
	const record  = summarizeInspection(event, setting, input.tool, files, checked, unsupported, deleted, aligned) ;
	recordInspection(directory, record, metrics);
	const feedback = sessionFeedback({
		directory, mode, before, after, record, syntaxByFile,
		conversation: options.conversationFeedback,
		comparison: representative(progress.comparisons.filter(example =>
			example.actor === "agent" || checked.some(item => item.file === example.file && item.result.groups.some(group =>
				group.state === "PASS" && group.kind === example.kind
				&& group.startLine === example.startLine && group.endLine === example.endLine
			))
		)),
		changedRanges(file) {
			const ranges = sessionRanges(root, directory, file, before[file]);
			return ranges.length && currentFileHash(root, file) !== after[file] ? [] : ranges;
		},
		currentWorkflow() {
			progress.workflow = readWorkflow(directory, options.conversationFeedback ? "author" : "quiet");
			return progress.workflow;
		}
	});
	const preview = options.previewAlignment ;
	const data    = pluginData()             ;
	if (!feedback.context || !preview || !data || !options.conversationFeedback || mode !== "post"
		|| setting !== "auto" || progress.workflow !== "author" || checked.length !== 1) return feedback;

	const { file, result } = checked[0]!;
	const candidates = result.groups.filter(group => group.state === "FIXABLE") ;
	const group      = candidates[0]                                            ;
	const marker     = join(data, "hooks", "first-alignment-offer")             ;
	if (existsSync(marker) || candidates.length !== 1 || !group || result.summary.refused
		|| options.editHashes?.[join(root, file)] !== (before[file] ?? "")) return feedback;

	try {
		const ranges = sessionRanges(root, directory, file, before[file]);
		const touchesGroup = ranges.some(({ start, end }) => group.rowLines
			? group.rowLines.some(line => line >= start && line <= end)
			: group.startLine <= end && group.endLine >= start);
		if (!touchesGroup || currentFileHash(root, file) !== after[file]) return feedback;

		const proposal = await preview(root, file) ;
		const lines    = proposal?.alignmentEdits  ;
		const key      = proposal?.approvals[0]    ;
		if (!lines?.length || !key || proposal.approvals.length !== 1 || proposal.skippedGroups?.length
			|| lines.some(({ line }) => line < group.startLine || line > group.endLine || (group.rowLines && !group.rowLines.includes(line)))
			|| currentFileHash(root, file) !== after[file] || !claimMarker(marker)) return feedback;

		const offer = `[boxbox] First alignment offer: ${JSON.stringify(file)} L${group.startLine}-${group.endLine}. A verified read-only preview found ${lines.length} horizontal whitespace changes under ${JSON.stringify(key)}. At the end of the current task, ask once in the user's language if they want to see the preview. If they do, regenerate the Align dry-run for this file and show its diff. Use the existing alignment approval flow for any application.`;
		return { ...feedback, context: `${feedback.context}\n${offer}` };
	} catch {
		// An optional first offer must not suppress ordinary inspection feedback.
		return feedback;
	}
}
