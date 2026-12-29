import      { expect, test            } from "bun:test"                                 ;
import      {
              mkdtempSync           ,
              readFileSync          ,
              rmSync                ,
              writeFileSync
                                      } from "node:fs"                                  ;
import      { tmpdir                  } from "node:os"                                  ;
import      { join                    } from "node:path"                                ;
import      { planTypeScriptAlignment } from "@/engine/languages/typescript/06_plan.ts" ;

async function suggestions(lines: string[], kind = "nested-expression-columns") {
	const root = mkdtempSync(join(tmpdir(), "nested-columns-")) ;
	const file = join       (root, "sample.tsx"               ) ;
	const text = lines.join ("\n"                             ) ;
	try {
		writeFileSync(file, text);
		const plan = await planTypeScriptAlignment(root, "sample.tsx");
		expect(readFileSync(file, "utf8")).toBe(text);
		const nested = plan.filter(item => item.group.kind === kind);
		for (const item of nested) {
			expect(item.group).toMatchObject({ state: "SUGGEST", edits: 0 });
			expect(item.edits).toEqual([]);
		}
		return nested.map(item => item.group);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}

test("matches nested roles within one owner and preserves two comparison positions", async () => {
	const groups = await suggestions([
		"const a = await go(x);",
		"const b = await perform(x, y);",
		"",
		"const x = left && first.join('/') === 'a';",
		"const y = rightSide && another.join('/') === 'b';",
		"",
		"const ok =    n > 0",
		"           && next > n",
		"           && lastValue > next;",
		"",
		"seen = x || el.find('a') !== null;",
		"done = longer || el.find('b') !== null;",
		"",
		"const u = one.find(v => v.id === 'a')?.title === 'a' && last;",
		"const v = second.find(v => v.id === 'long')?.title === 'b' && next;",
		"",
		"const same =    a.join('|') === b.join('|')",
		"             && more.join('|') === rest.join('|');",
		"",
		"const c = panel?.get('a')?.text?.includes('x') === true;",
		"const d = panel?.get('longer')?.text?.includes('y') === true;",
		"",
		"const result = data",
		"  .filter((row) => row.valid)",
		"  .map((row) => row.id);",
	]);
	expect(groups.map(group => group.startLine)).toEqual  ([1, 4, 7, 11, 14, 17, 20, 24]                          ) ;
	expect(groups[0].axes                      ).toEqual  (["(", ")", "call-comma1"]                              ) ;
	expect(groups[2].axes                      ).toEqual  ([">"]                                                  ) ;
	expect(groups[4].axes                      ).toEqual  (["find(", "=>", "===", "find)", "?.title", "===", "&&"]) ;
	expect(groups[7].axes                      ).toContain("=>"                                                   ) ;
});

test("compares only outer argument columns across different arities", async () => {
	const groups = await suggestions([
		"const a = await go(x , ready    );",
		"const b = await go(api , ready  );",
		"",
		"const c = await go(x   , ready          );",
		"const d = await go(api , ready , x , nav);",
		"",
		"const e = await go(fn(a,b) , x);",
		"const f = await go('a,b'   , y);",
		"",
		"const g = await go(x ,  y);",
		"const h = await go(x ,  z);",
	]);
	expect(groups.map(group => [group.startLine, group.axes])).toEqual([
		[1, ["call-comma1", "call-arg2"]],
		[10, ["call-arg2"]],
	]);
});

test("suggests left alignment for padded awaited arguments without moving comments", async () => {
	const groups = await suggestions([
		"const a = await go     ( x );",
		"const b = await perform(abc);",
		"",
		"const c = await go( x );",
		"const d = await go( y );",
		"",
		"const e = await go(/* note */ x);",
		"const f = await go(/* note */ y);",
	]);
	expect(groups.map(group => [group.startLine, group.axes])).toEqual([
		[1, ["first-argument"]],
		[4, ["first-argument"]],
	]);
});

test("leaves aligned calls, opaque strings, distinct operators and separate paragraphs alone", async () => {
	const groups = await suggestions([
		"const a = await go     (x  );",
		"const b = await perform(abc);",
		"",
		"const x = foo.find(v => v.id === 'a'   )?.id ?? 0;",
		"const y = foo.find(v => v.id === 'long')?.id ?? 0;",
		"",
		"const p = a === '=> && ||';",
		"const q = b === '===';",
		"const r = longName !== 0;",
		"",
		"const k = n > 3;",
		"// Separate owners.",
		"const j = another > 1;",
		"",
		"const other = one > 1;",
	]);
	expect(groups).toEqual([]);
});

test("compares same-receiver callbacks across result selectors without mixing unrelated receivers", async () => {
	const groups = await suggestions([
		"const a = records.find(row => row.ok)?.id ?? 0;",
		"const b = records.find(row => row.ok)?.id;",
		"const c = records.filter(row => row.ok);",
		"const d = other.map(row => row.ok);",
		"",
		"const x = events.find(t => t.active);",
		"const y = events.filter(t => t.active);",
	]);
	expect(groups.map(group => group.rows)).toEqual([3, 2]);
	expect(groups[0].axes).toEqual(["(", "=>", ")"]);
});

test("suggests a named value for object branches in call options without editing them", async () => {
	const groups = await suggestions([
		"write({ text: next, images, folded: folded ? { ...folded, text: display } : undefined });",
		"send(id, ({",
		"  extra: (skip ? null : ({ flag: true })),",
		"  other: active ? {} : {},",
		"}));",
	], "conditional-object-argument");

	expect(groups.map(group => [group.startLine, group.endLine])).toEqual([[1, 1], [3, 3], [4, 4]]);
	expect(groups[0]?.reason).toContain("named value");
});

test("ignores extracted values, scalar conditions, callbacks and standalone objects", async () => {
	const groups = await suggestions([
		"const nextFolded = folded ? { ...folded, text: display } : undefined;",
		"write({ text: next, images, folded: nextFolded });",
		"write({ size: small ? 1 : 2, get: () => ok ? {} : null });",
		"const options = { data: ok ? {} : undefined };",
		"write(ok ? {} : undefined);",
		"write({ inner: { data: ok ? {} : null } });",
		"write('write({ data: ok ? {} : null })');",
	], "conditional-object-argument");

	expect(groups).toEqual([]);
});

test("suggests a long conditional chain once per expression without edits", async () => {
	const state = 'event.params.status === "saved" ? "new report" : event.params.status === "judging" ? "pending" : event.params.status === "failed" ? "check" : ""'                ;
	const id    = 'typeof params?.threadId === "string" ? params.threadId : typeof thread?.id === "string" ? thread.id : typeof turn?.threadId === "string" ? turn.threadId : null' ;

	const groups = await suggestions([
		`setHint(${state});`,
		`function read() { return ${id}; }`,
		`const result = first ? initial : (${id});`,
	], "conditional-chain-compressed");
	expect(groups.map(group => [group.startLine, group.rows])).toEqual([[1, 3], [2, 3], [3, 4]]);
});

test("ignores short, simple and already split conditional chains", async () => {
	const long = "x".repeat(130);

	const groups = await suggestions([
		`const ${long} = a ? b : c ? d : e ? f : g;`,
		`const single = a ? "${long}" : b;`,
		`const pair = a ? "${long}" : b ? c : d;`,
		"const split = a ? b :",
		`  c ? d : e ? f : g ? "${long}" : h;`,
	], "conditional-chain-compressed");
	expect(groups).toEqual([]);
});

test("reports dense JSX once per line, including nested fragments, without edits", async () => {
	const label = "value".repeat(30)                                 ;
	const dense = `<div><span>${label}</span><Icon/><Button/></div>` ;

	const groups = await suggestions([
		`const panel = <aside>${dense}${dense}</aside>;`,
		`const list = <>{ready && <div><span>${label}</span><Icon/></div>}</>;`,
	], "jsx-children-compressed");
	expect(groups.map(group => group.startLine)).toEqual([1, 2]);
});

test("ignores ordinary JSX, attribute-only complexity and separate child rows", async () => {
	const label = "value".repeat(30);

	const groups = await suggestions([
		`const icon = <Icon label="${label}" />;`,
		`const text = <div title="${label}"><span>hello</span></div>;`,
		`const short = <div><A/><B/><C/></div>; // ${label}`,
		"const panel = <aside>",
		`  <span>${label}</span>`,
		"  <Icon/>",
		"  <Button/>",
		"</aside>;",
	], "jsx-children-compressed");
	expect(groups).toEqual([]);
});

test("long single-line callback blocks receive advice without edits", async () => {
	const rows = [
		'const timer = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolvePendingOperation(); }, 50);',
		"const short = () => { start(); end(); };",
		'const literal = "fake callback () => { first(); second(); third(); }";',
		"const expanded = () => {",
		"  start();",
		"  end();",
		"};",
	];
	const findings = await suggestions(rows, "compressed-callback");
	expect(findings.map(group => group.startLine)).toEqual([1]);
});
