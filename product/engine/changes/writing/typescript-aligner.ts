import type { SourceFile                       } from "typescript/unstable/ast"                                        ;
import      { readUtf8                         } from "@/engine/pipeline/01_load.ts"                                   ;
import      {
              PipelineSafetyError         ,
              typeScriptWriteFailure
                                          } from "@/engine/results/recovery.ts"                                 ;
import      { updateFileAtomically, writeStage } from "@/engine/pipeline/07_apply.ts"                                  ;
import      { ROW_KINDS                        } from "@/engine/languages/typescript/03_detect/check-order.ts"         ;
import      { syntaxKindName                   } from "@/engine/languages/typescript/03_detect/grid-tokens.ts"         ;
import      {
              applyEdits                ,
              collectFileGroups         ,
              editsOverlap              ,
              fileResult
                                          } from "@/engine/languages/typescript/04_plan/align.ts"               ;
import type { TableGroup                       } from "@/engine/languages/typescript/04_plan/align.ts"                 ;
import      { displayColumn                    } from "@/engine/languages/typescript/03_detect/grid-kinds.ts"          ;
import      {
              loadSourceFile            ,
              repositoryFile            ,
              syntacticDiagnostics
                                          } from "@/engine/languages/typescript/02_parse/load-source-file.ts"    ;
import      {
              preservesTokens           ,
              preservesTokensWithBreaks
                                          } from "@/engine/languages/typescript/06_verify/token-preservation.ts"  ;
import      { compareTypeScriptLayout          } from "@/engine/languages/typescript/06_verify/layout-preservation.ts" ;
import      { envelope                         } from "@/engine/contracts/file-result.ts"                              ;
import type { ResultParse                      } from "@/engine/contracts/file-result.ts"                              ;

interface Arguments {
	readonly file        : string             ;
	readonly write       : boolean            ;
	readonly minRows     : number             ;
	readonly explainLine : number | undefined ;
	readonly json        : boolean            ;
}

function parseArguments(raw: readonly string[]): Arguments {
	const write        = raw.includes("--write");
	const minRowsIndex = raw.indexOf("--min-rows");
	const explainIndex = raw.indexOf("--explain");
	const minRows      = minRowsIndex < 0 ? 3 : Number(raw[minRowsIndex + 1]);
	const explainLine  = explainIndex < 0 ? undefined : Number(raw[explainIndex + 1]);
	if (
		raw[0] !== "--file"
		|| !raw[1]
		|| (!Number.isInteger(minRows)
		|| minRows < 3)
		|| (explainLine !== undefined && !Number.isInteger(explainLine))
	) {
		throw new Error("usage: 07_align-tables.ts --file <repository TypeScript file> [--write] [--min-rows 3] [--explain <line>] [--json]");
	}
	return { file: raw[1], write, minRows, explainLine, json: raw.includes("--json") };
}

function errorMessage(value: unknown): string {
	return value instanceof Error ? value.message : String(value);
}

/** Most passes one --write may take before the output must stop changing. */
const MAX_PASSES = 5;

export interface StagedPasses {
	readonly apply  : (working: string, pass: number) => Promise<boolean> ;
	readonly verify : (working: string) => Promise<boolean>               ;
}

/** Repeats passes changing only the working copy, then separately confirms a stable state. */
export async function runStagedPasses(working: string, passes: StagedPasses, maximum = MAX_PASSES): Promise<number> {
	for (let pass = 1; pass <= maximum; pass += 1) {
		if (!await passes.apply(working, pass)) return pass;
	}
	if (await passes.verify(working)) return maximum;
	throw new Error(`alignment did not converge within ${maximum} passes: ${working}`);
}

export type StagedDiagnostics = (text: string) => Promise<readonly string[]>;

/** After writing the working copy, throws and blocks the commit if fresh diagnostics differ or the parser fails. */
export async function writeDiagnosedOutput(working: string, beforeText: string, output: string, diagnostics: StagedDiagnostics, displayPath = working): Promise<void> {
	const before = await diagnostics(beforeText);
	writeStage(working, beforeText, output);
	const after = await diagnostics(output);
	if (before.join("|") !== after.join("|")) {
		throw new Error(`aligned output parses differently (before ${before.join(",") || "none"}, after ${after.join(",") || "none"}); nothing written: ${displayPath}`);
	}
}

/** Applies one pass through the token gate and the re-parse gate to a temporary working file. */
async function writeGroups(root: string, workingRelative: string, displayRelative: string, source: SourceFile, groups: readonly TableGroup[]): Promise<boolean> {
	const text  = source.text;
	const edits = groups.flatMap(group => group.edits).sort((left, right) => left.start - right.start);
	for (let index = 1; index < edits.length; index += 1) {
		if (editsOverlap(edits[index - 1]!, edits[index]!)) throw new Error(`alignment edits overlap: ${displayRelative}`);
	}
	const output = applyEdits(text, edits);
	if (output === text) return false;
	// Vertical rows may insert line breaks; every other edit is whitespace-only between tokens on one line.
	const preserved = groups.some(group => group.vertical > 0) ? preservesTokensWithBreaks(text, output, source) : preservesTokens(text, output, source);
	if (!preserved) throw new Error(`combined alignment edits change more than whitespace; nothing written: ${displayRelative}`);
	// Compares before and after with a fresh server while keeping the working copy's original path effects (JSX extension, project settings).
	const absolute = `${root}/${workingRelative}`;
	const layout   = await compareTypeScriptLayout(root, absolute, text, output);
	if (layout.status !== "preserved") throw new Error(`aligned output failed layout preservation (${layout.status}: ${layout.reason}); nothing written: ${displayRelative}`);
	await writeDiagnosedOutput(absolute, text, output, value => syntacticDiagnostics(root, absolute, value), displayRelative);
	return true;
}

function requireSourceBytes(absolute: string, source: SourceFile): void {
	const text = readUtf8(absolute);
	if (text.startsWith("\uFEFF")) throw new PipelineSafetyError("Unsupported TypeScript source encoding: UTF-8 BOM");
	if (source.text !== text) throw new PipelineSafetyError("TypeScript source differs from the working copy");
}

/** The transaction owner supplies the working file. Every pass checks the exact bytes the parser saw. */
async function alignStage(root: string, file: string, display: string, minRows: number): Promise<number> {
	const { absolute, relative } = repositoryFile(root, file);
	const inspect = async () => {
		const { source } = await loadSourceFile(root, relative);
		requireSourceBytes(absolute, source);

		const checked = collectFileGroups(source, minRows);
		if (checked.result.compressed.length || checked.result.unsupportedParameters!.length) {
			const result = fileResult(display, checked, "write", { status: "not-run", tool: "typescript" });
			throw typeScriptWriteFailure(result, display, 1);
		}
		return { source, pending: checked.groups.filter(group => group.edits.length > 0) };
	};
	return runStagedPasses(absolute, {
		apply: async () => {
			const { source, pending } = await inspect();
			return writeGroups(root, relative, display, source, pending);
		},
		verify: async () => (await inspect()).pending.length === 0,
	});
}

export async function writeTypeScriptStage(root: string, file: string, display: string): Promise<void> {
	await alignStage(root, file, display, 3);
}

export interface TypeScriptAlignOptions {
	readonly root?: string;
	readonly emit?: (line: string) => void;
}

export async function runTypeScriptAlign(args: readonly string[], options: TypeScriptAlignOptions = {}): Promise<number> {
	const root = options.root ?? process.cwd() ;
	const emit = options.emit ?? console.log   ;
	const { file, write, minRows, explainLine, json } = parseArguments(args);
	const say = (line: string): void => { if (!json) emit(line); };
	const { source, relative } = await loadSourceFile(root, file);
	if (write) requireSourceBytes(`${root}/${relative}`, source);

	const checked = collectFileGroups(source, minRows, explainLine);
	const { result, inlineGuards, refusals, refused, groups } = checked;

	const compressedMembers = result.compressed.reduce((count, entry) => count + entry.members, 0);

	const totalEdits = groups.reduce((count, group) => count + group.edits.length, 0);
	say(`align-tables file=${relative} groups=${groups.length} misaligned=${groups.filter(group => group.edits.length > 0).length} edits=${totalEdits} compressed=${result.compressed.length} compressed-members=${compressedMembers} refused=${refused.length + result.unsupportedParameters!.length}${write ? " write=true" : ""}`);
	for (const group of refused) say(`  ${String(group.startLine).padStart(4)}-${group.endLine}  ${group.kind} refused — ${refusals.get(group)}`);
	for (const group of result.unsupportedParameters!) say(`  ${group.startLine}-${group.endLine}  ${group.kind} refused — ${group.reason}`);
	for (const guard of inlineGuards) say(`  suggest  ${guard.kind}  line=${guard.startLine} rows=${guard.rows} — ${guard.reason}`);
	for (const entry of result.compressed) say(`  compressed  interface-members  line=${entry.line} members=${entry.members} — expanding is a structural change, so it is not fixed automatically`);
	for (const group of groups) {
		const range    = group.startLine === group.endLine ? `${group.startLine}` : `${group.startLine}-${group.endLine}`;
		const axes     = [...group.axes, ...group.skipped.map(axis => `${axis}=skip`)].join(" ");
		const vertical = group.vertical > 0 ? `  vertical=${group.vertical}` : "";
		say(`  ${range.padStart(9)}  ${group.kind.padEnd(18)} rows=${String(group.rowCount).padStart(2)}  ${axes}  edits=${group.edits.length}${vertical}`);
	}
	if (explainLine !== undefined) {
		if (result.candidates.length === 0) emit(`explain line=${explainLine} no row candidate`);
		for (const candidate of result.candidates) {
			emit(`explain line=${explainLine} node=${syntaxKindName(candidate)}`);
			let matched = false;
			for (const kind of ROW_KINDS) {
				try {
					const boundaries = kind.detect(source, candidate);
					if (!boundaries) continue;
					matched = true;
					emit(`  ${kind.name}: ${boundaries.map(boundary => `${boundary.axis}@${displayColumn(source, boundary.at)}`).join(" ")}`);
				} catch {
					// A detector failing to read this node is itself diagnostic information, so skip silently.
				}
			}
			if (!matched) emit("  no registered kind — classify with 01, then register the check in check-order.ts and its axes in grid-kinds.ts");
		}
		return 0;
	}
	const report = (parse: ResultParse): void => {
		if (!json) return;

		emit(JSON.stringify(envelope([fileResult(relative, checked, write ? "write" : "check", parse)]), null, 2));
	};
	if (result.compressed.length > 0 || result.unsupportedParameters!.length > 0) { report({ status: "not-run", tool: "typescript" }); return 1; }
	if (write && totalEdits > 0) {
		const target = `${root}/${relative}`;
		let passes   = 0;
		await updateFileAtomically(target, async ({ working }) => {
			passes = await alignStage(root, working, relative, minRows);
		});
		say(`  parse=ok tool=typescript passes=${passes}`);
		report({ status: "ok", tool: "typescript", passes });
	} else report({ status: "not-run", tool: "typescript" });
	return !write && totalEdits > 0 ? 1 : 0;
}

export { errorMessage };
