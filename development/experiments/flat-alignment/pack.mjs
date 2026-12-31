/** Encode the replay subset described in FORMAT.md. The output capacity is supplied by the oracle. */
import {readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import assert from "node:assert/strict";
import {displayWidth, displayWidthAt} from "../../../product/engine/core/measurement/display-width.ts";

export function pack({policy, groups}, capacity) {
    const runs = [], rows = [], cells = [], pool = [];
    let bytes = 0, maxRows = 0, maxCells = 0;
    function append(text, words) {
        const value = Buffer.from(text);
        pool.push(value);
        words.push(bytes, value.length);
        bytes += value.length;
    }
    for (const group of groups) {
        const all = group.measure ?? group.rows;
        const last = group.rows[0].slots.at(-1)?.axis;
        const split = policy.terminalAxes.includes(last) &&
            group.rows.every(r => r.slots.at(-1)?.axis === last) &&
            group.rows.some(r => r.slots.length !== group.rows[0].slots.length);
        const size = Math.max(...all.map(r => r.slots.length));
        runs.push(rows.length / 5, group.rows.length, all.length, size - Number(split));
        maxRows = Math.max(maxRows, all.length);
        maxCells = Math.max(maxCells, size);
        for (const {indent, slots} of all) {
            if (split && slots.at(-1)?.axis !== last) throw Error("Unsupported measurement peer");
            rows.push(cells.length / 8, split ? 0x80000000 + slots.length - 1 : slots.length);
            append(indent, rows);
            rows.push(displayWidth(indent));
            for (const [index, {axis, text}] of slots.entries()) {
                append(text, cells);
                const gap = policy.canonicalGaps[axis] ?? " ";
                if (gap !== "" && gap !== " ") throw Error("Unsupported gap");
                cells.push(index ? gap.length : 0, Number(policy.columnAxes.includes(axis)));
                const w = displayWidth(text);
                if (text.includes("\t")) cells.push(w, ...[1,2,3].map(i => displayWidthAt(text,i)));
                else cells.push(w,w,w,w);
            }
        }
    }
    const row = 8 + runs.length, cell = row + rows.length;
    const header = [0x31415842, groups.length, row, cell, cell + cells.length, capacity, maxRows, maxCells];
    const words = Uint32Array.from(header.concat(runs, rows, cells));
    return Buffer.concat([Buffer.from(words.buffer), ...pool], words.byteLength + bytes);
}

export function baseline({policy,groups}, alignRun) {
    const wrap = profile => ({profile});
    const prepared = groups.map(g => {
        if (g.measure) assert.deepEqual(g.measure.slice(0,g.rows.length), g.rows);
        const rows = g.rows.map(wrap);
        return [rows, g.measure?.map(wrap) ?? rows];
    });
    return () => prepared.map(([rows, measure]) => alignRun(policy, rows, policy.terminalAxes, measure));
}

if (import.meta.main) {
    const dir = process.argv[2];
    const {alignRun} = await import(join(dir,"engine.mjs"));
    for (const name of ["fixtures","stress"]) {
        const data = JSON.parse(readFileSync(join(dir,name+".json")));
        const expected = baseline(data,alignRun)();
        if (name === "fixtures") assert.deepEqual(expected, JSON.parse(readFileSync(join(dir,"original.json"))));
        assert.ok(expected.flat().every(line => !line.includes("\n")));
        const output = Buffer.from(expected.flat().join("\n")+"\n");
        writeFileSync(join(dir,name+".out"),output);
        writeFileSync(join(dir,name+".bin"),pack(data,output.length));
    }
}

/** Two passes, one packed buffer. Cache widths within a batch only. Same trusted subset as pack. */
export function direct({groups,policy}, capacity) {
    let padding = 0;
    let nr = 0, nc = 0, bytes = 0, maxRows = 0, maxCells = 0;
    const cache = new Map();
    function size(text) {
        let info = cache.get(text);
        if (!info) {
            const w = displayWidth(text);
            info = {length:Buffer.byteLength(text), widths:text.includes("\t")
                ? [w,displayWidthAt(text,1),displayWidthAt(text,2),displayWidthAt(text,3)] : [w,w,w,w]};
            cache.set(text,info);
        }
        bytes += info.length;
    }
    for (const g of groups) {
        const all = g.measure ?? g.rows;
        nr += all.length;
        let longest = 0, widest = 0, indent = 0;
        maxRows = Math.max(maxRows,all.length);
        for (const r of all) {
            nc += r.slots.length;
            maxCells = Math.max(maxCells,r.slots.length);
            size(r.indent);
            longest = Math.max(longest,r.slots.length);
            indent = Math.max(indent,r.indent.length);
            for (const s of r.slots) {
                size(s.text);
                widest = Math.max(widest,s.text.length);
            }
        }
        // Four columns per UTF-16 unit bounds tabs and wide text. Include gaps and LF.
        padding += g.rows.length * (4*indent + longest*(4*widest+1) + 1);
    }
    const rows = 8 + groups.length*4, cells = rows + nr*5, pool = cells + nc*8;
    const buf = Buffer.alloc(pool*4 + bytes);
    const words = new Uint32Array(buf.buffer,buf.byteOffset,pool);
    words.set([0x31415842,groups.length,rows,cells,pool,capacity ?? bytes+padding,maxRows,maxCells]);
    let group = 8, row = rows, cell = cells, offset = 0;
    function emit(text,index) {
        const info = cache.get(text);
        words[index] = offset;
        words[index+1] = info.length;
        offset += buf.write(text,pool*4+offset,info.length,"utf8");
        return info.widths;
    }
    for (const g of groups) {
        const all = g.measure ?? g.rows;
        const last = g.rows[0].slots.at(-1)?.axis;
        const split = policy.terminalAxes.includes(last) && g.rows.every(r => r.slots.at(-1)?.axis === last)
            && g.rows.some(r => r.slots.length !== g.rows[0].slots.length);
        words[group++] = (row-rows)/5;
        words[group++] = g.rows.length;
        words[group++] = all.length;
        let longest = 0;
        for (const r of all) {
            longest = Math.max(longest,r.slots.length);
            words[row++] = (cell-cells)/8;
            words[row++] = split ? 0x80000000+r.slots.length-1 : r.slots.length;
            words[row+2] = emit(r.indent,row)[0];
            row += 3;
            for (let i=0;i<r.slots.length;i++) {
                const {axis,text} = r.slots[i];
                const widths = emit(text,cell);
                words[cell+2] = i ? (policy.canonicalGaps[axis] ?? " ").length : 0;
                words[cell+3] = Number(policy.columnAxes.includes(axis));
                words.set(widths,cell+4);
                cell += 8;
            }
        }
        words[group++] = longest-Number(split);
    }
    if (offset !== bytes) throw Error("Pool size mismatch");
    return buf;
}
