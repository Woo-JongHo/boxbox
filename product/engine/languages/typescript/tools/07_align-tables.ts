#!/usr/bin/env bun
import { errorMessage, runTypeScriptAlign } from "@/engine/changes/writing/typescript-aligner.ts";

export * from "@/engine/languages/typescript/core/12_align.ts";
export * from "@/engine/changes/writing/typescript-aligner.ts";

export { planTypeScriptAlignment } from "@/engine/languages/typescript/06_plan.ts";

if (import.meta.main) try {
	process.exit(await runTypeScriptAlign(process.argv.slice(2)));
} catch (error) {
	console.error(errorMessage(error));
	process.exit(1);
}
