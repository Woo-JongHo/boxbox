import      { expect, test             } from "bun:test"  ;
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import      { tmpdir                   } from "node:os"   ;
import      { delimiter, join, resolve } from "node:path" ;

test("Python Format analyzes each cycle once and independently verifies changed bytes", () => {
	const root = mkdtempSync(join(tmpdir(), "boxbox-python-cycles-"));
	try {
		const python = Bun.which("python3");
		if (!python) throw new Error("Python 3 is required");
		const trace  = join(root, "trace");
		const file   = join(root, "sample.py");
		const cli    = resolve(import.meta.dir, "../product/packages/cli/entry.ts");
		const before = "a=1\nlonger=22\nmid=333\n";
		const after  = "a      = 1\nlonger = 22\nmid    = 333\n";
		writeFileSync(file, before);
		writeFileSync(join(root, "python3"), `#!/bin/sh
case "$3" in
  *tokenize*) echo analyze >> "$TRACE" ;;
  *BOXBOX_AST_EQUAL*) echo structure >> "$TRACE" ;;
  *diagnostics=*) echo syntax >> "$TRACE" ;;
esac
exec "$REAL_PYTHON" "$@"
`, { mode: 0o755 });
		for (const preview of [true, false, false]) {
			const changed = readFileSync(file, "utf8") === before;
			writeFileSync(trace, "");
			const result = Bun.spawnSync([process.execPath, cli, "format", "--file", "sample.py", "--json", ...(preview ? ["--dry-run"] : [])], {
				cwd: root,
				env: { ...process.env, REAL_PYTHON: python, TRACE: trace, PATH: root + delimiter + process.env.PATH },
			});
			expect(result.exitCode                     ).toBe         (0                                                                            ) ;
			expect(JSON.parse(result.stdout.toString())).toMatchObject({ canonicalChanged: changed, fixedPoint: true, written: changed && !preview }) ;
			expect(readFileSync(file, "utf8")          ).toBe         (preview ? before : after                                                     ) ;
			const calls = readFileSync(trace, "utf8").trim().split("\n");
			expect(calls.filter(call => call === "analyze")).toHaveLength(2);
			expect(calls.filter(call => call === "syntax").length).toBeGreaterThanOrEqual(changed ? 4 : 2);
			if (changed) expect(calls).toContain("structure");
		}
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}, 30_000);
