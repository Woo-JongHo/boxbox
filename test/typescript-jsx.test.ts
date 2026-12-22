import      { expect, test    } from "bun:test"  ;
import      {
              mkdtempSync   ,
              readFileSync  ,
              rmSync        ,
              writeFileSync
                              } from "node:fs"   ;
import      { tmpdir          } from "node:os"   ;
import      { join, resolve   } from "node:path" ;

const script = resolve(import.meta.dir, "../product/engine/inspection/languages/typescript/tools/07_align-tables.ts");

function format(rows: string[]) {
	const root   = mkdtempSync(join(tmpdir(), "jsx-grid-"))                        ;
	const file   = join(root, "sample.tsx")                                        ;
	const source = ["const view = <section>", ...rows, "</section>;"].join("\r\n") ;
	try {
		writeFileSync(file, source);
		for (const mode of [["--write"], []]) {
			const result = Bun.spawnSync(["bun", script, "--file", "sample.tsx", "--json", ...mode], { cwd: root });
			if (result.exitCode !== 0) throw new Error(result.stderr.toString() || result.stdout.toString());
		}
		return readFileSync(file, "utf8").split("\r\n").slice(1, -1);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}

test("aligns sibling callback attributes, arrows and nested call arguments without changing JSX text", () => {
	const rows = format([
		'  <button data-id="a" onClick={()=> act(id, "a", token)}> A  B </button>',
		'  <button data-id="long" onClick={() => act(id, "long", token)}>Long</button>',
		'  <button data-id="c" onClick={() => act(id, "c", token)}>C</button>',
	]);
	expect(rows).toEqual([
		'  <button data-id="a"    onClick={() => act(id, "a"   , token)}> A  B </button>',
		'  <button data-id="long" onClick={() => act(id, "long", token)}>Long</button>',
		'  <button data-id="c"    onClick={() => act(id, "c"   , token)}>C</button>',
	]);
});

test("aligns spread starts and self-closing delimiters across distinct sibling tags", () => {
	expect(format(["  <A {...props} />", "  <Long {...b} />", "  <C {...c} />"])).toEqual([
		"  <A    {...props} />",
		"  <Long {...b}     />",
		"  <C    {...c}     />",
	]);
});

test("does not cross JSX text, comments, blank lines, incompatible calls or different handler names", () => {
	const rows = [
		"  <A {...props} />",
		"  <Long {...b} />",
		"  text",
		"  <C {...c} />",
		"  {/* separator */}",
		"  <D {...props} />",
		"",
		"  <E {...e} />",
		'  <button id="a" onClick={() => act(id)}>A</button>',
		'  <button id="long" onClick={() => run(id)}>B</button>',
		'  <button id="long" onKey={() => act(id)}>C</button>',
		'  <button id="d" onClick={() => act(id, 1)}>D</button>',
	];
	expect(format(rows)).toEqual(rows);
});

test("aligns own-line attributes of opening and self-closing tags while preserving literal content", () => {
	expect(format([
		"  <button",
		'    type="button"',
		'    aria-label =  "a  b"',
		"    onClick={() => act(id)}",
		"  > A  B </button>",
		"  <Row",
		"    key={id}",
		"    active={current}",
		'    title="q"',
		"  />",
	])).toEqual([
		"  <button",
		'    type       = "button"',
		'    aria-label = "a  b"',
		"    onClick    = {() => act(id)}",
		"  > A  B </button>",
		"  <Row",
		"    key    = {id}",
		"    active = {current}",
		'    title  = "q"',
		"  />",
	]);
});

test("keeps vertical attributes separated by comments, spreads, flags, mixed lines or blank lines", () => {
	const rows = [
		"  <Row",
		"    a={a}",
		"    long={b}",
		"    {...extra}",
		"    c={c}",
		"    /* keep */ d={d}",
		"    e={e}",
		"    flag",
		"    f={f}",
		"    g={g} h={h}",
		"    i={i}",
		"",
		"    j={j}",
		"    k={k}",
		"  />",
		"  <Row a={a} long={b} c={c} />",
	];
	expect(format(rows)).toEqual(rows);
});

test("aligns closing braces of single-line expressions across literals including conditionals", () => {
	expect(format([
		"  <Field",
		"    ref={input.inputRef}",
		'    title="Keep  this  text"',
		"    onKeyDown={events.onKeyDown}",
		"    controls={commands.open ? listId : undefined}",
		"    active={activeOption}",
		"    label={row.meta.name}",
		"  />",
	])).toEqual([
		"  <Field",
		"    ref       = {input.inputRef                    }",
		'    title     = "Keep  this  text"',
		"    onKeyDown = {events.onKeyDown                  }",
		"    controls  = {commands.open ? listId : undefined}",
		"    active    = {activeOption                      }",
		"    label     = {row.meta.name                     }",
		"  />",
	]);
});

test("does not form a brace column across spreads or inside commented expressions", () => {
	const rows = [
		"  <Field",
		"    a = {short}",
		"    b = {obj.longName}",
		"    c = {obj /* keep */.field}",
		"    d = {obj?.prop}",
		"    e = {read()}",
		"    f = {obj[key]}",
		"    {...rest}",
		"    g = {longReference}",
		"    h = {x}",
		'    i = "opaque"',
		"  />",
	];
	const expected = rows.slice();
	for (const index of [1, 4, 5, 6]) expected[index] = rows[index]!.slice(0, -1).padEnd(21) + "}";
	expect(format(rows)).toEqual(expected);
});

test("aligns template, comparison and callback braces after independent adjacent handler arrows", () => {
	const rows = [
		"  <Row",
		"    id={`${listId}-${index}`}",
		"    key={value}",
		'    role="option"',
		"    aria-selected={index === selected}",
		"    onMouseDown={event => event.preventDefault()}",
		"    onClick={() => onChoose(value)}",
		'    title="Keep  this"',
		"    onBlur={e => f(e)}",
		"    onFocus={()=>g()}",
		"  />",
	];
	const result = format(rows);
	expect(result[5]        ).toBe     ("    onMouseDown   = {event => event.preventDefault()}") ;
	expect(result[6]        ).toBe     ("    onClick       = {()    => onChoose(value)       }") ;
	expect(result[8]!.trim()).toContain("{e  =>"                                               ) ;
	expect(result[9]!.trim()).toContain("{() =>"                                               ) ;
	expect(result[7]        ).toBe     ('    title         = "Keep  this"'                     ) ;
	for (const index of [1, 2, 4, 6, 8, 9]) expect(result[index]!.length).toBe(result[5]!.length);
});

test("preserves a multiline callback between short attribute runs", () => {
	const rows = [
		"  <Row",
		"    id={key}",
		"    onClick={event => {",
		"      submit(event);",
		"    }}",
		"    onBlur={() => close()}",
		"    onFocus={event => focus(event)}",
		"  />",
	];
	expect(format(rows)).toEqual(rows);
});
