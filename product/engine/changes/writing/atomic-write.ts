/** @file Own private copies, locks and the final same-directory file replacement. */
import      {
              closeSync             ,
              constants             ,
              fchmodSync            ,
              fstatSync             ,
              openSync              ,
              readFileSync          ,
              renameSync            ,
              unlinkSync            ,
              writeFileSync         ,
                                      } from "node:fs"     ;
import      { basename, dirname, join } from "node:path"                        ;
import      { randomUUID              } from "node:crypto"                      ;

import      { acquireWriteLock        } from "@/engine/changes/process-lock.ts" ;
import      { identity, sameIdentity, type FileIdentity } from "@/engine/verification/freshness.ts" ;

/** Hooks binding a replacement to the exact preview and last-moment checks. */
export interface SafeFileOperations {
	/** Exact bytes approved by the caller, including the unchanged input for previews. */
	readonly expectedOutput? : () => Buffer                              ;
	/** Revalidate external state after the candidate has been read. */
	readonly beforeCommit?   : (target: string, working: string) => void ;
	/** Optional replacement primitive for callers exercising failure recovery. */
	readonly rename?         : (from: string, to: string) => void        ;
}

/** A private working path and the untouched input bytes. */
export interface StagedFile {
	readonly initial : Buffer ;
	readonly working : string ;
}

/** Ownership of the lock and original identity stays within the transaction. */
interface PreparedUpdate extends StagedFile {
	readonly target           : string       ;
	readonly release          : () => void   ;
	readonly originalIdentity : FileIdentity ;
}

/** Create a new private inode without following or truncating a preexisting path. */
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

/** A prior rename may have consumed the temporary path. */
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

/** Acquire the per-file lock before reading or staging any source bytes. */
export function prepareUpdate(target: string): PreparedUpdate {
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

/** Publish a sealed copy only if the verified stage and original input still match. */
export function commitUpdate(prepared: PreparedUpdate, operations: SafeFileOperations): boolean {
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

/** Release the lock even when removing the working copy fails. */
export function cleanupUpdate(prepared: PreparedUpdate): void {
	try { removeCopy(prepared.working); }
	finally { prepared.release(); }
}
