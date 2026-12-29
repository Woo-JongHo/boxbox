import      { expect, test   } from "bun:test"    ;
import      { createHash     } from "node:crypto" ;
import      {
              mkdirSync    ,
              mkdtempSync  ,
              realpathSync ,
              rmSync
                             } from "node:fs"     ;
import      { tmpdir         } from "node:os"     ;
import      { join, resolve  } from "node:path"   ;

const cli = resolve(import.meta.dir, "../product/packages/cli/entry.ts");

function start(root: string, data: string, input: object, mode = "auto", dynamic = false) {
	const args = dynamic ? ["--dynamic"] : ["--root", root];
	const child = Bun.spawnSync([process.execPath, cli, "hook", "session", ...args], {
		env: { ...process.env, BOXBOX_MODE: mode, BOXBOX_UPDATE_CHECK: "0", CLAUDE_PLUGIN_DATA: data, PLUGIN_DATA: "" },
		stdin: Buffer.from(JSON.stringify(input)), stdout: "pipe", stderr: "pipe",
	});
	expect(child.exitCode).toBe(0);
	return JSON.parse(child.stdout.toString());
}

test.each(["external", "internal", "unset"])("SessionStart reports applicable keys with %s host data", location => {
	const base = realpathSync(mkdtempSync(join(tmpdir(), "boxbox-ready-")));
	try {
		const root = join(base, "workspace");
		mkdirSync(root);
		const data      = location === "unset" ? "" : join(location === "internal" ? root : base, "plugin-data") ;
		const result    = start(root, data, { session_id: "ready" })                                             ;
		const id        = createHash("sha256").update("ready").digest("hex")                                     ;
		const key       = data ? id + "." + Buffer.from(data).toString("base64url") : id                         ;
		const project   = createHash("sha256").update(root).digest("hex").slice(0, 16)                           ;
		const directory = data ? join(data, "hooks", project, id) : join(root, ".boxbox", "hooks", id)           ;

		const expected = [
			"[boxbox] Mode auto. Use Write for coding requests. Auto aligns approved groups touched by direct edits. Use Quiet for unrelated work.",
			`Results are recorded in ${directory}.`,
		];
		if (location === "external") expected.push(`For a requested BoxBox approval, the active session key is ${key}.`);
		expected.push(`Use the BoxBox launcher with hooks workflow ${key} followed by author, align, or quiet. Start Write with guide --authoring --brief.`);

		expect(result).toEqual({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: expected.join(" ") } });
	} finally {
		rmSync(base, { recursive: true, force: true });
	}
});

test.each(["auto", "off", "check", "align", "refactor"])("dynamic SessionStart supplies target-aware authoring instructions in %s mode", mode => {
	const base = realpathSync(mkdtempSync(join(tmpdir(), "boxbox-ready-dynamic-")));
	try {
		const root = join(base, "workspace");
		mkdirSync(root);
		const result  = start(root, join(base, "plugin-data"), { session_id: "ready", cwd: root }, mode, true) ;
		const context = result.hookSpecificOutput.additionalContext                                            ;
		const modeAt  = context.indexOf("mode --json")                                                         ;
		const guideAt = context.indexOf("guide --file <target> --authoring --brief --json")                    ;
		expect(context               ).toMatch               (/target project.*mode --json/u     ) ;
		expect(modeAt                ).toBeGreaterThanOrEqual(0                                  ) ;
		expect(guideAt               ).toBeGreaterThan       (modeAt                             ) ;
		expect(context.slice(guideAt)).toMatch               (/before composing.*approved rules/u) ;
		expect(context.slice(guideAt)).toMatch               (/Respect off and Align/u           ) ;

		expect(context).toContain("In Check mode, carry out requested edits normally."                    ) ;
		expect(context).toContain("BoxBox checks changes without rewriting source or directing authoring.") ;
		expect(context).toContain("Skip guidance for read-only tasks."                                    ) ;
	} finally {
		rmSync(base, { recursive: true, force: true });
	}
});

test("SessionStart returns the hook error when session identity is missing", () => {
	expect(start(realpathSync(tmpdir()), "", {})).toEqual({
		hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: "[boxbox] hook error: Missing session_id" },
	});
});
