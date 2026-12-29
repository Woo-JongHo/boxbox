import { runPatch } from "./verify-codex-patch.mjs";
import assert from "node:assert/strict";
import { zstdDecompressSync, gunzipSync } from "node:zlib";
import { createServer } from "node:http";
import { existsSync, readFileSync, writeFileSync, mkdtempSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { stripVTControlCharacters } from "node:util";
import { createRequire } from "node:module";
import { engineCommand } from "../../product/installer/platform.mjs";

export async function verifyCodex({root,env,codex,run,launcher,report,save,metadata}) {
	const cwd = mkdtempSync(join(process.env.RUNNER_TEMP,"codex-edit-"));
	assert.equal(env.CODEX_HOME,join(root,".codex"));
	const cache = join(env.CODEX_HOME,"plugins/cache/boxbox-plugins/boxbox",metadata.version);
	const hooks = JSON.parse(readFileSync(join(cache,"hooks/hooks.json"))).hooks;
	const expected = {SessionStart:"session",PreToolUse:"pre",PostToolUse:"post",UserPromptSubmit:"approval",Stop:"stop"};
	assert.deepEqual(Object.keys(hooks).sort(),Object.keys(expected).sort());
	for (const [name,op] of Object.entries(expected)) {
		assert.equal(hooks[name].length,1);
		const list = hooks[name][0].hooks;
		assert.equal(list.length,1);
		assert.equal(list[0].type,"command");
		const unix = engineCommand(process.execPath,"PLACEHOLDER",false).replace("'PLACEHOLDER'",'"${PLUGIN_ROOT}/scripts/boxbox.mjs"');
		const win = engineCommand(process.execPath,"PLACEHOLDER",true).replace("'PLACEHOLDER'",'"$env:PLUGIN_ROOT/scripts/boxbox.mjs"');
		assert.equal(list[0].command, unix+" hook "+op+" --dynamic");
		assert.equal(list[0].commandWindows, win+" hook "+op+" --dynamic");
	}
	const diagnose = async () => JSON.parse(await run(process.execPath,[launcher,"doctor","--codex","--json"],cwd,[0,1])).checks.codexHooks;
	const original = (await diagnose()).events;
	assert.equal(original.length,5);
	assert(original.every(e=>e.status==="untrusted"));
	const pty = createRequire(join(process.env.RUNNER_TEMP,"boxbox-pty","index.js"))("node-pty");
	const sandbox = process.platform === "win32" ? ["-c",'windows.sandbox="unelevated"'] : [];
	const config = url=>[...sandbox,"-c",'model_provider="fixture"',"-c",'model_providers.fixture.name="fixture"',"-c",'model_providers.fixture.base_url="'+url+'/v1"',"-c",'model_providers.fixture.wire_api="responses"',"-c",'model="gpt-6.3-astra"'];
	const tty = pty.spawn(codex.executable,[...codex.args,"--no-alt-screen",...config("http://127.0.0.1:1")],{cwd,env:{...env,TERM:"xterm-256color"},cols:132,rows:45});
	let screen = "", exited = false;
	tty.onExit(()=>{exited=true;});
	tty.onData(chunk=>{screen+=chunk;});
	try {
		for(let i=0;i<100;i++){
			const text = stripVTControlCharacters(screen).replace(/\s/g,"");
			if (text.includes("5hooksareneworchanged") && text.includes("2.Trustallandcontinue")) break;
			if(i===99) throw Error("Unexpected trust screen: "+text.slice(-550));
			await wait(250);
		}
		tty.write("2");
		await wait(500);
		tty.write("\r");
		await wait(3000);
	} finally {
		tty.write("\x03");
		await wait(500);
		tty.write("\x03");
		await wait(800);
		if(!exited && process.platform!=="win32") tty.kill();
	}
	const trusted = (await diagnose()).events;
	assert.equal(trusted.length,5);
	assert(trusted.every(e=>e.status==="trusted"),JSON.stringify(trusted));
	report.checks.push({trusted});
	save();
	const data=join(env.CODEX_HOME,"plugins/data/boxbox-boxbox-plugins/hooks");
	for (const scenario of ["first","restart","formatter"]) {
		const watched = new Set(existsSync(data)?readdirSync(data,{recursive:true}):[]);
		if(scenario==="formatter") writeFileSync(join(cwd,".prettierrc"),"{}");
		const file = join(cwd,"sample.ts");
		writeFileSync(file,'import { old } from "./io";\nimport type { Settings } from "./config";\nimport { save } from "./store";\n\nconst x = 1;\nconst longer = 2;\n');
		const unaligned=readFileSync(file,"utf8").replace("{ old }","{ read }");
		const patch='*** Begin Patch\n*** Update File: sample.ts\n@@\n-import { old } from "./io";\n+import { read } from "./io";\n*** End Patch';
		let n=0;
		const server = createServer(async(req,res)=>{
			const chunks=[];
			for await(const chunk of req) chunks.push(chunk);
			if(n===1){
				const bytes=Buffer.concat(chunks);
				const body=req.headers["content-encoding"]==="zstd" ? zstdDecompressSync(bytes) : req.headers["content-encoding"]==="gzip" ? gunzipSync(bytes) : bytes;
				const output=JSON.parse(body.toString()).input?.findLast(i=>i.type==="custom_tool_call_output" && i.call_id==="call_edit")?.output;
				if(output) console.log("Patch result",JSON.stringify(output).slice(-950));
			}
			if(!req.url.startsWith("/v1/responses") || n>=2){res.writeHead(404);res.end();return;}
			const item = n++===0 ? {type:"custom_tool_call",id:"ctc_01",call_id:"call_edit",name:"apply_patch",input:patch} : {type:"message",id:"msg_ok",role:"assistant",content:[{type:"output_text",text:"Done.",annotations:[]}]};
			const response={id:"resp_demo"+n,object:"response",model:"gpt-6.3-astra",status:"completed",output:[item]};
			const events=[{type:"response.created",response:{...response,status:"in_progress",output:[]}},{type:"response.output_item.added",output_index:0,item},{type:"response.output_item.done",output_index:0,item},{type:"response.completed",response}];
			res.writeHead(200,{"Content-Type":"text/event-stream"});
			res.end(events.map(e=>"event: "+e.type+"\ndata: "+JSON.stringify(e)+"\n\n").join(""));
		});
		await new Promise(ok=>server.listen(0,"127.0.0.1",ok));
		try {
			const accepted = await runPatch({codex,cwd,env,file,flags:config("http://127.0.0.1:"+server.address().port)});
			assert.equal(n,2);
			report.checks.push({singleFileApprovals:accepted});
			assert.equal(readFileSync(file,"utf8").replaceAll("\r\n","\n"),scenario==="formatter" ? unaligned : 'import      { read     } from "./io"     ;\nimport type { Settings } from "./config" ;\nimport      { save     } from "./store"  ;\n\nconst x = 1;\nconst longer = 2;\n');
			const receipts=readdirSync(data,{recursive:true}).filter(f=>!watched.has(f) && /(^|[\\/])\d+-.+\.json$/.test(f)).map(f=>JSON.parse(readFileSync(join(data,f))));
			const post=receipts.find(r=>r.event==="PostToolUse" && r.tool==="apply_patch");
			assert.equal(post?.automaticFixPerformed,scenario!=="formatter");
			assert.deepEqual(post.aligned,scenario==="formatter" ? [] : [{file:"sample.ts",edits:3}]);
			assert(receipts.some(r=>r.event==="Stop" && !r.automaticFixPerformed));
			report.checks.push({scenario,codexEdit:true,aligned:post.aligned,untouchedAdjacent:true,stopVerified:true});
			save();
		} finally {server.close();server.closeAllConnections();}
	}
}
