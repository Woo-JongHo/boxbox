import      {
              lstatSync                ,
              mkdirSync                ,
              readFileSync             ,
              writeFileSync
                                         } from "node:fs"                       ;
import      { join, parse, relative, sep } from "node:path"                     ;

import      { userDataRoot               } from "@/engine/operations/config.ts" ;

export const USER_DATABASE_FILES           = [
	{ name : "conventions" , filename : "conventions.jsonl" },
	{ name : "examples"    , filename : "examples.jsonl"    },
	{ name : "decisions"   , filename : "decisions.jsonl"   },
] as const;

export interface UserDatabaseFileStatus {
	readonly name   : typeof USER_DATABASE_FILES[number]["name"] ;
	readonly path   : string                                     ;
	readonly exists : boolean                                    ;
	readonly rows   : number                                     ;
	readonly bytes  : number                                     ;
}

export interface UserDatabaseStatus {
	readonly root   : string                            ;
	readonly exists : boolean                           ;
	readonly bytes  : number                            ;
	readonly files  : readonly UserDatabaseFileStatus[] ;
}

export interface UserDatabaseInitializationFile {
	readonly name    : typeof USER_DATABASE_FILES[number]["name"] ;
	readonly path    : string                                     ;
	readonly created : boolean                                    ;
}

export interface UserDatabaseInitialization {
	readonly root        : string                                    ;
	readonly createdRoot : boolean                                   ;
	readonly files       : readonly UserDatabaseInitializationFile[] ;
}

function missingPath(error: unknown): boolean {
	return   typeof error === "object"
		  && error        !== null
		  && "code" in error
		  && error.code   === "ENOENT";
}

function lstatIfPresent(path: string): ReturnType<typeof lstatSync> | undefined {
	try { return lstatSync(path); }
	catch (error) {
		if (missingPath(error)) return undefined;
		throw error;
	}
}

function assertRealDirectory(path: string): void {
	const status = lstatSync(path);
	if (!status.isDirectory() || status.isSymbolicLink()) throw new Error(`${path}: user database path component must be a real directory, not a symlink`);
}

/** Checks every existing component of an absolute path and creates safe directories one level at a time only when needed. */
function prepareUserRoot(create: boolean): boolean {
	const root   = userDataRoot()     ;
	const parsed = parse       (root) ;
	const components = relative(parsed.root, root)
		.split(sep)
		.filter(component => component !== "")          ;
	let current     = parsed.root ;
	let rootCreated = false       ;

	assertRealDirectory(current);
	for (const component of components) {
		current = join(current, component);
		const status = lstatIfPresent(current);
		if (status) {
			if (!status.isDirectory() || status.isSymbolicLink()) throw new Error(`${current}: user database path component must be a real directory, not a symlink`);
			continue;
		}
		if (!create) return false;
		try { mkdirSync(current, { mode: 0o700 }); }
		catch (error) {
			if (
				!missingPath(error)
				&& !(typeof error === "object"
					&& error !== null
					&& "code" in error
					&& error.code === "EEXIST")
			) throw error;
		}
		assertRealDirectory(current);
		if (current === root) rootCreated = true;
	}
	return create ? rootCreated : true;
}

function assertUserDatabaseFile(path: string): void {
	const status = lstatSync(path);
	if (!status.isFile() || status.isSymbolicLink()) throw new Error(`${path}: user database file must be a regular file, not a symlink`);
}

/** The user DB only creates empty JSONL files; it never reads or changes the bytes of existing files. */
export function initializeUserDatabase(): UserDatabaseInitialization {
	const root        = userDataRoot   ()     ;
	const createdRoot = prepareUserRoot(true) ;
	const files       = USER_DATABASE_FILES.map(entry => {
		const path     = join(root, entry.filename) ;
		let created    = false                      ;
		const existing = lstatIfPresent(path)       ;
		if (existing) assertUserDatabaseFile(path);
		else {
			try {
				writeFileSync(path, "", { encoding: "utf8", flag: "wx", mode: 0o600 });
				created = true;
			} catch (error) {
				if (!(typeof error === "object"
					&& error !== null
					&& "code" in error
					&& error.code === "EEXIST")) throw error;
				assertUserDatabaseFile(path);
			}
		}
		return { name: entry.name, path, created };
	});
	return { root, createdRoot, files };
}

/** Reports only the number of non-empty JSONL lines, never the record bodies. */
export function userDatabaseStatus(): UserDatabaseStatus {
	const root   = userDataRoot   ()      ;
	const exists = prepareUserRoot(false) ;
	const files  = USER_DATABASE_FILES.map(entry => {
		const path = join(root, entry.filename);
		if (!exists) return { name: entry.name, path, exists: false, rows: 0, bytes: 0 };
		const status = lstatIfPresent(path);
		if (!status) return { name: entry.name, path, exists: false, rows: 0, bytes: 0 };
		assertUserDatabaseFile(path);
		const contents = readFileSync(path);
		return { name: entry.name, path, exists: true, rows: contents.toString("utf8").split("\n").filter(line => line.trim() !== "").length, bytes: contents.byteLength };
	});
	return { root, exists, bytes: files.reduce((total, file) => total + file.bytes, 0), files };
}
