import      { afterEach, expect, test                                     } from "bun:test"                           ;
import      { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"                            ;
import      { tmpdir                                                      } from "node:os"                            ;
import      { join                                                        } from "node:path"                          ;
import      { authoringGuideScope, projectScope, resolveToolScopes        } from "@/engine/workflow/session/scope.ts" ;

const fixtures: string[] = [];
afterEach(() => {
	for (const root of fixtures.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture(): string {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "boxbox-scope-")));
	fixtures.push(root);
	return root;
}

function repository(parent: string, name: string, worktree = false): string {
	const root = join(parent, name);
	mkdirSync(root, { recursive: true });
	if (worktree) writeFileSync(join(root, ".git"), "gitdir: ../metadata\n");
	else mkdirSync(join(root, ".git"));
	return root;
}

test("direct edits select the nearest repository, independent of launch cwd", () => {
	const parent = fixture   ()                     ;
	const outer  = repository(parent, "outer"     ) ;
	const nested = repository(outer, "nested"     ) ;
	const target = join      (nested, "src/new.ts") ;
	expect(projectScope(target)).toBe(nested);
	expect(resolveToolScopes(parent, "Edit", { file_path: target })).toEqual({ roots: [nested], incomplete: false, files: [target] });
	expect(projectScope(parent)).toBeUndefined();
});

test("a patch can declare paths across sibling projects and worktrees outside the launch directory", () => {
	const parent       = fixture()                                                                                                                            ;
	const first        = repository(parent, "first")                                                                                                          ;
	const second       = repository(parent, "second")                                                                                                         ;
	const external     = repository(fixture(), "worktree", true)                                                                                              ;
	const oldFile      = join(first, "old.ts")                                                                                                                ;
	const newFile      = join(second, "new.ts")                                                                                                               ;
	const externalFile = join(external, "file.ts")                                                                                                            ;
	const command      = `*** Begin Patch\n*** Update File: first/old.ts\n*** Move to: second/new.ts\n*** Add File: ${externalFile}\n+content\n*** End Patch` ;
	expect(resolveToolScopes(parent, "apply_patch", { command })).toEqual({ roots: [first, second, external], incomplete: false, files: [oldFile, newFile, externalFile] });
});

test("standalone new files select their nearest existing directory", () => {
	const root   = fixture()                   ;
	const folder = join   (root, "standalone") ;
	mkdirSync(folder);
	const file = join(folder, "future/file.py");
	expect(resolveToolScopes(root, "Write", { file_path: file })).toEqual({ roots: [folder], incomplete: false, files: [file] });
});

test("parent shell scope discovers only explicit project hints and remains incomplete", () => {
	const parent = fixture   ()                        ;
	const first  = repository(parent, "first"        ) ;
	const second = repository(parent, "second folder") ;
	repository(parent, "unrelated");
	expect(resolveToolScopes(parent, "Bash", { command: `cd first && cp x.ts '${second}/out.ts'` })).toEqual({ roots: [first, second], incomplete: true, files: []}) ;
	expect(resolveToolScopes(parent, "Bash", { command: "make", workdir: first }                  )).toEqual({ roots: [first]        , incomplete: true, files: []}) ;
	expect(resolveToolScopes(parent, "Bash", { command: "python -c 'run()'" }                     )).toEqual({ roots: []             , incomplete: true, files: []}) ;
});

test("unknown or malformed tool input does not imply completed scope discovery", () => {
	const root = fixture();
	expect(resolveToolScopes(root, "Edit", {})                               ).toEqual({ roots: [], incomplete: true, files: []}) ;
	expect(resolveToolScopes(root, "apply_patch", { command: "not a patch" })).toEqual({ roots: [], incomplete: true, files: []}) ;
	expect(resolveToolScopes(root, "Custom", null)                           ).toEqual({ roots: [], incomplete: true, files: []}) ;
});

test("simple reads avoid scanning, while compound or potentially mutating commands stay incomplete", () => {
	const root = repository(fixture(), "project");
	if (process.platform === "win32") {
		expect(resolveToolScopes(root, "Bash", { command: "Get-Content -LiteralPath 'src/config.ts' -TotalCount 10" }).roots).toEqual([]);
		expect(resolveToolScopes(root, "Bash", { command: "Get-Content a.ts | Set-Content b.ts" }).incomplete).toBe(true);
	}
	for (const command of ["pwd", "ls -la", "cat file.ts", "rg -n 'hello world'", "git status --short", "cat ~/.codex/woo.yaml; cat ~/.codex/coding-guidelines.md", "codex --version"]) {
		expect(resolveToolScopes(root, "Bash", { command })).toEqual({ roots: [], incomplete: false, files: [] });
	}
	for (const command of ["cat a.ts > b.ts", "cat ~/a.ts > b.ts", "codex --version && touch a.ts", "ls && touch a.ts", "rg --pre script.ts foo", 'rg "--pre" script.ts foo', "pwd\ntouch a.ts", "ls $(touch a.ts)", "git -c alias.status=script status"]) {
		expect(resolveToolScopes(root, "Bash", { command })).toEqual({ roots: [root], incomplete: true, files: [] });
	}
});

test("read-only pipelines and quoted search patterns avoid scanning", () => {
	const workspace = fixture   ()                     ;
	const project   = repository(workspace, "project") ;

	for (const command of [
		"rg --files | head -100",
		"rg --files -g '!node_modules'",
		"rg --files -g '*.ts' | head -100",
		'rg --files -g "*.ts" | head -100',
		"rg -n 'foo|bar' | head -100",
		"pwd; rg --files -g '!vendor' | head -100; ls -la",
	]) {
		for (const cwd of [workspace, project]) {
			expect(resolveToolScopes(cwd, "Bash", { command })).toEqual({ roots: [], incomplete: false, files: [] });
		}
	}

	for (const command of [
		"rg --files | tee files.txt",
		"rg --files | head -100 > files.txt",
		"rg --files | unknown",
		"rg --files || head -100",
		"rg --files |& head -100",
		"rg --files |",
		"rg --files -g *.ts",
		'rg -n "$(touch a.ts)" | head -100',
		"rg --files | rg --pre script.ts foo",
		"rg --files | head -100; touch a.ts",
	]) {
		expect(resolveToolScopes(project, "Bash", { command }).incomplete).toBe(true);
	}
});

test("only configured host launcher read commands avoid project scans", () => {
	const root      = repository(fixture(), "project"          ) ;
	const host      = fixture   ()                               ;
	const installed = join      (fixture(), "plugin", "scripts") ;
	mkdirSync(installed, { recursive: true });
	const node     = join(host     , "node"      ) ;
	const launcher = join(installed, "boxbox.mjs") ;
	writeFileSync(node, "");
	writeFileSync(launcher, "");
	writeFileSync(join(host, "runtime.json"), JSON.stringify({ node, cli: "unused", skillCommand: (process.platform === "win32" ? "& " : "") + `'${node}' '${launcher}'` }));
	const before = process.env.PLUGIN_ROOT;
	process.env.PLUGIN_ROOT = host;
	try {
		const configured = (process.platform === "win32" ? "& " : "") + `'${node}' '${launcher}'`;
		expect(authoringGuideScope(root, "Bash", { command: configured + " guide --file new.ts --authoring" })).toBe(root);
		for (const tail of ["mode --json", "doctor --json", "doctor --codex --json", "guide --file new.ts --authoring --brief --json", "check --source --file a.ts", `hooks workflow ${"a".repeat(64)}.Zm9v author`]) {
			expect(resolveToolScopes(root, "Bash", { command: `${configured} ${tail}` })).toEqual({ roots: [], incomplete: false, files: [] });
		}
		for (const command of [`${configured} doctor --codex --json && touch a.ts`, `${configured} doctor --json > a.ts`, `node '${launcher}' doctor --codex --json`, `${configured} doctor --json extra`, `${configured} mode off`, `${configured} align --file a.ts`, `${configured} check --file a.ts`, `${configured} guide --file a.ts --authoring && touch a.ts`, `'${node}' '${join(root, "boxbox.mjs")}' mode --json`, `node '${launcher}' mode --json`]) {
			expect(resolveToolScopes(root, "Bash", { command }).incomplete).toBe(true);
		}
	} finally {
		if (before === undefined) delete process.env.PLUGIN_ROOT;
		else process.env.PLUGIN_ROOT = before;
	}
});

test("Git branch and worktree queries avoid a project scan while mutations stay covered", () => {
	const root = repository(fixture(), "project");

	for (const command of ["git branch -avv", "git worktree list", "git rev-parse --short HEAD"]) {
		expect(resolveToolScopes(root, "Bash", { command })).toEqual({ roots: [], incomplete: false, files: [] });
	}
	for (const command of ["git branch -d old", "git branch new", "git worktree prune"]) {
		expect(resolveToolScopes(root, "Bash", { command }).roots).toEqual([root]);
	}
});

test("git read-only fast path rejects unsafe external diff and unknown options", () => {
	const root = repository(fixture(), "project");
	for (const command of ["git log --oneline -5", "git ls-files --cached", "git --no-pager diff --no-ext-diff --no-textconv --stat"]) {
		expect(resolveToolScopes(root, "Bash", { command })).toEqual({ roots: [], incomplete: false, files: [] });
	}
	for (const command of ["git diff --ext-diff", "git diff --stat", "git log --format=foo", "git ls-files && touch a.ts"]) {
		expect(resolveToolScopes(root, "Bash", { command }).incomplete).toBe(true);
	}
});

test("compound reads and authoring preparation never seed unrelated repository baselines", () => {
	const workspace = fixture   ()                     ;
	const project   = repository(workspace, "project") ;
	const library   = repository(workspace, "library") ;
	for (const command of [`cat '${library}/SKILL.md' && sed -n '1,80p' '${library}/SKILL.md'`, `head -30 '${library}/SKILL.md'; tail -n 10 '${library}/SKILL.md'`, `cd '${project}' && git status --short`]) {
		expect(resolveToolScopes(workspace, "Bash", { command })).toEqual({ roots: [], incomplete: false, files: [] });
	}
	for (const command of [`cat '${library}/SKILL.md' && python script.py`, `python '${library}/script.py'`, `sed -n '1w out.ts' '${library}/SKILL.md'`]) {
		expect(resolveToolScopes(project, "Bash", { command })).toEqual({ roots: [project], incomplete: true, files: [] });
	}
	for (const command of [`cat '${library}/SKILL.md' > '${project}/copy.md'`, `cp '${library}/SKILL.md' '${project}/copy.md'`]) {
		expect(resolveToolScopes(workspace, "Bash", { command })).toEqual({ roots: [project], incomplete: true, files: [] });
	}
	expect(resolveToolScopes(project, "Bash", { command: `touch '${library}/write.ts'` })).toEqual({ roots: [project, library], incomplete: true, files: [] });
});

test("trusted authoring guide identifies its target scope without seeding a project scan", () => {
	const workspace  = fixture   ()                        ;
	const project    = repository(workspace, "project"   ) ;
	const sibling    = repository(workspace, "sibling"   ) ;
	const standalone = join      (workspace, "standalone") ;
	mkdirSync(standalone);
	const host = fixture();
	mkdirSync(join(host, "scripts"));
	const launcher = join(host, "scripts", "boxbox");
	writeFileSync(launcher, "");
	const before = process.env.PLUGIN_ROOT;
	process.env.PLUGIN_ROOT = host;
	try {
		const guide = `'${launcher}' guide`;
		expect(authoringGuideScope(workspace, "Bash", { command: `${guide} --file '${project}/new.ts' --authoring --brief --json` }             )).toBe(project   ) ;
		expect(authoringGuideScope(workspace, "Bash", { workdir: sibling, command: `${guide} --authoring --file new.ts` }                       )).toBe(sibling   ) ;
		expect(authoringGuideScope(workspace, "Bash", { command: `cd '${project}' && ${guide} --file new.ts --authoring --language typescript` })).toBe(project   ) ;
		expect(authoringGuideScope(workspace, "Bash", { command: `${guide} --file '${standalone}/new.ts' --authoring` }                         )).toBe(standalone) ;
		for (const command of [`${guide} --file '${project}/new.ts'`, `${guide} --file --authoring`, `${guide} --file new.ts --authoring --file second.ts`, `${guide} --file new.ts --authoring && touch a.ts`, `cd '${project}'; ${guide} --file new.ts --authoring`, `boxbox guide --file '${project}/new.ts' --authoring`, `${guide} --file new.ts --authoring --language invalid`]) {
			expect(authoringGuideScope(workspace, "Bash", { command })).toBeUndefined();
		}
	} finally {
		if (before === undefined) delete process.env.PLUGIN_ROOT;
		else process.env.PLUGIN_ROOT = before;
	}
});

test("literal shell writes to standalone files use exact paths instead of a broad directory scan", () => {
	const workspace  = fixture()                        ;
	const standalone = join   (workspace, "standalone") ;
	mkdirSync(standalone);
	const project = repository(workspace, "project") ;
	const target  = join      (standalone, "new.ts") ;
	expect(resolveToolScopes(workspace, "Bash", { command: `printf 'value' > '${target}'`})).toEqual({ roots: [standalone], incomplete: true, files: [target], wholeRoots: [] }                ) ;
	expect(resolveToolScopes(project  , "Bash", { command: `cp file.ts '${target}'`      })).toEqual({ roots: [project, standalone], incomplete: true, files: [target], wholeRoots: [project] }) ;
	expect(resolveToolScopes(workspace, "Bash", { command: `touch '${target}'`           })).toEqual({ roots: [standalone], incomplete: true, files: [target], wholeRoots: [] }                ) ;
	expect(resolveToolScopes(workspace, "Bash", { command: `mkdir '${target}'`           })).toEqual({ roots: [], incomplete: true, files: [] }                                                ) ;
});

test("literal review batches skip snapshots only when every command is a known query", () => {
	const root    = repository(fixture(), "review")                                              ;
	const scope   = (command: string) => resolveToolScopes(root, "Bash", { command })            ;
	const queries = ["pwd\ngit status --short\ncat sample.ts", "rg --files\nhead -20 sample.ts"] ;
	if (process.platform !== "win32") queries.push(
		"cat SKILL.md; find . -name layout.ts; git status --short", "find . -type f -name '*.ts'",
		"nl -ba sample.ts | sed -n '1,10p'", "wc -lc 'two words.ts'", "shasum -a 256 sample.ts",
		"cat sample.ts 2>/dev/null", "sha256sum sample.ts", "md5sum sample.ts", "cat sample.ts; wc -l sample.ts",
	);
	queries.push(
		"pwd; git status --short --branch"           ,
		"git ls-files --cached | head -20"           ,
		"git log -5 --oneline"                       ,
		"git diff --no-ext-diff --no-textconv --stat",
		"head -n 20 README.md"                       ,
		"tail -n 8 CHANGELOG.md"                     ,
		"ls -la; cat package.json"                   ,
		"rg -n 'approval|coverage' product"          ,
		"cat README.md | head -25"                   ,
		"git status --short && git ls-files"
	);
	if (process.platform !== "win32") expect(queries.length).toBeGreaterThanOrEqual(20);
	for (const command of queries) expect(scope(command)).toEqual({ roots: [], incomplete: false, files: [] });
	for (const command of [
		"find . -delete", "find . -name layout.ts -delete", "find . -exec touch a.ts +", "find . -name layout.ts -fprint b.ts",
		"find . -name layout.ts | tee b.ts", "find . -name layout.ts\nrm a.ts",
		"wc -l a.ts > b.ts", "cat a.ts 2> errors.ts", "cat a.ts > b.ts 2>/dev/null", "nl -ba a.ts | tee b.ts", "shasum -a 256 $(touch b.ts)",
		"cat a.ts\nrm b.ts", "pwd\n\ncat a.ts", "cat a.ts |\ntouch b.ts", "cat a.ts\r\npwd",
		"nl -ba a.ts && python3 build.py", "shasum -c files", "wc --files0-from=files", "md5sum --unknown a.ts",
		"git diff -- sample.ts", "cat a.ts\ngit -c diff.external=helper diff", "pwd\nls `touch b.ts`",
	]) {
		expect(scope(command).incomplete).toBe(true);
		expect(scope(command).roots).toEqual([root]);
	}
});

test("a later shell line can identify a write outside the launch project without claiming full coverage", () => {
	const parent  = fixture()                          ;
	const root    = repository(parent, "first")        ;
	const other   = repository(parent, "second")       ;
	const command = "cat a.ts\ncp a.ts ../second/b.ts" ;
	expect(resolveToolScopes(root, "Bash", { command })).toEqual({ roots: [root, other], incomplete: true, files: [] });
});
