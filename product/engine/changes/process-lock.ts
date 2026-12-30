import      { randomUUID      } from "node:crypto"        ;
import      { spawnSync       } from "node:child_process" ;
import      {
              existsSync    ,
              linkSync      ,
              unlinkSync    ,
              lstatSync     ,
              mkdirSync     ,
              readdirSync   ,
              readFileSync  ,
              renameSync    ,
              rmdirSync     ,
              rmSync        ,
              writeFileSync ,
                              } from "node:fs"            ;
import      { dirname, join   } from "node:path"          ;

type LockOwner = { pid: number; processStartedAt: string; token: string };

const initializationGraceMs = 2_000;
const waitCell              = new Int32Array(new SharedArrayBuffer(4));

export function processStartedAt(pid: number): string | null {
	if (!Number.isSafeInteger(pid) || pid <= 0) return null;
	const windows = `(Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToUniversalTime().Ticks`;
	const result = process.platform === "win32"
		? spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", windows], { encoding: "utf8", timeout: 1_000 })
		: spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", timeout: 1_000 });
	if (result.error || result.status !== 0) return null;
	return result.stdout.trim() || null;
}

function ownerOf(path: string): LockOwner | null {
	try {
		const owner = JSON.parse(readFileSync(join(path, "owner.json"), "utf8"));
		if (
			   !Number.isSafeInteger(owner.pid)
			||  owner.pid <= 0
			||  typeof owner.processStartedAt !== "string"
			||  typeof owner.token            !== "string"
		)
			return null;
		return owner;
	} catch { return null; }
}

function ownerIsAlive(owner: LockOwner | null): boolean {
	if (!owner) return false;
	// A sandbox may deny process inspection even while another writer holds the lock.
	// Only a missing PID or a confirmed different start time proves that owner is gone.
	if (owner.processStartedAt !== "pid-only") {
		const observed = processStartedAt(owner.pid);
		if (observed) return observed === owner.processStartedAt;
	}
	try {
		process.kill(owner.pid, 0);
		return true;
	} catch (error) {
		return (error as NodeJS.ErrnoException).code !== "ESRCH";
	}
}

function pause(milliseconds: number): void {
	Atomics.wait(waitCell, 0, 0, milliseconds);
}

export function acquireProcessLock(directory: string, name: string, waitMilliseconds = 0): (() => void) | null {
	if (existsSync(directory) && (!lstatSync(directory).isDirectory() || lstatSync(directory).isSymbolicLink())) throw new Error("Unsafe lock directory");
	mkdirSync(directory, { recursive: true, mode: 0o700 });
	const path     = join(directory, `${name}.lock`) ;
	const deadline = Date.now() + waitMilliseconds   ;
	for (;;) {
		const token = randomUUID();
		try {
			mkdirSync(path, { mode: 0o700 });
			const processStart     = processStartedAt(process.pid) ?? "pid-only";
			const owner: LockOwner = { pid: process.pid, processStartedAt: processStart, token };
			const temporary        = join(path, `owner.${token}.tmp`);
			writeFileSync(temporary, JSON.stringify(owner), { flag: "wx", mode: 0o600 });
			renameSync(temporary, join(path, "owner.json"));
			let held = true;
			return () => {
				if (!held) return;
				held = false;
				if (ownerOf(path)?.token === token) rmSync(path, { recursive: true, force: true });
			};
		} catch (error: any) {
			if (error?.code !== "EEXIST") throw error;
			const entry = lstatSync(path);
			if (!entry.isDirectory() || entry.isSymbolicLink()) throw new Error("Unsafe process lock");
			const owner        = ownerOf(path);
			const initializing = Date.now() - entry.mtimeMs < initializationGraceMs;
			if (!ownerIsAlive(owner) && !initializing) {
				const quarantine = `${path}.stale.${process.pid}.${token}`;
				try {
					renameSync(path, quarantine);
					if (ownerIsAlive(ownerOf(quarantine))) {
						if (!existsSync(path)) renameSync(quarantine, path);
					} else rmSync(quarantine, { recursive: true, force: true });
					continue;
				} catch (staleError: any) {
					if (staleError?.code !== "ENOENT") throw staleError;
					continue;
				}
			}
			if (Date.now() >= deadline) return null;
			pause(Math.min(50, Math.max(1, deadline - Date.now())));
		}
	}
}

/**
 * Publish a complete owner record with an exclusive hard link. A crash during setup or
 * retirement may leave a private directory, but never an empty public lock. The private
 * owner marker permits exactly one contender to take over from a confirmed absent PID.
 */
export function acquireWriteLock(path: string): (() => void) | null {
	const token  = randomUUID();
	const owner  = `owner.${process.pid}.${token}`;
	const folder = (id: string) => join(dirname(path), `.boxbox-lock.${id}`);

	function release(directory: string): void {
		const claim     = join     (directory, "claim") ;
		const local     = lstatSync(claim             ) ;
		const published = lstatSync(path              ) ;
		if (!lstatSync(join(directory, owner)).isDirectory() || published.dev !== local.dev || published.ino !== local.ino) {
			throw new Error("Write lock ownership changed");
		}
		unlinkSync(path);
		unlinkSync(claim);
		rmdirSync(join(directory, owner));
		rmdirSync(directory);
	}

	const directory = folder(token             ) ;
	const claim     = join  (directory, "claim") ;
	mkdirSync(directory, { mode: 0o700 });
	try {
		mkdirSync(join(directory, owner), { mode: 0o700 });
		writeFileSync(claim, token, { flag: "wx", mode: 0o600 });
		linkSync(claim, path);
		return () => release(directory);
	} catch (error) {
		// Only remove entries made by this attempt. Never remove the contested path.
		rmSync(claim, { force: true });
		if (existsSync(join(directory, owner))) rmdirSync(join(directory, owner));
		rmdirSync(directory);
		if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
	}

	try {
		const published = lstatSync(path);
		if (!published.isFile() || published.nlink !== 2 || published.size !== 36)                               return null;
		const id = readFileSync(path, "utf8");
		if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(id))                  return null;
		const stale = folder(id);
		if (!lstatSync(stale).isDirectory())                                                                     return null;
		const local = lstatSync(join(stale, "claim"));
		if (local.dev !== published.dev || local.ino !== published.ino)                                          return null;
		const markers = readdirSync(stale).filter(name => name !== "claim");
		if (markers.length !== 1)                                                                                return null;
		const previous = markers[0]!;
		const match    = /^owner\.([1-9]\d*)\.([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/u.exec(previous);
		if (!match)                                                                                              return null;
		const pid = Number(match[1]);
		if (!Number.isSafeInteger(pid) || ownerIsAlive({ pid, processStartedAt: "pid-only", token: match[2]! })) return null;
		const marker = join(stale, previous);
		if (!lstatSync(marker).isDirectory() || readdirSync(marker).length)                                      return null;
		renameSync(marker, join(stale, owner));
		return () => release(stale);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw error;
	}
}
