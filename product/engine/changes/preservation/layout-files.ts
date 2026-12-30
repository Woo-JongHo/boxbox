import      { randomUUID              } from "node:crypto" ;
import { closeSync, openSync, unlinkSync, writeFileSync } from "node:fs";
import      { basename, dirname, join } from "node:path"   ;

/** Preserve extension-sensitive parser behavior while keeping target writes out of language modules. */
export async function withLayoutFiles<T>(path: string, before: string, after: string, compare: (left: string, right: string) => Promise<T>): Promise<T> {
	const suffix = `${process.pid}.${randomUUID()}.${basename(path)}`;
	const sibling = async (side: string, text: string, run: (file: string) => Promise<T>) => {
		const file = join    (dirname(path), `.boxbox-layout.${side}.${suffix}`) ;
		const fd   = openSync(file, "wx", 0o600                                ) ;
		try {
			try { writeFileSync(fd, text); }
			finally { closeSync(fd); }
			return await run(file);
		} finally {
			try { unlinkSync(file); }
			catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
		}
	};
	return sibling("before", before, left => sibling("after", after, right => compare(left, right)));
}
