#!/usr/bin/env bun
import { errorMessage, runTypeScriptAlign } from "@/engine/changes/writing/typescript-aligner.ts";

export * from "@/engine/languages/typescript/04_plan/align.ts";
export * from "@/engine/changes/writing/typescript-aligner.ts";

export { planTypeScriptAlignment } from "@/engine/languages/typescript/adapter.ts";

if (import.meta.main) try {
	process.exit(await runTypeScriptAlign(process.argv.slice(2)));
} catch (error) {
	console.error(errorMessage(error));
	process.exit(1);
}
