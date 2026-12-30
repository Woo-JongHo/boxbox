import { readFileSync } from "node:fs";

// Both Node artifacts inline the same script that source-mode Bun and Node read here.
declare const BOXBOX_EMBEDDED_PYTHON_ANALYZER: string;
export const PYTHON_ANALYSIS_SCRIPT = typeof BOXBOX_EMBEDDED_PYTHON_ANALYZER === "string"
	? BOXBOX_EMBEDDED_PYTHON_ANALYZER
	: readFileSync(new URL("./analyze.py", import.meta.url), "utf8");
