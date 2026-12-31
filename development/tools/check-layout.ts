import      { PUBLIC_LANGUAGES } from "../../product/engine/contracts/language.ts" ;
import      { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs"                         ;
import      { dirname, extname, isAbsolute, relative, resolve,               } from "node:path"                       ;
import      { SyntaxKind       } from "typescript/unstable/ast"                    ;
import      { createScanner    } from "typescript/unstable/ast/scanner"            ;

const ROOT               = resolve(import.meta.dir, "../..");
const RUNTIME_ROLES      = new Set(["contracts", "core", "verification", "languages", "tools", "workflow", "pipeline", "inspection", "results", "changes", "rules", "operations"]);
const CODE_CATEGORIES    = new Set(["imports", "declarations", "functions", "calls", "control-flow", "expressions", "members", "collections"]);
const LANGUAGE_STAGES    = new Set(["02_parse", "03_detect", "04_plan", "06_verify"]);
const ADAPTER_CATEGORIES = new Map(PUBLIC_LANGUAGES.map(language => [language, new Set(language === "typescript" || language === "python" || language === "java" ? LANGUAGE_STAGES : [])]));
const PIPELINE_MODULES   = ["01_load.ts", "02_parse.ts", "03_detect.ts", "04_plan.ts", "05_approve.ts", "06_verify.ts", "07_apply.ts", "08_report.ts", "languages.ts", "run.ts", "options.ts"];
const NUMBERED_FOLDERS: ReadonlyMap<string, readonly [number, number]> = new Map([
	["typescript", [0, 10]],
	["python", [0, 2]],
]);
const RULE_DATA_IMPORTS = new Map([
	["engine/languages/typescript/04_plan/layout-policy.ts", "rules/base/typescript-layout.json"],
	["engine/rules/registry/authoring-guide.ts"                          , "rules/base/css-layout.json"         ],
]);

export function containedRelative(value: string, absolute = isAbsolute(value)): boolean {
	if (absolute) return false;
	let depth = 0;
	for (const part of value.replaceAll("\\", "/").split("/")) {
		if (!part || part === ".") continue;
		if (part === "..") {
			if (depth === 0) return false;
			depth -= 1;
		} else depth += 1;
	}
	return true;
}

/** Product imports stay inside product/ or use external packages. Development consumes product/. */
export function layoutViolations(root = ROOT): readonly string[] {
	const product            = resolve(root, "product");
	const failures: string[] = [];
	const edges              = new Map<string, Set<string>>();
	const scanner            = new Bun.Transpiler({ loader: "ts" });
	function aliasDestination(specifier: string): string | undefined {
		const destination = resolve (product, specifier.slice(2)) ;
		const lexical     = relative(product, destination       ) ;
		if (!containedRelative(lexical)) return;
		try {
			let cursor = destination;
			while (cursor !== product) {
				if (lstatSync(cursor).isSymbolicLink()) return;
				const parent = dirname(cursor);
				if (parent === cursor) return;
				cursor = parent;
			}
			if (!lstatSync(destination).isFile()) return;
			const physical = relative(realpathSync(product), realpathSync(destination));
			if (!containedRelative(physical)) return;
			return destination;
		} catch {
			return;
		}
	}
	for (const entry of readdirSync(product, { recursive: true, withFileTypes: true })) {
		if (entry.isSymbolicLink()) failures.push(`${relative(root, resolve(entry.parentPath, entry.name))}: symbolic product source`);
		if (!entry.isFile()) continue;
		const path     = resolve(entry.parentPath, entry.name)         ;
		const label    = relative(root, path).replaceAll("\\", "/")    ;
		const importer = relative(product, path).replaceAll("\\", "/") ;
		const [area = "", role] = importer.split("/");
		if (area === "rules") {
			if (![".md", ".json", ".jsonl"].includes(extname(entry.name))) failures.push(`${label}: rule data directory contains a non-data file`);
			continue;
		}
		if (RUNTIME_ROLES.has(area)) failures.push(`${label}: runtime role belongs under product/engine/`);
		if (role === "languages" && extname(entry.name) === ".py") {
			const source = readFileSync(path, "utf8");
			if (/\.write_(?:text|bytes)\s*\(|\bopen\s*\([^\n]*["'][wax][+bt]*["']/u.test(source)) failures.push(`${label}: language implementation writes to the filesystem`);
		}
		if (![".ts", ".mjs"].includes(extname(entry.name))) continue;
		const text    = readFileSync(path, "utf8").replace(/^#![^\n]*\n/u, "")            ;
		const imports = new Set(scanner.scanImports(text).map(imported => imported.path)) ;
		// Bun removes type-only imports; retain their module specifiers with the TS scanner.
		const tokens       = createScanner(true, undefined, text) ;
		let previous       = SyntaxKind.Unknown                   ;
		let beforePrevious = SyntaxKind.Unknown                   ;
		for (let kind = tokens.scan(); kind !== SyntaxKind.EndOfFile; kind = tokens.scan()) {
			if (tokens.getTokenEnd() === tokens.getTokenStart()) kind = tokens.reScanInvalidIdentifier();
			if (kind === SyntaxKind.StringLiteral && (previous === SyntaxKind.FromKeyword || (previous === SyntaxKind.OpenParenToken && beforePrevious === SyntaxKind.ImportKeyword))) imports.add(tokens.getTokenValue());
			beforePrevious = previous;
			previous = kind;
		}
		if (role === "languages" || role === "verification" || role === "core") {
			// Reject write-capable fs imports (including aliases), namespace calls and Bun writes.
			const violation = role === "languages" ? "language implementation" : role;
			const writeAPI  = /\b(?:writeFile(?:Sync)?|appendFile(?:Sync)?|createWriteStream|rename(?:Sync)?|copyFile(?:Sync)?|mkdir(?:Sync)?|rm(?:Sync)?|unlink(?:Sync)?|truncate(?:Sync)?|chmod(?:Sync)?|open(?:Sync)?)\b/u;
			for (const binding of text.matchAll(/import\s+([^;]*?)\s+from\s*["'](?:node:)?fs(?:\/promises)?["']/gu)) {
				if (writeAPI.test(binding[1]!)) failures.push(`${label}: ${violation} writes to the filesystem`);
			}
			if (/\bBun\s*\.\s*write\s*\(/u.test(text) || /\.\s*(?:writeFile|appendFile|createWriteStream|rename|copyFile|mkdir|rm|unlink|truncate)(?:Sync)?\s*\(/u.test(text)) failures.push(`${label}: ${violation} writes to the filesystem`);
		}
		function check(specifier: string): void {
			const alias = specifier.startsWith("@/");
			if (!alias && !specifier.startsWith(".") && !isAbsolute(specifier)) {
				if (role === "core" || role === "contracts") failures.push(`${label}: external dependency in ${role}: ${specifier}`);
				return;
			}

			const destination = alias ? aliasDestination(specifier) : resolve(dirname(path), specifier);
			if (!destination) {
				failures.push(`${label}: invalid product alias ${specifier}`);
				return;
			}
			const target = relative(product, destination).replaceAll("\\", "/");
			if (!containedRelative(target)) {
				failures.push(`${label}: product dependency escapes product/: ${specifier}`);
				return;
			}
			if (area !== "engine") return;
			if (target.startsWith("engine/")                                                                                                                                       ) {
				const imports = edges.get(importer) ?? new Set<string>();
				imports.add(target);
				edges.set(importer, imports);
			}
			if (role === "contracts" && !target.startsWith("engine/contracts/")                                                                                                    ) {
				failures.push(`${label}: contract depends on runtime implementation: ${specifier}`);
				return;
			}
			if (role === "core" && !target.startsWith("engine/core/") && !target.startsWith("engine/contracts/")                                                                   ) {
				failures.push(`${label}: core depends on another runtime role: ${specifier}`);
				return;
			}
			if (role === "verification" && !/^engine\/(?:contracts|verification|results)\//u.test(target)                                                                          ) {
				failures.push(`${label}: verification depends on an execution path: ${specifier}`);
				return;
			}
			if (role === "languages" && target.startsWith("engine/languages/") && !target.startsWith("engine/languages/shared/") && importer.split("/")[2] !== target.split("/")[2]) {
				failures.push(`${label}: language depends on a sibling language: ${specifier}`);
				return;
			}
			const inspection = role === "inspection" || role === "languages";
			if (inspection && ((target.startsWith("engine/changes/") && !target.startsWith("engine/changes/preservation/")) || target.startsWith("engine/pipeline/") || target.includes("/tools/"))) {
				failures.push(`${label}: inspection depends on a writer or tool: ${specifier}`);
				return;
			}
			if (target.startsWith("host/") || target.startsWith("packages/cli/") || target === "engine/workflow/connection.ts"                                                                     ) {
				failures.push(`${label}: runtime module depends on an entry adapter: ${specifier}`);
				return;
			}
			if (!alias && RULE_DATA_IMPORTS.get(importer) !== target                                                                                                                               ) {
				failures.push(`${label}: runtime module must use @/ alias: ${specifier}`);
			}
		}
		for (const imported of imports) check(imported);
	}
	// Include type-only imports. A shared contract must never depend back on its consumers.
	const visited         = new Set<string>() ;
	const stack: string[] = []                ;
	function visit(file: string): void {
		const start = stack.indexOf(file);
		if (start >= 0) {
			failures.push("engine dependency cycle: " + [...stack.slice(start), file].join(" -> "));
			return;
		}
		if (visited.has(file)) return;
		visited.add(file);
		stack.push(file);
		for (const target of edges.get(file) ?? []) visit(target);
		stack.pop();
	}
	for (const file of edges.keys()) visit(file);
	return failures;
}

/** Development commands live under engine/tools, outside language implementations. */
export function legacyToolViolations(root: string): readonly string[] {
	const engine = resolve(root, "product/engine");
	if (!existsSync(engine)) return [];

	const failures: string[] = [];
	const rootTools          = new Set(["01_report.ts", "02_hook.ts", "03_measure-layout.ts", "04_internal-runner.ts"]);
	for (const entry of readdirSync(engine, { recursive: true, withFileTypes: true })) {
		if (!entry.isFile()) continue;
		const folder = relative(engine, entry.parentPath).replaceAll("\\", "/");
		if (RUNTIME_ROLES.has(folder.split("/")[0]!)) continue;
		if (!folder && rootTools.has(entry.name)) continue;
		failures.push(`product/engine/${folder ? folder + "/" : ""}${entry.name}: unexpected legacy tool`);
	}
	return failures;
}

/** Adapter modules have descriptive names. Only tool entry points retain command IDs. */
export function languageNamingViolations(root = ROOT): readonly string[] {
	const languages          = resolve(root, "product/engine/languages");
	const tools              = resolve(root, "product/engine/tools");
	const failures: string[] = [];
	const ids                = new Map<string, Set<number>>();
	for (const entry of existsSync(languages) ? readdirSync(languages, { recursive: true, withFileTypes: true }) : []) {
		const path   = resolve(entry.parentPath, entry.name);
		const label  = relative(root, path).replaceAll("\\", "/");
		const folder = relative(languages, entry.parentPath).replaceAll("\\", "/");
		const [adapter, stage, category, nested] = folder.split("/");
		if (entry.isDirectory()) {
			if (!folder && entry.name === "shared") continue;
			if (!folder && PUBLIC_LANGUAGES.includes(entry.name as typeof PUBLIC_LANGUAGES[number])) {
				if (!existsSync(resolve(path, "adapter.ts"))) failures.push(`${label}: missing adapter.ts`);
			} else if (!(adapter && !stage && ADAPTER_CATEGORIES.get(adapter as typeof PUBLIC_LANGUAGES[number])?.has(entry.name)) && !(adapter && stage === "03_detect" && !category && (adapter === "typescript" || adapter === "python") && CODE_CATEGORIES.has(entry.name))) failures.push(`${label}: unexpected language directory`);
			continue;
		}
		if (!entry.isFile()) continue;
		const named = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*\.ts$/u.test(entry.name);
		if (folder === "shared" && named && entry.name !== "adapter.ts") continue;
		if (ADAPTER_CATEGORIES.has(folder as typeof PUBLIC_LANGUAGES[number]) && (entry.name === "adapter.ts" || entry.name === "types.ts")) continue;
		if ((folder === "json" || folder === "yaml") && entry.name === "02_parse.ts") continue;
		if (folder === "css" && entry.name === "04_plan.ts") continue;
		if (folder === "python/02_parse" && entry.name === "analyze.py") continue;
		if (adapter && stage && ADAPTER_CATEGORIES.get(adapter as typeof PUBLIC_LANGUAGES[number])?.has(stage) && !nested && (!category || (stage === "03_detect" && CODE_CATEGORIES.has(category)))) {
			if (!named) failures.push(`${label}: expected a named .ts check module`);
		} else failures.push(`${label}: expected adapter.ts at the adapter root or a named language implementation`);
	}
	for (const entry of existsSync(tools) ? readdirSync(tools, { recursive: true, withFileTypes: true }) : []) {
		const path   = resolve(entry.parentPath, entry.name)                   ;
		const label  = relative(root, path).replaceAll("\\", "/")              ;
		const folder = relative(tools, entry.parentPath).replaceAll("\\", "/") ;
		if (entry.isDirectory()) {
			if (folder || !NUMBERED_FOLDERS.has(entry.name)) failures.push(`${label}: unexpected tool directory`);
			continue;
		}
		if (!folder && entry.name === "measurement.ts") continue;
		const match = /^(\d{2})_[a-z][a-z0-9]*(?:-[a-z0-9]+)*\.(?:ts|mjs)$/u.exec(entry.name);
		const range = NUMBERED_FOLDERS.get(folder);
		if (!match || range === undefined) {
			failures.push(`${label}: expected a numbered development tool`);
			continue;
		}
		const id = Number(match[1]);
		if (id < range[0] || id > range[1]) {
			failures.push(`${label}: language tool ID is outside the ${folder} range`);
			continue;
		}
		const group = ids.get(folder) ?? new Set<number>();
		if (group.has(id)) failures.push(`${label}: duplicate language tool ID ${match[1]}`);
		group.add(id);
		ids.set(folder, group);
	}
	for (const [folder, group] of ids) {
		const first = NUMBERED_FOLDERS.get(folder)![0];
		if (Math.max(...group) !== first + group.size - 1) failures.push(`${folder}: language tool IDs must be contiguous from ${String(first).padStart(2, "0")}`);
	}
	return failures;
}

/** Check the full checkout separately from dependency checks on partial fixtures. */
export function engineStructureViolations(root = ROOT): readonly string[] {
	const engine = resolve(root, "product/engine");
	const expected = [
		...PIPELINE_MODULES.map(file => "pipeline/" + file),
		"contracts/language.ts", "contracts/file-result.ts",
		"contracts/alignment.ts", "contracts/plan.ts",
		"languages/shared/document.ts", "languages/shared/plan.ts",
		"verification/freshness.ts", "verification/fixed-point.ts", "verification/preservation.ts", "verification/source.ts",
		"languages/python/02_parse/analyze.py",
		...Array.from(ADAPTER_CATEGORIES.keys(), language => "languages/" + language + "/adapter.ts"),
	];
	const failures = expected.filter(file => !existsSync(resolve(engine, file))).map(file => "missing engine module: " + file);
	const pipeline = resolve(engine, "pipeline");
	for (const entry of existsSync(pipeline) ? readdirSync(pipeline) : []) {
		if (!PIPELINE_MODULES.includes(entry)) failures.push("unexpected engine path: pipeline/" + entry);
	}
	for (const [role, folders] of Object.entries({
		core       : ["grouping", "measurement", "planning", "rendering"] ,
		inspection : ["context", "grouping", "measurement", "planning"]   ,
		changes    : ["preservation", "writing"]                          ,
		rules      : ["registry", "approval", "conventions"]              ,
	})) {
		const directory = resolve(engine, role);
		const entries   = existsSync(directory) ? readdirSync(directory, { withFileTypes: true }) : [];
		for (const entry of entries) {
			if (role === "changes" && entry.name === "process-lock.ts" && entry.isFile()) continue;
			if (role === "rules" && entry.name === "data-paths.ts" && entry.isFile()) continue;
			if (!entry.isDirectory() || !folders.includes(entry.name)) failures.push("unexpected engine path: " + role + "/" + entry.name);
		}
		for (const folder of folders) {
			const path = resolve(directory, folder);
			if (!entries.some(entry => entry.name === folder && entry.isDirectory()) || !readdirSync(path).some(name => name.endsWith(".ts"))) {
				failures.push("missing engine role: " + role + "/" + folder);
			}
		}
	}
	return failures;
}

if (import.meta.main) {
	const failures = [...engineStructureViolations(), ...layoutViolations(), ...languageNamingViolations(), ...legacyToolViolations(ROOT)];
	for (const failure of failures) console.error(failure);
	console.log(`product dependencies: ${failures.length === 0 ? "PASS" : "FAIL"}`);
	process.exitCode = failures.length ? 1 : 0;
}
