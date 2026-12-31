/** Optional Bun test preload. Compare both paths at the real call site before using candidate results. */
import {plugin} from "bun";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";

const planner = fileURLToPath(new URL("../../../product/engine/inspection/planning/table-engine.ts",import.meta.url));
const candidate = fileURLToPath(new URL("./fused.mjs",import.meta.url));
const calls = {compared:0,fallback:0};
globalThis.boxboxTrialCounts = calls;
plugin({
    name:"boxbox-planner-differential",
    setup(builder) {
        builder.onLoad({filter:/table-engine\.ts$/},({path})=>{
            if (path !== planner) return;
            const source = readFileSync(path,"utf8");
            const pair = /const \{ widths, alignedCodes \} = planRun\s*\(aligner, run, terminalAxes, measure\s*\);/g;
            if (source.match(pair)?.length!==1) throw Error("Review current planner call site");
            const replacement = `
                const expected = [columnWidths(aligner,measure),legacyRun(aligner,run,terminalAxes,measure)];
                const {widths,alignedCodes} = planRun(aligner,run,terminalAxes,measure);
                const trial = fused({...aligner,terminalAxes},run,measure,()=>{
                    globalThis.boxboxTrialCounts.fallback++;
                    return expected;
                });
                comparePlans([widths,alignedCodes],expected);
                comparePlans(trial,expected);
                globalThis.boxboxTrialCounts.compared++;
                console.error("Planner shadow",globalThis.boxboxTrialCounts.compared,globalThis.boxboxTrialCounts.fallback);`;
            const imports = `import {fused} from ${JSON.stringify(candidate)};
                import {alignRun as legacyRun} from "@/engine/core/planning/plan-run.ts";
                import {deepStrictEqual as comparePlans} from "node:assert/strict";\n`;
            return {loader:"ts",contents:imports+source.replace(pair,replacement)};
        });
    },
});
