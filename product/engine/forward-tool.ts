import      { spawnSync     } from "node:child_process" ;
import      { fileURLToPath } from "node:url"           ;

/** Keep the original development CLI callable when its module checks import.meta.main. */
export function forwardTool(moduleUrl: string): void {
	const child = spawnSync(process.execPath, [fileURLToPath(moduleUrl), ...process.argv.slice(2)], { stdio: "inherit" });
	if (child.error) throw child.error;
	if (child.signal) process.kill(process.pid, child.signal);
	process.exitCode = child.status ?? 1;
}
