/** Single traversal over each column for both reporting and rendering on the supported profiles. */
import {displayWidth, displayWidthAt} from "../../../product/engine/core/measurement/display-width.ts";

export function fused(policy,rows,measure,fallback) {
    if (!rows.every((r,i)=>r===measure[i])) return fallback();
    const last = rows[0].profile.slots.at(-1)?.axis;
    if (policy.terminalAxes.includes(last) &&
        rows.some(r => r.profile.slots.length !== rows[0].profile.slots.length) &&
        rows.every(r => r.profile.slots.at(-1)?.axis === last)) return fallback();
    const lines = rows.map(r=>r.profile.indent);
    const positions = measure.map(r=>displayWidth(r.profile.indent));
    const widths = [], sizes = [], gaps = [];
    const count = measure.reduce((n,r)=>Math.max(n,r.profile.slots.length),0);
    for (let j=0;j<count;j++) {
        let target = 0;
        for (let i=0;i<measure.length;i++) {
            const slots = measure[i].profile.slots;
            if (j>=slots.length) continue;
            const slot = slots[j];
            const gap = j ? policy.canonicalGaps[slot.axis] ?? " " : "";
            gaps[i] = gap;
            positions[i] += displayWidthAt(gap,positions[i]);
            sizes[i] = displayWidthAt(slot.text,positions[i]);
            if (j+1===count || j+1<slots.length) target = Math.max(target,sizes[i]);
        }
        widths.push(target);
        for (let i=0;i<measure.length;i++) {
            const slots = measure[i].profile.slots;
            if (j>=slots.length) continue;
            const slot = slots[j];
            const pad = j+1<slots.length && policy.columnAxes.includes(slot.axis) ? target-sizes[i] : 0;
            positions[i] += sizes[i]+pad;
            if (i<rows.length) lines[i] += gaps[i]+slot.text+" ".repeat(pad);
        }
    }
    return [widths,lines];
}
