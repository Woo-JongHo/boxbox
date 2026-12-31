import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Digest checks run before extraction, dependency installation, or any candidate execution. */
export function verifyCandidate(directory, expectedSha256) {
	const metadata = JSON.parse(readFileSync(join(directory, "candidate.json"), "utf8"));
	assert.equal(metadata.schemaVersion, 1, "Unsupported candidate metadata schema");
	assert.match(metadata.filename, /^[a-z0-9][a-z0-9._-]*\.tgz$/u, "Unsafe archive filename");
	assert.equal(basename(metadata.filename), metadata.filename, "Archive must be a direct child of the candidate directory");
	assert.match(expectedSha256, /^[a-f0-9]{64}$/u, "An independently supplied SHA-256 is required");
	assert.equal(metadata.sha256, expectedSha256, "Metadata differs from the build job digest");
	const archive = join(directory, metadata.filename);
	const stat = lstatSync(archive);

	assert.ok(stat.isFile() && !stat.isSymbolicLink(), "Candidate archive must be a regular file");
	assert.equal(stat.size, metadata.bytes, "Candidate archive byte count differs");
	assert.equal(createHash("sha256").update(readFileSync(archive)).digest("hex"), expectedSha256, "Candidate archive SHA-256 differs");
	assert.equal(readFileSync(join(directory, "SHA256SUMS"), "utf8"), `${expectedSha256}  ${metadata.filename}\n`, "Checksum receipt differs");

	return { archive, metadata };
}

function run(executable, args, options, statuses = [0]) {
	const child = spawnSync(executable, args, { encoding: "utf8", timeout: 180_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true, ...options });
	if (child.error) throw child.error;
	assert.ok(statuses.includes(child.status), `${executable} ${args.join(" ")} failed (${child.status ?? child.signal})\n${child.stdout}\n${child.stderr}`);

	return child.stdout.trim();
}

export function hookEvent(launcher, mode, input, options) {
	const output = run(process.execPath, [launcher, "hook", mode, "--dynamic"], { ...options, input: JSON.stringify(input) });
	const response = JSON.parse(output);

	assert.ok(!JSON.stringify(response).includes("Missing SessionStart baseline"), `${input.hook_event_name} reported a missing SessionStart baseline`);
	assert.ok(!JSON.stringify(response).includes("hook error:"), `${input.hook_event_name} reported a hook error`);

	return response;
}

/** Exercise the permanent Node launcher without a host CLI or the author's checkout dependencies. */
export function smokeCandidate(directory, expectedSha256) {
	const { archive, metadata } = verifyCandidate(directory, expectedSha256);
	const workspace = mkdtempSync(join(tmpdir(), "boxbox-release-smoke-"));
	const report = { schemaVersion: 1, ok: false, sha256: expectedSha256, version: metadata.version, source: metadata.source, platform: process.platform, arch: process.arch, node: process.versions.node, checks: [], limitations: ["Host checks and plugin registration were skipped (--engine-only).", "The installed hook launcher was invoked with native processes; Codex host delivery, trust and restart acceptance were not exercised."] };
	const reportFile = join(directory, `smoke-${process.env.RUNNER_OS ?? process.platform}.json`);

	try {
		const unpacked = join(workspace, "unpacked");
		const profile = join(workspace, "isolated profile");
		const project = join(workspace, "project");
		const lifecycle = join(workspace, "parent workspace");
		const environment = {
			...process.env,
			XDG_DATA_HOME: join(profile, "data"),
			XDG_CONFIG_HOME: join(profile, "config"),
			LOCALAPPDATA: join(profile, "local"),
			CODEX_HOME: join(profile, "codex"),
			PLUGIN_DATA: join(profile, "plugin-data"),
			npm_config_cache: join(profile, "npm-cache"),
		};
		const options = { cwd: project, env: environment };

		for (const path of [unpacked, project, lifecycle, environment.CODEX_HOME, environment.PLUGIN_DATA]) mkdirSync(path, { recursive: true });
		run("tar", ["-xzf", archive, "-C", unpacked], options);
		const manifest = JSON.parse(readFileSync(join(unpacked, "package/package.json"), "utf8"));

		assert.equal(manifest.name, metadata.name, "Extracted package name differs");
		assert.equal(manifest.version, metadata.version, "Extracted package version differs");
		run(process.execPath, [join(unpacked, "package/bin/boxbox.mjs"), "--engine-only"], options);
		const installation = process.platform === "win32"
			? join(environment.LOCALAPPDATA, "BoxBox", "Codex", metadata.version)
			: join(environment.XDG_DATA_HOME, "boxbox", "codex", metadata.version);
		const launcher = join(installation, "plugin/scripts/boxbox.mjs");
		const engine = join(installation, "runtime/node_modules/boxbox");
		report.launcherSha256 = createHash("sha256").update(readFileSync(launcher)).digest("hex");
		const notice = readFileSync(join(engine, "THIRD_PARTY_NOTICES"), "utf8");
		assert.match(notice, /^yaml 2\.9\.1 \(ISC\)\n\nCopyright Eemeli Aro/mu, "Bundled yaml license notice is missing");
		for (const identity of [
			"ws 8.23.4 (MIT)", "postcss 8.5.34 (MIT)", "nanoid 3.3.20 (MIT)", "picocolors 1.1.1 (ISC)", "source-map-js 1.3.0 (BSD-3-Clause)",
			"java-parser 3.0.1 (Apache-2.0)",
			"chevrotain 11.0.3 (Apache-2.0)",
			"@chevrotain/cst-dts-gen 11.0.3 (Apache-2.0)",
			"@chevrotain/gast 11.0.3 (Apache-2.0)",
			"@chevrotain/regexp-to-ast 11.0.3 (Apache-2.0)",
			"@chevrotain/types 11.0.3 (Apache-2.0)",
			"@chevrotain/utils 11.0.3 (Apache-2.0)",
			"chevrotain-allstar 0.3.1 (MIT)",
			"lodash 4.17.21 (MIT)",
			"lodash-es 4.17.21 (MIT)",
			"lodash-es 4.18.1 (MIT)",
		]) {
			assert.ok(notice.includes(identity), `Bundled license notice is missing: ${identity}`);
		}
		assert.equal(lstatSync(join(engine, "node_modules/yaml"), { throwIfNoEntry: false }), undefined, "The statically bundled yaml parser unexpectedly remained a runtime package dependency");
		assert.equal(lstatSync(join(engine, "node_modules/postcss"), { throwIfNoEntry: false }), undefined, "The statically bundled postcss parser unexpectedly remained a runtime package dependency");
		assert.equal(lstatSync(join(engine, "node_modules/java-parser"), { throwIfNoEntry: false }), undefined, "The bundled java-parser unexpectedly remained a runtime package dependency");
		const cli = (args, statuses = [0]) => JSON.parse(run(process.execPath, [launcher, ...args, "--json"], options, statuses));
		const python = run("python3", ["--version"], options);

		// First-use checks must work before init and exercise the packaged command on each runner.
		const bin = join(installation, "plugin/bin");
		const version = process.platform === "win32"
			? run("cmd.exe", ["/d", "/c", "boxbox.cmd", "--version"], { ...options, cwd: bin })
			: run(join(bin, "boxbox"), ["--version"], options);
		assert.equal(version, metadata.version, "Installed PATH launcher version mismatch");

		const filename = "first use.ts";
		const sample   = join(project, filename);
		const source   = 'const name = "deploy";\nconst retries = 3;\nconst timeoutMs = 1000;\n';
		writeFileSync(sample, source);
		const first = cli(["check", "--source", "--file", filename], [1]);
		assert.equal(first.formatReadiness.approvalEligible, true, "Default preset unavailable before init");
		assert.equal(first.results[0].summary.misaligned, 1, "First-use table was not detected");
		const preview = cli(["align", "--file", filename, "--dry-run"]);
		assert.equal(preview.written, false, "First-use preview reported a write");
		assert.equal(preview.alignmentEdits.length, 3, "First-use preview omitted approved rows");
		assert.equal(readFileSync(sample, "utf8"), source, "First-use preview changed source");
		assert.equal(existsSync(join(project, ".boxbox")), false, "First use created local configuration");
		report.checks.push({ command: "first-use", version, initRequired: false, previewRows: preview.alignmentEdits.length });

		cli(["init"]);
		const doctor = cli(["doctor"]);

		assert.equal(doctor.runtimeUsable, true, "Installed runtime is unusable");
		assert.equal(doctor.formatConfigured, true, "Shipped preset is not ready for standalone formatting");
		assert.equal(doctor.releaseReady, false, "Doctor must not claim public release readiness");
		report.checks.push({ command: "doctor", ok: true, python });

		const session = "release-smoke-session";
		const event = (hook_event_name, extra = {}) => ({ session_id: session, cwd: lifecycle, hook_event_name, ...extra });
		const hookOptions = { ...options, cwd: lifecycle };
		const started = hookEvent(launcher, "session", event("SessionStart"), hookOptions);

		assert.ok(started.hookSpecificOutput?.additionalContext?.includes("BoxBox"), "SessionStart omitted BoxBox guidance");
		assert.equal(existsSync(join(lifecycle, ".git")), false, "The startup fixture unexpectedly became a Git repository");
		assert.equal(existsSync(join(lifecycle, ".boxbox")), false, "SessionStart wrote project-local evidence");
		const read = { tool_name: "Bash", tool_use_id: "release-smoke-read", tool_input: { command: "rg --files | head -100" } };
		const before = hookEvent(launcher, "pre", event("PreToolUse", read), hookOptions);
		const after = hookEvent(launcher, "post", event("PostToolUse", read), hookOptions);
		const stopped = hookEvent(launcher, "stop", event("Stop"), hookOptions);

		assert.deepEqual(before, {}, "A read-only pre-tool event unexpectedly reported a finding");
		assert.deepEqual(after, {}, "A read-only post-tool event unexpectedly reported a finding");
		assert.equal(stopped.systemMessage, undefined, "Stop reported a session warning after read-only work");
		assert.equal(existsSync(join(lifecycle, ".boxbox")), false, "The read-only lifecycle wrote project-local evidence");
		report.checks.push({ command: "installed-hook-lifecycle", cwd: "non-git-parent-workspace", events: ["SessionStart", "PreToolUse", "PostToolUse", "Stop"], projectEvidenceWritten: false, missingBaseline: false, hookError: false });

		// Drive the shipped launcher twice. These process-level checks cannot establish native host acceptance.
		for (const sequence of [1, 2]) {
			const sessionId = "first-edit-" + sequence;
			const file = join(lifecycle, "direct edit.ts");
			const untouched = "\nfunction keep() {}\n\nconst b = 3;\nconst biggest = 4;\n";
			const source = "const a = 1;\nconst longer = 2;\n" + untouched;
			const edit = { tool_name: "Edit", tool_use_id: "edit-" + sequence, tool_input: { file_path: file } };
			const optionsForEdit = { ...hookOptions, env: { ...environment, BOXBOX_MODE: "", BOXBOX_UPDATE_CHECK: "0", CLAUDE_PLUGIN_DATA: environment.PLUGIN_DATA } };
			const emit = (mode, name, input) => hookEvent(launcher, mode, { ...event(name, input), session_id: sessionId }, optionsForEdit);

			writeFileSync(file, source);
			emit("session", "SessionStart");
			emit("approval", "UserPromptSubmit", { prompt: "Update the first setting." });
			emit("pre", "PreToolUse", edit);
			writeFileSync(file, source.replace("1;", "5;"));
			emit("post", "PostToolUse", edit);
			const expected = "const a      = 5 ;\nconst longer = 2 ;\n" + untouched;
			assert.equal(readFileSync(file, "utf8"), expected, "Auto failed to isolate the changed group");
			emit("stop", "Stop");
			assert.equal(readFileSync(file, "utf8"), expected, "Stop changed source");
			report.checks.push({ command: "direct-edit", sequence, automaticAlignment: true, untouchedGroupPreserved: true });
		}

		const examples = [
			{ file: "ts-named-imports.ts", before: "import { read } from \"./io\";\nimport type { Settings } from \"./config\";\nimport { save } from \"./store\";\n", after: "import      { read     } from \"./io\"     ;\nimport type { Settings } from \"./config\" ;\nimport      { save     } from \"./store\"  ;\n" },
			{ file: "ts-block-declarations.ts", before: "function configure(values: string[]) {\n\tconst key = values[0];\n\tconst enabled = key !== \"\";\n\tconst limit = values.length;\n}\n", after: "function configure(values: string[]) {\n\tconst key     = values[0]     ;\n\tconst enabled = key !== \"\"    ;\n\tconst limit   = values.length ;\n}\n" },
			{ file: "ts-block-member-calls.ts", before: "function build(value: string) {\n\tconst key = value.trim();\n\tconst length = Number(key);\n\tconst active = Boolean(length);\n}\n", after: "function build(value: string) {\n\tconst key    = value.trim()       ;\n\tconst length = Number    (key   ) ;\n\tconst active = Boolean   (length) ;\n}\n" },
			{ file: "ts-function-parameters.ts", before: "function save(\n\tid: number,\n\tlabel: string,\n\tenabled: boolean\n) {}\n", after: "function save(\n\tid      : number ,\n\tlabel   : string ,\n\tenabled : boolean\n) {}\n" },
			{ file: "ts-function-parameters-defaults.ts", before: "function connect(\n\thost: string,\n\tport: number = 80,\n\tsecure: boolean = false\n) {}\n", after: "function connect(\n\thost   : string       ,\n\tport   : number  = 80 ,\n\tsecure : boolean = false\n) {}\n" },
			{ file: "calls.ts", before: "const short = make(1);\nconst muchLonger = make(22);\nconst middle = make(333);\n", after: "const short      = make(1  ) ;\nconst muchLonger = make(22 ) ;\nconst middle     = make(333) ;\n" },
			{ file: "assignments.py", before: "if enabled:\n  alpha = 1\n  much_longer = 22\n  mid = 333\n", after: "if enabled:\n  alpha       = 1\n  much_longer = 22\n  mid         = 333\n" },
		];

		for (const example of examples) {
			for (const ending of ["LF", "CRLF"]) {
				const filename = `${ending}-${example.file}`;
				const path = join(project, filename);
				const source = ending === "LF" ? example.before : example.before.replaceAll("\n", "\r\n");
				const expected = ending === "LF" ? example.after : example.after.replaceAll("\n", "\r\n");

				writeFileSync(path, source);
				const before = cli(["check", "--file", filename], [1]);

				assert.equal(before.formatReadiness.approvalEligible, true, "Shipped approval did not match");
				assert.ok(before.results[0].summary.misaligned > 0, "The input must exercise real alignment");
				const preview = cli(["format", "--file", filename, "--dry-run"]);

				assert.equal(preview.written, false, "Preview reported a write");
				assert.equal(preview.fixedPoint, true, "Preview did not verify the full fixed point");
				assert.equal(preview.formatMode, "standalone", "An external formatter unexpectedly ran");
				assert.equal(readFileSync(path, "utf8"), source, "Preview changed the input");
				const applied = cli(["format", "--file", filename]);

				assert.equal(applied.written, true, "The approved input was not written");
				assert.equal(applied.safety.parserChecked, true, "The parser gate was not exercised");
				assert.equal(applied.safety.approvalChecked, true, "Approval proof was not exercised");
				assert.equal(readFileSync(path, "utf8"), expected, "Installed output differs from the approved example");
				assert.equal(expected.replaceAll(/\s/gu, ""), source.replaceAll(/\s/gu, ""), "Fixture tokens changed");
				const after = cli(["check", "--file", filename]);
				const repeated = cli(["format", "--file", filename]);

				assert.equal(after.results[0].summary.misaligned, 0, "Recheck still detects misalignment");
				assert.equal(repeated.written, false, "Idempotent format unexpectedly wrote the file");
				assert.equal(readFileSync(path, "utf8"), expected, "Repeated format changed the bytes");
				report.checks.push({ file: filename, previewPreserved: true, approvedOutput: true, recheck: true, idempotent: true });
			}
		}

		const structured = [
			{ file: "mapping.json", source: "{\n  \"a\":1,\n  \"longer\" : 2,\n  \"x\"  :3\n}\n", language: "json", tool: "JSON.parse" },
			{ file: "mapping.yaml", source: "a: 1\nlonger : 2\nx:  3\nblock: |2\n    keep:  exact\n", language: "yaml", tool: "yaml@2.9.1" },
			{ file: "card.css", source: ".card {\n  color:red;\n  background-color : blue;\n  margin  : 0;\n}\n", language: "css", tool: "postcss@8.5.34" },
			{ file: "Card.java", source: "class Card {\n  int a=1;\n  int longer = 2;\n  int x  = 3;\n}\n", language: "java", tool: "java-parser@3.0.1" },
		];
		for (const example of structured) {
			const path = join(project, example.file);
			writeFileSync(path, example.source);
			const checked = cli(["check", "--file", example.file], [1]);
			assert.equal(checked.syntax.status, "valid", `${example.language} syntax was not accepted`);
			assert.equal(checked.syntax.tool, example.tool, `${example.language} parser identity differs`);
			assert.ok(checked.results[0].summary.misaligned > 0, `${example.language} input did not expose an alignment candidate`);
			if (checked.formatReadiness.approvalEligible) {
				const preview = cli(["format", "--file", example.file, "--dry-run"]);
				assert.equal(preview.written, false, `${example.language} preview wrote the file`);
			} else {
				const refused = cli(["align", "--file", example.file, "--dry-run"], [2]);
				assert.equal(refused.error.code, "ALIGN_NOT_ELIGIBLE", `${example.language} missing approval was not explicit`);
			}
			assert.equal(readFileSync(path, "utf8"), example.source, `${example.language} check/refusal changed the source`);
			report.checks.push({ file: example.file, syntax: true, candidate: true, approvalEligible: checked.formatReadiness.approvalEligible, sourcePreserved: true });
		}

		writeFileSync(join(project, "invalid.json"), '{"a":1,}\n');
		const invalidJson = cli(["check", "--file", "invalid.json"], [2]);
		assert.equal(invalidJson.syntax.status, "invalid", "Invalid JSON was accepted");
		writeFileSync(join(project, "invalid.yaml"), "a: one\na: two\n");
		const invalidYaml = cli(["check", "--file", "invalid.yaml"], [2]);
		assert.equal(invalidYaml.syntax.status, "invalid", "Invalid YAML was accepted");
		writeFileSync(join(project, "invalid.css"), ".card {\n  color: red;\n");
		const invalidCss = cli(["check", "--file", "invalid.css"], [2]);
		assert.equal(invalidCss.syntax.status, "invalid", "Invalid CSS was accepted");
		writeFileSync(join(project, "Invalid.java"), "class Invalid { int n = ; }");
		const invalidJava = cli(["check", "--file", "Invalid.java"], [2]);
		assert.equal(invalidJava.syntax.status, "invalid", "Invalid Java was accepted");
		writeFileSync(join(project, "unsupported.yaml"), "block: |2\n    keep:  exact\nflow: { a: 1 }\n");
		const unsupportedYaml = cli(["check", "--file", "unsupported.yaml"]);
		assert.equal(unsupportedYaml.syntax.status, "valid", "Valid unsupported YAML was classified as invalid syntax");
		assert.equal(unsupportedYaml.results[0].summary.misaligned, 0, "Unsupported YAML was treated as an alignment candidate");
		report.checks.push({ structuredInvalidSyntaxRefused: true, unsupportedYamlPreserved: true });

		report.ok = true;
		return report;
	} catch (error) {
		report.error = error instanceof Error ? error.message : String(error);
		throw error;
	} finally {
		writeFileSync(reportFile, JSON.stringify(report, null, "\t") + "\n");
		rmSync(workspace, { recursive: true, force: true });
	}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	if (process.argv.length !== 3) throw new Error("Usage: CANDIDATE_SHA256=<build-job-digest> node development/tools/release-smoke.mjs <candidate-directory>");

	console.log(JSON.stringify(smokeCandidate(resolve(process.argv[2]), process.env.CANDIDATE_SHA256), null, "\t"));
}
