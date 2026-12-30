import      { expect, test    } from "bun:test"                                                   ;
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import      { tmpdir          } from "node:os"                                                    ;
import      { join            } from "node:path"                                                  ;
import      { loadSourceFile  } from "@/engine/languages/typescript/02_parse/load-source-file.ts" ;
import      { reviewStructure } from "@/engine/inspection/planning/structure-review.ts"           ;

async function inspect(lines: string[]) {
	const root = mkdtempSync(join(tmpdir(), "structure-review-")) ;
	const file = join       (root, "case.ts"                    ) ;
	const text = lines.join ("\n"                               ) ;
	try {
		writeFileSync(file, text);
		const { source } = await loadSourceFile(root, file);
		const reviews = reviewStructure(source);
		expect(readFileSync(file, "utf8")).toBe(text);
		expect(reviewStructure(source)).toEqual(reviews);
		for (const review of reviews) {
			expect(Object.keys(review).sort()).toEqual(["line", "reason", "rule"]);
			expect(review.reason.length).toBeGreaterThan(0);
		}
		return reviews.map(({ rule, line }) => [rule, line]);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}

test("reviews mixed and negated conditions, repeated paths and declaration boundaries in source order", async () => {
	const reviews = await inspect([
		"function check() {",
		"  if (!(a && b && c && d)) fail();",
		"  if (a && (b || c) || d) fail();",
		"  const x = data.item.id + data.item.id + data.item.id; send(x);",
		"  const y = 1; return {",
		"    a: report.items[0]!.name,",
		"    b: report.items[0]!.type,",
		"    c: report.items[0]!.count,",
		"  };",
		"}",
	]);
	expect(reviews).toEqual([
		["compound-condition", 2],
		["compound-condition", 3],
		["declaration-boundary", 4],
		["repeated-reference", 4],
		["declaration-boundary", 5],
		["repeated-reference", 6],
	]);
});

test("does not infer repeated reads across scopes or from dynamic paths and unrelated text", async () => {
	expect(await inspect([
		"if (a && b && c && d) run();",
		"if (a || check(b && c && d)) run();",
		"const a = [data.item.id, data.item.id, () => data.item.id];",
		"const b = [get().item.id, get().item.id, get().item.id];",
		"const c = [ref.items[i], ref.items[i], ref.items[i]];",
		"const d = [ref?.item.id, ref?.item.id, ref?.item.id];",
		"const e = 'if (a && b || c && d) { const x = 1; run(); }';",
		"const f = 1; const g = 2;",
		"send(f, g);",
	])).toEqual([]);
});
