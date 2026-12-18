import      { createHash                                    } from "node:crypto"                     ;
import      { closeSync, openSync                            } from "node:fs"                         ;
import      { dirname, join                                 } from "node:path"                       ;
import type { FileResult, ResultGroup                       } from "@/engine/results/file-result.ts" ;
import type { SyntaxValidation                              } from "@/engine/inspection/syntax.ts"   ;
import      { colorEnabled                                  } from "@/engine/operations/mode.ts"     ;
import type { LifecycleReceiptV2                            } from "@/engine/results/receipts.ts"    ;
import      { mergeRecovery, renderRecovery, resultRecovery } from "@/engine/results/recovery.ts"    ;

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
		const fingerprint = createHash("sha256").update(JSON.stringify([workflow, file, after[file], syntax, rows])).digest("hex");
		if (claimMarker(join(directory, `note-${fingerprint}`))) notes.push({ file, syntax, rows });
	}
	notes.sort((a, b) => Number(Boolean(b.syntax)) - Number(Boolean(a.syntax)));
	if (notes.length === 0) return "";

	const labels = notes.slice(0, 5).map(({ file, syntax, rows }) => {
		const location = JSON.stringify(file);
		if (syntax) return `${location} ${syntax}`;
		const groups = rows.slice(0, 3).map(group => `L${group.startLine}-${group.endLine} (${group.state}, ${group.kind})`);
		if (rows.length > groups.length) groups.push(`+${rows.length - groups.length} ranges`);
		return `${location} ${groups.join(", ")}`;
	});
	if (notes.length > labels.length) labels.push(`+${notes.length - labels.length} files`);
	const hint = notes.some(note => note.syntax) ? "Review syntax diagnostics first."
		: workflow === "author" ? "Review the row shape on the changed lines." : "Use align --dry-run to preview approved changes.";
	return `[boxbox] ${labels.join(". ")}. ${hint}`;
}


export function alignmentSummary(aligned: LifecycleReceiptV2["aligned"]): string | undefined {
	if (aligned.length === 0) return undefined;

	const folders = new Set(aligned.map(item => dirname(item.file)))       ;
	const lines   = aligned.reduce((total, item) => total + item.edits, 0) ;

	// A horizontal-only replacement preserves the number of physical lines.
	const added   = `+${lines}`                                                                             ;
	const removed = `−${lines}`                                                                             ;
	const term    = process.env.TERM                                                                        ;
	const color   = process.env.PLUGIN_DATA && term && term !== "dumb" && colorEnabled()                    ;
	const diff    = color ? `\x1b[32m${added}\x1b[0m / \x1b[31m${removed}\x1b[0m` : `${added} / ${removed}` ;

	return [
		"┌─ BoxBox alignment",
		`│ Folders  ${folders.size} affected`,
		`│ Files    ${aligned.length} updated`,
		`│ Code     ${lines} lines changed (${diff})`,
		"└─",
	].join("\n");
}

interface FeedbackContext {
	readonly directory       : string                                ;
	readonly mode            : "post" | "stop"                       ;
	readonly before          : Readonly<Record<string, string>>      ;
	readonly after           : Readonly<Record<string, string>>      ;
	readonly record          : LifecycleReceiptV2                    ;
	readonly syntaxByFile    : ReadonlyMap<string, SyntaxValidation> ;
	readonly currentWorkflow : () => Workflow                        ;
	readonly changedRanges   : (file: string) => readonly Range[]    ;
}

export function sessionFeedback(context: FeedbackContext): HookResponse {
	const { directory, mode, before, after, record, syntaxByFile, changedRanges } = context;
	const { mode: setting, checked, aligned } = record;
	const summary = alignmentSummary(aligned);
	if (summary) {
		const files    = aligned.map(item => JSON.stringify(item.file)).join(", ")                  ;
		const recovery = mergeRecovery(checked.map(item => resultRecovery(item.result, item.file))) ;
		const detail   = `[boxbox] Re-read updated files before editing: ${files}.`                 ;
		return { systemMessage: summary, context: recovery.issues.length ? `${detail} Recovery:\n${renderRecovery(recovery)}` : detail };
	}

	if (setting !== "auto" || mode !== "post") return {};

	const workflow = context.currentWorkflow();
	if (workflow === "quiet")                  return {};

	const note = sessionNotes(directory, before, after, workflow, changedRanges, checked, syntaxByFile);
	if (!note)                                 return {};

	const recovery = mergeRecovery(checked.map(item => resultRecovery(item.result, item.file)));
	return { context: recovery.issues.length ? `${note} Recovery:\n${renderRecovery(recovery)}` : note };
}
