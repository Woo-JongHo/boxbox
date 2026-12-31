/** Deterministic differential checks on generated planner profiles, independent of timing. */
import {join} from "node:path";
import {readFileSync,writeFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {baseline,direct,pack} from "./pack.mjs";

const dir = process.argv[2];
const {policy} = JSON.parse(readFileSync(join(dir,"fixtures.json")));
const {alignRun} = await import(join(dir,"engine.mjs"));
const {createKernel} = await import(join(dir,"align.mjs"));
let seed = 937;
function random(n) {
    seed = (Math.imul(seed,1664525)+1013904223) >>> 0;
    return Math.floor(seed / 2**32 * n);
}
const texts = ["","x","\t","x\t\ty","a\u0301","\u{20000}","\u{1f642}","\ud55c\t\u5b57","\0","a".repeat(70)];
const axes = ["name","equal","value","cell","colon","arg","type"];
const groups = Array.from({length:350},(_,i) => {
    function row() {
        const slots = Array.from({length:1+random(12)},() => ({
            axis: axes[random(axes.length)], text: texts[random(texts.length)]
        }));
        if (i%2) slots.push({axis:"comma",text:","});
        return {indent:" ".repeat(random(8)) + (random(2)?"\t":""),slots};
    }
    const rows = Array.from({length:1+random(20)},row);
    return i%3 ? {rows} : {rows,measure:[...rows,row(),row()]};
});
const data = {groups,policy};
const lines = baseline(data,alignRun)().flat();
const expected = Buffer.from(lines.join("\n")+"\n");
const input = pack(data,expected.length);
assert.deepEqual(direct(data,expected.length),input);
const kernel = createKernel(direct(data),false);
assert.deepEqual(Buffer.from(kernel.output.subarray(0,kernel.run())),expected);
const file = join(dir,"random.bin");
writeFileSync(file,input);
for (const name of ["C","C++","Go","Rust","ReleaseFast","ReleaseSafe","node","bun"]) {
    const js = name === "node" || name === "bun";
    const args = js ? [join(dir,"align.mjs"),file,"0"] : [file,"0"];
    const bytes = execFileSync(js ? name : join(dir,"run-"+name),args,{maxBuffer:16*1024*1024});
    if (!bytes.equals(expected)) throw Error(name+" differs from alignRun");
}
console.log(JSON.stringify({groups:groups.length,rows:lines.length,bytes:expected.length,
    sha256:createHash("sha256").update(expected).digest("hex"),matched:8}));
