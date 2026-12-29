import      {
              closeSync             ,
              chmodSync             ,
              constants             ,
              existsSync            ,
              lstatSync             ,
              openSync              ,
              readFileSync          ,
              renameSync            ,
              unlinkSync            ,
              writeFileSync         ,
                                      } from "node:fs"     ;
import      { basename, dirname, join } from "node:path"   ;
import      { randomUUID              } from "node:crypto" ;

interface FileIdentity {
	readonly dev     : number ;
	readonly ino     : number ;
	readonly mode    : number ;
	readonly size    : number ;
	readonly mtimeMs : number ;
	readonly ctimeMs : number ;
}

export interface SafeFileOperations {
	readonly beforeCommit? : (target: string, working: string) => void ;
	readonly rename?       : (from: string, to: string) => void        ;
}

export interface StagedFile {
	readonly initial : Buffer ;
	readonly working : string ;
}

interface PreparedUpdate extends StagedFile {
	readonly target           : string       ;
	readonly lock             : string       ;
	readonly lockDescriptor   : number       ;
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

function prepareUpdate(target: string): PreparedUpdate {
	const directory = dirname(target)                  ;
	const nonce     = `${process.pid}.${randomUUID()}` ;
	// Keep the original basename at the end to preserve TypeScript file meaning such as .d.ts/.d.mts/.tsx.
	const working = join(directory, `.boxbox-stage.${nonce}.${basename(target)}`) ;
	const lock    = join(directory, `.${basename(target)}.boxbox-write.lock`    ) ;

	let lockDescriptor: number;
	try {
		lockDescriptor = openSync(lock, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code;
		if (code === "EEXIST") throw new Error("another writer is updating the file: " + target, { cause: error });
		if (code === "EACCES" || code === "EPERM" || code === "EROFS") {
			throw new Error("Cannot create the temporary lock beside " + target + ". Preview and apply require directory write access. Use check --source for read-only inspection.", { cause: error });
		}
		throw new Error("Cannot create the temporary lock beside " + target + ": " + String(error), { cause: error });
	}

	try {
		const originalIdentity = identity    (target                                                                                            ) ;
		const initial          = readFileSync(target                                                                                            ) ;
		const descriptor       = openSync    (working, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, originalIdentity.mode & 0o7777) ;
		try { writeFileSync(descriptor, initial); }
		finally { closeSync(descriptor); }
		chmodSync(working, originalIdentity.mode & 0o7777);
		return { target, initial, working, lock, lockDescriptor, originalIdentity };
	} catch (error) {
		if (existsSync(working)) unlinkSync(working);
		closeSync(lockDescriptor);
		if (existsSync(lock)) unlinkSync(lock);
		throw error;
	}
}

function commitUpdate(prepared: PreparedUpdate, operations: SafeFileOperations): boolean {
	const { target, initial, working, originalIdentity } = prepared;
	const output = readFileSync(working);
	if (output.equals(initial)) return false;

	operations.beforeCommit?.(target, working);
	let currentIdentity: FileIdentity;
	try { currentIdentity = identity(target); }
	catch (error) { throw new Error(`target changed before commit: ${target}`, { cause: error }); }
	if (!sameIdentity(originalIdentity, currentIdentity) || !readFileSync(target).equals(initial)) throw new Error(`target changed before commit: ${target}`);

	chmodSync(working, originalIdentity.mode & 0o7777);
	(operations.rename ?? renameSync)(working, target);
	return true;
}

function cleanupUpdate(prepared: PreparedUpdate): void {
	if (existsSync(prepared.working)) unlinkSync(prepared.working);
	closeSync(prepared.lockDescriptor);
	if (existsSync(prepared.lock)) unlinkSync(prepared.lock);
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
