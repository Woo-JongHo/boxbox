/** Compare the existing object interface with packing, computation and string reconstruction. */
import {readFileSync} from "node:fs";
import {join} from "node:path";
import assert from "node:assert/strict";
import {baseline, pack, direct} from "./pack.mjs";

const [dir,name,count] = process.argv.slice(2);
const {createKernel} = await import(join(dir,"align.mjs"));
const {alignRun} = await import(join(dir,"engine.mjs"));
const data = JSON.parse(readFileSync(join(dir,name+".json")));
const original = baseline(data,alignRun);
const expected = original();
const bytes = readFileSync(join(dir,name+".out"));
const simple = () => pack(data,bytes.length);
const encode = () => direct(data);
const input = direct(data,bytes.length);
assert.deepEqual(input,simple());
assert.deepEqual(input, readFileSync(join(dir,name+".bin")));
const kernel = createKernel(input);
kernel.run();
const view = output => Buffer.from(output.buffer, output.byteOffset, output.byteLength);
assert.deepEqual(view(kernel.output),bytes);
function decode(output) {
    const lines = view(output).toString("utf8").split("\n");
    let start = 0;
    return data.groups.map(g => {
        const end = start + g.rows.length;
        const rows = lines.slice(start,end);
        start = end;
        return rows;
    });
}
function combined() {
    const k = createKernel(encode(),false);
    return decode(k.output.subarray(0,k.run()));
}
assert.deepEqual(combined(),expected);
const tasks = {original, simple, encode, kernel: kernel.run, decode: () => decode(kernel.output), combined};
const results = Object.fromEntries(Object.keys(tasks).map(key => [key,[]]));
const order = Object.keys(tasks);
for (let r = 0; r < 12; r++) {
    for (const key of order) {
        const run = tasks[key];
        const reps = Number(count) * (key === "kernel" ? 16 : key === "decode" ? 4 : 1);
        let sum = 0;
        const start = performance.now();
        for (let i = 0; i < reps; i++) {
            const value = run();
            sum += typeof value === "number" ? value + kernel.output[i % bytes.length] : value.length;
        }
        const elapsed = performance.now() - start;
        assert.ok(sum > 0);
        if (r >= 6) results[key].push(elapsed / reps);
    }
    order.push(order.shift());
}
assert.deepEqual(combined(),expected);
assert.deepEqual(view(kernel.output),bytes);
console.log(JSON.stringify({capacity:encode().readUInt32LE(20),results}));
