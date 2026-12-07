#!/usr/bin/env bun
import { errorMessage, runTypeScriptAlign } from "@/engine/inspection/languages/typescript/core/12_align.ts";

export * from "@/engine/inspection/languages/typescript/core/12_align.ts";

if (import.meta.main) try {
	process.exit(await runTypeScriptAlign(process.argv.slice(2)));
} catch (error) {
	console.error(errorMessage(error));
	process.exit(1);
}
