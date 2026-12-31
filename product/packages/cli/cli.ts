import { runCli as dispatch } from "@/host/cli/commands.ts";

export const CLI_VERSION = "0.3.1";

export function runCli(args: readonly string[], root = process.cwd()): Promise<number> {
	return dispatch(args, root, CLI_VERSION);
}
