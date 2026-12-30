import      { pairedBlocks            } from "@/engine/inspection/planning/structure-pairs.ts"       ;
import      { reviewStructure         } from "@/engine/inspection/planning/structure-review.ts"      ;
import      { readFileSync            } from "node:fs"                                               ;
import { isArrowFunction, isBlock, isIfStatement } from "typescript/unstable/ast";
import type { Block, Node, SourceFile } from "typescript/unstable/ast"                               ;
import { loadSourceFile, repositoryFile, syntacticDiagnostics, withTypeScriptInspection } from "@/engine/languages/typescript/core/15_load-source-file.ts";
import      { structurePreferences    } from "@/engine/inspection/planning/structure-preferences.ts" ;

type Preferences = Awaited<ReturnType<typeof structurePreferences>>;

interface Suggestion {
	readonly rule   : "if-block" | "arrow-block" ;
	readonly line   : number                     ;
	readonly start  : number                     ;
	readonly end    : number                     ;
	readonly before : string                     ;
	readonly after  : string                     ;
}

function indentationUnit(source: SourceFile): string | undefined {
	const units = new Set<string>();
	function collect(node: Node) {
		if (node === source || isBlock(node)) {
			for (const statement of (isBlock(node) ? node : source).statements) {
				const start  = statement.getStart(source)                       ;
				const line   = source.getLineAndCharacterOfPosition(start).line ;
				const offset = source.getPositionOfLineAndCharacter(line, 0)    ;
				const prefix = source.text.slice(offset, start)                 ;
				if (/^[ \t]+$/u.test(prefix)) units.add(prefix);
			}
		}
		node.forEachChild(collect);
	}
	collect(source);
	if (!units.size)                                 return /^[ \t]+\S/mu.test(source.text) ? undefined : "\t";
	const prefixes = [...units];
	if (prefixes.every(unit => /^\t+$/u.test(unit))) return "\t";
	if (prefixes.some(unit => unit.includes("\t")))  return undefined;
	for (const unit of ["  ", "    "]) {
		if (units.has(unit) && prefixes.every(prefix => prefix.length % unit.length === 0)) return unit;
	}
	return undefined;
}

function expansion(source: SourceFile, block: Block, rule: "if-block" | "arrow-block", unit: string): Suggestion | undefined {
	if (block.statements.length < 2)                                                                                         return;

	const text     = source.text                                                         ;
	const start    = block.getStart(source)                                              ;
	const end      = block.getEnd()                                                      ;
	const position = source.getLineAndCharacterOfPosition(start)                         ;
	const offset   = source.getPositionOfLineAndCharacter(position.line, 0)              ;
	const next     = text.indexOf("\n", end)                                             ;
	const row      = text.slice(offset, next < 0 ? undefined : next).replace(/\r$/u, "") ;
	if (/[\r\n\u2028\u2029]|\/\/|\/\*/u.test(row))                                                                           return;

	const indent = /^[\t ]*/u.exec(row)![0] ;
	const before = text.slice(start, end)   ;
	if (indent !== unit.repeat(Math.floor(indent.length / unit.length)) || !before.startsWith("{") || !before.endsWith("}")) return;
	if (/\S[ \t]{2,}\S/u.test(row))                                                                                          return;

	const lines = ["{"]     ;
	let cursor  = start + 1 ;
	for (const statement of block.statements) {
		const from = statement.getStart(source);
		if (!/^[ \t]*$/u.test(text.slice(cursor, from))) return;
		lines.push(indent + unit + text.slice(from, statement.getEnd()));
		cursor = statement.getEnd();
	}
	if (!/^[ \t]*$/u.test(text.slice(cursor, end - 1)))                                                                      return;

	lines.push(indent + "}");
	const after = lines.join(text.includes("\r\n") ? "\r\n" : "\n");
	return { rule, line: position.line + 1, start, end, before, after };
}

export function suggestBlocks(source: SourceFile, preferences: Preferences): Suggestion[] {
	const unit = indentationUnit(source);
	if (!unit) return [];

	const keep        = preferences.semantics === 2 ? pairedBlocks(source) : undefined ;
	const suggestions = new Map<number, Suggestion | undefined>()                      ;
	const visit = (node: Node): void => {
		if (isIfStatement(node) && !node.elseStatement && isBlock(node.thenStatement)) {
			consider(node.thenStatement, "if-block");
		}
		if (isArrowFunction(node) && isBlock(node.body)) {
			consider(node.body, "arrow-block");
		}
		node.forEachChild(visit);
	};
	const consider = (block: Block, rule: "if-block" | "arrow-block"): void => {
		if (preferences.rules[rule] !== "suggest" || keep?.has(block.getStart(source))) return;
		const suggestion = expansion(source, block, rule, unit);
		if (!suggestion) return;
		suggestions.set(suggestion.line, suggestions.has(suggestion.line) ? undefined : suggestion);
	};
	visit(source);
	return [...suggestions.values()].filter(item => item !== undefined);
}

export async function previewStructure(root: string, file: string) {
	const target = repositoryFile(root, file);
	if (!target.relative.endsWith(".ts")) throw new Error("Expected a .ts file");

	const preferences = await structurePreferences(root);
	return withTypeScriptInspection(async () => {
		const text        = readFileSync(target.absolute, "utf8")                   ;
		const diagnostics = await syntacticDiagnostics(root, target.absolute, text) ;
		if (diagnostics.length) throw new Error(diagnostics.join(", "));

		const { source } = await loadSourceFile(root, target.relative);
		if (source.text !== text) throw new Error("Source bytes differ from parser input");
		const suggestions = suggestBlocks(source, preferences);
		const { semantics, rules } = preferences;
		if (semantics === 1) {
			return { file: target.relative, preferences: { "if-block": rules["if-block"], "arrow-block": rules["arrow-block"] }, suggestions };
		}
		const reviews = reviewStructure(source).filter(item => rules[item.rule] === "suggest");
		return { file: target.relative, semantics, preferences: rules, suggestions, reviews };
	});
}
