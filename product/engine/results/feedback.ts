import      { createHash                                    } from "node:crypto"                             ;
import      { closeSync, openSync                           } from "node:fs"                                 ;
import      { join                                          } from "node:path"                               ;
import type { FileResult, ResultGroup                       } from "@/engine/results/file-result.ts"         ;
import type { SyntaxValidation                              } from "@/engine/inspection/syntax.ts"           ;
import type { LifecycleReceiptV2                            } from "@/engine/results/receipts.ts"            ;
import      { mergeRecovery, renderRecovery, resultRecovery } from "@/engine/results/recovery.ts"            ;
import      { authoringReadiness                            } from "@/engine/results/authoring-readiness.ts" ;

import { comparisonNotice } from "@/engine/results/comparison.ts";

export interface HookResponse {
	readonly context?: string;
	readonly systemMessage?: string;
}

export function claimMarker(marker: string): boolean {
	let descriptor: number;
	try { descriptor = openSync(marker, "wx", 0o600); }
	catch (error) {
		if (error instanceof Error && "code" in error && error.code === "EEXIST") return false;
		throw error;
	}
	closeSync(descriptor);

	return true;
}

interface Range {
	readonly start: number;
	readonly end: number;
}

type Workflow = "author" | "align" | "quiet";

function findingsOnRows(group: ResultGroup, ranges: readonly Range[]): boolean {
	if (group.state === "PASS" || group.kind === "syntax") return false;
	return ranges.some(({ start, end }) => group.rowLines
		? group.rowLines.some(line => line >= start && line <= end)
		: group.startLine <= end && group.endLine >= start);
}

function syntaxLabel(syntax: SyntaxValidation | undefined, isNew: boolean, ranges: readonly Range[], result: FileResult): string | undefined {
	if (!syntax) {
		const refusal = result.groups.find(group => group.kind === "syntax");
		if (!refusal?.reason) return refusal && isNew ? "syntax diagnostics" : undefined;
		syntax = { status: "invalid", tool: result.parse.tool, diagnostics: refusal.reason.split("; ") };
	}
	if (syntax.status === "valid") return undefined;
	if (syntax.status === "error") return "parser error";
	const lines   = syntax.diagnostics.map   (value => /^(\d+):/u.exec(value)?.[1] ?? /\bline\s+(\d+)\b/iu.exec(value)?.[1]                ) ;
	const touched = lines             .filter(line => line && ranges.some(({ start, end }) => Number(line) >= start && Number(line) <= end)) ;
	if (touched.length)            return `syntax error L${[...new Set(touched)].slice(0, 3).join(", L")}`;
	return isNew ? "syntax error" : undefined;
}

interface FindingNote {
	readonly file    : string                 ;
	readonly syntax? : string                 ;
	readonly rows    : readonly ResultGroup[] ;
}

function sessionNotes(
	directory     : string                             ,
	before        : Readonly<Record<string, string>>   ,
	after         : Readonly<Record<string, string>>   ,
	workflow      : Exclude<Workflow, "quiet">         ,
	changedRanges : (file: string) => readonly Range[] ,
	checked       : LifecycleReceiptV2["checked"]      ,
	syntaxByFile  : ReadonlyMap<string, SyntaxValidation>
): string {
	const notes: FindingNote[] = [];
	for (const { file, result } of checked) {
		if (!result.groups.some(group => group.state !== "PASS")) continue;
		const ranges = changedRanges(file);

		const syntax = ranges.length ? syntaxLabel(syntaxByFile.get(file), before[file] === undefined, ranges, result) : undefined ;
		const rows   = result.groups.filter(group => findingsOnRows(group, ranges))                                                ;
		if (!syntax && !rows.length) continue;
		const fingerprint = createHash("sha256").update(JSON.stringify([workflow, file, syntax, syntax ? after[file] : rows.map(row => [row.kind, row.semanticKind, row.state, row.startLine, row.endLine, row.reason])])).digest("hex");
		if (claimMarker(join(directory, `note-${fingerprint}`))) notes.push({ file, syntax, rows });
	}
	notes.sort((a, b) => Number(Boolean(b.syntax)) - Number(Boolean(a.syntax)));
	if (notes.length === 0) return "";

	const labels = notes.slice(0, 1).map(({ file, syntax, rows }) => {
		const location = JSON.stringify(file);
		if (syntax) return `${location} ${syntax}`;
		const groups = rows.slice(0, 1).map(group => `L${group.startLine}-${group.endLine} (${group.state}, ${group.kind === "structure" ? group.semanticKind ?? group.kind : group.kind})`);
		if (rows.length > groups.length) groups.push(`+${rows.length - groups.length} ranges`);
		return `${location} ${groups.join(", ")}`;
	});
	if (notes.length > labels.length) labels.push(`+${notes.length - labels.length} files`);
	if (workflow === "align" && !notes[0]!.syntax && notes[0]!.rows[0]?.state === "FIXABLE") {
		return `[boxbox] ${labels.join(". ")}. Preview with align --dry-run.`;
	}
	const hint = notes.some(note => note.rows.some(group => group.kind === "structure"))
		? " Check Python with --source --authoring." : "";
	return `[boxbox] ${labels.join(". ")}.${hint}`;
}

/** A bounded read-only Stop reminder; it never blocks the host or applies a structural edit. */
function authoringStopFeedback(context: FeedbackContext): HookResponse {
	if (context.record.mode !== "auto" || context.currentWorkflow() !== "author") return {};
	const pending = context.record.checked.flatMap(({ file, result }) => {
		if (result.language !== "python")                                         return [];
		const ranges      = context.changedRanges(file)                                                                                     ;
		const groups      = result.groups.filter(group => group.kind === "structure" && findingsOnRows(group, ranges))                      ;
		const unsupported = result.unsupported?.filter(row => ranges.some(range => row.line >= range.start && row.line <= range.end)) ?? [] ;
		if (!groups.length && !unsupported.length)                                return [];
		const scoped    = { ...result, groups, unsupported, summary: { ...result.summary, groups: groups.length, misaligned: 0, edits: 0, refused: 0, suggested: groups.length } } ;
		const readiness = authoringReadiness(scoped, context.syntaxByFile.get(file)?.status ?? "valid")                                                                            ;
		return [{ file, readiness, ranges: groups.map(group => [group.startLine, group.endLine]), source: context.after[file] }];
	});
	if (!pending.length)                                                          return {};
	const fingerprint = createHash("sha256").update(JSON.stringify(pending)).digest("hex");
	if (!claimMarker(join(context.directory, `authoring-stop-${fingerprint}`)))   return {};
	const files = pending.slice(0, 5).map(item => JSON.stringify(item.file)).join(", ");
	return { systemMessage: `[boxbox] Authoring review required for changed Python ranges: ${files}. Rerun check --source --authoring; resolve findings or explicitly report retained/unverified ranges. Do not claim complete authoring coverage from zero alignment edits. This reminder is read-only.` };
}


function counted(count: number, noun: string): string {
	return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

export function alignmentSummary(aligned: LifecycleReceiptV2["aligned"]): string | undefined {
	if (!aligned.length) return undefined;
	const lines = aligned.reduce((total, item) => total + item.edits, 0);
	return `[boxbox] Aligned spacing on ${counted(lines, "line")} in ${counted(aligned.length, "file")}.`;
}

function inspectionOutcome(record: LifecycleReceiptV2): string {
	if (record.state === "FAIL") {
		const refused   = record.checked.some  (item => item.result.summary.refused > 0           ) ;
		const remaining = record.checked.reduce((n, item) => n + item.result.summary.misaligned, 0) ;
		if (refused) return "Some changes were refused. Review the reported ranges.";
		if (remaining) return `${counted(remaining, "group")} still ${remaining === 1 ? "needs" : "need"} alignment.`;
		return "Some ranges need review.";
	}
	const descriptions = {
		PASS         : "Checked groups are aligned."       ,
		UNSUPPORTED  : "Some files could not be checked."  ,
		SUGGEST      : "Layout suggestions are available." ,
		NO_GROUPS    : "No comparable groups found."       ,
		DELETED_ONLY : "Only deletions were recorded."     ,
		NO_CHANGES   : "No changes found."
	};
	return descriptions[record.state];
}

interface FeedbackContext {
	readonly comparison?     : import("@/engine/results/comparison.ts").Comparison ;
	readonly conversation?   : boolean                                             ;
	readonly directory       : string                                              ;
	readonly mode            : "post" | "stop"                                     ;
	readonly before          : Readonly<Record<string, string>>                    ;
	readonly after           : Readonly<Record<string, string>>                    ;
	readonly record          : LifecycleReceiptV2                                  ;
	readonly syntaxByFile    : ReadonlyMap<string, SyntaxValidation>               ;
	readonly currentWorkflow : () => Workflow                                      ;
	readonly changedRanges   : (file: string) => readonly Range[]                  ;
}

function inspectionFeedback(context: FeedbackContext): string {
	const { directory, record, after } = context;
	if (!record.files.length)                                                                         return "";
	if (record.mode === "auto" && (context.currentWorkflow() === "quiet" || record.state !== "FAIL")) return "";

	const files       = record.files.map(file => [file, after[file]])                                                 ;
	const fingerprint = createHash("sha256").update(JSON.stringify([record.mode, record.state, files])).digest("hex") ;
	if (!claimMarker(join(directory, `inspection-${fingerprint}`)))                                   return "";

	return [
		`[boxbox] Checked ${counted(record.checked.length, "file")}.`,
		inspectionOutcome(record),
		record.unsupported.length ? `${record.unsupported.length} unsupported.` : "",
		record.deleted.length ? `${record.deleted.length} deleted.` : "",
	].filter(Boolean).join(" ");
}

export function sessionFeedback(context: FeedbackContext): HookResponse {
	const { directory, mode, before, after, record, syntaxByFile, changedRanges, conversation } = context;
	const { mode: setting, checked, aligned } = record;
	const showExample   = process.env.BOXBOX_SHOW_EXCERPTS === "1"                                                         ;
	const authorExample = context.comparison?.actor === "agent"                ? comparisonNotice(context.comparison) : "" ;
	const inspectionNote = conversation && mode === "post"
		? [inspectionFeedback(context), authorExample].filter(Boolean).join("\n") : "";
	const summary        = alignmentSummary(aligned)                                          ;
	if (summary) {
		const files    = aligned.map(item => JSON.stringify(item.file)).join(", ")                            ;
		const recovery = mergeRecovery(checked.map(item => resultRecovery(item.result, item.file)))           ;
		const detail   = `[boxbox] Re-read updated files before editing: ${files}.`                           ;
		const message  = recovery.issues.length ? `${detail} Recovery:\n${renderRecovery(recovery)}` : detail ;
		if (conversation && mode === "post") {
			const evidence  = showExample && context.comparison ? " " + comparisonNotice(context.comparison) : ""                    ;
			const remaining = record.state === "PASS" ? "" : " " + inspectionOutcome(record)                                         ;
			const review    = checked.some(item => item.result.summary.refused) ? " Review refused ranges with check --source." : "" ;
			return { context: `${summary}${remaining} Re-read ${files} before editing.${review}${evidence}` };
		}
		return { systemMessage: summary, context: message };
	}

	if (mode === "stop")      return authoringStopFeedback(context);
	if (mode !== "post")      return {};

	if (setting !== "auto")   return inspectionNote ? { context: inspectionNote } : {};

	const workflow = context.currentWorkflow();
	if (workflow === "quiet") return {};

	const note = sessionNotes(directory, before, after, workflow, changedRanges, checked, syntaxByFile);
	if (!note)                return authorExample ? { context: authorExample } : {};

	if (workflow === "align") return { context: note };
	if (conversation)         return { context: [note, authorExample].filter(Boolean).join("\n") };
	const recovery = mergeRecovery(checked.map(item => resultRecovery(item.result, item.file)));
	return { context: [inspectionNote, recovery.issues.length ? `${note} Recovery:\n${renderRecovery(recovery)}` : note].filter(Boolean).join("\n") };
}
