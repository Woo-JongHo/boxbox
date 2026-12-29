import type { ApprovalSelection            } from "@/engine/changes/safety.ts"                                           ;
import      {
              approvedGroups             ,
              targetOf                   ,
              verifyCandidate            ,
              verifyFixedPoint           ,
              verifyProvenance           ,
              verifySource
                                           } from "@/engine/changes/safety.ts"                                           ;
import      {
              readFileSync               ,
              realpathSync               ,
              writeFileSync
                                           } from "node:fs"                                                              ;
import      { resolve                      } from "node:path"                                                            ;
import      {
              resolveFormatterExecutable ,
              runFormatterProcess
                                           } from "@/engine/changes/formatter.ts"                                        ;
import type { PipelineProcessResult        } from "@/engine/changes/formatter.ts"                                        ;

import type {
              ApprovalRegistry           ,
              DocumentResolver
                                           } from "@/engine/rules/registry.ts"                                           ;
import      {
              structuredOptions          ,
              wideCharacterArguments
                                           } from "@/engine/operations/config.ts"                                        ;
import type {
              FormatterConfig            ,
              PublicLanguage
                                           } from "@/engine/operations/config.ts"                                        ;
import type {
              FileResult                 ,
              ResultEnvelope
                                           } from "@/engine/results/file-result.ts"                                      ;
import      { compareParse                 } from "@/engine/changes/parse-check.ts"                                      ;
import      { updateFileAtomically         } from "@/engine/changes/write-file.ts"                                       ;
import      { runTypeScriptAlign           } from "@/engine/inspection/languages/typescript/core/12_align.ts"            ;
import      { syntacticDiagnostics         } from "@/engine/inspection/languages/typescript/core/15_load-source-file.ts" ;
import      { PYTHON_ALIGNER               } from "@/engine/inspection/languages/python/core/03_profile.ts"              ;
import      { runAlignCli                  } from "@/engine/changes/line-aligner.ts"                                     ;
import      { alignApproved                } from "@/engine/changes/selective-align.ts"                                  ;
import type { SkippedAlignmentGroup        } from "@/engine/changes/selective-align.ts"                                  ;
import      { assertAlignmentOnly          } from "@/engine/changes/alignment-only.ts"                                   ;
import      {
              analyzeCss                 ,
              cssDiagnostics             ,
              preservesCss
                                           } from "@/engine/inspection/languages/css/declarations/layout.ts"             ;
import      {
              PipelineError              ,
              PipelineSafetyError        ,
              operationRecovery          ,
              typeScriptWriteFailure
                                           } from "@/engine/results/recovery.ts"                                         ;
import      {
              analyzeStructured          ,
              preservesStructured        ,
              structuredDiagnostics
                                           } from "@/engine/inspection/languages/structured/mappings/layout.ts"          ;

import { alignmentComparisons, representative, type Comparison } from "@/engine/results/comparison.ts";

export type { PipelineProcessResult } from "@/engine/changes/formatter.ts";

export interface FormatPipelineResult {
	readonly comparison?       : Comparison                       ;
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
	/** Auto only. A group must intersect a new row of the current direct edit. */
	readonly editedLines? : ReadonlySet<number>;
	readonly countEditedLines? : (count: number) => void;
	/** In-memory hook feedback only. Never include these excerpts in receipts. */
	readonly collectComparisons? : (items: readonly Comparison[]) => void ;
	readonly root                : string                                 ;
	readonly file                : string                                 ;
	readonly language            : PublicLanguage                         ;
	readonly formatter?          : FormatterConfig                        ;
	/** Restricts edits to horizontal whitespace between tokens and prohibits external formatters. */
	readonly alignmentOnly?  : boolean          ;
	readonly registry        : ApprovalRegistry ;
	/** Constrain a one-time host reply to the exact proposed rule and input/output bytes. */
	readonly approvalSelection?: ApprovalSelection;
	readonly resolveDocument : DocumentResolver ;
	/** Runs the same working-copy verification but restores the working copy before replacing the original. */
	readonly dryRun?         : boolean           ;
	/** Fingerprint built by rereading the config and approval files. If it differs between start and just before commit, nothing is written. */
	readonly provenance?       : () => string       ;
	readonly beforeCommit?     : () => void         ;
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
	let comparisons    : Comparison[] = []                      ;
	let expectedOutput : Buffer | undefined                     ;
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
		const firstOutput = readFileSync(working);
		verifyCandidate(firstOutput, options.approvalSelection);
		canonicalChanged = !firstOutput.equals(initial);
		if (aligned) assertAlignmentOnly(initial, firstOutput, options.language, aligned.originalTypeScriptSource);
		if (aligned && !options.dryRun && canonicalChanged) {
			expectedOutput = firstOutput;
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
		if (options.dryRun) writeFileSync(working, initial);
	}, {
		beforeCommit: () => {
			options.beforeCommit?.();
			verifyProvenance(options, initialProvenance);
		},
	});
	// A concurrent editor can replace the file after the atomic rename. Omit stale evidence.
	if (written && expectedOutput && comparisons.length) {
		try {
			if (!readFileSync(absolute).equals(expectedOutput)) comparisons = [];
		} catch {
			// The write already succeeded. An unavailable target cannot supply a verified example.
			comparisons = [];
		}
	}
	const comparison = written ? representative(comparisons) : undefined;
	if (written) options.collectComparisons?.(comparisons);

	return {
		...(comparison ? { comparison } : {}),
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
