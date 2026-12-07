import      { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs"                         ;
import      { dirname, extname, isAbsolute, relative, resolve,               } from "node:path"                       ;
import      { SyntaxKind                                                     } from "typescript/unstable/ast"         ;
import      { createScanner                                                  } from "typescript/unstable/ast/scanner" ;

const ROOT            = resolve(import.meta.dir, "../..")                                                                                   ;
const RUNTIME_ROLES   = new Set(["connection", "workflow", "inspection", "results", "changes", "rules", "operations"])                      ;
const CODE_CATEGORIES = new Set(["imports", "declarations", "functions", "calls", "control-flow", "expressions", "members", "collections"]) ;
const ADAPTER_CATEGORIES = new Map([
	["typescript", CODE_CATEGORIES],
	["python", CODE_CATEGORIES],
	["css", new Set(["declarations"])],
	["structured", new Set(["mappings"])],
]);
const NUMBERED_FOLDERS: ReadonlyMap<string, readonly [number, number]> = new Map([
	["typescript/tools", [0, 10]],
	["typescript/core", [11, 17]],
	["python/tools", [0, 2]],
	["python/core", [3, 9]],
]);
const RULE_DATA_IMPORTS = new Map([
	["engine/inspection/languages/typescript/core/14_layout-policy.ts", "rules/base/typescript-layout.json"],
	["engine/rules/authoring-guide.ts"                          , "rules/base/css-layout.json"         ],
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
	const product            = resolve(root, "product")             ;
	const failures: string[] = []                                   ;
	const scanner            = new Bun.Transpiler({ loader: "ts" }) ;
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
		function check(specifier: string): void {
			const alias = specifier.startsWith("@/");
			if (!alias && !specifier.startsWith(".") && !isAbsolute(specifier)) return;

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
			if (target.startsWith("packages/cli/") || (role !== "connection" && target.startsWith("engine/connection/"))) {
				failures.push(`${label}: runtime module depends on an entry adapter: ${specifier}`);
				return;
			}
			if (!alias && RULE_DATA_IMPORTS.get(importer) !== target) {
				failures.push(`${label}: runtime module must use @/ alias: ${specifier}`);
			}
		}
		for (const imported of imports) check(imported);
	}
	return failures;
}

/** The development skill still exposes these historical execution paths. */
export function legacyToolViolations(root: string): readonly string[] {
	const engine = resolve(root, "product/engine");
	if (!existsSync(engine)) return [];

	const failures: string[] = []                                                                                                          ;
	const rootTools          = new Set(["01_report.ts", "02_hook.ts", "03_measure-layout.ts", "04_internal-runner.ts", "forward-tool.ts"]) ;
	for (const entry of readdirSync(engine, { recursive: true, withFileTypes: true })) {
		if (!entry.isFile()) continue;
		const folder = relative(engine, entry.parentPath).replaceAll("\\", "/");
		if (RUNTIME_ROLES.has(folder.split("/")[0]!)) continue;
		if (!folder && rootTools.has(entry.name)) continue;
		const publicTool  = folder === "typescript" ? /^(0[0-9]|10)_/u : folder === "python" ? /^0[0-2]_/u : undefined ;
		if (publicTool?.test(entry.name) && existsSync(resolve(root, "product/engine/inspection/languages", folder, "tools", entry.name))) continue;
		failures.push(`product/engine/${folder ? folder + "/" : ""}${entry.name}: unexpected legacy tool`);
	}
	return failures;
}

/** Each adapter exposes inspect.ts and groups implementations one folder deep. */
export function languageNamingViolations(root = ROOT): readonly string[] {
	const languages = resolve(root, "product/engine/inspection/languages");
	if (!existsSync(languages)) return [];

	const failures: string[] = []                             ;
	const ids                = new Map<string, Set<number>>() ;
	for (const entry of readdirSync(languages, { recursive: true, withFileTypes: true })) {
		const path   = resolve(entry.parentPath, entry.name)                       ;
		const label  = relative(root, path).replaceAll("\\", "/")                  ;
		const folder = relative(languages, entry.parentPath).replaceAll("\\", "/") ;
		if (entry.isDirectory()) {
			if (!folder && ADAPTER_CATEGORIES.has(entry.name)) {
				if (!existsSync(resolve(path, "inspect.ts"))) failures.push(`${label}: missing inspect.ts`);
				continue;
			}
			if (ADAPTER_CATEGORIES.get(folder)?.has(entry.name)) continue;
			if (NUMBERED_FOLDERS.has(`${folder}/${entry.name}`)) continue;
			failures.push(`${label}: unexpected language directory`);
			continue;
		}
		if (!entry.isFile()) continue;
		if (ADAPTER_CATEGORIES.has(folder) && entry.name === "inspect.ts") continue;
		if (folder === "typescript/core" && entry.name === "check-order.ts") continue;

		const [adapter, category, nested] = folder.split("/");
		if (adapter !== undefined && category !== undefined && nested === undefined && ADAPTER_CATEGORIES.get(adapter)?.has(category)) {
			if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*\.ts$/u.test(entry.name)) failures.push(`${label}: expected a named .ts check module`);
			continue;
		}
		const match = /^(\d{2})_[a-z][a-z0-9]*(?:-[a-z0-9]+)*\.(?:ts|mjs)$/u.exec(entry.name) ;
		const range = NUMBERED_FOLDERS.get(folder)                                            ;
		if (!match || range === undefined) {
			failures.push(`${label}: expected inspect.ts at the adapter root, or a module in a category, tools, or core folder`);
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

if (import.meta.main) {
	const failures = [...layoutViolations(), ...languageNamingViolations(), ...legacyToolViolations(ROOT)];
	for (const failure of failures) console.error(failure);
	console.log(`product dependencies: ${failures.length === 0 ? "PASS" : "FAIL"}`);
	process.exitCode = failures.length ? 1 : 0;
}
