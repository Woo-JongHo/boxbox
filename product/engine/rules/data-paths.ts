import { fileURLToPath } from "node:url";

/** Resolve the public rule data from either the engine source tree or the installed CLI bundle. */
export function ruleData(path: string): string {
	const directory = import.meta.url.endsWith(".ts") ? "../../rules/" : "../rules/";
	return fileURLToPath(new URL(`${directory}${path}`, import.meta.url));
}
