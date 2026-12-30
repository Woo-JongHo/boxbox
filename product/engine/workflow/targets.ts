import      { existsSync, lstatSync, realpathSync } from "node:fs"                            ;
import      {
              dirname                           ,
              extname                           ,
              isAbsolute                        ,
              join                              ,
              relative                          ,
              resolve                           ,
              sep
                                                  } from "node:path"                          ;
import      { projectPath                         } from "@/engine/workflow/project-files.ts" ;
import type { PublicLanguage                      } from "@/engine/contracts/language.ts"      ;
import      { CommandError                        } from "@/engine/workflow/file-request.ts"  ;

export function assertRoot(root: string): string {
	const absolute = resolve(root);
	if (!existsSync(absolute)) throw new CommandError("PROJECT_NOT_FOUND", `project root does not exist: ${absolute}`);
	const status = lstatSync(absolute);
	if (!status.isDirectory() || status.isSymbolicLink()) throw new CommandError("UNSAFE_PROJECT_PATH", `project root must be a real directory, not a symlink: ${absolute}`);
	return absolute;
}

interface FileTargetScope {
	readonly root: string;
	readonly file: string;
}

/**
 * A single-file command reads the project layer of the nearest `.boxbox/` directory between the file and the working
 * root, so a check run from a parent of several projects still honors each project's approvals. The search never leaves
 * the working root. Return the file relative to the selected project when the root changes.
 */
export function projectForFile(root: string, file: string): FileTargetScope {
	if (file === "" || file.startsWith("--")) return { root, file };

	const absolute = projectPath(root, file);
	for (let directory = dirname(absolute); ; directory = dirname(directory)) {
		const path = relative(root, directory);
		if (
		       path      === ""
		    || path      === ".."
		    || path.startsWith(`..${sep}`)
		    || isAbsolute(path)
		    || directory === dirname(directory)
		) return { root, file };
		const marker = lstatSync(join(directory, ".boxbox"), { throwIfNoEntry: false });
		if (marker?.isDirectory() && !lstatSync(directory).isSymbolicLink()) {
			const physical = relative(realpathSync(root), realpathSync(directory));
			if (physical === ".." || physical.startsWith(`..${sep}`) || isAbsolute(physical)) return { root, file };

			return { root: directory, file: relative(directory, absolute) };
		}
	}
}

export function insideRoot(root: string, file: string, allowMissing = false): string {
	const absolute = projectPath(root, file    ) ;
	const path     = relative   (root, absolute) ;
	if (
		   path === ""
		|| path === ".."
		|| path.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`)
		|| isAbsolute(path)
	) {
		throw new CommandError("PATH_ESCAPE", `file must stay inside the project root: ${file}`);
	}
	if (allowMissing && !lstatSync(absolute, { throwIfNoEntry: false })) {
		let parent = dirname(absolute);
		while (!lstatSync(parent, { throwIfNoEntry: false })) parent = dirname(parent);
		const parentStatus = lstatSync(parent);
		if (parentStatus.isSymbolicLink() || !parentStatus.isDirectory())
			throw new CommandError("UNSAFE_FILE_PATH", `new file parent must be a real directory: ${file}`);
		const physical = relative(realpathSync(root), realpathSync(parent));
		if (
			   physical === ".."
			|| physical.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`)
			|| isAbsolute(physical)
		)
			throw new CommandError("PATH_ESCAPE", `file resolves outside the project root: ${file}`);
		return absolute;
	}
	if (!existsSync(absolute)) throw new CommandError("FILE_NOT_FOUND", `file does not exist: ${file}`);
	const status = lstatSync(absolute);
	if (!status.isFile() || status.isSymbolicLink()) throw new CommandError("UNSAFE_FILE_PATH", `file must be a regular file, not a symlink: ${file}`);
	const realRoot = realpathSync(root              ) ;
	const realFile = realpathSync(absolute          ) ;
	const realPath = relative    (realRoot, realFile) ;
	if (
		   realPath === ".."
		|| realPath.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`)
		|| isAbsolute(realPath)
	) {
		throw new CommandError("PATH_ESCAPE", `file resolves outside the project root: ${file}`);
	}
	return absolute;
}

function inferredLanguage(file: string): PublicLanguage | undefined {
	const extension = extname(file).toLowerCase();
	if (
		   extension === ".ts"
		|| extension === ".tsx"
		|| extension === ".mts"
		|| extension === ".cts"
	)
		return "typescript";
	if (extension === ".py"                          ) return "python";
	if (extension === ".json"                        ) return "json";
	if (extension === ".yaml" || extension === ".yml") return "yaml";
	if (extension === ".css"                         ) return "css";
	return undefined;
}

export function resolveFileTarget(root: string, file: string, language?: PublicLanguage, allowMissing = false) {
	if (file === "" || file.startsWith("--")) throw new CommandError("MISSING_VALUE", "--file requires a value");
	if (sep === "/" && file.includes("\\")) throw new CommandError("UNSUPPORTED_FILE_PATH", `POSIX paths containing literal backslashes are unsupported: ${file}`);
	const absolute = insideRoot      (root, file, allowMissing) ;
	const inferred = inferredLanguage(absolute                ) ;
	if (!inferred) throw new CommandError("UNSUPPORTED_LANGUAGE", `cannot infer a supported language from: ${file}`);
	if (language && language !== inferred) throw new CommandError("LANGUAGE_MISMATCH", `--language ${language} does not match ${file}`);
	return { file: relative(root, absolute), language: language ?? inferred };
}
