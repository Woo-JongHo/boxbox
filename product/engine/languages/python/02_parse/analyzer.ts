import      { spawnSync              } from "node:child_process"                             ;
import      { PYTHON_ANALYSIS_SCRIPT } from "@/engine/languages/python/02_parse/script.ts"   ;
import      { decodeAnalysis         } from "@/engine/languages/python/02_parse/protocol.ts" ;
import type { PythonAnalysis         } from "@/engine/languages/python/02_parse/types.ts"    ;

export { PythonSourceSyntaxError } from "@/engine/languages/python/02_parse/types.ts";

/** Parse and tokenize one source; syntax and tool faults are distinct. */
export function analyzePython(source: string, timeoutMs = 60_000): PythonAnalysis {
	if (
	       source.startsWith("\uFEFF")
	    || /\r(?!\n)/u.test(source)
	    || /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(source)
	) throw new Error("Unsupported Python source encoding or line endings");
	if (
	       !Number.isInteger(timeoutMs)
	    ||  timeoutMs < 1
	    ||  timeoutMs > 60_000
	) throw new Error("Invalid Python analysis timeout");
	const child = spawnSync("python3", ["-I", "-c", PYTHON_ANALYSIS_SCRIPT], {
		input     : source    ,
		encoding  : "utf8"    ,
		timeout   : timeoutMs ,
		maxBuffer : 16 * 1024 * 1024
	});
	if (
	       child.error
	    || child.signal
	    || child.status !== 0
	    || child.stderr
	) throw new Error(`Python source analysis failed: ${child.error?.message ?? child.stderr ?? child.signal ?? child.status}`);
	return decodeAnalysis(source, child.stdout);
}
