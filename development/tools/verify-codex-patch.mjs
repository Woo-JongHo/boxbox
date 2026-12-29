import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";

export async function runPatch({codex,cwd,env,file,flags}) {
	const child = spawn(codex.executable,[...codex.args,"app-server",...flags],{cwd,env,windowsHide:true,stdio:["pipe","pipe","pipe"]});
	const send = message => child.stdin.write(JSON.stringify(message)+"\n");
	let stderr="";
	child.stderr.on("data",b=>stderr=(stderr+b).slice(-900));
	const close=()=>{
		child.stdin.end();
		child.stdout.destroy();
		child.stderr.destroy();
		child.kill();
	};
	const timer=setTimeout(()=>{ console.error("Timed out waiting for the test turn",stderr);close(); },65000);
	const messages=createInterface({input:child.stdout});
	const request=(id,method,params)=>send({id,method,params});
	request(1,"initialize",{clientInfo:{name:"boxbox_native_test",version:"1.0.0"},capabilities:{experimentalApi:true}});
	const known=new Map();
	let threadId, completed=false, accepted=0;
	try {
		for await (const line of messages) {
			const m=JSON.parse(line);
			if(m.error) throw Error(JSON.stringify(m.error).slice(0,500));
			if(m.id===1 && m.result){
				send({method:"initialized",params:{}});
				request(2,"thread/start",{cwd,ephemeral:true,approvalPolicy:"on-request",sandbox:"workspace-write",modelProvider:"fixture",model:"gpt-6.3-astra"});
			}
			if(m.id===2 && m.result){
				threadId=m.result.thread.id;
				request(3,"turn/start",{threadId,input:[{type:"text",text:"Rename old to read in sample.ts."}]});
			}
			const p=m.params;
			if(m.id!==undefined && m.method) console.log("Host request",m.method);
			if(m.method==="item/started" && p.item.type==="fileChange") known.set(p.item.id,p.item.changes);
			if(m.method==="item/fileChange/patchUpdated") known.set(p.itemId,p.changes);
			if(m.id!==undefined && m.method) {
				if(m.method!=="item/fileChange/requestApproval") throw Error("Unexpected approval "+m.method);
				const changes=known.get(p.itemId)??[];
				const c=changes[0];
				const lines=c?.diff.split(/\r?\n/).filter(l=>/^[-+]/.test(l) && !/^--- |^\+\+\+ /.test(l))??[];
				const allowed=accepted===0 && p.threadId===threadId && !p.grantRoot && changes.length===1 && c.kind.type==="update" && !c.kind.move_path
					&& realpathSync.native(resolve(cwd,c.path))===realpathSync.native(file)
					&& lines.join("\n")==='-import { old } from "./io";\n+import { read } from "./io";';
				send({id:m.id,result:{decision:allowed?"accept":"decline"}});
				assert(allowed,"Unexpected file approval: "+JSON.stringify({changes,root:p.grantRoot}).slice(0,750));
				accepted++;
			}
			if(m.method==="item/completed" && p.item.type==="fileChange"){
				console.log("Codex patch",p.item.status,accepted);
				completed=p.item.status==="completed";
			}
			if(m.method==="turn/completed"){
				assert.equal(p.turn.status,"completed",JSON.stringify(p.turn.error));
				assert(completed,"File edit did not complete");
				return accepted;
			}
		}
		throw Error("Codex exited before completing the edit. "+stderr);
	} finally {clearTimeout(timer);close();}
}
