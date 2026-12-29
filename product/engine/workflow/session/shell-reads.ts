import { readFileSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";

// The Windows installer emits a call operator and single-quoted absolute paths.
function launcherCommand(command: unknown): unknown {
	if (process.platform !== "win32" || typeof command !== "string") return command;
	return command.replace(/^&\s+(?='[A-Za-z]:[\\/][^']+'\s+'[A-Za-z]:[\\/][^']+[/\\]scripts[/\\]boxbox\.mjs'(?: |$))/u, "");
}

/** Recognize simple literal shell words without expanding substitutions or redirects. */
export function literalWords(command: unknown, readOnly = false): string[] | undefined {
	if (typeof command !== "string" || /[$`\n\r]/u.test(command))                                                        return undefined;
	const words = command.trim().match(/"[^"\n]*"|'[^'\n]*'|[^\s"']+/gu) ?? [];
	if (words.join(" ") !== command.trim().replace(/\s+/gu, " "))                                                        return undefined;
	for (const word of words) {
		const quoted = /^["'].*["']$/u.test(word)                                 ;
		const unsafe = readOnly && quoted ? /[;&<>(){}]/u : /[;|&<>(){}*?\[\]!]/u ;
		if (word.includes("\\") && !(process.platform === "win32" && /^(?:'[A-Za-z]:[\\/][^']*'|[A-Za-z]:[\\/][\w.\\/-]+)$/u.test(word))) return undefined;
		if (unsafe.test(word)) return undefined;
	}
	const values = words.map(word => /^["'].*["']$/u.test(word) ? word.slice(1, -1) : word);
	if (values.some(word => word.includes("~") && (!readOnly || !word.startsWith("~/") || word.slice(2).includes("~")))) return undefined;
	return values;
}

export function trustedLauncherArgs(words: readonly string[]): readonly string[] | undefined {
	for (const root of [process.env.PLUGIN_ROOT, process.env.CLAUDE_PLUGIN_ROOT]) {
		if (!root || !isAbsolute(root)) continue;
		try {
			for (const launcher of [join(root, "scripts/boxbox"), join(root, "bin/boxbox")]) {
				if (words[0] === launcher && statSync(launcher, { throwIfNoEntry: false })?.isFile()) return words.slice(1);
			}
			const runtime    = JSON.parse  (readFileSync(join(root, "runtime.json"), "utf8")) ;
			const configured = literalWords(launcherCommand(runtime.skillCommand)           ) ;
			// The cache's runtime configuration may deliberately refer to a versioned installed launcher elsewhere.
			if (configured?.length !== 2 || configured[0] !== runtime.node || !configured.every(isAbsolute)) continue;
			if (basename(configured[1]!) !== "boxbox.mjs" || basename(dirname(configured[1]!)) !== "scripts") continue;
			if (configured.every((value, index) => words[index] === value && statSync(value, { throwIfNoEntry: false })?.isFile())) return words.slice(2);
		} catch { /* Missing or malformed trusted-host configuration cannot identify a known launcher. */ }
	}
	return undefined;
}

// Match the installed Claude Windows shim byte-for-byte. Never evaluate or parse arbitrary node -e code.
export function claudeLauncherArgs(command: unknown): readonly string[] | undefined {
	const root = process.env.CLAUDE_PLUGIN_ROOT;
	if (process.platform !== "win32" || !root || !isAbsolute(root)) return undefined;
	if (typeof command !== "string" || !command.startsWith('node -e "')) return undefined;
	try {
		const { skillCommand } = JSON.parse(readFileSync(join(root, "runtime.json"), "utf8"));
		if (typeof skillCommand !== "string" || !skillCommand.endsWith('" --') || !command.startsWith(skillCommand + " ")) return undefined;
		return literalWords(command.slice(skillCommand.length + 1));
	} catch { return undefined; }
}

function readOnlyBoxBox(args: readonly string[] | undefined): boolean {
	if (!args)               return false;
	const [command, ...rest] = args;
	// Running the installed diagnostic must not mark the next report as incomplete.
	if (command === "doctor") {
		return (rest.length === 1 && rest[0] === "--json")
			|| (rest.length === 2 && rest[0] === "--codex" && rest[1] === "--json");
	}
	if (command === "mode")  return rest.length === 1 && rest[0] === "--json";
	if (command === "guide") return rest.includes("--file") && rest.includes("--authoring");
	// The non-source check can invoke a user-configured external formatter. Keep that case conservative.
	if (command === "check") return rest.includes("--source");
	if (command === "hooks") return rest.length === 3 && rest[0] === "workflow" && /^[a-f0-9]{64}(?:\.[a-zA-Z0-9_-]+)?$/u.test(rest[1]!) && ["author", "align", "quiet"].includes(rest[2]!);
	return false;
}

function readOnlyGit(args: readonly string[]): boolean {
	const [command, ...rest] = args[0] === "--no-pager" ? args.slice(1) : args;
	if (command === "branch") {
		return rest.every(arg => ["-a", "-v", "-vv", "-avv", "--list", "--all", "--verbose", "--no-column"].includes(arg));
	}
	if (command === "worktree" ) return rest.length === 1 && rest[0] === "list";
	if (command === "rev-parse") return rest.length === 2 && rest[0] === "--short" && rest[1] === "HEAD";
	if (command === "status"   ) return rest.every(arg => ["--short", "--branch", "--porcelain", "-s", "-b", "-sb", "-bs"].includes(arg));
	if (command === "ls-files" ) return rest.every(arg => !arg.startsWith("-") || ["--cached", "--modified", "--deleted", "--others", "--exclude-standard", "-z", "--"].includes(arg));
	if (command === "log"      ) return rest.every(arg => !arg.startsWith("-") || ["--oneline", "--decorate", "--no-decorate", "--all", "-n", "--max-count", "--"].includes(arg) || /^-\d+$/u.test(arg) || /^--max-count=\d+$/u.test(arg));
	if (command === "diff"     ) return rest.includes("--no-ext-diff") && rest.includes("--no-textconv") && rest.every(arg => !arg.startsWith("-") || ["--no-ext-diff", "--no-textconv", "--stat", "--name-status", "--name-only", "--cached", "--staged", "--"].includes(arg));
	return false;
}

/** Only explicit query forms. Commands with output files, substitution or unknown flags stay on the snapshot path. */
function isTextQuery(name: string, args: readonly string[]): boolean {
	if (name === "find") {
		// Restrict both the starting point and the expression. Never accept actions or implicit predicates.
		const expression = args[0] === "." ? args.slice(1) : []                                                  ;
		const query      = expression[0] === "-type" && expression[1] === "f" ? expression.slice(2) : expression ;
		return query.length === 2 && query[0] === "-name" && !!query[1] && !query[1].startsWith("-");
	}
	if (name === "nl") return args.every(arg => !arg.startsWith("-") || ["-ba", "-bt", "-b", "--"].includes(arg));
	if (name === "wc") return args.every(arg => !arg.startsWith("-") || /^-[clmw]+$/u.test(arg) || arg === "--");
	if (name === "shasum") {
		const files = args[0] === "-a" && ["1", "224", "256", "384", "512"].includes(args[1] ?? "") ? args.slice(2) : args;
		return files.length > 0 && files.every(file => !file.startsWith("-"));
	}
	if (name === "sha256sum" || name === "md5sum") return args.length > 0 && args.every(arg => !arg.startsWith("-"));
	return false;
}

/** Skip simple read-only commands without executing or expanding shell syntax. */
function isReadOnlyCommand(command: unknown): boolean {
	// A literal stderr sink cannot name a project file. Never strip arbitrary redirects.
	const query = process.platform !== "win32" && typeof command === "string"
		? command.replace(/[ \t]+2>\/dev\/null[ \t]*$/u, "") : command;
	const words = literalWords(query, true);
	if (!words)                                            return false;
	const [name, ...args] = words;
	if (process.platform === "win32" && name === "Get-Content")
		return args.every(arg => !arg.startsWith("-") || ["-LiteralPath", "-Path", "-TotalCount", "-Tail", "-Raw", "-Encoding"].includes(arg));
	if (name === "pwd" || name === "ls" || name === "cat") return true;
	if (name === "cd")                                     return args.length === 1 && !args[0]!.startsWith("-");
	if (name === "head" || name === "tail")
		return args.every(arg => !arg.startsWith("-") || ["-n", "-c", "--lines", "--bytes", "--"].includes(arg) || /^-\d+$/u.test(arg) || /^--(?:lines|bytes)=\d+$/u.test(arg));
	if (name === "sed") return args.length >= 2 && args[0] === "-n" && /^\d+(?:,\d+)?p$/u.test(args[1]!) && args.slice(2).every(arg => !arg.startsWith("-"));
	if (name === "rg" && !process.env.RIPGREP_CONFIG_PATH)
		return args.every(arg => !arg.startsWith("-") || ["-n", "-l", "-i", "-F", "-g", "--glob", "--files", "--hidden", "--no-config"].includes(arg));
	if (name === "git"                                                 ) return readOnlyGit(args);
	if (process.platform !== "win32" && name && isTextQuery(name, args)) return true;
	if (name === "codex"                                               ) return args.length === 1 && args[0] === "--version";
	return readOnlyBoxBox(trustedLauncherArgs(words));
}

/** Split unconditional separators, &&, and pipes outside simple quotes. */
export function literalShellParts(command: unknown): { parts: string[]; separators: string[] } | undefined {
	command = launcherCommand(command);
	if (typeof command !== "string" || /[\r\0]/u.test(command) || (process.platform !== "win32" && command.includes("\\"))) return undefined;
	let quote                   = "" ;
	let start                   = 0  ;
	const parts      : string[] = [] ;
	const separators : string[] = [] ;
	for (let index = 0; index < command.length; index++) {
		const character = command[index]!;
		if (quote                                                                                          ) {
			if (character === quote) quote = "";
			continue;
		}
		if (character === "'" || character === '"'                                                         ) { quote = character; continue; }
		if (character === ";" || character === "|" || character === "\n" || command.startsWith("&&", index)) {
			parts.push(command.slice(start, index));
			separators.push(character === "&" ? "&&" : character);
			if (character === "&") index++;
			start = index + 1;
		}
	}
	if (quote) return undefined;
	parts.push(command.slice(start));
	return { parts, separators };
}

export function isReadOnlyShell(command: unknown): boolean {
	const args = claudeLauncherArgs(command);
	if (args) return readOnlyBoxBox(args);
	const shell = literalShellParts(command);
	if (!shell) return false;
	// A newline can separate complete literal reads, never a continuation, an empty pipeline or a write.
	return shell.parts.every(isReadOnlyCommand);
}
