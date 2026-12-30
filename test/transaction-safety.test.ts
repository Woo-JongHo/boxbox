import      { afterEach, expect, test } from "bun:test"           ;
import      { spawnSync               } from "node:child_process" ;
import      {
              closeSync                                     ,
              linkSync                                      ,
              mkdirSync                                     ,
              mkdtempSync                                   ,
              openSync                                      ,
              readFileSync                                  ,
              readdirSync                                   ,
              renameSync                                    ,
              rmSync                                        ,
              symlinkSync                                   ,
              unlinkSync                                    ,
              writeFileSync                                 ,
                                                              } from "node:fs"                       ;
import      { tmpdir                  } from "node:os"            ;
import      { dirname, join           } from "node:path"          ;
import      { updateFileAtomically, updateFileAtomicallySync } from "@/engine/pipeline/07_apply.ts" ;

const roots: string[] = [];

function fixture() {
	const root   = mkdtempSync(join(tmpdir(), "boxbox-transaction-")) ;
	const target = join       (root, "sample.ts"                    ) ;
	const lock   = join       (root, ".sample.ts.boxbox-write.lock" ) ;

	roots.push(root);
	writeFileSync(target, "original");
	return { root, target, lock };
}

afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

test("a verified candidate cannot be changed before the transaction reads it", async () => {
	const { root, target } = fixture();

	await expect(updateFileAtomically(target, async ({ working }) => {
		writeFileSync(working, "unverified");
	}, { expectedOutput: () => Buffer.from("verified") })).rejects.toThrow("candidate changed");

	expect(readFileSync(target, "utf8")).toBe   ("original"   ) ;
	expect(readdirSync(root)           ).toEqual(["sample.ts"]) ;
});

for (const mutation of ["edit", "swap", "symlink", "hardlink"] as const) {
	test(`commit refuses a staged ${mutation} after verification and never changes a linked file`, () => {
		const { root, target } = fixture();
		const other = join(root, "other.ts");
		writeFileSync(other, "verified");

		expect(() => updateFileAtomicallySync(target, ({ working }) => writeFileSync(working, "verified"), {
			beforeCommit: (_, working) => {
				if (mutation === "edit") return writeFileSync(working, "unverified");
				if (mutation === "swap") return renameSync(other, working);
				unlinkSync(working);
				if (mutation === "symlink") symlinkSync(other, working);
				else linkSync(other, working);
			},
		})).toThrow("candidate changed");

		expect(readFileSync(target, "utf8")).toBe("original");
		if (mutation !== "swap") expect(readFileSync(other, "utf8")).toBe("verified");
		expect(readdirSync(root).filter(name => name.startsWith("."))).toEqual([]);
	});
}

test("a nested atomic update may replace the working copy before verification", async () => {
	const { target } = fixture();

	await updateFileAtomically(target, async ({ working }) => {
		updateFileAtomicallySync(working, inner => writeFileSync(inner.working, "verified"));
	}, { expectedOutput: () => Buffer.from("verified") });

	expect(readFileSync(target, "utf8")).toBe("verified");
});

test("a new writer recovers a lock abandoned by an exited writer", () => {
	const { target } = fixture();
	const module = join(import.meta.dir, "../product/engine/pipeline/07_apply.ts");
	const script = `
		import { updateFileAtomicallySync } from ${JSON.stringify(module)};
		updateFileAtomicallySync(${JSON.stringify(target)}, () => process.exit(27));
	`;
	const result = spawnSync(process.execPath, ["-e", script], { cwd: dirname(import.meta.dir) });

	expect(result.status                                                                         ).toBe(27         ) ;
	expect(updateFileAtomicallySync(target, ({ working }) => writeFileSync(working, "recovered"))).toBe(true       ) ;
	expect(readFileSync(target, "utf8")                                                          ).toBe("recovered") ;
});

test("a concurrent writer cannot take over a live lock or an unrecognized directory", () => {
	const { lock, target } = fixture();
	const attempt = () => updateFileAtomicallySync(target, ({ working }) => writeFileSync(working, "unexpected"));

	updateFileAtomicallySync(target, () => { expect(attempt).toThrow("another writer"); });
	mkdirSync(lock);
	expect(attempt).toThrow("another writer");
	writeFileSync(join(lock, "notes"), "unrelated");
	expect(attempt                                  ).toThrow("another writer") ;
	expect(readFileSync(join(lock, "notes"), "utf8")).toBe   ("unrelated"     ) ;
	expect(readFileSync(target, "utf8")             ).toBe   ("original"      ) ;
});

test("a formatter descriptor left open cannot modify the published file", () => {
	const { target } = fixture();
	let descriptor: number | undefined;
	try {
		updateFileAtomicallySync(target, ({ working }) => {
			writeFileSync(working, "verified");
			descriptor = openSync(working, "r+");
		});
		writeFileSync(descriptor!, "unverified");
		expect(readFileSync(target, "utf8")).toBe("verified");
	} finally {
		if (descriptor !== undefined) closeSync(descriptor);
	}
});
