#!/usr/bin/env bun
import      {
              readFileSync          ,
              writeFileSync
                                      } from "node:fs"                                                                 ;
import      { relative                } from "node:path"                                                               ;

import      {
              commentIndex          ,
              renderSection         ,
              tableImport
                                      } from "@/engine/inspection/languages/typescript/imports/declarations.ts"        ;
import type { TableImport             } from "@/engine/inspection/languages/typescript/imports/declarations.ts"        ;
import      { updateFileAtomically    } from "@/engine/changes/write-file.ts"                                          ;
import      { compareTypeScriptLayout } from "@/engine/inspection/languages/typescript/core/17_layout-preservation.ts" ;
import      { repositoryFile          } from "@/engine/inspection/languages/typescript/core/15_load-source-file.ts"    ;

interface ImportRow {
	readonly text    : string;
	readonly start   : number;
	readonly end     : number;
	readonly block   : number;
	/** Blocks separated only by blank lines form one section; code between imports starts a new section. */
	readonly section : number;
}

function lexicalMask(source: string): string {
	const chars                                                             = source.split("") ;
	let state: "code" | "single" | "double" | "template" | "line" | "block" = "code"           ;
	let escaped                                                             = false            ;
	for (let index = 0; index < chars.length; index += 1) {
		const value = chars[index    ]! ;
		const next  = chars[index + 1]  ;
		if (state === "code"    ) {
			if (value === "/" && next === "/") { state = "line"    ; chars[index] = chars[index + 1] = " "; index += 1; continue; }
			if (value === "/" && next === "*") { state = "block"   ; chars[index] = chars[index + 1] = " "; index += 1; continue; }
			if (value === "`"                ) { state = "template"; chars[index] = " ";                                continue; }
			if (value === "'"                ) { state = "single"  ;                                                    continue; }
			if (value === '"'                ) { state = "double"  ;                                                    continue; }
			continue;
		}
		if (state === "line"    ) {
			if (value === "\n") state = "code";
			else chars[index] = " ";
			continue;
		}
		if (state === "block"   ) {
			if (value === "*" && next === "/") { chars[index] = chars[index + 1] = " "; index += 1; state = "code"; }
			else if (value !== "\n") chars[index] = " ";
			continue;
		}
		if (state === "template") {
			if (value === "`" && !escaped) { chars[index] = " "; state = "code"; }
			else if (value !== "\n") chars[index] = " ";
			escaped = value === "\\" && !escaped;
			if (value !== "\\") escaped = false;
			continue;
		}
		const quote = state === "single" ? "'" : '"';
		if (value === quote && !escaped) state = "code";
		else if (value !== "\n") chars[index] = " ";
		escaped = value === "\\" && !escaped;
		if (value !== "\\") escaped = false;
	}
	const mask = chars.join("");
	if (mask.length !== source.length) throw new Error("lexical mask length changed");
	return mask;
}

function importRows(source: string, file: string): readonly ImportRow[] {
	void file;
	const mask    = lexicalMask(source)                                                                                                                                ;
	const pattern = /^import[ \t]+(?!["'])(?:type[ \t]+)?[^"'=();]+?[ \t]+from[ \t]+["'][^"'\n]*["'](?:[ \t]+(?:with|assert)[ \t]*\{[^{}\n]*\})?[ \t]*;?[ \t]*\r?$/gmu ;
	const ranges  = [...mask.matchAll(pattern)].map(match => {
		const matchedEnd = match.index + match[0].length;
		return { start: match.index, end: mask[matchedEnd - 1] === "\r" ? matchedEnd - 1 : matchedEnd };
	});
	let block   = 0 ;
	let section = 0 ;
	return ranges.map((range, index) => {
		if (index > 0) {
			const previous = ranges[index - 1]!                      ;
			const gap      = source.slice(previous.end, range.start) ;
			const code     = /\S/u.test(gap.replace(/;/u, ""))       ;
			if (/\n[ \t]*\n/u.test(gap) || code) block += 1;
			if (code) section += 1;
		}
		return { text : source.slice(range.start, range.end),
		         start: range.start                         ,
		         end  : range.end                           , block, section };
	});
}

function hasComment(value: string): boolean {
	return commentIndex(value) >= 0;
}

function splitNamedImport(row: string, file: string): readonly string[] {
	if (/^import\s+type\b/u.test(row)) return [row];
	if (hasComment(row) && /\btype\s+[A-Za-z_$]/u.test(row)) throw new Error(`imports with comments are not fixed automatically: ${file}`);
	const match = /^import\s+([^"']*?)\s+from\s+(["'][^"']+["']);?$/su.exec(row);
	if (!match)                                                               return [row];
	const clause = match[1] ?? ""          ;
	const open   = clause.indexOf("{")     ;
	const close  = clause.lastIndexOf("}") ;
	if (open < 0 || close < open)                                             return [row];
	const before  = clause.slice(0, open).replace(/,\s*$/u, "").trim()                                  ;
	const entries = clause.slice(open + 1, close).split(",").map(value => value.trim()).filter(Boolean) ;
	if (entries.some(value => /^type\s+as\s+[A-Za-z_$][\w$]*$/u.test(value))) return [row];
	const types = entries.filter(value => /^type\s+/u.test(value));
	if (types.length === 0)                                                   return [row];
	if (hasComment(row)) throw new Error(`mixed imports with comments are not fixed automatically: ${file}`);
	const values           = entries.filter(value => !/^type\s+/u.test(value)) ;
	const module           = match[2]                                          ;
	const terminator       = /;\s*$/u.test(row) ? ";" : ""                     ;
	const result: string[] = []                                                ;
	if (before || values.length > 0) {
		const named       = values.length > 0 ? `{ ${values.join(", ")} }` : "" ;
		const valueClause = [before, named].filter(Boolean).join(", ")          ;
		result.push(`import ${valueClause} from ${module}${terminator}`);
	}
	result.push(`import type { ${types.map(value => value.replace(/^type\s+/u, "")).join(", ")} } from ${module}${terminator}`);
	return result;
}

type NormalizeMode = "full" | "layout-only";

function normalizeOnce(source: string, file: string, mode: NormalizeMode): string {
	const rows = importRows(source, file);
	if (rows.length === 0) return source;
	const newline     = source.includes("\r\n") ? "\r\n" : "\n" ;
	const terminators = new Map<number, Set<boolean>>()         ;
	for (const row of rows) {
		const styles = terminators.get(row.section) ?? new Set<boolean>() ;
		const at     = commentIndex(row.text)                             ;
		styles.add(/;[ \t]*$/u.test(at < 0 ? row.text : row.text.slice(0, at)));
		terminators.set(row.section, styles);
	}
	for (const styles of terminators.values()) {
		if (styles.size > 1) throw new Error(`mixed terminator styles in the same import section: ${file}`);
	}
	for (const row of rows) if (/\s(?:with|assert)\s*\{/u.test(row.text) && /\btype\s+[A-Za-z_$]/u.test(row.text)) throw new Error(`mixed imports with attributes are not fixed automatically: ${file}`);
	const split  = rows .map (row => {
		const normalized = splitNamedImport(row.text, file);
		if (mode === "layout-only" && (normalized.length !== 1 || normalized[0] !== row.text)) {
			throw new Error(`layout-only refuses token-changing import normalization: ${file}`);
		}
		return normalized.map(text => ({ text, section: row.section }));
	})                                                                                                               ;
	const flat   = split.flat()                                                                             ;
	const parsed = flat .map (row => tableImport(row.text, file)                                          ) ;
	const output = flat .map ((row, index) => typeof parsed[index] === "string" ? parsed[index] : row.text) ;
	for (const section of new Set(flat.map(row => row.section))) {
		const members = flat.flatMap((row, index) => row.section === section && typeof parsed[index] !== "string" ? [index] : []);
		if (members.length === 0) continue;
		const rendered = renderSection(members.map(index => parsed[index] as TableImport), newline);
		members.forEach((index, position) => { output[index] = rendered[position]!; });
	}
	let offset = 0;
	const replacements = rows.map((row, index) => {
		const count = split[index]!.length                               ;
		const text  = output.slice(offset, offset + count).join(newline) ;
		offset += count;
		return { ...row, text };
	});
	let result = source;
	for (const replacement of replacements.toReversed()) result = `${result.slice(0, replacement.start)}${replacement.text}${result.slice(replacement.end)}`;
	return result;
}

function normalize(source: string, file: string, mode: NormalizeMode): string {
	const first = normalizeOnce(source, file, mode);
	return normalizeOnce(first, file, mode);
}

function targetArguments(root: string): readonly string[] {
	const values = process.argv.slice(2).filter(value => value !== "--write" && value !== "--layout-only");
	if (values.length === 0) throw new Error("usage: 00_normalize-imports.ts [--write] [--layout-only] <TypeScript file>...");
	return values.map(value => repositoryFile(root, value).absolute);
}

const root    = process.cwd()                                                   ;
const write   = process.argv.includes("--write")                                ;
const mode    = process.argv.includes("--layout-only") ? "layout-only" : "full" ;
const targets = targetArguments(root)                                           ;
let changed   = 0                                                               ;
let errors    = 0                                                               ;
for (const absolute of targets) {
	try {
		const before = readFileSync(absolute, "utf8"      ) ;
		const after  = normalize   (before, absolute, mode) ;
		if (after === before) continue;
		changed += 1;
		if (!write && mode === "layout-only") {
			const preservation = await compareTypeScriptLayout(root, absolute, before, after);
			if (preservation.status !== "preserved") throw new Error(`layout-only ${preservation.status}: ${preservation.reason}`);
		}
		if (!write) {
			console.log(`invalid ${relative(root, absolute)}`);
			continue;
		}
		if (mode === "layout-only") {
			await updateFileAtomically(absolute, async ({ initial, working }) => {
				if (!initial.equals(Buffer.from(before, "utf8"))) throw new Error(`target changed before staged layout write: ${absolute}`);
				const preservation = await compareTypeScriptLayout(root, working, before, after);
				if (preservation.status !== "preserved") throw new Error(`layout-only ${preservation.status}: ${preservation.reason}`);
				writeFileSync(working, after);
			});
		} else writeFileSync(absolute, after);
		console.log(`fixed ${relative(root, absolute)}`);
	} catch (error) {
		errors += 1;
		console.error(`error ${relative(root, absolute)}: ${error instanceof Error ? error.message : String(error)}`);
	}
}
console.log(`import-declarations files=${targets.length} changed=${changed} errors=${errors}`);
if (errors > 0 || (!write && changed > 0)) process.exit(1);
