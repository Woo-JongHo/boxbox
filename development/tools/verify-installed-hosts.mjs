// Use a fresh profile and local fixture responses. Trust only the five reviewed BoxBox commands.
import { verifyCodex } from "./verify-codex-edit.mjs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { copyFileSync, realpathSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, relative } from "node:path";
import { verifyCandidate } from "./release-smoke.mjs";
import { findCommand, installationRoot } from "../../product/installer/platform.mjs";

const { archive, metadata } = verifyCandidate(resolve("dist/release-candidate"), process.env.CANDIDATE_SHA256);
assert.equal(metadata.source.commit, process.env.CANDIDATE_COMMIT ?? process.env.GITHUB_SHA ?? metadata.source.commit);
const root = realpathSync.native(mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(), "boxbox native ")));
const env = {};
for (const k of ["PATH","SystemRoot","ComSpec","PATHEXT","TEMP","TMP","TMPDIR","WINDIR","ProgramFiles","ProgramFiles(x86)","LANG","USER","USERNAME"]) {
	if (process.env[k]) env[k] = process.env[k];
}
Object.assign(env, {
	HOME: root, USERPROFILE: root, CODEX_HOME: join(root, ".codex"), CLAUDE_CONFIG_DIR: join(root, ".claude"),
	XDG_CONFIG_HOME: join(root, "config"), XDG_DATA_HOME: join(root, "data"), XDG_CACHE_HOME: join(root, "cache"),
	LOCALAPPDATA: join(root, "Local"), APPDATA: join(root, "Roaming"), BOXBOX_UPDATE_CHECK: "0",
	CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", DISABLE_AUTOUPDATER: "1"
});
for (const dir of [env.CODEX_HOME, env.CLAUDE_CONFIG_DIR, env.LOCALAPPDATA, env.APPDATA]) mkdirSync(dir);
function run(command, args, cwd = root, statuses = [0]) {
	return new Promise((ok, fail) => {
		const child = spawn(command, args, { cwd, env, windowsHide: true, timeout: 120000, stdio: ["ignore","pipe","pipe"] });
		let stdout = "", stderr = "";
		child.stdout.on("data", b => stdout += b);
		child.stderr.on("data", b => stderr += b);
		child.on("error", fail);
		child.on("close", code => statuses.includes(code) ? ok(stdout.trim()) : fail(Error(command + " exit " + code + " " + stdout.slice(-450) + " " + stderr.slice(-900))));
	});
}
const report = { source: metadata.source.commit, sha256: metadata.sha256, version: metadata.version, os: process.platform, arch: process.arch, node: process.version, checks: [], authenticated: false };
const reportPath = resolve("native-hosts.json");
const save = () => writeFileSync(reportPath, JSON.stringify(report,null,2));
save();
const claude = findCommand("claude");
const codex = findCommand("codex");
assert(claude && codex, "Both host CLIs must be installed");
report.codex = await run(codex.executable, [...codex.args, "--version"]);
report.claude = await run(claude.executable, [...claude.args, "--version"]);
save();
const folder = join(root, "BoxBox 설치");
mkdirSync(folder);
for (const file of ["Install.cmd", "Install.command"]) {
	copyFileSync(resolve("development/tools/rc8",file), join(folder,file));
}
const verifier = readFileSync(resolve("development/tools/rc8/verify.cjs.in"), "utf8");
writeFileSync(join(folder,"verify.cjs"), verifier.replace("@ARCHIVE_SHA256@", metadata.sha256));
copyFileSync(archive, join(folder,metadata.filename));
env.npm_config_cache = join(root, "npm-cache");
const windows = process.platform === "win32";
const installer = windows ? "Install.cmd" : "Install.command";
const transcript = windows
	? await run(env.ComSpec, ["/d", "/c", installer], folder)
	: await run("bash", [installer], folder);
for (const host of ["Claude Code", "Codex"]) assert(transcript.includes(metadata.version + " installed for " + host), transcript.slice(-600));
report.checks.push({ installer, verified: true });
save();
const plugins = JSON.parse(await run(claude.executable,[...claude.args,"plugin","list","--json"]));
assert(plugins.some(p => p.id === "boxbox@boxbox-plugins" && p.enabled && p.version === metadata.version));
report.checks.push({ claudePluginEnabled: true });
save();
const launcher = join(installationRoot(metadata.version,"codex",{environment:env}),"plugin/scripts/boxbox.mjs");
const diagnostic = JSON.parse(await run(process.execPath,[launcher,"doctor","--codex","--json"],root,[0,1]));
const hooks = diagnostic.checks.codexHooks;
report.checks.push({ codexRegistration: hooks.events, delivery: hooks.delivery.status });
save();
assert.equal(hooks.events.length,5);
assert(hooks.events.every(row => ["trusted","managed","untrusted"].includes(row.status)),hooks.detail);

for (const scenario of ["single","mixed","formatter","unapproved"]) {
	const cwd = join(root,scenario);
	mkdirSync(cwd);
	const file = join(cwd,"sample.ts");
	const original = 'import { old } from "./io";\nimport type { Settings } from "./config";\nimport { save } from "./store";\n';
	const before = scenario === "unapproved" ? original.replaceAll(";","") : original;
	const adjacent = scenario === "single" ? "" : "\nconst x = 1;\nconst longer = 2;\n";
	const shouldAlign = scenario === "single" || scenario === "mixed";
	const aligned = 'import      { read     } from "./io"     ;\nimport type { Settings } from "./config" ;\nimport      { save     } from "./store"  ;\n';
	if (scenario === "formatter") writeFileSync(join(cwd,".prettierrc"),"{}");
	writeFileSync(file,before + adjacent);
	let turns = 0;
	const server = createServer(async (req,res) => {
		for await (const chunk of req) void chunk;
		if (req.method !== "POST" || !req.url.startsWith("/v1/messages") || turns >= 3) { res.writeHead(404);res.end();return; }
		const read = turns++ === 0;
		const edit = turns === 2;
		const tool = read || edit;
		const payload = read ? {file_path:file} : {file_path:file,old_string:"import { old }",new_string:"import { read }"};
		const events = [
			{type:"message_start",message:{id:"msg_demo"+turns,type:"message",role:"assistant",content:[],model:"claude-sonnet-4-6",stop_reason:null,stop_sequence:null,usage:{input_tokens:15,output_tokens:1}}},
			{type:"content_block_start",index:0,content_block:tool ? {type:"tool_use",id:"toolu_"+turns,name:read ? "Read" : "Edit",input:{}} : {type:"text",text:""}},
			{type:"content_block_delta",index:0,delta:tool ? {type:"input_json_delta",partial_json:JSON.stringify(payload)} : {type:"text_delta",text:"Done."}},
			{type:"content_block_stop",index:0},
			{type:"message_delta",delta:{stop_reason:tool ? "tool_use":"end_turn",stop_sequence:null},usage:{output_tokens:12}},
			{type:"message_stop"}
		];
		res.writeHead(200,{"Content-Type":"text/event-stream"});
		res.end(events.map(e=>"event: "+e.type+"\ndata: "+JSON.stringify(e)+"\n\n").join(""));
	});
	await new Promise(ok=>server.listen(0,"127.0.0.1",ok));
	env.ANTHROPIC_BASE_URL = "http://127.0.0.1:"+server.address().port;
	env.ANTHROPIC_API_KEY = "local-test-only";
	try {
		const output = await run(claude.executable,[...claude.args,"-p","--no-session-persistence","--model","sonnet","--output-format","stream-json","--verbose","--permission-mode","acceptEdits","--tools","Read,Edit","--allowedTools","Read,Edit","--","Rename old to read in sample.ts."],cwd);
		let started = false;
		for (const line of output.split("\n")) {
			const row = JSON.parse(line);
			for (const block of row.message?.content ?? []) {
				if (block.is_error) assert.fail("Tool failure " + block.tool_use_id + " " + JSON.stringify(block.content ?? "").slice(0,450));
			}
			if (row.type === "system" && row.subtype === "hook_response") {
				assert(row.exit_code === 0 && row.outcome === "success", row.hook_event + " hook failed: " + row.stderr?.slice(-400));
				if (row.hook_event === "SessionStart") started = true;
			}
		}
		assert.equal(turns,3);
		assert(started, "Missing successful SessionStart response");
		assert.equal(readFileSync(file,"utf8"), (shouldAlign ? aligned : before.replace("{ old }","{ read }"))+adjacent);
		const data = join(env.CLAUDE_CONFIG_DIR,"plugins/data/boxbox-boxbox-plugins/hooks");
		const paths = readdirSync(data,{recursive:true}).filter(p=>p.endsWith("registration.json"));
		const match = paths.map(p=>resolve(data,p,"..")).find(p=>realpathSync.native(JSON.parse(readFileSync(join(p,"registration.json"))).root)===realpathSync.native(cwd));
		assert(match, "Session missing");
		const receipts = readdirSync(match).filter(f=>/^\d+-.+\.json$/.test(f)).map(f=>JSON.parse(readFileSync(join(match,f))));
		const post = receipts.find(r=>r.event==="PostToolUse" && r.tool==="Edit");
		const stop = receipts.find(r=>r.event==="Stop");
		assert(post && stop && !stop.automaticFixPerformed);
		assert.equal(post.automaticFixPerformed,shouldAlign);
		assert.deepEqual(post.aligned,shouldAlign ? [{file:"sample.ts",edits:3}] : []);
		report.checks.push({scenario,claudeEdit:true,aligned:post.aligned,stop:stop.state,exactBytes:true});
		save();
	} finally { server.close();server.closeAllConnections(); }
}
await verifyCodex({root,env,codex,run,launcher,report,save,metadata});
const prior=resolve("boxbox-plugin-0.2.14.tgz");
assert.equal(createHash("sha256").update(readFileSync(prior)).digest("hex"),"7ecfb4e00f66d4aefb8b19ea38b655a054374d91edf58f84fafae6d15716146c");
const fresh=join(root,"upgrade");
mkdirSync(fresh);
for(const key of ["HOME","USERPROFILE","CODEX_HOME","CLAUDE_CONFIG_DIR","XDG_CONFIG_HOME","XDG_DATA_HOME","XDG_CACHE_HOME","LOCALAPPDATA","APPDATA"]){
	env[key]=join(fresh,relative(root,env[key]));
	mkdirSync(env[key],{recursive:true});
}
const invoke=(host,...args)=>run(host.executable,[...host.args,...args],fresh);
const selector="boxbox@boxbox-plugins";
async function verifyVersions(version){
	const codexRow=JSON.parse(await invoke(codex,"plugin","list","--json")).installed.find(p=>p.pluginId===selector);
	const claudeRow=JSON.parse(await invoke(claude,"plugin","list","--json")).find(p=>p.id===selector);
	for(const row of [codexRow,claudeRow]){
		if(!version) assert.equal(row,undefined);
		else assert(row?.enabled && row.version===version,"Version mismatch: "+JSON.stringify(row));
	}
}
async function installArchive(path,version){
	const target=join(fresh,"unpack-"+version);
	mkdirSync(target);
	await run("tar",["-xzf",path,"-C",target],fresh);
	await run(process.execPath,[join(target,"package/bin/boxbox.mjs"),"--codex","--claude"],fresh);
	await verifyVersions(version);
}
await installArchive(prior,"0.2.14");
await installArchive(archive,metadata.version);
report.checks.push({upgradedFrom:"0.2.14",verifiedBothHosts:true});
save();
await invoke(codex,"plugin","remove",selector);
await invoke(codex,"plugin","marketplace","remove","boxbox-plugins");
await invoke(claude,"plugin","uninstall",selector,"--scope","user");
await invoke(claude,"plugin","marketplace","remove","boxbox-plugins");
await verifyVersions(null);
report.checks.push({bothRegistrationsRemoved:true});
save();
report.ok = true;
save();
console.log(JSON.stringify(report));
if (windows) {
	// ConPTY can keep its console-list helper alive after the CLI has closed.
	// All assertions and the synchronous evidence write have finished.
	process.stdout.write("Evidence saved.\n",()=>process.exit(0));
}
