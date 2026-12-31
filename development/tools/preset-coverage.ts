/** Compare installed BoxBox candidates on the same source snapshot without using project overrides. */
import      { spawnSync              } from "node:child_process" ;
import      { createHash             } from "node:crypto"        ;
import      {
              copyFileSync ,
              lstatSync    ,
              mkdirSync    ,
              mkdtempSync  ,
              readFileSync ,
              readdirSync  ,
              realpathSync ,
              rmSync
                                     } from "node:fs"            ;
import      { tmpdir                 } from "node:os"            ;
import      { dirname, join, resolve } from "node:path"          ;

type Group = { kind: string; startLine: number; endLine: number; state: string };
type Edit  = { line: number; before: string; after: string };
type Check = {
	syntax          : { status: string }                                       ;
	results         : { groups: Group[] }[]                                    ;
	formatReadiness : { fixableGroups: number; approvedFixableGroups: number } ;
};

const directories = ["product/engine/operations", "product/engine/workflow", "product/packages/cli"] ;
const digest      = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex")  ;

function copySources(source: string, target: string, folder: string, files: string[]) {
	const directory = join(source, folder);
	if (!lstatSync(directory).isDirectory() || realpathSync(directory) !== directory) throw new Error("Unsafe input: " + folder);
	for (const entry of readdirSync(directory, { withFileTypes: true })) {
		const file = folder + "/" + entry.name;
		if (entry.isSymbolicLink()) throw new Error("Unexpected link: " + file);
		if (entry.isDirectory()) {
			if (![".git", ".boxbox", "dist", "node_modules"].includes(entry.name)) copySources(source, target, file, files);
		} else if (entry.isFile() && /\.(?:[mc]?ts|tsx|py|json|ya?ml|css|java)$/u.test(file)) {
			mkdirSync(dirname(join(target, file)), { recursive: true });
			copyFileSync(join(source, file), join(target, file));
			files.push(file);
		}
	}
}

function coverage(source: string, cli: string, scratch: string) {
	const cwd = join(scratch, "project")                                                               ;
	const env = { ...process.env, XDG_CONFIG_HOME: join(scratch, "config"), BOXBOX_UPDATE_CHECK: "0" } ;

	const files: string[] = [];

	for (const folder of directories) copySources(source, cwd, folder, files);
	if (!files.length) throw new Error("No source files in the selected sample.");
	files.sort();

	function run(args: string[], allowed = [0]) {
		const child = spawnSync("node", [cli, ...args], { cwd, env, encoding: "utf8", timeout: 90000, maxBuffer: 32 * 1024 * 1024 });
		if (child.error) throw child.error;
		if (child.status === null || !allowed.includes(child.status)) {
			throw new Error(args[0] + " failed: " + (child.stderr || child.stdout).slice(0, 500));
		}
		return child.stdout.trim();
	}

	function check(file: string) {
		const result: Check = JSON.parse(run(["check", "--source", "--file", file, "--json"], [0, 1]));
		if (result.syntax.status !== "valid" || result.results.length !== 1) throw new Error("Unverified source syntax.");
		const groups   = result.results[0]!.groups                         ;
		const fixable  = groups.filter(group => group.state === "FIXABLE") ;
		const approved = result.formatReadiness.approvedFixableGroups      ;
		if (fixable.length !== result.formatReadiness.fixableGroups
			|| !Number.isInteger(approved)
			|| approved < 0
			|| approved > fixable.length) {
			throw new Error("Invalid coverage counts.");
		}
		return { groups, fixable, approved };
	}

	const version = run(["--version"])                                                                        ;
	const totals  = { files: files.length, fixable: 0, approved: 0, verified: 0, changedFiles: 0, errors: 0 } ;
	const reports = []                                                                                        ;

	for (const file of files) {
		const path   = join  (cwd, file) ;
		const before = digest(path     ) ;
		try {
			const initial = check(file);
			totals.fixable  += initial.fixable.length;
			totals.approved += initial.approved;
			if (!initial.fixable.length) continue;

			const args    = ["align", "--file", file, "--json"]             ;
			const preview = JSON.parse(run([...args, "--dry-run"], [0, 2])) ;
			if (digest(path) !== before) throw new Error("Preview changed the input.");
			if (!initial.approved) {
				if (preview.ok ? preview.boxboxChanged || preview.written : preview.error?.code !== "ALIGN_NOT_ELIGIBLE") {
					throw new Error("Unexpected result for unapproved groups: " + (preview.error?.message ?? "proposed write"));
				}
				reports.push({ file, before, approved: 0, verified: 0, remaining: initial.fixable });
				continue;
			}

			if (!preview.ok
				|| preview.written !== false
				|| !preview.dryRun
				|| !preview.fixedPoint
				|| !preview.alignmentEdits?.length) {
				throw new Error(preview.error?.message ?? "No verified preview for eligible groups.");
			}
			const expected = readFileSync(path, "utf8").split(/(\r\n|\n|\r)/u);
			for (const edit of preview.alignmentEdits as Edit[]) {
				const index = (edit.line - 1) * 2;
				if (expected[index] !== edit.before || edit.before.replace(/[ \t]/gu, "") !== edit.after.replace(/[ \t]/gu, "")) {
					throw new Error("Invalid preview edit on line " + edit.line);
				}
				expected[index] = edit.after;
			}

			const applied = JSON.parse(run(args));
			if (!applied.ok || !applied.written || !applied.fixedPoint || !applied.safety?.parserChecked ||
				!applied.safety?.approvalChecked || readFileSync(path, "utf8") !== expected.join("")) {
				throw new Error("Application does not match verified preview.");
			}

			const after = digest(path) ;
			const final = check (file) ;

			const rerun = JSON.parse(run(args, [0, 2]));
			if (after === before
				|| digest(path) !== after
				|| !rerun.ok
				|| rerun.written
				|| rerun.boxboxChanged
				|| !rerun.fixedPoint) {
				throw new Error("Second application did not confirm a fixed point.");
			}
			const matched = initial.fixable.filter(row => final.groups.some(group =>
				group.kind === row.kind && group.startLine === row.startLine && group.endLine === row.endLine && group.state === "PASS"
			));
			if (matched.length !== initial.approved || final.approved) throw new Error("Approved groups did not recheck as PASS: " + matched.length + "/" + initial.approved);

			totals.verified += matched.length;
			totals.changedFiles++;
			reports.push({ file, before, after, approved: initial.approved, verified: matched.length, aligned: matched.map(({kind, startLine, endLine}) => ({kind, startLine, endLine})), idempotent: true, remaining: final.fixable });
		} catch (error) {
			totals.errors++;
			reports.push({ file, before, error: error instanceof Error ? error.message : String(error) });
		} finally {
			if (digest(join(source, file)) !== before) throw new Error("Source changed during verification: " + file);
		}
	}
	return { version, totals, reports };
}

if (import.meta.main) {
	const [source, cli] = process.argv.slice(2);
	if (!source || !cli || process.argv.length !== 4) throw new Error("Usage: bun development/tools/preset-coverage.ts <source-root> <installed-cli.js|boxbox.mjs>");
	const scratch = mkdtempSync(join(tmpdir(), "boxbox-preset-coverage-"));
	try {
		const report = coverage(realpathSync(resolve(source)), realpathSync(resolve(cli)), scratch);
		console.log(JSON.stringify(report, null, 2));
		if (report.totals.errors) process.exitCode = 1;
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
}
