import      { createHash, randomUUID                         } from "node:crypto"                                                             ;
import      { lstatSync, readFileSync, realpathSync           } from "node:fs"                                                                 ;
import      { join, resolve, sep                             } from "node:path"                                                               ;
import      { API                                            } from "typescript/unstable/async"                                               ;
import      { alignmentRequest                               } from "@/engine/changes/preview.ts"                                             ;
import { parserFileSystem } from "@/engine/inspection/languages/typescript/core/15_load-source-file.ts";
import      { collectFileGroups                              } from "@/engine/inspection/languages/typescript/core/12_align.ts"                 ;
import      { approvalBundleName, INTERFACE_RULE, publishApprovalBundle } from "@/engine/rules/approval-bundle.ts"                              ;
import type { ApprovalBundle                                 } from "@/engine/rules/approval-bundle.ts"                                         ;
import      { approvalContext                                } from "@/engine/rules/approval-context.ts"                                        ;
import      { contentHashOf, sectionHash                     } from "@/engine/rules/examples.ts"                                               ;
import      { APPROVAL_VERSIONS, evaluateApproval, withApprovalBundle } from "@/engine/rules/registry.ts"                                        ;
import      { assertRoot, projectForFile, resolveFileTarget  } from "@/engine/workflow/targets.ts"                                             ;

const { key: KEY, counterexample: COUNTEREXAMPLE, limitation: LIMITATION } = INTERFACE_RULE;
const MAX_FORM_BYTES = 12 * 1024;

const hash = (bytes: string | Uint8Array): string => `sha256:${createHash("sha256").update(bytes).digest("hex")}`;

interface RuleApprovalForm {
	readonly message : string ;
	readonly digest  : string ;
}

interface Proposal {
	readonly file       : string           ;
	readonly project    : string           ;
	readonly provenance : string           ;
	readonly source     : string           ;
	readonly identity   : string           ;
	readonly bundle     : ApprovalBundle   ;
	readonly form       : RuleApprovalForm ;
}

function targetOf(workspace: string, file: string) {
	const root   = realpathSync     (assertRoot(workspace)  ) ;
	const scope  = projectForFile   (root, file             ) ;
	const parsed = resolveFileTarget(scope.root, scope.file ) ;
	const path   = resolve          (scope.root, parsed.file) ;
	const stat   = lstatSync        (path, { bigint: true } ) ;
	if (path !== realpathSync(path) || !stat.isFile() || stat.isSymbolicLink()) {
		throw new Error("Rule approval requires a canonical path to a regular file without symbolic path components");
	}
	return { project: scope.root, file: parsed.file.split(sep).join("/"), parsed, path, identity: `${stat.dev}:${stat.ino}` };
}

/** Prove that the suggested line triggers the actual compressed-member boundary, without writing a source file. */
async function verifyCounterexample(root: string, file: string): Promise<void> {
	const example = join(root, `.boxbox-rule-counterexample.${randomUUID()}.ts`);
	const api = new API({ cwd: root, fs: parserFileSystem({
		fileExists: path => resolve(path) === example ? true : undefined,
		readFile: path => resolve(path) === example ? COUNTEREXAMPLE : undefined,
	}) });
	try {
		const state   = await api.updateSnapshot({ openFiles: [example] }) ;
		const project = await state.getDefaultProjectForFile(example)      ;
		const source  = await project?.program.getSourceFile(example)      ;
		if (!project || !source || source.text !== COUNTEREXAMPLE || (await project.program.getSyntacticDiagnostics(example)).length) {
			throw new Error(`Could not validate the rule counterexample for ${file}`);
		}
		const { result, groups } = collectFileGroups(source, 3);
		if (groups.length || result.compressed.length !== 1 || result.compressed[0]?.line !== 1 || result.compressed[0].members !== 3) {
			throw new Error("Counterexample must demonstrate the compressed interface member boundary");
		}
	} finally {
		await api.close();
	}
}

async function prepare(workspace: string, file: string, key: string, date: string, signal: AbortSignal): Promise<Proposal> {
	signal.throwIfAborted();
	const target = targetOf(workspace, file);
	if (key !== KEY || target.parsed.language !== "typescript") {
		throw new Error("Rule approval is available only for the TypeScript interface-member colon/semicolon key; other keys do not have a verified counterexample");
	}

	const context = approvalContext(target.project);
	const { proposal } = await alignmentRequest(target.project, target.parsed, key, false);
	signal.throwIfAborted();
	const positive = proposal.examples.find(example => example.label === "fixed" && example.before !== example.after);
	if (!positive || [positive.before, positive.after].includes(COUNTEREXAMPLE)) throw new Error("A distinct, changed alignment example is required");

	await verifyCounterexample(target.project, target.file);
	signal.throwIfAborted();

	const name       = approvalBundleName(key, target.file)                                                                                                                                      ;
	const id         = `host-approved-${name.slice(0, -5)}`                                                                                                                                      ;
	const document   = ["## approval", `Align the colon and semicolon of comparable interface members on separate physical lines in ${JSON.stringify(target.file)}.`, LIMITATION, ""].join("\n") ;
	const approvedBy = "BoxBox host form: explicit user approval"                                                                                                                                ;
	const links      = [`${id}-positive`, `${id}-counterexample`]                                                                                                                                ;
	const common     = { status: "approved", versions: APPROVAL_VERSIONS, approvedBy, date } as const                                                                                            ;
	const evidence   = { ...common, schemaVersion: APPROVAL_VERSIONS.exampleSchema, language: "typescript", regime: "table", patterns: ["DESCRIBE"], rules: [id] } as const                      ;
	const bundle: ApprovalBundle = {
		schemaVersion : 1                                                                                                                                                                                                  ,
		scopeKind     : "literal-file"                                                                                                                                                                                     ,
		file          : target.file                                                                                                                                                                                        ,
		convention    : { ...common, schemaVersion: APPROVAL_VERSIONS.conventionSchema, id, key, pattern: "DESCRIBE", scope: target.file, examples: links }                                                                ,
		decision      : { schemaVersion: APPROVAL_VERSIONS.decisionSchema, id, kind: "rule", layer: "convention", ref: `${name}#approval`, docHash: sectionHash(document, "approval"), examples: links, approvedBy, date } ,
		document      ,
		examples      : [
			{ ...evidence, id: links[0]!, before: positive.before, after: positive.after, contentHash: contentHashOf(positive.before, positive.after), verdict: "after-better", asserts: { before: { has: [INTERFACE_RULE.positiveFinding] } }, source: { kind: "own-code", license: "", path: target.file } },
			{ ...evidence, id: links[1]!, before: COUNTEREXAMPLE, after: COUNTEREXAMPLE, contentHash: contentHashOf(COUNTEREXAMPLE, COUNTEREXAMPLE), verdict: "bad", asserts: { before: { has: [INTERFACE_RULE.counterFinding] } }, source: { kind: "synthetic", license: "" }, note: LIMITATION },
		],
	};

	const result = evaluateApproval(withApprovalBundle(context.registry, bundle), { key, file: target.file }, context.resolveDocument);
	if (!result.writable || result.conventionId !== id || result.layer !== "project") throw new Error(`The proposed rule cannot be approved: ${result.reasons.join("; ")}`);
	const claim = { project: target.project, file: target.file, provenance: context.fingerprint, source: proposal.sourceHash, identity: target.identity, bundle };
	assertFresh(workspace, file, claim);

	const message = [
		`Register one rule for ${JSON.stringify(target.file)} in ${JSON.stringify(target.project)}. Source is not modified.`,
		`Rule: ${key}`,
		`Counterexample: ${COUNTEREXAMPLE} — ${LIMITATION}`,
		`Before:\n${positive.before}`,
		`After:\n${positive.after}`,
		`Publication: ${name} (${hash(JSON.stringify(bundle))})`,
		"Approve confirms these examples and registers the rule for this exact file only. Keep preview writes nothing.",
	].join("\n");
	if (/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(message)) {
		throw new Error("Rule approval preview contains characters that the host cannot safely display");
	}
	if (Buffer.byteLength(message) > MAX_FORM_BYTES) throw new Error("Rule approval preview is too large for the host form");
	return { ...claim, form: { message, digest: hash(JSON.stringify({ claim, candidate: proposal.candidateHash, message })) } };
}

function assertFresh(workspace: string, file: string, proposal: Omit<Proposal, "form">): void {
	const target = targetOf(workspace, file);
	if (target.project !== proposal.project || target.file !== proposal.file || target.identity !== proposal.identity
		|| approvalContext(target.project).fingerprint !== proposal.provenance || hash(readFileSync(target.path)) !== proposal.source) {
		throw new Error("The source or approval provenance changed. Request a fresh rule preview.");
	}
}

/** The transport supplies real host assent. A form is single-use and does not itself grant alignment permission. */
export function ruleApprovalHandlers() {
	const pending = new WeakMap<RuleApprovalForm, { workspace: string; file: string; proposal: Proposal }>();
	return {
		async prepare(workspace: string, file: string, key: string, signal: AbortSignal): Promise<RuleApprovalForm> {
			const proposal = await prepare(workspace, file, key, new Date().toISOString(), signal);
			pending.set(proposal.form, { workspace, file, proposal });
			return proposal.form;
		},
		async commit(workspace: string, form: RuleApprovalForm, signal: AbortSignal, recheck?: () => Promise<void>): Promise<string> {
			const entry = pending.get(form);
			pending.delete(form);
			if (!entry || entry.workspace !== workspace) throw new Error("Rule approval request is not outstanding for this workspace");

			const { file, proposal } = entry;
			const key = proposal.bundle.convention.key;
			const publication = await publishApprovalBundle(proposal.project, key, proposal.file, signal, async () => {
				assertFresh(workspace, file, proposal);
				const fresh = await prepare(workspace, file, key, proposal.bundle.decision.date, signal);
				if (fresh.form.digest !== form.digest || fresh.form.message !== form.message) throw new Error("The rule proposal changed. Request a fresh rule preview.");
				return fresh.bundle;
			}, () => assertFresh(workspace, file, proposal), recheck);
			return JSON.stringify({ command: "approve", file: proposal.file, key, digest: form.digest, bundle: publication.name, committed: true, sourceWritten: false, warnings: publication.warnings });
		},
	};
}
