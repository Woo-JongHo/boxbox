import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";
import { sessionExtensions } from "@/engine/inspection/session-extensions.ts";

/** Resolve the physical parent of a not-yet-created file without walking any directory contents. */
function physicalPath(path: string): string {
	const suffix: string[] = []            ;
	let current            = resolve(path) ;
	while (!existsSync(current)) {
		const parent = dirname(current);
		if (parent === current) throw new Error("No existing parent for tool target");
		if (lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("Dangling tool target symlink");
		suffix.unshift(basename(current));
		current = parent;
	}
	return join(realpathSync(current), ...suffix);
}

function existingDirectory(path: string): string {
	let current = physicalPath(path);
	while (!existsSync(current) || !statSync(current).isDirectory()) current = dirname(current);
	return current;
}

/** Locate a project from a file, directory, or future path. A Git worktree's .git file is a valid marker. */
export function projectScope(path: string): string | undefined {
	for (let current = existingDirectory(path); ; current = dirname(current)) {
		const git    = lstatSync(join(current, ".git")   , { throwIfNoEntry: false}) ;
		const boxbox = lstatSync(join(current, ".boxbox"), { throwIfNoEntry: false}) ;
		// A stray empty .git in the home directory must not enroll every project and temporary file.
		if (current === homedir() && !boxbox?.isDirectory() && !git?.isFile() && !existsSync(join(current, ".git/HEAD"))) return undefined;
		if (git?.isFile() || git?.isDirectory() || boxbox?.isDirectory()                                                ) return current;
		if (dirname(current) === current                                                                                ) return undefined;
	}
}

interface ToolScopes {
	readonly roots       : readonly string[] ;
	readonly incomplete  : boolean           ;
	readonly files       : readonly string[] ;
	readonly wholeRoots? : readonly string[] ;
}

function toolObject(input: unknown): Record<string, unknown> {
	return typeof input === "object" && input !== null ? input as Record<string, unknown> : {};
}

function toolDirectory(cwd: string, input: Record<string, unknown>): string {
	const supplied = input.workdir ?? input.cwd;
	return typeof supplied === "string" && supplied.length ? resolve(cwd, supplied) : cwd;
}

function directPaths(tool: string | undefined, input: Record<string, unknown>): string[] | undefined {
	if (["Write", "Edit", "MultiEdit"].includes(tool ?? ""))
		return typeof input.file_path === "string" && input.file_path.length ? [input.file_path] : [];
	if (tool !== "apply_patch") return undefined;
	const patch = input.command ?? input.patch;
	if (typeof patch !== "string") return [];
	return [...patch.matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)\r?$/gmu)].map(match => match[1]!.replace(/\r$/u, ""));
}

// The Windows installer emits a call operator and single-quoted absolute paths.
function launcherCommand(command: unknown): unknown {
	if (process.platform !== "win32" || typeof command !== "string") return command;
	return command.replace(/^&\s+(?='[A-Za-z]:[\\/][^']+'\s+'[A-Za-z]:[\\/][^']+[/\\]scripts[/\\]boxbox\.mjs'(?: |$))/u, "");
}

/** Recognize simple literal shell words without expanding substitutions or redirects. */
function literalWords(command: unknown, readOnly = false): string[] | undefined {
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

function trustedLauncherArgs(words: readonly string[]): readonly string[] | undefined {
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
function claudeLauncherArgs(command: unknown): readonly string[] | undefined {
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

/** Skip simple read-only commands without executing or expanding shell syntax. */
function isReadOnlyCommand(command: unknown): boolean {
	const words = literalWords(command, true);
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
	if (name === "git") return readOnlyGit(args);
	if (name === "codex") return args.length === 1 && args[0] === "--version";
	return readOnlyBoxBox(trustedLauncherArgs(words));
}

/** Split unconditional separators, &&, and pipes outside simple quotes. */
function literalShellParts(command: unknown): { parts: string[]; separators: string[] } | undefined {
	command = launcherCommand(command);
	if (typeof command !== "string" || (process.platform !== "win32" && command.includes("\\"))) return undefined;
	let quote                   = "" ;
	let start                   = 0  ;
	const parts      : string[] = [] ;
	const separators : string[] = [] ;
	for (let index = 0; index < command.length; index++) {
		const character = command[index]!;
		if (quote                                                                    ) {
			if (character === quote) quote = "";
			continue;
		}
		if (character === "'" || character === '"'                                   ) { quote = character; continue; }
		if (character === ";" || character === "|" || command.startsWith("&&", index)) {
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

function isReadOnlyShell(command: unknown): boolean {
	const args = claudeLauncherArgs(command);
	if (args) return readOnlyBoxBox(args);
	return literalShellParts(command)?.parts.every(isReadOnlyCommand) ?? false;
}

/** Identify an explicit authoring guide target from the trusted launcher without walking project contents. */
export function authoringGuideScope(cwd: string, tool: string | undefined, toolInput: unknown): string | undefined {
	if (tool !== "Bash") return undefined;
	const input = toolObject       (toolInput    )                                        ;
	const shim  = claudeLauncherArgs(input.command)                                       ;
	const shell = shim ? { parts: [], separators: [] } : literalShellParts(input.command) ;
	if (!shell || shell.parts.length > 2 || shell.separators.some(separator => separator !== "&&")) return undefined;
	let directory = toolDirectory(cwd, input);
	try {
		if (shell.parts.length === 2) {
			const cd = literalWords(shell.parts[0]);
			if (cd?.length !== 2 || cd[0] !== "cd" || !cd[1] || cd[1].startsWith("-")) return undefined;
			directory = resolve(directory, cd[1]);
			if (!statSync(directory, { throwIfNoEntry: false })?.isDirectory()) return undefined;
		}
		const words = literalWords(shell.parts.at(-1))              ;
		const args  = shim ?? (words && trustedLauncherArgs(words)) ;
		if (args?.[0] !== "guide") return undefined;
		let file: string | undefined;
		const seen = new Set<string>();
		for (let index = 1; index < args.length; index++) {
			const flag = args[index]!;
			if (seen.has(flag)) return undefined;
			seen.add(flag);
			if (flag === "--file" || flag === "--language") {
				const value = args[++index];
				if (!value || value.startsWith("--")) return undefined;
				if (flag === "--file") file = value;
				else if (!["typescript", "python", "json", "yaml", "css"].includes(value)) return undefined;
			} else if (!["--authoring", "--brief", "--json"].includes(flag)) return undefined;
		}
		if (!file || !seen.has("--authoring")) return undefined;
		const target = physicalPath(resolve(directory, file));
		return projectScope(target) ?? existingDirectory(dirname(target));
	} catch { return undefined; }
}

/** Shell scopes are hints only; infer writes from command operands, never arbitrary referenced paths. */
function shellScopes(cwd: string, command: unknown): ToolScopes {
	const roots      = new Set<string>()                                                                                                                                  ;
	const files      = new Set<string>()                                                                                                                                  ;
	const wholeRoots = new Set<string>()                                                                                                                                  ;
	let directory    = cwd                                                                                                                                                ;
	const literal    = (path: string) => path.length > 0 && !/[$`*?\[\]{}\n]/u.test(path) && (!path.includes("\\") || (process.platform === "win32" && isAbsolute(path))) ;
	const add = (path: string, write = false) => {
		if (!literal(path)) return;
		try {
			const absolute = resolve     (directory, path) ;
			const root     = projectScope(absolute       ) ;
			if (root) {
				roots.add(root);
				wholeRoots.add(root);
			} else if (write && sessionExtensions.has(extname(absolute).toLowerCase()) && !statSync(absolute, { throwIfNoEntry: false })?.isDirectory()) {
				const file = physicalPath(absolute);
				roots.add(existingDirectory(dirname(file)));
				files.add(file);
			}
		} catch { /* Unresolvable literal hints cannot establish complete coverage. */ }
	};
	add(cwd);
	if (typeof command !== "string") return { roots: [...roots], incomplete: true, files: [] };
	let words: string[] = []    ;
	let redirect        = false ;
	const flush = () => {
		const [name, ...args] = words;
		const operands = args.filter(arg => !arg.startsWith("-"));
		if (name === "cd" && operands.length === 1 && literal(operands[0]!)) {
			const candidate = resolve(directory, operands[0]!);
			try {
				if (statSync(candidate, { throwIfNoEntry: false })?.isDirectory()) {
					directory = candidate;
					add(directory);
				}
			} catch { /* Unresolvable directory hints remain incomplete. */ }
		} else if (name === "cp" || name === "install") {
			const destination = operands.at(-1);
			if (destination) add(destination, true);
		} else if (["mv", "rm", "touch", "mkdir", "rmdir", "tee", "truncate"].includes(name ?? "")) {
			for (const operand of operands) add(operand, name !== "mkdir" && name !== "rmdir");
		}
		words = [];
		redirect = false;
	};
	for (const match of command.matchAll(/"([^"\n]*)"|'([^'\n]*)'|([^\s;&|<>"']+)|(>>|[;&|<>])/gu)) {
		const token    = match[1] ?? match[2] ?? match[3] ?? match[4]! ;
		const operator = match[4]                                      ;
		if (operator === ">" || operator === ">>") { redirect = true ;                   continue; }
		if (operator                             ) { flush()         ;                   continue; }
		if (redirect                             ) { add(token, true); redirect = false; continue; }
		words.push(token);
	}
	flush();
	return { roots: [...roots], incomplete: true, files: [...files], ...(files.size ? { wholeRoots: [...wholeRoots] } : {}) };
}

/** Resolve known mutation targets without recursively discovering repositories beneath the launch directory. */
export function resolveToolScopes(cwd: string, tool: string | undefined, toolInput: unknown): ToolScopes {
	const input     = toolObject   (toolInput  ) ;
	const directory = toolDirectory(cwd, input ) ;
	const paths     = directPaths  (tool, input) ;
	if (tool === "Bash" && isReadOnlyShell(input.command)) return { roots: [], incomplete: false, files: [] };
	if (paths === undefined) return tool === "Bash" ? shellScopes(directory, input.command) : { roots: [], incomplete: true, files: [] };
	const roots    = new Set<string>()  ;
	const files    = new Set<string>()  ;
	let incomplete = paths.length === 0 ;
	for (const path of paths) {
		try {
			const absolute = resolve(directory, path);
			// A direct tool can replace or delete a symlink itself. Do not claim to know its full write scope.
			if (lstatSync(absolute, { throwIfNoEntry: false })?.isSymbolicLink()) incomplete = true;
			const file = physicalPath(absolute);
			roots.add(projectScope(file) ?? existingDirectory(dirname(file)));
			files.add(file);
		} catch { incomplete = true; }
	}
	return { roots: [...roots], incomplete, files: [...files] };
}
