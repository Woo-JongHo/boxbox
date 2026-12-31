/** Compare the real planner call site and a batched alternative without editing product sources. */
import {fused} from "./fused.mjs";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {readFileSync, readdirSync} from "node:fs";
import {resolve,join} from "node:path";
import {direct,pack} from "../flat-alignment/pack.mjs";
import {createKernel} from "../flat-alignment/align.ts";

const dir = resolve(process.argv[2]);
const native = createRequire(import.meta.url)(join(dir,"plan.node"));
const withWidths = createRequire(import.meta.url)(join(dir,"widths.node"));
const {PYTHON_ALIGNER} = await import(join(dir,"profile.mjs"));
// Keep the trial's strategy and observer separate from the unmodified planner.
const trial = await import(join(dir,"engine.mjs")+"?trial");
const original = await import(join(dir,"engine.mjs"));
original.observe(()=>{});
const profile = r => r.profile;
const group = (rows,measure) => ({rows:rows.map(profile),measure:measure.map(profile)});
function render(data, rust) {
    const input = direct(data);
    let buffer, used;
    if (rust) {
        buffer = Buffer.alloc(input.readUInt32LE(20));
        used = native(input,buffer);
    } else {
        const k = createKernel(input,false);
        used = k.run();
        buffer = Buffer.from(k.output.buffer);
    }
    const lines = buffer.toString("utf8",0,used).split("\n");
    assert.equal(lines.pop(),"");
    let i = 0;
    const result = data.groups.map(g => {
        const start = i;
        i += g.rows.length;
        return lines.slice(start,i);
    });
    assert.equal(i,lines.length);
    return result;
}
function reference({rows,measure}) {
    return [trial.columnWidths(policy,measure),original.alignRun(policy,rows,policy.terminalAxes,measure)];
}
function combined(file) {
    if (file.some(g=>!g.rows.every((r,i)=>r===g.measure[i]))) return file.map(reference);
    const data = {policy, groups:file.map(g => group(g.rows,g.measure))};
    const input = direct(data);
    const meta = new Uint32Array(input.buffer,input.byteOffset,8+file.length*4);
    let prefix = 0;
    for (let i=0;i<file.length;i++) prefix += meta[11+i*4];
    meta[5] += prefix*4;
    const buffer = Buffer.alloc(meta[5]);
    const used = withWidths(input,buffer);
    const values = new Uint32Array(buffer.buffer,buffer.byteOffset,prefix);
    const lines = buffer.toString("utf8",prefix*4,used).split("\n");
    assert.equal(lines.pop(),"");
    let offset = 0, row = 0;
    const answer = file.map((g,i) => {
        const end = offset + meta[11+i*4];
        const first = (meta[2]+meta[8+i*4]*5+1)*4;
        // A split comma needs unstripped widths for the public report.
        const widths = input.readUInt32LE(first) >>> 31 ? trial.columnWidths(policy,g.measure)
            : Array.from(values.subarray(offset,end));
        offset = end;
        const from = row;
        row += g.rows.length;
        return [widths,lines.slice(from,row)];
    });
    assert.equal(row,lines.length);
    return answer;
}
const strategies = {
    current:(p,r,t,m) => original.alignRun(p,r,t,m),
    reuse:trial.alignRun,
    rustGroup:(p,r,t,m) => render({policy:p,groups:[group(r,m)]},true)[0],
};
const {policy,groups} = JSON.parse(readFileSync(join(dir,"stress.json")));
function merged({rows,measure}) {
    return fused(policy,rows,measure,()=>{
        const widths = trial.columnWidths(policy,measure);
        return [widths,trial.alignRun(policy,rows,policy.terminalAxes,measure,widths)];
    });
}
const files = resolve("../../../test/fixtures/python");
const cases = readdirSync(files).filter(f => f.endsWith(".py")).map(f => [f,readFileSync(join(files,f),"utf8")]);
cases.push(["crlf",cases.find(([f]) => f==="tables.py")[1].replace(/\r?\n/g,"\r\n")],
    ["empty",""],["wide","a = 1\n\uac00 = 2\nc = 3\n"]);
const result = {node:process.version, checks:[], samples:{}};
const batches = [];
for (const [name,text] of cases) {
    for (const apply of [false,true]) {
        const options = {minRows:3,apply};
        const ref = original.alignSource(text,PYTHON_ALIGNER,options);
        let calls = 0;
        const captured = [];
        for (const mode of ["reuse","rustGroup"]) {
            trial.observe((rows,measure) => {
                if (mode==="rustGroup") {
                    calls++;
                    const g = group(rows,measure);
                    assert.deepEqual(g.measure.slice(0,g.rows.length),g.rows);
                    captured.push({rows,measure});
                }
            });
            trial.use(strategies[mode]);
            assert.deepEqual(trial.alignSource(text,PYTHON_ALIGNER,options),ref,name+" "+mode);
        }
        // Replay the complete file plans through the original downstream checks.
        if (calls) {
            for (const plans of [combined(captured),captured.map(merged)]) {
                let index = 0;
                trial.observe(()=>{});
                trial.use((_p,_r,_t,_m,widths)=>{
                    const [reported,lines] = plans[index++];
                    assert.deepEqual(reported,widths);
                    return lines;
                });
                assert.deepEqual(trial.alignSource(text,PYTHON_ALIGNER,options),ref,name+" replay");
                assert.equal(index,calls);
            }
        }
        result.checks.push({name,apply,calls});
        if (apply && name.endsWith(".py") && calls) batches.push(captured);
    }
}
assert.ok(batches.length);
const wrap = profile => ({profile});
const stress = groups.map(g => {
    const rows = g.rows.map(wrap);
    if (g.measure) assert.deepEqual(g.measure.slice(0,rows.length),g.rows);
    return {rows,measure:g.measure ? [...rows,...g.measure.slice(rows.length).map(wrap)] : rows};
});
function compare(name,files,reps) {
    const tasks = {};
    for (const [key,strategy] of Object.entries(strategies)) {
        tasks[key] = () => files.map(file => file.map(({rows,measure}) => {
            const widths = trial.columnWidths(policy,measure);
            return [widths,strategy(policy,rows,policy.terminalAxes,measure,widths)];
        }));
    }
    for (const rust of [false,true]) {
        tasks[rust?"rustBatch":"tsBatch"] = () => files.map(file => {
            const widths = file.map(g => trial.columnWidths(policy,g.measure));
            const data = {policy,groups:file.map(g => group(g.rows,g.measure))};
            const codes = render(data,rust);
            return codes.map((lines,i) => [widths[i],lines]);
        });
    }
    tasks.rustWidths = () => files.map(combined);
    tasks.tsFused = () => files.map(file=>file.map(merged));
    for (const file of files) {
        for (const g of file) assert.ok(g.rows.every((r,i)=>r===g.measure[i]));
    }
    const expected = tasks.current();
    for (const file of files) {
        const data = {policy,groups:file.map(g => group(g.rows,g.measure))};
        assert.deepEqual(pack(data,1),direct(data,1));
    }
    const order = Object.keys(tasks);
    const samples = Object.fromEntries(order.map(k=>[k,[]]));
    for (const key of order) assert.deepEqual(tasks[key](),expected,key);
    for (let round=0;round<21;round++) {
        for (const key of order) {
            let value;
            const start = performance.now();
            let total = 0;
            for (let i=0;i<reps;i++) {
                value = tasks[key]();
                for (const file of value) for (const [,lines] of file) {
                    for (const line of lines) total += Buffer.byteLength(line,"utf8");
                }
            }
            const ms = (performance.now()-start)/reps;
            assert.ok(total>0);
            assert.deepEqual(value,expected,key);
            if (round>=7) samples[key].push(ms);
        }
        order.push(order.shift());
    }
    result.samples[name] = {files:files.length,groups:files.flat().length,
        rows:files.flat().reduce((n,g)=>n+g.rows.length,0),reps,samples};
}
const base = stress[0];
const reordered = {rows:base.rows.slice(1),measure:base.rows};
assert.deepEqual(combined([reordered]),[reference(reordered)]);
let fallback = false;
assert.deepEqual(fused(policy,reordered.rows,reordered.measure,()=>{
    fallback = true;
    return reference(reordered);
}),reference(reordered));
assert.ok(fallback);
result.nonPrefix = "reference matched";
compare("fixtures",batches,100);
compare("stress",[stress],2);
// Remove most cache hits without changing the axes, shapes or measurement membership.
let id = 0;
for (const g of stress) {
    for (const r of g.measure) {
        for (const slot of r.profile.slots) if (["name","value"].includes(slot.axis)) slot.text += "_"+id++;
    }
}
compare("unique",[stress],2);
console.log(JSON.stringify(result,null,2));
