import { createHash, randomUUID } from "node:crypto";
import { constants, closeSync, fstatSync, linkSync, lstatSync, mkdirSync, openSync, readSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setImmediate as yieldToTransport } from "node:timers/promises";
import { validateConvention, type Convention } from "@/engine/rules/conventions.ts";
import { validateDecision, validateExample, type Decision, type Example } from "@/engine/rules/examples.ts";
import { lookupKeyOf } from "@/engine/inspection/tables/signature.ts";
import { displayWidth, displayWidthAt } from "@/engine/inspection/tables/display-width.ts";
import { preservesTokens } from "@/engine/inspection/languages/typescript/core/16_token-preservation.ts";

export type ApprovalBundle = {
	readonly schemaVersion : 1                  ;
	readonly scopeKind     : "literal-file"     ;
	readonly file          : string             ;
	readonly convention    : Convention         ;
	readonly examples      : readonly Example[] ;
	readonly decision      : Decision           ;
	readonly document      : string             ;
};

const MAX_BYTES    = 4 * 1024 * 1024            ;
const LOCK_WAIT_MS = 5_000                      ;
const FINAL_NAME   = /^v1-[a-f0-9]{64}\.json$/u ;
const NOFOLLOW     = constants.O_NOFOLLOW ?? 0  ;

export const INTERFACE_RULE = {
	key             : lookupKeyOf("typescript", "InterfaceDeclaration", "interface-members", ["colon", "semicolon"])                          ,
	positiveFinding : "interface-members"                                                                                                     ,
	counterFinding  : "interface-members-compressed"                                                                                          ,
	counterexample  : "interface Compact { a: string; b: number; c: boolean }"                                                                ,
	limitation      : "Multiple members on one physical line are not an alignment table. Expanding them requires a separate structural edit." ,
} as const;

function validateFile(file: string): void {
	if (typeof file !== "string" || !file || file.includes("\\") || file.includes("\0") || file.startsWith("/") || /^[A-Za-z]:/u.test(file) || file.split("/").some(part => !part || part === "." || part === "..")) {
		throw new Error("approval bundle: file must be a normalized project-relative path");
	}
}

export function approvalBundleName(key: string, file: string): string {
	if (typeof key !== "string" || !key) throw new Error("approval bundle: key is required");
	validateFile(file);
	return `v1-${createHash("sha256").update(JSON.stringify([key, file]), "utf8").digest("hex")}.json`;
}

/** Check a bounded property-row witness, not arbitrary TypeScript source or a replacement for AST planning. */
function positiveWitness(before: string, after: string): boolean {
	if (before === after || before.length > 12_288 || after.length > 12_288 || !preservesTokens(before, after)) return false;
	const lines = before.split("\n");
	if (lines.length < 3) return false;

	const rows = [];
	for (const line of lines) {
		const row = /^([\t ]+(?:readonly[\t ]+)?[$_\p{ID_Start}][$\p{ID_Continue}]*\??)[\t ]*(:[\t ]*[$_\p{ID_Start}][$\p{ID_Continue}]*(?:\.[$_\p{ID_Start}][$\p{ID_Continue}]*)*(?:\[\])*)[\t ]*(;[\t ]*)$/u.exec(line);
		if (!row) return false;
		rows.push({ name: row[1]!, type: row[2]!, tail: row[3]!, width: displayWidth(row[1]!) });
	}

	const colon     = Math.max(...rows.map(row => row.width)) + 1              ;
	const ends      = rows.map(row => colon + displayWidthAt(row.type, colon)) ;
	const semicolon = Math.max(...ends) + 1                                    ;
	return rows.map((row, index) => `${row.name}${" ".repeat(colon - row.width)}${row.type}${" ".repeat(semicolon - ends[index]!)}${row.tail}`).join("\n") === after;
}

/** A bundle's proof is self-contained; legacy examples cannot fill any of its links. */
export function validateBundleProof(bundle: ApprovalBundle): void {
	const { convention, decision, examples, file } = bundle;
	const [positive, counter] = examples;
	const links        = [positive?.id, counter?.id]                                                                                  ;
	const matchesLinks = (ids: readonly string[] = []) => ids.length === 2 && links.every(id => id !== undefined && ids.includes(id)) ;
	if (!positive || !counter || examples.length !== 2 || positive.id === counter.id
		|| !matchesLinks(convention.examples) || !matchesLinks(decision.examples)
		|| convention.key !== INTERFACE_RULE.key || convention.pattern !== "DESCRIBE"
		|| positive.verdict !== "after-better" || !positiveWitness(positive.before, positive.after)
		|| positive.source.kind !== "own-code" || positive.source.path !== file
		|| !positive.asserts.before?.has?.includes(INTERFACE_RULE.positiveFinding)
		|| counter.verdict !== "bad" || counter.before !== INTERFACE_RULE.counterexample || counter.after !== counter.before
		|| counter.before === positive.before || counter.before === positive.after || counter.source.kind !== "synthetic"
		|| !counter.asserts.before?.has?.includes(INTERFACE_RULE.counterFinding) || counter.note !== INTERFACE_RULE.limitation) {
		throw new Error("approval bundle: invalid owned positive or counterexample proof");
	}
}

function directory(path: string, create: boolean): boolean {
	try {
		if (create) {
			try { mkdirSync(path); } catch (error) {
				if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
			}
		}
		const stat = lstatSync(path);
		if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`approval bundle: unsafe directory ${path}`);
		return true;
	} catch (error) {
		if (!create && (error as NodeJS.ErrnoException).code === "ENOENT") return false;
		throw error;
	}
}

function parseBundle(bytes: Buffer, name: string): ApprovalBundle {
	let value: unknown;
	try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
	catch { throw new Error(`approval bundle: malformed UTF-8 or JSON in ${name}`); }
	if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`approval bundle: invalid envelope in ${name}`);
	const record = value as Record<string, unknown>;
	if (Object.keys(record).length !== 7 || record.schemaVersion !== 1 || record.scopeKind !== "literal-file" || typeof record.file !== "string" || !Array.isArray(record.examples) || typeof record.document !== "string") throw new Error(`approval bundle: invalid envelope in ${name}`);
	validateFile(record.file);
	const convention = validateConvention (record.convention, `${name}.convention`                             ) ;
	const examples   = record.examples.map((item, index) => validateExample(item, `${name}.examples[${index}]`)) ;
	const decision   = validateDecision   (record.decision, `${name}.decision`                                 ) ;
	if (convention.scope !== record.file || convention.status !== "approved" || approvalBundleName(convention.key, record.file) !== name) throw new Error(`approval bundle: identity mismatch in ${name}`);
	const bundle = { schemaVersion: 1, scopeKind: "literal-file", file: record.file, convention, examples, decision, document: record.document } as const;
	validateBundleProof(bundle);
	return bundle;
}

function readFinal(path: string, name: string): { bundle: ApprovalBundle; digest: string } {
	const stat = lstatSync(path);
	if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`approval bundle: final is not a regular file: ${name}`);
	const fd = openSync(path, constants.O_RDONLY | NOFOLLOW);
	try {
		const opened = fstatSync(fd);
		if (!opened.isFile() || opened.size > MAX_BYTES) throw new Error(`approval bundle: invalid final size or type: ${name}`);
		const buffer = Buffer.alloc(opened.size + 1) ;
		let length   = 0                             ;
		while (length < buffer.length) {
			const count = readSync(fd, buffer, length, buffer.length - length, null);
			if (!count) break;
			length += count;
		}
		if (length !== opened.size) throw new Error(`approval bundle: final size changed while reading: ${name}`);
		const bytes = buffer.subarray(0, length);
		return { bundle: parseBundle(bytes, name), digest: `sha256:${createHash("sha256").update(bytes).digest("hex")}` };
	} finally { closeSync(fd); }
}

export function readApprovalBundleEntries(projectDb: string): readonly { bundle: ApprovalBundle; digest: string }[] {
	if (!directory(projectDb, false)) return [];
	const namespace = join(projectDb, "approval-bundles");
	if (!directory(namespace, false)) return [];
	const result: { bundle: ApprovalBundle; digest: string }[] = [];
	for (const name of readdirSync(namespace).sort()) {
		if (!FINAL_NAME.test(name)) {
			if (name.startsWith("v1-") && name.endsWith(".json")) throw new Error(`approval bundle: invalid final name ${name}`);
			continue;
		}
		result.push(readFinal(join(namespace, name), name));
	}
	return result;
}

export function readApprovalBundles(projectDb: string): readonly ApprovalBundle[] {
	return readApprovalBundleEntries(projectDb).map(entry => entry.bundle);
}

function abort(signal: AbortSignal): void {
	if (signal.aborted) throw signal.reason ?? new Error("approval bundle: aborted");
}

async function acquire(path: string, signal: AbortSignal): Promise<number> {
	const deadline = performance.now() + LOCK_WAIT_MS;
	for (;;) {
		abort(signal);
		try { return openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOFOLLOW, 0o600); }
		catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		}
		if (performance.now() >= deadline) throw new Error(`approval bundle: writer lock is busy: ${path}`);
		await new Promise<void>((resolve, reject) => {
			const timer   = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolve(); }, 50)                                                           ;
			const onAbort = () => { clearTimeout(timer); signal.removeEventListener("abort", onAbort); reject(signal.reason ?? new Error("approval bundle: aborted")); } ;
			signal.addEventListener("abort", onAbort, { once: true });
			if (signal.aborted) onAbort();
		});
	}
}

export async function publishApprovalBundle(projectRoot: string, key: string, file: string, signal: AbortSignal, prepare: () => Promise<ApprovalBundle>, recheck?: () => void, verifyWorkspace?: () => Promise<void>): Promise<{ name: string; warnings: readonly string[] }> {
	const name = approvalBundleName(key, file);
	abort(signal);
	directory(projectRoot, false);
	const db = join(projectRoot, ".boxbox");
	directory(db, true);
	const namespace = join(db, "approval-bundles");
	directory(namespace, true);
	const lock                = join(namespace, ".writer-lock") ;
	const lockFd              = await acquire(lock, signal)     ;
	let stage      : string | undefined                         ;
	let committed             = false                           ;
	const warnings : string[] = []                              ;
	try {
		abort(signal);
		const existing = readApprovalBundles(db);
		if (existing.some(bundle => bundle.convention.key === key && bundle.file === file)) throw new Error(`approval bundle: already exists: ${name}`);
		const bundle = await prepare();
		abort(signal);
		const bytes = Buffer.from(JSON.stringify(bundle), "utf8");
		if (bytes.length > MAX_BYTES) throw new Error("approval bundle: bundle too large");
		const validated = parseBundle(bytes, name);
		if (validated.convention.key !== key || validated.file !== file) throw new Error("approval bundle: prepared identity mismatch");
		const stagePath = join    (namespace, `.stage-${randomUUID()}`                                                   ) ;
		const fd        = openSync(stagePath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOFOLLOW, 0o600) ;
		stage = stagePath;
		try {
			if (!fstatSync(fd).isFile()) throw new Error("approval bundle: staging file is not regular");
			writeFileSync(fd, bytes);
		} finally { closeSync(fd); }
		await yieldToTransport();
		abort(signal);
		if (verifyWorkspace) await verifyWorkspace();
		recheck?.();
		abort(signal);
		try { linkSync(stage, join(namespace, name)); }
		catch (error) {
			if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error(`approval bundle: already exists: ${name}`);
			throw new Error(`approval bundle: atomic no-replace hard link unavailable: ${String(error)}`);
		}
		committed = true;
	} finally {
		if (stage) {
			try { unlinkSync(stage); } catch (error) { if (committed) warnings.push(`staging cleanup failed: ${String(error)}`); }
		}
		try { closeSync(lockFd); } catch (error) { if (committed) warnings.push(`lock close failed: ${String(error)}`); }
		try { unlinkSync(lock); } catch (error) { if (committed) warnings.push(`lock cleanup failed: ${String(error)}`); }
	}
	return { name, warnings };
}
