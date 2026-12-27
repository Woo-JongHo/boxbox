import      { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs"                                 ;
import      { isAbsolute, relative, resolve                     } from "node:path"                               ;
import      { createHash                                        } from "node:crypto"                             ;
import      { approvalBundleName, readApprovalBundleEntries, validateBundleProof } from "@/engine/rules/approval-bundle.ts" ;
import type { ApprovalBundle                                    } from "@/engine/rules/approval-bundle.ts"        ;

import      {
              CONVENTION_SCHEMA_VERSION                       ,
              globToRegExp                                    ,
              parseConventions                                ,
              type ConventionLayer                            ,
              type LoadedConvention                           ,
                                                                } from "@/engine/rules/conventions.ts"           ;
import      {
              DECISION_SCHEMA_VERSION                         ,
              EXAMPLE_SCHEMA_VERSION                          ,
              contentHashOf                                   ,
              parseRecords                                    ,
              sectionHash                                     ,
              validateDecision                                ,
              validateExample                                 ,
              type Decision                                   ,
              type Example                                    ,
                                                                } from "@/engine/rules/examples.ts"              ;
import      { LOOKUP_KEY_VERSION, lookupKeyOf                   } from "@/engine/inspection/tables/signature.ts" ;

export const APPROVAL_VERSIONS = {
	lookupKey        : LOOKUP_KEY_VERSION        ,
	conventionSchema : CONVENTION_SCHEMA_VERSION ,
	exampleSchema    : EXAMPLE_SCHEMA_VERSION    ,
	decisionSchema   : DECISION_SCHEMA_VERSION   ,
} as const;

export interface RegistrySource {
	readonly root         : string          ;
	readonly layer        : ConventionLayer ;
	readonly conventions? : string          ;
	readonly examples?    : string          ;
	readonly decisions?   : string          ;
}

export interface ApprovalRegistry {
	readonly conventions : readonly LoadedConvention[]         ;
	readonly examples    : ReadonlyMap<string, Example>        ;
	readonly decisions   : ReadonlyMap<string, Decision>       ;
	readonly bundles?    : ReadonlyMap<string, ApprovalBundle> ;
	readonly inputHash?  : string                              ;
}

export interface ApprovalQuery {
	readonly key  : string ;
	readonly file : string ;
}

export interface DetectedApproval {
	readonly language : string            ;
	readonly context? : string            ;
	readonly kind     : string            ;
	readonly axes     : readonly string[] ;
	readonly file     : string            ;
}

export interface EvaluatedApproval {
	readonly query  : ApprovalQuery  ;
	readonly result : ApprovalResult ;
}

export interface GuideExample {
	readonly id     : string ;
	readonly before : string ;
	readonly after  : string ;
}

export interface ApprovalResult {
	readonly status        : "approved" | "rejected" | "unknown" | "conflict" ;
	readonly writable      : boolean                                          ;
	readonly conventionId? : string                                           ;
	readonly layer?        : ConventionLayer                                  ;
	readonly reasons       : readonly string[]                                ;
	readonly guide         : readonly GuideExample[]                          ;
	readonly text          : string                                           ;
}

export type DocumentResolver = (ref: string, layer?: ConventionLayer) => { readonly document: string; readonly heading: string };
export type DocumentRoots = string | Readonly<Partial<Record<ConventionLayer, string>>>;

const LAYER_ORDER: readonly ConventionLayer[] = ["project", "user", "preset"];

/** A relative path leaves its base when it is `..`, starts with `../` or `..\\`, or is absolute. */
export const escapesRoot = (relativePath: string): boolean =>
	   relativePath === ".."
	|| relativePath.startsWith("../")
	|| relativePath.startsWith("..\\")
	|| isAbsolute(relativePath);

function bundleOf(registry: ApprovalRegistry, convention: LoadedConvention): ApprovalBundle | undefined {
	return convention.layer === "project" ? registry.bundles?.get(convention.id) : undefined;
}

export function approvalScopeMatches(registry: ApprovalRegistry, convention: LoadedConvention, file: string): boolean {
	const bundle = bundleOf(registry, convention);
	if (!bundle) return globToRegExp(convention.scope).test(file.replaceAll("\\", "/").replace(/^\.\//u, ""));

	const path = process.platform === "win32" ? file.replaceAll("\\", "/") : file;
	return bundle.file === path.replace(/^\.\//u, "");
}

function specificity(registry: ApprovalRegistry, convention: LoadedConvention): number {
	return bundleOf(registry, convention)?.file.length ?? convention.scope.replace(/[*?]/gu, "").length;
}

function readOptional(root: string, name: string | undefined, fallback: string): { readonly text: string; readonly where: string; readonly digest: string | null } {
	const physicalRoot = realpathSync(root                          ) ;
	const where        = resolve     (physicalRoot, name ?? fallback) ;
	const lexical      = relative    (physicalRoot, where           ) ;
	if (escapesRoot(lexical)) throw new Error(`registry file escapes root: ${where}`);
	if (!existsSync(where)) return { text: "", where, digest: null };
	const metadata = lstatSync(where);
	if (metadata.isSymbolicLink() || !metadata.isFile()) throw new Error(`registry file must be a regular non-symbolic file: ${where}`);
	const physical = realpathSync(where                 ) ;
	const inside   = relative    (physicalRoot, physical) ;
	if (escapesRoot(inside)) throw new Error(`registry file escapes root: ${where}`);
	const bytes = readFileSync(physical);
	return { text: bytes.toString("utf8"), where: physical, digest: createHash("sha256").update(bytes).digest("hex") };
}

/** Reads only the explicitly given registry roots. Never uses a package URL or an implicit preset location. */
export function loadApprovalRegistry(sources: readonly RegistrySource[]): ApprovalRegistry {
	const conventions: LoadedConvention[] = []                          ;
	const examples                        = new Map<string, Example>()  ;
	const decisions                       = new Map<string, Decision>() ;
	const stored                          = []                          ;
	const inputs                          = createHash("sha256")        ;

	for (const source of sources) {
		const conventionFile = readOptional(source.root, source.conventions, "conventions.jsonl") ;
		const exampleFile    = readOptional(source.root, source.examples   , "examples.jsonl"   ) ;
		const decisionFile   = readOptional(source.root, source.decisions  , "decisions.jsonl"  ) ;
		if (conventionFile.digest || exampleFile.digest || decisionFile.digest) {
			inputs.update(JSON.stringify([source.layer, conventionFile.digest, exampleFile.digest, decisionFile.digest]));
		}
		conventions.push(...parseConventions(conventionFile.text, source.layer, conventionFile.where));
		for (const example of parseRecords(exampleFile.text, exampleFile.where, validateExample)) {
			if (examples.has(example.id)) throw new Error(`${exampleFile.where}: duplicate proof example ${example.id}`);
			examples.set(example.id, example);
		}
		for (const decision of parseRecords(decisionFile.text, decisionFile.where, validateDecision)) {
			if (decisions.has(decision.id)) throw new Error(`${decisionFile.where}: duplicate proof decision ${decision.id}`);
			decisions.set(decision.id, decision);
		}
		// Legacy project JSONL allows a symbolic database directory; only real directories can own bundles.
		if (source.layer === "project" && !lstatSync(source.root).isSymbolicLink()) stored.push(...readApprovalBundleEntries(source.root));
	}
	const bundles = new Map<string, ApprovalBundle>();
	for (const { bundle, digest } of stored) {
		insertBundle({ conventions, examples, decisions, bundles }, bundle);
		inputs.update(JSON.stringify(digest));
	}
	return { conventions, examples, decisions, bundles, inputHash: inputs.digest("hex") };
}

function insertBundle(registry: {
	conventions : LoadedConvention[]          ;
	examples    : Map<string, Example>        ;
	decisions   : Map<string, Decision>       ;
	bundles     : Map<string, ApprovalBundle> ;
}, bundle: ApprovalBundle): void {
	validateBundleProof(bundle);
	const { convention, decision, examples } = bundle;
	const name = approvalBundleName(convention.key, bundle.file);
	if (convention.scope !== bundle.file || convention.id !== decision.id || decision.ref !== `${name}#approval`                    ) {
		throw new Error(`${name}: approval bundle identity does not match its proof`);
	}
	if (registry.conventions.some(record => record.id === convention.id) || registry.decisions.has(decision.id)                     ) {
		throw new Error(`${name}: duplicate convention or decision ID`);
	}
	if ([...registry.bundles.values()].some(existing => existing.file === bundle.file && existing.convention.key === convention.key)) {
		throw new Error(`${name}: duplicate literal rule scope`);
	}
	for (const example of examples) {
		if (registry.examples.has(example.id)) throw new Error(`${name}: duplicate proof example ${example.id}`);
		registry.examples.set(example.id, example);
	}
	registry.decisions.set(decision.id, decision);
	registry.conventions.push({ ...convention, layer: "project" });
	registry.bundles.set(convention.id, bundle);
}

/** Evaluate a proposed bundle using the same merged registry as an installed bundle, without publishing it. */
export function withApprovalBundle(registry: ApprovalRegistry, bundle: ApprovalBundle): ApprovalRegistry {
	const merged = {
		conventions : [...registry.conventions]   ,
		examples    : new Map(registry.examples)  ,
		decisions   : new Map(registry.decisions) ,
		bundles     : new Map(registry.bundles)   ,
	};
	insertBundle(merged, bundle);
	return merged;
}

export function approvalDocument(registry: ApprovalRegistry, decision: Decision, layer: ConventionLayer | undefined, resolveDocument: DocumentResolver): ReturnType<DocumentResolver> {
	const bundle = layer === "project" ? registry.bundles?.get(decision.id) : undefined;
	if (!bundle) return resolveDocument(decision.ref, layer);
	if (bundle.decision !== decision) throw new Error("approval document owner does not match its bundle");
	return { document: bundle.document, heading: "approval" };
}

/** Returns the section body only when the ref's real document lies inside the allowed root for that convention layer. */
export function documentResolver(roots: DocumentRoots): DocumentResolver {
	return (ref, layer) => {
		const root = typeof roots === "string" ? roots : layer ? roots[layer] : undefined;
		if (!root) throw new Error(`document root is missing for layer: ${layer ?? "unspecified"}`);
		const physicalRoot = realpathSync(root) ;
		const marker       = ref.indexOf ("#" ) ;
		if (marker <= 0 || marker === ref.length - 1) throw new Error(`invalid document ref: ${ref}`);
		const path    = ref.slice(0, marker ) ;
		const heading = ref.slice(marker + 1) ;
		if (isAbsolute(path)) throw new Error(`document ref escapes root: ${ref}`);

		const physical = realpathSync(resolve(physicalRoot, path)) ;
		const inside   = relative    (physicalRoot, physical     ) ;
		if (escapesRoot(inside)) throw new Error(`document ref escapes root: ${ref}`);
		return { document: readFileSync(physical, "utf8"), heading };
	};
}

function resolveConvention(registry: ApprovalRegistry, query: ApprovalQuery, resolveDocument: DocumentResolver): { readonly status: ApprovalResult["status"]; readonly convention?: LoadedConvention; readonly reasons: readonly string[] } {
	if (!query.key.startsWith(`v${LOOKUP_KEY_VERSION}|`)) return { status: "unknown", reasons: ["stale lookup key"] };

	const exact      = registry.conventions.filter(record => record.key === query.key                          ) ;
	const candidates = exact               .filter(record => approvalScopeMatches(registry, record, query.file)) ;

	for (const layer of LAYER_ORDER) {
		const inLayer = candidates.filter(record => record.layer === layer);
		if (inLayer.length === 0) continue;
		const top     = Math   .max   (...inLayer.map(record => specificity(registry, record))) ;
		const winners = inLayer.filter(record => specificity(registry, record) === top        ) ;
		if (winners.length !== 1)              return { status: "conflict", reasons: [`ambiguous conventions: ${winners.map(record => record.id).sort().join(",")}`] };
		const convention = winners[0]!;
		if (convention.status === "candidate") return { status: "unknown", convention, reasons: ["convention is candidate"] };
		if (convention.status === "rejected")  return { status: "rejected", convention, reasons: ["convention is rejected"] };
		return { status: "approved", convention, reasons: [] };
	}

	const approvedElsewhere = exact.some(record =>
		record.status === "approved" && verifyProof(registry, record, resolveDocument).reasons.length === 0
	);
	return { status: "unknown", reasons: [approvedElsewhere ? "exact convention is approved for a different file scope" : "no matching convention"] };
}

function versionsMatch(versions: Readonly<Record<string, number>>): boolean {
	return Object.entries(APPROVAL_VERSIONS).every(([name, version]) => versions[name] === version);
}

function verifyProof(registry: ApprovalRegistry, convention: LoadedConvention, resolveDocument: DocumentResolver): { readonly reasons: readonly string[]; readonly guide: readonly GuideExample[] } {
	const reasons: string[] = []                                    ;
	const decision          = registry.decisions.get(convention.id) ;
	if (!decision) return { reasons: ["matching decision is missing"], guide: [] };
	const problems: readonly (readonly [failed: boolean, message: string])[] = [
		[decision.id !== convention.id                                                                                                            , "decision id does not match convention id"               ],
		[!((decision.kind === "rule" || decision.kind === "exception") && decision.layer === "convention")                                        , "decision kind/layer is not an approved convention rule" ],
		[convention.approvedBy.trim() === "" || convention.date.trim() === "" || decision.approvedBy.trim() === "" || decision.date.trim() === "" , "human approval receipt is missing"                      ],
		[!versionsMatch(convention.versions)                                                                                                      , "convention versions are unsupported"                    ],
	];
	reasons.push(...problems.filter(([failed]) => failed).map(([, message]) => message));

	try {
		const resolved = approvalDocument(registry, decision, convention.layer, resolveDocument);
		if (sectionHash(resolved.document, resolved.heading) !== decision.docHash) reasons.push("decision document hash is stale");
	} catch (error) {
		reasons.push(`decision document is invalid: ${error instanceof Error ? error.message : String(error)}`);
	}

	const conventionLinks = new Set(convention.examples ?? [])                          ;
	const decisionLinks   = new Set(decision.examples ?? [])                            ;
	const linkedIds       = [...new Set([...conventionLinks, ...decisionLinks])].sort() ;
	if (linkedIds.length === 0) reasons.push("proof examples are missing");
	for (const id of linkedIds) if (!conventionLinks.has(id) || !decisionLinks.has(id)) reasons.push(`example link differs between convention and decision: ${id}`);

	const keyLanguage       = convention.key.split("|")[1] ;
	const linked: Example[] = []                           ;
	for (const id of linkedIds) {
		const example = registry.examples.get(id);
		if (!example) { reasons.push(`linked example is missing: ${id}`); continue; }
		linked.push(example);
		const exampleProblems: readonly (readonly [failed: boolean, message: string])[] = [
			[example.status !== "approved"                                                                                                , `example is not approved: ${id}`                   ],
			[example.approvedBy.trim() === "" || example.date.trim() === ""                                                               , `example human approval receipt is missing: ${id}` ],
			[!versionsMatch(example.versions)                                                                                             , `example versions are unsupported: ${id}`          ],
			[example.contentHash !== contentHashOf(example.before, example.after)                                                         , `example content hash is stale: ${id}`             ],
			[example.language !== keyLanguage || !example.patterns.includes(convention.pattern) || !example.rules.includes(convention.id) , `example is not relevant to convention: ${id}`     ],
		];
		reasons.push(...exampleProblems.filter(([failed]) => failed).map(([, message]) => message));
	}

	const positives = linked.filter(example => example.status === "approved" && example.verdict === "after-better" && example.rules.includes(convention.id))                                 ;
	const counters  = linked.filter(example => example.status === "approved" && (example.verdict === "bad" || example.verdict === "before-better") && example.rules.includes(convention.id)) ;
	if (positives.length === 0) reasons.push("approved after-better example is missing");
	if (counters.length === 0) reasons.push("relevant counterexample is missing");

	const guide = reasons.length === 0
		? positives.sort((left, right) => left.id.localeCompare(right.id)).map(example => ({ id: example.id, before: example.before, after: example.after }))
		: [];
	return { reasons, guide };
}

/** Checks the exact-key lookup and the approval proof together. writable is true only for an approved entry whose proofs all verify. */
export function evaluateApproval(registry: ApprovalRegistry, query: ApprovalQuery, resolveDocument: DocumentResolver): ApprovalResult {
	const found = resolveConvention(registry, query, resolveDocument);
	if (found.status !== "approved" || !found.convention) {
		return { status: found.status, writable: false, conventionId: found.convention?.id, layer: found.convention?.layer, reasons: found.reasons, guide: [], text: `Approval denied: ${found.reasons.join("; ")}` };
	}

	const proof = verifyProof(registry, found.convention, resolveDocument);
	if (proof.reasons.length > 0) return { status: "unknown", writable: false, conventionId: found.convention.id, layer: found.convention.layer, reasons: proof.reasons, guide: [], text: `Approval denied: ${proof.reasons.join("; ")}` };
	return { status: "approved", writable: true, conventionId: found.convention.id, layer: found.convention.layer, reasons: [], guide: proof.guide, text: `Approved: ${found.convention.id}\n${proof.guide.map(example => `[${example.id}]\n${example.after}`).join("\n")}` };
}

/** Turns the engine's table descriptions into current exact lookup keys and evaluates them in input order. */
export function evaluateDetected(registry: ApprovalRegistry, detected: readonly DetectedApproval[], resolveDocument: DocumentResolver): readonly EvaluatedApproval[] {
	return detected.map(group => {
		const query = { key: lookupKeyOf(group.language, group.context, group.kind, group.axes), file: group.file };
		return { query, result: evaluateApproval(registry, query, resolveDocument) };
	});
}

/** One operation's proof snapshot. A write boundary must validate provenance with a fresh resolver. */
export function documentSnapshot(roots: DocumentRoots): DocumentResolver {
	const resolve  = documentResolver(roots)                         ;
	const captured = new Map<string, ReturnType<DocumentResolver>>() ;

	return (ref, layer) => {
		const key      = JSON    .stringify([layer ?? null, ref]) ;
		const previous = captured.get      (key                 ) ;
		if (previous) return previous;

		const current = resolve(ref, layer);

		captured.set(key, current);

		return current;
	};
}
