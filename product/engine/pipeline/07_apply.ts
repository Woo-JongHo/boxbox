import      {
              closeSync             ,
              constants             ,
              fchmodSync            ,
              fstatSync             ,
              lstatSync             ,
              openSync              ,
              readFileSync          ,
              renameSync            ,
              unlinkSync            ,
              writeFileSync         ,
                                      } from "node:fs"     ;
import      { basename, dirname, join } from "node:path"                        ;
import      { randomUUID              } from "node:crypto"                      ;

import      { acquireWriteLock        } from "@/engine/changes/process-lock.ts" ;

interface FileIdentity {
	readonly dev     : number ;
	readonly ino     : number ;
	readonly mode    : number ;
	readonly size    : number ;
	readonly mtimeMs : number ;
	readonly ctimeMs : number ;
}

export interface SafeFileOperations {
	/** Exact bytes approved by the caller, including the unchanged input for previews. */
	readonly expectedOutput? : () => Buffer                              ;
	readonly beforeCommit?   : (target: string, working: string) => void ;
	readonly rename?         : (from: string, to: string) => void        ;
}

export interface StagedFile {
	readonly initial : Buffer ;
	readonly working : string ;
}

interface PreparedUpdate extends StagedFile {
	readonly target           : string       ;
	readonly release          : () => void   ;
	readonly originalIdentity : FileIdentity ;
}

const IDENTITY_FIELDS = ["dev", "ino", "mode", "size", "mtimeMs", "ctimeMs"] as const;

function identity(path: string): FileIdentity {
	const value = lstatSync(path);
	if (value.isSymbolicLink()) throw new Error(`refusing to replace symbolic link: ${path}`);
	if (!value.isFile()) throw new Error(`refusing to replace non-regular file: ${path}`);
	if (value.nlink !== 1) throw new Error(`refusing to replace multiply-linked file: ${path}`);
	return {
		dev     : value.dev     ,
		ino     : value.ino     ,
		mode    : value.mode    ,
		size    : value.size    ,
		mtimeMs : value.mtimeMs ,
		ctimeMs : value.ctimeMs ,
	};
}

function sameIdentity(left: FileIdentity, right: FileIdentity): boolean {
	return IDENTITY_FIELDS.every(field => left[field] === right[field]);
}

function createCopy(path: string, bytes: Buffer, mode: number): FileIdentity {
	const descriptor = openSync(path, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
	try {
		try {
			writeFileSync(descriptor, bytes);
			fchmodSync(descriptor, mode & 0o7777);
			return fstatSync(descriptor);
		} finally { closeSync(descriptor); }
	} catch (error) {
		unlinkSync(path);
		throw error;
	}
}

function removeCopy(path: string): void {
	try { unlinkSync(path); }
	catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}
}

/** Read only a single-link regular working copy, including after an external formatter exits. */
export function readStage(path: string): Buffer {
	identity(path);
	return readFileSync(path);
}

/** Never truncate a path previously exposed to an external formatter or another writer. */
export function writeStage(path: string, expected: string | Buffer, candidate: string | Buffer): void {
	const staged = identity(path                                                                   ) ;
	const copy   = join    (dirname(path), `.boxbox-stage.${process.pid}.${randomUUID()}.candidate`) ;
	createCopy(copy, Buffer.from(candidate), staged.mode);
	try {
		if (!sameIdentity(staged, identity(path)) || !readFileSync(path).equals(Buffer.from(expected))) {
			throw new Error(`working copy changed before writing: ${path}`);
		}
		renameSync(copy, path);
	} catch (error) {
		removeCopy(copy);
		throw error;
	}
}

function prepareUpdate(target: string): PreparedUpdate {
	const directory = dirname(target)                  ;
	const nonce     = `${process.pid}.${randomUUID()}` ;
	// Keep the original basename at the end to preserve TypeScript file meaning such as .d.ts/.d.mts/.tsx.
	const working = join(directory, `.boxbox-stage.${nonce}.${basename(target)}`) ;
	const lock    = join(directory, `.${basename(target)}.boxbox-write.lock`    ) ;

	let release: (() => void) | null;
	try {
		release = acquireWriteLock(lock);
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code;
		if (code === "EACCES" || code === "EPERM" || code === "EROFS") {
			throw new Error("Cannot create the temporary lock beside " + target + ". Preview and apply require directory write access. Use check --source for read-only inspection.", { cause: error });
		}
		throw new Error("Cannot create the temporary lock beside " + target + ": " + String(error), { cause: error });
	}

	if (!release) throw new Error("another writer is updating the file: " + target);

	try {
		const originalIdentity = identity    (target) ;
		const initial          = readFileSync(target) ;

		createCopy(working, initial, originalIdentity.mode);
		return { target, initial, working, release, originalIdentity };
	} catch (error) {
		release();
		throw error;
	}
}

function commitUpdate(prepared: PreparedUpdate, operations: SafeFileOperations): boolean {
	const { target, initial, working, originalIdentity } = prepared;
	const staged   = identity    (working)         ;
	const output   = readFileSync(working)         ;
	const expected = operations.expectedOutput?.() ;

	if (expected && !output.equals(expected)) throw new Error(`verified candidate changed before commit: ${target}`);
	if (output.equals(initial)) return false;

	operations.beforeCommit?.(target, working);
	try {
		if (!sameIdentity(staged, identity(working)) || !readFileSync(working).equals(output)) throw new Error("staged identity or bytes differ");
	} catch (error) {
		throw new Error(`verified candidate changed before commit: ${target}`, { cause: error });
	}

	// Never publish the path exposed to the formatter. A delayed writer may still hold its descriptor.
	const sealed         = join      (dirname(target), `.boxbox-stage.${process.pid}.${randomUUID()}.${basename(target)}`) ;
	const sealedIdentity = createCopy(sealed, output, originalIdentity.mode                                              ) ;
	try {
		// File timestamps can settle on close. Compare the descriptor's identity and the exact published bytes.
		const current = identity(sealed);
		if (current.dev !== sealedIdentity.dev || current.ino !== sealedIdentity.ino || !readFileSync(sealed).equals(output)) {
			throw new Error(`verified candidate changed before commit: ${target}`);
		}

		let currentIdentity: FileIdentity;
		try { currentIdentity = identity(target); }
		catch (error) { throw new Error(`target changed before commit: ${target}`, { cause: error }); }
		if (!sameIdentity(originalIdentity, currentIdentity) || !readFileSync(target).equals(initial)) throw new Error(`target changed before commit: ${target}`);

		(operations.rename ?? renameSync)(sealed, target);
		return true;
	} catch (error) {
		removeCopy(sealed);
		throw error;
	}
}

function cleanupUpdate(prepared: PreparedUpdate): void {
	try { removeCopy(prepared.working); }
	finally { prepared.release(); }
}

/**
 * Finishes the change in a working copy with the same directory and extension as the target, then replaces it exactly once.
 * The lock only coordinates writers that use this helper, and identity and bytes are rechecked right before commit.
 */
export async function updateFileAtomically(target: string, update: (file: StagedFile) => Promise<void>, operations: SafeFileOperations = {}): Promise<boolean> {
	const prepared = prepareUpdate(target);
	try {
		await update(prepared);
		return commitUpdate(prepared, operations);
	} finally { cleanupUpdate(prepared); }
}

/** Synchronous entry point with the same safety contract, for line engines that use synchronous parsers. */
export function updateFileAtomicallySync(target: string, update: (file: StagedFile) => void, operations: SafeFileOperations = {}): boolean {
	const prepared = prepareUpdate(target);
	try {
		update(prepared);
		return commitUpdate(prepared, operations);
	} finally { cleanupUpdate(prepared); }
}
