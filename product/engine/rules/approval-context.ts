import      { ruleData                                                 } from "@/engine/rules/data-paths.ts"  ;
import      { createHash                                               } from "node:crypto"                   ;
import      { existsSync                                               } from "node:fs"                       ;
import      { dirname, join                                            } from "node:path"                     ;
import      { approvalDocument, documentSnapshot, loadApprovalRegistry } from "@/engine/rules/registry.ts"    ;
import type { ApprovalRegistry, DocumentResolver, RegistrySource       } from "@/engine/rules/registry.ts"    ;
import      { resolveConfig                                            } from "@/engine/operations/config.ts" ;

interface ApprovalContext {
	readonly registry          : ApprovalRegistry ;
	readonly resolveDocument   : DocumentResolver ;
	readonly fingerprint       : string           ;
	readonly configFingerprint : string           ;
}

export function approvalContext(root: string): ApprovalContext {
	const config     = resolveConfig(root)                                          ;
	const userConfig = config.sources.find(source => source.layer === "user")?.path ;
	const userRoot   = userConfig ? dirname(userConfig) : undefined                 ;
	const projectDb  = join(root, ".boxbox")                                        ;
	const presetRoot = ruleData("presets/recommended/")                             ;
	const sources: RegistrySource[] = [
		...(existsSync(projectDb) ? [{ root: projectDb, layer: "project" as const }] : []),
		...(userRoot && existsSync(userRoot) ? [{ root: userRoot, layer: "user" as const }] : []),
		{ root: presetRoot, layer: "preset" as const },
	];
	const roots           = { project: root, ...(userRoot && existsSync(userRoot) ? { user: userRoot } : {}), preset: presetRoot } ;
	const registry        = loadApprovalRegistry(sources)                                                                          ;
	const resolveDocument = documentSnapshot(roots)                                                                                ;
	const documents = [...registry.decisions.values()].flatMap(decision => {
		const layers = [...new Set(registry.conventions.filter(record => record.id === decision.id).map(record => record.layer))];

		return (layers.length ? layers : [undefined]).map(layer => {
			try {
				const resolved = approvalDocument(registry, decision, layer, resolveDocument);

				return [decision.id, layer ?? null, decision.ref, resolved.heading, resolved.document];
			} catch (error) {
				return [decision.id, layer ?? null, decision.ref, "invalid", error instanceof Error ? error.message : String(error)];
			}
		});
	});
	const evidence = JSON.stringify({
		config      : config.fingerprint                ,
		conventions : registry.conventions              ,
		examples    : [...registry.examples.entries()]  ,
		decisions   : [...registry.decisions.entries()] ,
		inputs      : registry.inputHash                ,
		documents,
	});
	return { registry, resolveDocument, configFingerprint: config.fingerprint, fingerprint: `sha256:${createHash("sha256").update(evidence).digest("hex")}` };
}

/** Bind the registry and selected configuration to the snapshot used by every later provenance check. */
export function preparedPipelineContext(root: string, expectedConfigFingerprint?: string) {
	const context = approvalContext(root);
	if (expectedConfigFingerprint !== undefined && context.configFingerprint !== expectedConfigFingerprint) throw new Error("configuration changed before pipeline preparation");
	return {
		registry        : context.registry        ,
		resolveDocument : context.resolveDocument ,
		provenance      : () => {
			const current = approvalContext(root).fingerprint;
			if (current !== context.fingerprint) throw new Error("configuration or approval provenance changed after preparation");
			return current;
		},
	};
}
