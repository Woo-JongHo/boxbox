import { spawnSync } from "node:child_process";
import { MAX_OUTPUT_BYTES, requireToolchain, type ParseCheckOptions, type ParseComparison } from "@/engine/languages/python/02_parse/diagnostics.ts";

const PYTHON_STRUCTURE = `import ast,json,sys,warnings
warnings.simplefilter('ignore', SyntaxWarning)
warnings.simplefilter('ignore', DeprecationWarning)
before,after=json.loads(sys.stdin.buffer.read().decode('utf-8'))
def normalized(source):
 try: return ast.dump(ast.parse(source),include_attributes=False)
 except ValueError:
  if '\\x00' not in source: raise
  return None
try:
 left=normalized(before)
 right=normalized(after)
 if left is None or right is None: print('BOXBOX_AST_INVALID')
 else: print('BOXBOX_AST_EQUAL' if left==right else 'BOXBOX_AST_DIFFERENT')
except SyntaxError:
 print('BOXBOX_AST_INVALID')`;

/** Independent write safeguard. Diagnostic comparison remains separate because formatters validate unrelated source. */
export function comparePythonStructure(before: string, after: string, options: ParseCheckOptions = {}): ParseComparison {
	const { toolchain, timeoutMs } = requireToolchain("python", options);
	const run = spawnSync(toolchain.tool, ["-I", "-c", PYTHON_STRUCTURE], {
		input: JSON.stringify([before, after]), encoding: "utf8", timeout: timeoutMs, maxBuffer: MAX_OUTPUT_BYTES,
	});
	if (
	       run.error
	    || run.signal
	    || run.status !== 0
	    || run.stderr !== ""
	) {
		throw new Error(`Python structure parser failed: ${run.error?.message ?? run.stderr ?? run.signal ?? run.status}`);
	}
	if (/^BOXBOX_AST_EQUAL\r?\n$/u.test(run.stdout)    ) return { status: "ok", tool: toolchain.tool, delta: [] };
	if (/^BOXBOX_AST_DIFFERENT\r?\n$/u.test(run.stdout)) return { status: "changed", tool: toolchain.tool, delta: ["Python AST differs"] };
	if (/^BOXBOX_AST_INVALID\r?\n$/u.test(run.stdout)  ) return { status: "changed", tool: toolchain.tool, delta: ["Python source is invalid"] };
	throw new Error("Python structure parser returned an invalid response");
}
