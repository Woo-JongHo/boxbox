import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { nativeApprovalChoice, nativeApprovalRequest } from "@/engine/changes/writing/preview.ts";
import { ruleApprovalHandlers } from "@/engine/rules/approval/rule-approval.ts";
import { approvalContext } from "@/engine/rules/approval/approval-context.ts";
import { authoringGuide } from "@/engine/rules/registry/authoring-guide.ts";
import { evaluateApproval } from "@/engine/rules/registry/registry.ts";

const KEY             = "v1|typescript|InterfaceDeclaration|interface-members|colon>semicolon"           ;
const FILE            = "pilot.ts"                                                                       ;
const SOURCE          = "interface Pilot {\n\ta: string;\n\tlongValue: number;\n\tmiddle: boolean;\n}\n" ;
const roots: string[] = []                                                                               ;

function fixture(): string {
	const root = mkdtempSync(join(tmpdir(), "boxbox-rule-approval-"));
	roots.push(root);
	writeFileSync(join(root, FILE), SOURCE);
	return root;
}

afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

// Keep the original test deadline. Identify the pending operation even if the runner kills its parser.
async function traceStage<T>(name: string, operation: Promise<T>): Promise<T> {
	const started = performance.now()                                                                              ;
	const timer   = setTimeout     (() => console.warn(`Rule approval still waiting for ${name} after 5s`), 5_000) ;
	try {
		return await operation;
	} finally {
		clearTimeout(timer);
		const elapsed = Math.round(performance.now() - started);
		if (elapsed >= 5_000) console.warn(`Rule approval finished ${name} after ${elapsed}ms`);
	}
}

test("confirmed authoring registers a scoped rule without formatting and later alignment revalidates proof", async () => {
	const root     = fixture()                    ;
	const other    = "other.ts"                   ;
	const signal   = new AbortController().signal ;
	const handlers = ruleApprovalHandlers()       ;
	writeFileSync(join(root, other), SOURCE);

	const form = await traceStage("rule preview", handlers.prepare(root, FILE, KEY, signal));
	expect(form.message            ).toContain(KEY                                                     ) ;
	expect(form.message            ).toContain("interface Compact { a: string; b: number; c: boolean }") ;
	expect(form.message            ).toContain("Before:\n\ta: string;"                                 ) ;
	expect(form.message            ).toContain("After:\n\ta "                                          ) ;
	expect(readdirSync(root).sort()).toEqual  ([other, FILE].sort()                                    ) ;

	const receipt = JSON.parse(await traceStage("registration and revalidation", handlers.commit(root, form, signal)));
	expect(receipt).toMatchObject({ committed: true, sourceWritten: false, digest: form.digest });
	expect(readFileSync(join(root, FILE), "utf8")).toBe(SOURCE);
	await expect(handlers.commit(root, form, signal)).rejects.toThrow("not outstanding");

	const { registry, resolveDocument } = approvalContext(root);
	const scoped = evaluateApproval(registry, { key: KEY, file: FILE }, resolveDocument);
	expect(scoped                                                                                                            ).toMatchObject({ writable: true, layer: "project" }              ) ;
	expect(evaluateApproval(registry, { key: KEY, file: other }, resolveDocument).writable                                   ).toBe         (false                                             ) ;
	expect(evaluateApproval(registry, { key: KEY.replace("colon>semicolon", "colon"), file: FILE }, resolveDocument).writable).toBe         (false                                             ) ;
	expect(authoringGuide(registry, FILE, "typescript", resolveDocument).rules.find(rule => rule.key === KEY)                ).toMatchObject({ id: scoped.conventionId, scope: FILE, key: KEY }) ;

	const approval = await traceStage("alignment preview", nativeApprovalRequest(root, FILE, KEY))                              ;
	const result   = JSON.parse(await traceStage("alignment and fixed point", nativeApprovalChoice(root, approval, "approve"))) ;
	expect(result                                 )    .toMatchObject({ written: true, fixedPoint: true }) ;
	expect(readFileSync(join(root, FILE), "utf8") ).not.toBe         (SOURCE                             ) ;
	expect(readFileSync(join(root, other), "utf8"))    .toBe         (SOURCE                             ) ;
}, 60_000);

test("stale source and cancelled or copied forms cannot register a rule", async () => {
	const root       = fixture()                                                  ;
	const handlers   = ruleApprovalHandlers()                                     ;
	const controller = new AbortController()                                      ;
	const form       = await handlers.prepare(root, FILE, KEY, controller.signal) ;
	await expect(handlers.commit(root, { ...form }, controller.signal)).rejects.toThrow("not outstanding");
	writeFileSync(join(root, FILE), `${SOURCE}\n`);
	await expect(handlers.commit(root, form, controller.signal)).rejects.toThrow("changed");
	expect(approvalContext(root).registry.bundles?.size).toBe(0);

	const fresh = await handlers.prepare(root, FILE, KEY, controller.signal);
	controller.abort(new Error("test host disconnected"));
	await expect(handlers.commit(root, fresh, controller.signal)).rejects.toThrow("test host disconnected");
	expect(approvalContext(root).registry.bundles?.size).toBe(0);
}, 60_000);

test("the standalone approve command never publishes a rule", () => {
	const root     = fixture      ()                                                                                                   ;
	const cli      = resolve      ("product/packages/cli/entry.ts"                                                                   ) ;
	const launched = Bun.spawnSync([process.execPath, cli, "approve", "--file", FILE, "--key", KEY, "--yes", "--json"], { cwd: root }) ;
	expect(launched.exitCode         ).not.toBe     (0                       ) ;
	expect(launched.stdout.toString())    .toContain("HOST_APPROVAL_REQUIRED") ;
	expect(readdirSync(root)         )    .toEqual  ([FILE]                  ) ;
});

test.each([[undefined, ""], ["\n", "\n\n"]] as const)("legacy registry path or byte drift invalidates an outstanding rule preview", async (before, after) => {
	const root     = fixture()                    ;
	const handlers = ruleApprovalHandlers()       ;
	const signal   = new AbortController().signal ;
	const db       = join(root, ".boxbox")        ;
	mkdirSync(db);
	const registry = join(db, "conventions.jsonl");
	if (before !== undefined) writeFileSync(registry, before);
	const form = await handlers.prepare(root, FILE, KEY, signal);
	writeFileSync(registry, after);
	await expect(handlers.commit(root, form, signal)).rejects.toThrow("provenance changed");
	expect(approvalContext(root).registry.bundles?.size).toBe(0);
	expect(readFileSync(registry, "utf8")).toBe(after);
}, 60_000);

test("a lost workspace after staging prevents publication and clears the stage", async () => {
	const root     = fixture()                                       ;
	const handlers = ruleApprovalHandlers()                          ;
	const signal   = new AbortController().signal                    ;
	const form     = await handlers.prepare(root, FILE, KEY, signal) ;
	const folder   = join(root, ".boxbox", "approval-bundles")       ;
	const result = await handlers.commit(root, form, signal, async () => {
		expect(readdirSync(folder).some(name => name.startsWith(".stage-"))).toBe(true);
		await Promise.resolve();
		throw new Error("workspace lost");
	}).catch(error => error);
	expect(result).toBeInstanceOf(Error);
	expect(result.message).toBe("workspace lost");

	expect(readdirSync(folder)).toEqual([]);
	expect(readFileSync(join(root, FILE), "utf8")).toBe(SOURCE);

	expect(approvalContext(root).registry.bundles?.size).toBe(0);
}, 60_000);
