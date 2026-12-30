import { claudeLauncherArgs, isReadOnlyShell, literalShellParts, literalWords, trustedLauncherArgs } from "@/engine/workflow/session/shell-reads.ts";
import { existsSync, lstatSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";
import { isPublicLanguage } from "@/engine/contracts/language-metadata.ts";
import { sessionExtensions } from "@/engine/inspection/context/session-extensions.ts";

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
				else if (!isPublicLanguage(value)) return undefined;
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
	for (const match of command.matchAll(/"([^"\n]*)"|'([^'\n]*)'|([^\s;&|<>"']+)|(>>|[;&|<>\n])/gu)) {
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
