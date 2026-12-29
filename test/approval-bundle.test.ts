import      { afterEach, describe, expect, test } from "bun:test"                                   ;
import      {
              existsSync                      ,
              linkSync                        ,
              mkdirSync                       ,
              mkdtempSync                     ,
              readFileSync                    ,
              readdirSync                     ,
              rmSync                          ,
              symlinkSync                     ,
              writeFileSync
                                                } from "node:fs"                                    ;
import      { tmpdir                            } from "node:os"                                    ;
import      { join, resolve                     } from "node:path"                                  ;
import      { spawnSync                         } from "node:child_process"                         ;
import      {
              approvalBundleName              ,
              INTERFACE_RULE                  ,
              publishApprovalBundle           ,
              readApprovalBundles
                                                } from "@/engine/rules/approval/approval-bundle.ts" ;
import type { ApprovalBundle                    } from "@/engine/rules/approval/approval-bundle.ts" ;
import      { contentHashOf, sectionHash        } from "@/engine/rules/conventions/examples.ts"     ;
import type { Example                           } from "@/engine/rules/conventions/examples.ts"     ;
import      {
              APPROVAL_VERSIONS               ,
              documentResolver                ,
              evaluateApproval                ,
              loadApprovalRegistry            ,
              withApprovalBundle
                                                } from "@/engine/rules/registry/registry.ts"        ;
import      { lookupKeyOf                       } from "@/engine/inspection/grouping/signature.ts"  ;

const KEY             = lookupKeyOf("typescript", "InterfaceDeclaration", "interface-members", ["colon", "semicolon"]);
const ID              = "bundle-rule";
const roots: string[] = [];

function workspace(): string {
	const root = mkdtempSync(join(tmpdir(), "boxbox-approval-bundle-"));
	roots.push(root);
	return root;
}

function proof(file: string): ApprovalBundle {
	const ids      = ["bundle-positive", "bundle-counter"];
	const document = "# approval\n\nAlign separate interface member rows; do not expand compressed members.\n";
	const example = (id: string, verdict: Example["verdict"], before: string, after: string): Example => ({
		schemaVersion: 1, id, status: "approved", versions: APPROVAL_VERSIONS, language: "typescript", regime: "table",
		patterns: ["DESCRIBE"], rules: [ID], before, after, contentHash: contentHashOf(before, after), verdict,
		asserts: { before: { has: [verdict === "bad" ? INTERFACE_RULE.counterFinding : INTERFACE_RULE.positiveFinding] } },
		source: verdict === "bad" ? { kind: "synthetic", license: "test" } : { kind: "own-code", license: "test", path: file },
		...(verdict === "bad" ? { note: INTERFACE_RULE.limitation } : {}), approvedBy: "host-confirmed", date: "2026-10-04",
	});
	return {
		schemaVersion: 1, scopeKind: "literal-file", file,
		convention : { schemaVersion: 1, id: ID, key: KEY, pattern: "DESCRIBE", status: "approved", scope: file, examples: ids, versions: APPROVAL_VERSIONS, approvedBy: "host-confirmed", date: "2026-10-04" }                                     ,
		examples   : [
			example(ids[0]!, "after-better", "  a: string;\n  longer: number;\n  mid: boolean;", "  a      : string  ;\n  longer : number  ;\n  mid    : boolean ;"),
			example(ids[1]!, "bad", "interface Compact { a: string; b: number; c: boolean }", "interface Compact { a: string; b: number; c: boolean }"),
		],
		decision   : { schemaVersion: 1, id: ID, kind: "rule", layer: "convention", ref: `${approvalBundleName(KEY, file)}#approval`, docHash: sectionHash(document, "approval"), examples: ids, approvedBy: "host-confirmed", date: "2026-10-04" } ,
		document                                                                                                                                                                                                                                    ,
	};
}

function load(root: string) {
	return loadApprovalRegistry([{ root: join(root, ".boxbox"), layer: "project" }]);
}

function evaluate(root: string, file: string) {
	return evaluateApproval(load(root), { key: KEY, file }, documentResolver(root));
}

function publish(root: string, file: string, signal = new AbortController().signal) {
	return publishApprovalBundle(root, KEY, file, signal, async () => proof(file));
}

afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("approval bundle publication", () => {
	test("commits once and a freshly loaded registry grants only the exact file and key", async () => {
		const root   = workspace()               ;
		const file   = "src/Pilot.ts"            ;
		const result = await publish(root, file) ;
		expect(result.name                                                                                ).toBe         (approvalBundleName(KEY, file)                                             ) ;
		expect(evaluate(root, file)                                                                       ).toMatchObject({ status: "approved", writable: true, conventionId: ID, layer: "project" }) ;
		expect(evaluate(root, "src/pilot.ts").writable                                                    ).toBe         (false                                                                     ) ;
		expect(evaluateApproval(load(root), { key: `${KEY}other`, file }, documentResolver(root)).writable).toBe         (false                                                                     ) ;
		const final = join        (root, ".boxbox", "approval-bundles", result.name) ;
		const bytes = readFileSync(final                                           ) ;
		await expect(publish(root, file)).rejects.toThrow("already exists");
		expect(readFileSync(final)).toEqual(bytes);
	});

	test.skipIf(process.platform === "win32")("treats wildcard characters as literal rather than matching siblings", async () => {
		for (const [file, sibling] of [["src/a*.ts", "src/abc.ts"], ["src/b?.ts", "src/b1.ts"]]) {
			const root = workspace();
			mkdirSync(join(root, "src"));
			writeFileSync(join(root, file!), "literal");
			writeFileSync(join(root, sibling!), "sibling");
			await publish(root, file!);
			expect(evaluate(root, file!).writable).toBe(true);
			expect(evaluate(root, sibling!).writable).toBe(false);
		}
	});

	test("rejects a legacy equal-specificity collision during the locked recheck without changing legacy bytes", async () => {
		const root = workspace()                ;
		const db   = join     (root, ".boxbox") ;
		mkdirSync(db);
		const file       = "src/a.ts";
		const legacy     = { ...proof(file).convention, id: "legacy-rule", examples: [], status: "candidate" };
		const legacyPath = join(db, "conventions.jsonl");
		writeFileSync(legacyPath, `${JSON.stringify(legacy)}\n`);
		const before = readFileSync(legacyPath) ;
		const bundle = proof       (file      ) ;
		await expect(publishApprovalBundle(root, KEY, file, new AbortController().signal, async () => bundle, () => {
			const merged = withApprovalBundle(load(root), bundle                                ) ;
			const result = evaluateApproval  (merged, { key: KEY, file }, documentResolver(root)) ;
			expect(result.status).toBe("conflict");
			if (!result.writable || result.conventionId !== ID) throw new Error("merged registry does not select proposed rule");
		})).rejects.toThrow("merged registry does not select proposed rule");
		expect(readFileSync(legacyPath)).toEqual(before);
		expect(readApprovalBundles(db)).toEqual([]);
	});

	test("abort during preparation and a throwing recheck leave no committed final", async () => {
		const root       = workspace()           ;
		const controller = new AbortController() ;
		await expect(publishApprovalBundle(root, KEY, "a.ts", controller.signal, async () => {
			controller.abort(new Error("cancelled before commit"));
			return proof("a.ts");
		})).rejects.toThrow("cancelled before commit");
		await expect(publishApprovalBundle(root, KEY, "b.ts", new AbortController().signal, async () => proof("b.ts"), () => {
			throw new Error("recheck failed");
		})).rejects.toThrow("recheck failed");
		expect(readApprovalBundles(join(root, ".boxbox"))).toEqual([]);
	});

	test("cooperating concurrent writers for the same identity have one winner", async () => {
		const root = workspace();
		let entered!: () => void;
		let release!: () => void;
		const inside  = new Promise<void>(resolve => { entered = resolve; }) ;
		const barrier = new Promise<void>(resolve => { release = resolve; }) ;
		const first = publishApprovalBundle(root, KEY, "a.ts", new AbortController().signal, async () => {
			entered();
			await barrier;
			return proof("a.ts");
		});
		await inside;
		let secondPrepared = false;
		const second = publishApprovalBundle(root, KEY, "a.ts", new AbortController().signal, async () => {
			secondPrepared = true;
			return proof("a.ts");
		});
		const outcome = second.then(() => undefined, (error: unknown) => error);
		release();
		await first;
		expect(await outcome                             ).toMatchObject({ message: expect.stringContaining("already exists") }) ;
		expect(secondPrepared                            ).toBe         (false                                                 ) ;
		expect(readApprovalBundles(join(root, ".boxbox"))).toHaveLength (1                                                     ) ;
	});

	test("ignores staging leftovers, reads a two-link final, and survives a fresh process", async () => {
		const root = workspace();
		const { name } = await publish(root, "a.ts");
		const namespace = join(root, ".boxbox", "approval-bundles");
		linkSync(join(namespace, name), join(namespace, ".stage-linked"));
		writeFileSync(join(namespace, ".stage-partial"), "{broken");
		expect(readApprovalBundles(join(root, ".boxbox"))).toHaveLength(1);
		const modulePath = resolve  (import.meta.dir, "../product/engine/rules/approval/approval-bundle.ts"                                                                                                                                                                             ) ;
		const child      = spawnSync(process.execPath, ["-e", `import { readApprovalBundles } from ${JSON.stringify(modulePath)}; console.log(JSON.stringify(readApprovalBundles(process.argv[1])));`, join(root, ".boxbox")], { cwd: resolve(import.meta.dir, ".."), encoding: "utf8" }) ;
		expect(child.status).toBe(0);
		expect(JSON.parse(child.stdout)).toEqual([proof("a.ts")]);
	});

	test("malformed final bundles fail closed rather than being skipped", async () => {
		const root = workspace();
		const { name } = await publish(root, "a.ts");
		writeFileSync(join(root, ".boxbox", "approval-bundles", name), "{broken");
		expect(() => readApprovalBundles(join(root, ".boxbox"))).toThrow("malformed");
		expect(() => load(root)).toThrow("malformed");
		await expect(publish(root, "b.ts")).rejects.toThrow("malformed");
		expect(existsSync(join(root, ".boxbox", "approval-bundles", approvalBundleName(KEY, "b.ts")))).toBe(false);
	});

	test("external evidence and mutated assertions cannot complete a bundled proof", async () => {
		const root = workspace();
		const { name } = await publish(root, "a.ts");
		const db     = join (root, ".boxbox"             ) ;
		const path   = join (db, "approval-bundles", name) ;
		const bundle = proof("a.ts"                      ) ;
		const [positive, counter] = bundle.examples as readonly [Example, Example];
		writeFileSync(join(db, "examples.jsonl"), `${JSON.stringify(counter)}\n`);
		writeFileSync(path, JSON.stringify({ ...bundle, examples: [positive] }));
		expect(() => load(root)).toThrow("invalid owned positive or counterexample proof");
		rmSync(join(db, "examples.jsonl"));
		writeFileSync(path, JSON.stringify({ ...bundle, examples: [positive, { ...counter, asserts: { before: { has: ["other-finding"] } } }] }));
		expect(() => load(root)).toThrow("invalid owned positive or counterexample proof");
		writeFileSync(path, JSON.stringify({ ...bundle, examples: [{ ...positive, before: positive.after, after: positive.before, contentHash: contentHashOf(positive.after, positive.before) }, counter] }));
		expect(() => load(root)).toThrow("invalid owned positive or counterexample proof");
		const packed = {
			before: "  a: string; d: number;\n  b: string; e: number;\n  c: string; f: number;",
			after: "  a : string; d: number ;\n  b : string; e: number ;\n  c : string; f: number ;",
		};
		writeFileSync(path, JSON.stringify({ ...bundle, examples: [{ ...positive, ...packed, contentHash: contentHashOf(packed.before, packed.after) }, counter] }));
		expect(() => load(root)).toThrow("invalid owned positive or counterexample proof");
	});

	test.skipIf(process.platform === "win32")("symbolic project database preserves legacy records but cannot publish bundles", async () => {
		const root   = workspace();
		const db     = workspace();
		const legacy = { ...proof("a.ts").convention, status: "candidate" as const };
		writeFileSync(join(db, "conventions.jsonl"), `${JSON.stringify(legacy)}\n`);
		symlinkSync(db, join(root, ".boxbox"));
		expect(load(root).conventions).toEqual([{ ...legacy, layer: "project" }]);
		await expect(publish(root, "a.ts")).rejects.toThrow("unsafe directory");
	});

	test.skipIf(process.platform === "win32")("rejects symbolic namespace and final links", async () => {
		const root = workspace()                ;
		const db   = join     (root, ".boxbox") ;
		mkdirSync(db);
		const outside = workspace();
		symlinkSync(outside, join(db, "approval-bundles"));
		await expect(publish(root, "a.ts")).rejects.toThrow("unsafe directory");
		expect(() => readApprovalBundles(db)).toThrow("unsafe directory");
		rmSync(join(db, "approval-bundles"));
		mkdirSync(join(db, "approval-bundles"));
		const name   = approvalBundleName(KEY, "a.ts"           ) ;
		const target = join              (outside, "target.json") ;
		writeFileSync(target, JSON.stringify(proof("a.ts")));
		symlinkSync(target, join(db, "approval-bundles", name));
		expect(() => readApprovalBundles(db)).toThrow("not a regular file");
		await expect(publish(root, "b.ts")).rejects.toThrow("not a regular file");
		expect(readdirSync(outside)).toEqual(["target.json"]);
	});
});
