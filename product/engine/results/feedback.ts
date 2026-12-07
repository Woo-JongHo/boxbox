import      { createHash                                    } from "node:crypto"                     ;
import      { closeSync, openSync, realpathSync             } from "node:fs"                         ;
import      { isAbsolute, join, relative, resolve           } from "node:path"                       ;
import type { FileResult, ResultGroup                       } from "@/engine/results/file-result.ts" ;
import type { SyntaxValidation                              } from "@/engine/inspection/syntax.ts"   ;
import type { LifecycleReceiptV2                            } from "@/engine/results/receipts.ts"    ;
import      { mergeRecovery, renderRecovery, resultRecovery } from "@/engine/results/recovery.ts"    ;

export interface HookResponse {
	readonly context?: string;
	readonly systemMessage?: string;
}

function claimMarker(marker: string): boolean {
	let descriptor: number;
	try { descriptor = openSync(marker, "wx", 0o600); }
	catch (error) {
		if (error instanceof Error && "code" in error && error.code === "EEXIST") return false;
		throw error;
	}
	closeSync(descriptor);

	return true;
}

export function lifecyclePostFingerprint(setting: string, source: Record<string, string>): string {
	const entries = Object.entries(source).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);

	return createHash("sha256").update(setting).update("\0").update(JSON.stringify(entries)).digest("hex");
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
	directory: string, before: Readonly<Record<string, string>>, after: Readonly<Record<string, string>>,
	workflow: Exclude<Workflow, "quiet">, changedRanges: (file: string) => readonly Range[],
	checked: LifecycleReceiptV2["checked"], syntaxByFile: ReadonlyMap<string, SyntaxValidation>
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


export function alignmentMessage(aligned: LifecycleReceiptV2["aligned"]): string {
	return aligned.length ? ` Aligned ${aligned.map(item => `${item.file} (${item.edits} changed lines)`).join(", ")}; re-read before editing.` : "";
}

interface FeedbackContext {
	readonly root            : string                                                    ;
	readonly directory       : string                                                    ;
	readonly mode            : "post" | "stop"                                           ;
	readonly input           : { readonly cwd?: unknown; readonly editedFile?: unknown } ;
	readonly before          : Readonly<Record<string, string>>                          ;
	readonly after           : Readonly<Record<string, string>>                          ;
	readonly receipt         : string                                                    ;
	readonly record          : LifecycleReceiptV2                                        ;
	readonly metrics         : { readonly inspected: number; readonly reused: number }   ;
	readonly syntaxByFile    : ReadonlyMap<string, SyntaxValidation>                     ;
	readonly currentWorkflow : () => Workflow                                            ;
	readonly changedRanges   : (file: string) => readonly Range[]                        ;
}

export function sessionFeedback(context: FeedbackContext): HookResponse {
	const { root, directory, mode, input, before, after, receipt, record, metrics, syntaxByFile, changedRanges } = context;
	const { state, mode: setting, event, checked, aligned, coverage: { groups, filesWithGroups } } = record;
	const { inspected, reused } = metrics;

	const edited   = input.editedFile                                                          ;
	const editBase = typeof input.cwd === "string" && isAbsolute(input.cwd) ? input.cwd : root ;
	let editPath   = typeof edited === "string" ? resolve(editBase, edited) : root             ;
	try { editPath = realpathSync(editPath); }
	catch { /* Deleted or unavailable edit targets retain their lexical scope; inspection is unchanged. */ }
	const editRelative = relative(root, editPath)                                                                                                                                                                                                                         ;
	const outside      = editRelative === ".." || editRelative.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) || isAbsolute(editRelative)                                                                                                                   ;
	const scope        = outside ? " Edited file is outside the session project; only session changes were checked." : ""                                                                                                                                                 ;
	const attention    = checked.filter(item => item.result.summary.misaligned || item.result.summary.refused).map(item => item.file)                                                                                                                                     ;
	const names        = attention.length ? ` attention=${attention.slice(0, 3).join(",")}${attention.length > 3 ? `,+${attention.length - 3}` : ""};` : ""                                                                                                               ;
	const recovery     = mergeRecovery(checked.map(item => resultRecovery(item.result, item.file)))                                                                                                                                                                       ;
	const recoveryText = recovery.issues.length ? ` Recovery:\n${renderRecovery(recovery)}` : ""                                                                                                                                                                          ;
	const reason       = `[boxbox] ${event}: ${state}; checked=${checked.length}, inspected=${inspected}, reused=${reused}, groups=${groups}, filesWithGroups=${filesWithGroups}. ${receipt} mode=${setting};${names}${alignmentMessage(aligned)}${scope}${recoveryText}` ;

	if (setting === "auto") {
		const workflow = context.currentWorkflow();
		const note = mode === "post" && workflow !== "quiet"
			? sessionNotes(directory, before, after, workflow, changedRanges, checked, syntaxByFile) : "";
		const detail = note && recoveryText ? `${note}${recoveryText}` : note;
		return detail ? { context: detail } : {};
	}

	// Explicit inspection modes keep their established receipts and scope messages.
	if (mode === "post" && state === "FAIL" && aligned.length === 0
		&& !claimMarker(join(directory, `post-reported-${lifecyclePostFingerprint(setting, after)}`))) {
		return {};
	}

	return mode === "stop" ? { systemMessage: reason } : { context: reason };
}
