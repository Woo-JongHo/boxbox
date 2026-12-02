import { createHash } from "node:crypto";
import      { readFileSync, realpathSync, writeFileSync       } from "node:fs"                             ;
import      { relative, resolve                               } from "node:path"                           ;
import      { resolveFormatterExecutable, runFormatterProcess } from "@/common/14_formatter-process.ts"    ;
import type { PipelineProcessResult                           } from "@/common/14_formatter-process.ts"    ;

import      { escapesRoot, evaluateApproval                   } from "@/common/18_approval-gate.ts"        ;
import type { ApprovalRegistry, DocumentResolver              } from "@/common/18_approval-gate.ts"        ;
import      { structuredOptions, wideCharacterArguments       } from "@/common/15_project-config.ts"       ;
import type { FormatterConfig, PublicLanguage                 } from "@/common/15_project-config.ts"       ;
import type { FileResult, ResultEnvelope, ResultGroup         } from "@/common/24_result-json.ts"          ;
import      { compareParse                                    } from "@/common/08_parse-check.ts"          ;
import      { updateFileAtomically                            } from "@/common/12_safe-file.ts"            ;
import      { lookupKeyOf                                     } from "@/common/02_signature.ts"            ;
import      { runTypeScriptAlign                              } from "@/typescript/12_align.ts"            ;
import      { syntacticDiagnostics                            } from "@/typescript/15_load-source-file.ts" ;
import      { PYTHON_ALIGNER                                  } from "@/python/03_profile.ts"              ;
import      { runAlignCli                                     } from "@/common/22_align-cli.ts"            ;
import      { alignApproved                                  } from "@/common/38_selective-align.ts"     ;
import type { SkippedAlignmentGroup                          } from "@/common/38_selective-align.ts"     ;
import      { assertAlignmentOnly                             } from "@/common/10_alignment-only.ts"       ;
import      { analyzeCss, cssDiagnostics, preservesCss        } from "@/css/00_index.ts"                   ;
import      {
              PipelineError                                 ,
              PipelineSafetyError                           ,
              approvalRecovery                              ,
              boundedRecovery                               ,
              operationRecovery                             ,
              resultRecovery                                ,
              typeScriptWriteFailure
                                                              } from "@/common/39_recovery.ts"             ;
import      {
              analyzeStructured                             ,
              preservesStructured                           ,
              structuredDiagnostics
                                                              } from "@/structured/00_index.ts"            ;

export type { PipelineProcessResult } from "@/common/14_formatter-process.ts";

export interface FormatPipelineResult {
	readonly file              : string                           ;
	readonly formatterChanged  : boolean                          ;
	readonly boxboxChanged     : boolean                          ;
	readonly canonicalChanged  : boolean                          ;
	readonly fixedPoint        : true                             ;
	readonly written           : boolean                          ;
	readonly formatter         : PipelineProcessResult | null     ;
	readonly formatterExecuted : boolean                          ;
	readonly formatMode        : "standalone" | "formatter"       ;
	readonly approvals         : readonly string[]                ;
	readonly skippedGroups?    : readonly SkippedAlignmentGroup[] ;
	/** Exact changed physical lines, present only for alignment-only previews. Line numbers are 1-based. */
	readonly alignmentEdits?   : readonly { readonly line: number; readonly before: string; readonly after: string }[];
	readonly safety           : {
		readonly atomic           : true        ;
		readonly approvalChecked  : true        ;
		readonly parserChecked    : true        ;
		readonly executableStable : true | null ;
	};
}

export interface FormatPipelineOptions {
	readonly root       : string          ;
	readonly file       : string          ;
	readonly language   : PublicLanguage  ;
	readonly formatter? : FormatterConfig ;
	/** Restricts edits to horizontal whitespace between tokens and prohibits external formatters. */
	readonly alignmentOnly?  : boolean          ;
	readonly registry        : ApprovalRegistry ;
	/** Constrain a one-time host reply to the exact proposed rule and input/output bytes. */
	readonly approvalSelection?: { readonly key: string; readonly sourceHash: string; readonly candidateHash: string };
	readonly resolveDocument : DocumentResolver ;
	/** Runs the same working-copy verification but restores the working copy before replacing the original. */
	readonly dryRun?         : boolean           ;
	/** Fingerprint built by rereading the config and approval files. If it differs between start and just before commit, nothing is written. */
	readonly provenance?       : () => string       ;
	readonly beforeCommit?     : () => void         ;
}

function targetOf(root: string, file: string): { readonly absolute: string; readonly display: string } {
	const absoluteRoot = realpathSync(resolve(root))                            ;
	const absolute     = resolve(absoluteRoot, file)                            ;
	const display      = relative(absoluteRoot, absolute).replaceAll("\\", "/") ;
	if (display === "" || escapesRoot(display)) throw new PipelineSafetyError(`file escapes project root: ${file}`);
	const physical = relative(absoluteRoot, realpathSync(absolute)).replaceAll("\\", "/");
	if (escapesRoot(physical)) throw new PipelineSafetyError(`file resolves outside project root: ${file}`);
	return { absolute, display };
}

function readUtf8(file: string): string {
	const raw  = readFileSync(file  ) ;
	const text = raw.toString("utf8") ;
	if (!Buffer.from(text, "utf8").equals(raw)) throw new PipelineSafetyError("input is not valid UTF-8");
	return text;
}

/** What the pipeline needs from each language: its current groups, a parse gate for formatter output, and the engine's own write. */
interface LanguageEngine {
	readonly check : (root: string, file: string) => Promise<FileResult>            ;
	readonly parse : (root: string, file: string, display: string) => Promise<void> ;
	readonly write : (root: string, file: string, display: string) => Promise<void> ;
}

const structuredEngine = (language: "json" | "yaml"): LanguageEngine => ({
	check : async (root, file) => analyzeStructured(readUtf8(file), language, file, structuredOptions(root)).result,
	parse : async (_root, file, display) => {
		const diagnostics = structuredDiagnostics(readUtf8(file), language);
		if (diagnostics.length > 0) throw new PipelineError(`formatter output does not parse: ${diagnostics.join(",")}`, operationRecovery(display, "syntax", diagnostics.join(",")));
	},
	write : async (root, file, display) => {
		const before   = readUtf8         (file                                           ) ;
		const analyzed = analyzeStructured(before, language, file, structuredOptions(root)) ;
		if (analyzed.result.summary.refused > 0) throw new PipelineSafetyError(`BoxBox alignment failed: ${analyzed.refusals.map(refusal => refusal.reason).join(",")}`);
		if (!preservesStructured(before, analyzed.output, language)) throw new PipelineSafetyError("BoxBox alignment failed: structured preservation refusal");
		if (analyzed.output !== before) writeFileSync(file, analyzed.output);
	},
});

const pythonEngine: LanguageEngine = {
	check : async (root, file) => {
		const result = runAlignCli(PYTHON_ALIGNER, ["--file", file, "--json", ...wideCharacterArguments(root)]);
		return (JSON.parse(result.report) as ResultEnvelope).results[0]!;
	},
	parse : async (_root, file, display) => {
		const parsed = compareParse("python", "pass\n", readFileSync(file, "utf8"));
		if (parsed.status !== "ok") throw new PipelineError(`formatter output does not parse: ${parsed.delta.join(",")}`, operationRecovery(display, "syntax", parsed.delta.join(",")));
	},
	write : async (root, file) => {
		const result = runAlignCli(PYTHON_ALIGNER, ["--file", file, "--write", "--json", ...wideCharacterArguments(root)]);
		if (result.code !== 0) throw new Error(`BoxBox alignment failed: ${result.report}`);
	},
};

const typescriptEngine: LanguageEngine = {
	check : async (root, file) => {
		let report = "";
		await runTypeScriptAlign(["--file", file, "--json"], { root, emit: value => { report = value; } });
		return (JSON.parse(report) as ResultEnvelope).results[0]!;
	},
	parse : async (root, file, display) => {
		const diagnostics = await syntacticDiagnostics(root, file, readFileSync(file, "utf8"));
		if (diagnostics.length > 0) throw new PipelineError(`formatter output does not parse: ${diagnostics.join(",")}`, operationRecovery(display, "syntax", diagnostics.join(",")));
	},
	write : async (root, file, display) => {
		let report = ""                                                                                                            ;
		const code = await runTypeScriptAlign(["--file", file, "--write", "--json"], { root, emit: value => { report = value; } }) ;
		if (code !== 0) throw typeScriptWriteFailure(report, display, code);
	},
};

const cssEngine: LanguageEngine = {
	check : async (_root, file) => analyzeCss(readUtf8(file), file).result,
	parse : async (_root, file, display) => {
		const diagnostics = cssDiagnostics(readUtf8(file));
		if (diagnostics.length > 0) throw new PipelineError(`formatter output does not parse: ${diagnostics.join(",")}`, operationRecovery(display, "syntax", diagnostics.join(",")));
	},
	write : async (_root, file) => {
		const before   = readUtf8  (file        ) ;
		const analyzed = analyzeCss(before, file) ;
		if (analyzed.result.summary.refused > 0) throw new PipelineSafetyError("BoxBox alignment failed: CSS safety refusal");
		if (!preservesCss(before, analyzed.output)) throw new PipelineSafetyError("BoxBox alignment failed: CSS preservation refusal");
		if (analyzed.output !== before) writeFileSync(file, analyzed.output);
	},
};

const ENGINES: Readonly<Record<PublicLanguage, LanguageEngine>> = {
	typescript : typescriptEngine         ,
	python     : pythonEngine             ,
	json       : structuredEngine("json") ,
	yaml       : structuredEngine("yaml") ,
	css        : cssEngine                ,
};

function approvedGroups(result: FileResult, registry: ApprovalRegistry, resolveDocument: DocumentResolver, originalPath: string): readonly string[] {
	const candidates = result.groups.filter(group => group.state === "PASS" || group.state === "FIXABLE") ;
	const refused    = result.groups.filter(group => group.state === "REFUSE")                            ;
	if (refused.length) {
		const findings = refused.slice(0, 5).map(group => `L${group.startLine}-${group.endLine} ${group.kind}: ${group.reason ?? "safety refusal"}`);
		throw new PipelineError(`BoxBox safety refusal prevents formatting (${findings.join("; ")})`, resultRecovery({ ...result, groups: refused }, originalPath));
	}
	if (candidates.length === 0) {
		const recovery = resultRecovery(result, originalPath)             ;
		const reason   = "no verified approval rule applies to this file" ;
		throw new PipelineError(reason, recovery.issues.length ? recovery : operationRecovery(originalPath, "unsupported", reason));
	}
	const approvals = candidates.map((group: ResultGroup) => evaluateApproval(registry, {
		key  : lookupKeyOf(result.language, group.context, group.kind, group.axes) ,
		file : originalPath                                                        ,
	}, resolveDocument));
	const denied = approvals.flatMap((approval, index) => approval.writable && approval.status === "approved"
		? []
		: [{ group: candidates[index]!, approval, reason: approval.reasons.join(", ") }]);

	if (denied.length > 0) {
		const findings  = denied.slice(0, 5).map(({ group, reason }) => `L${group.startLine}-${group.endLine} ${group.kind}: ${reason}`)                                            ;
		const remaining = denied.length - findings.length                                                                                                                           ;
		const recovery  = denied.map(({ group, approval }) => approvalRecovery(originalPath, group, lookupKeyOf(result.language, group.context, group.kind, group.axes), approval)) ;
		throw new PipelineError(`approval denied: ${denied[0]!.reason} (${findings.join("; ")}${remaining ? `; +${remaining} groups` : ""})`, boundedRecovery(recovery));
	}
	return [...new Set(approvals.map(approval => approval.conventionId!))].sort();
}

async function cycle(options: FormatPipelineOptions, working: string, display: string): Promise<{ readonly formatter: PipelineProcessResult | null; readonly formatterChanged: boolean; readonly boxboxChanged: boolean; readonly approvals: readonly string[] }> {
	if (options.language === "json" || options.language === "yaml" || options.language === "css") readUtf8(working);
	const beforeFormatter                       = readFileSync(working) ;
	let formatter: PipelineProcessResult | null = null                  ;
	if (options.formatter) {
		const executable = resolveFormatterExecutable(options.formatter.command, options.root);
		formatter = await runFormatterProcess(executable.path, options.formatter, working, options.root);
		if (formatter.timedOut) throw new Error(`formatter timed out after ${options.formatter.timeoutMs}ms`);
		if (formatter.exitCode !== 0) throw new Error(`formatter failed with exit code ${String(formatter.exitCode)}${formatter.signal ? ` signal ${formatter.signal}` : ""}`);
		if (resolveFormatterExecutable(options.formatter.command, options.root).fingerprint !== executable.fingerprint) throw new PipelineSafetyError("formatter executable changed during operation");
	}
	const afterFormatter = readFileSync(working);
	await ENGINES[options.language].parse(options.root, working, display);
	const checked   = await ENGINES[options.language].check(options.root, working)                ;
	const approvals = approvedGroups(checked, options.registry, options.resolveDocument, display) ;
	await ENGINES[options.language].write(options.root, working, display);
	return {
		formatter                                                        ,
		formatterChanged : !beforeFormatter.equals(afterFormatter)       ,
		boxboxChanged    : !afterFormatter.equals(readFileSync(working)) ,
		approvals                                                        ,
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
	let canonicalChanged = false                                ;
	let alignmentEdits : FormatPipelineResult["alignmentEdits"] ;
	let skippedGroups  : FormatPipelineResult["skippedGroups"]  ;
	const written = await updateFileAtomically(absolute, async ({ initial, working }) => {
		if (options.approvalSelection && `sha256:${createHash("sha256").update(initial).digest("hex")}` !== options.approvalSelection.sourceHash) throw new PipelineSafetyError("Approval source changed before alignment");
		if (options.language === "python") {
			const source = initial.toString("utf8");
			if (!Buffer.from(source, "utf8").equals(initial) || source.startsWith("\uFEFF") || /\r(?!\n)/u.test(source)) {
				throw new PipelineSafetyError("Unsupported Python source encoding or line endings");
			}
		}
		const aligned = options.alignmentOnly ? await alignApproved(options, working, display) : undefined;
		if (aligned) {
			skippedGroups = aligned.skippedGroups;
			first = { formatter: null, formatterChanged: false, approvals: aligned.approvals, boxboxChanged: aligned.boxboxChanged };
		} else first = await cycle(options, working, display);
		const firstOutput = readFileSync(working);
		if (options.approvalSelection && `sha256:${createHash("sha256").update(firstOutput).digest("hex")}` !== options.approvalSelection.candidateHash) throw new PipelineSafetyError("Alignment differs from the approved preview");
		canonicalChanged = !firstOutput.equals(initial);
		if (aligned) assertAlignmentOnly(initial, firstOutput, options.language, aligned.originalTypeScriptSource);
		if (options.alignmentOnly && options.dryRun) {
			const originalLines  = initial.toString("utf8").split(/\r\n|[\r\n\u2028\u2029]/u)     ;
			const candidateLines = firstOutput.toString("utf8").split(/\r\n|[\r\n\u2028\u2029]/u) ;

			alignmentEdits = originalLines.flatMap((before, index) => before === candidateLines[index]
				? []
				: [{ line: index + 1, before, after: candidateLines[index]! }]);
		}
		if (options.alignmentOnly) await alignApproved(options, working, display);
		else await cycle(options, working, display);
		if (!readFileSync(working).equals(firstOutput)) throw new PipelineError("format pipeline did not reach a byte fixed point", operationRecovery(display, "safety", "The verified pipeline output is not stable"));
		if (options.provenance && options.provenance() !== initialProvenance) throw new PipelineSafetyError("configuration or approval provenance changed before commit");
		if (options.dryRun) writeFileSync(working, initial);
	}, {
		beforeCommit: () => {
			options.beforeCommit?.();
			if (options.provenance && options.provenance() !== initialProvenance) throw new PipelineSafetyError("configuration or approval provenance changed before commit");
		},
	});
	return {
		file             : display                ,
		formatterChanged : first.formatterChanged ,
		boxboxChanged    : first.boxboxChanged    ,
		canonicalChanged        ,
		fixedPoint       : true ,
		written                 ,
		formatter         : first.formatter                                ,
		formatterExecuted : first.formatter !== null                       ,
		formatMode        : options.formatter ? "formatter" : "standalone" ,
		approvals         : first.approvals                                ,
		...(alignmentEdits === undefined ? {} : { alignmentEdits }),
		...(skippedGroups === undefined ? {} : { skippedGroups }),
		safety            : { atomic: true, approvalChecked: true, parserChecked: true, executableStable: options.formatter ? true : null },
	};
}
