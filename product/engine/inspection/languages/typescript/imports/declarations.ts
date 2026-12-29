import      {
              isImportDeclaration ,
              isNamedImports      ,
              isStringLiteral     ,
              SyntaxKind
                                    } from "typescript/unstable/ast"                                                ;
import type {
              ImportDeclaration   ,
              Node                ,
              SourceFile
                                    } from "typescript/unstable/ast"                                                ;

import      { displayWidth          } from "@/engine/inspection/tables/display-width.ts"                            ;
import      { preservesTokens       } from "@/engine/inspection/languages/typescript/core/16_token-preservation.ts" ;
import type { ResultGroup           } from "@/engine/results/file-result.ts"                                        ;
import type { TableGroup            } from "@/engine/inspection/languages/typescript/core/12_align.ts"              ;

interface ParsedImport {
	readonly head          : string             ;
	readonly before        : string             ;
	readonly entries       : readonly string[]  ;
	readonly trailingComma : boolean            ;
	readonly module        : string             ;
	readonly attributes    : string | undefined ;
	readonly terminator    : string             ;
	readonly suffix        : string             ;
}

export function commentIndex(value: string): number {
	let quote: "'" | '"' | "`" | undefined;
	let escaped = false;
	for (let index = 0; index < value.length; index += 1) {
		const current = value[index]!;
		if (!quote &&  current === "/" && (value[index + 1] === "/" || value[index + 1] === "*")) return index;
		if (!quote && (current === "'" || current === '"' || current === "`")) quote = current;
		else if (quote && current === quote && !escaped) quote = undefined;
		escaped = current === "\\" && !escaped;
		if (current !== "\\") escaped = false;
	}
	return -1;
}

/** Splits a named clause at syntax boundaries. Comments or irregular clauses that do not complete a statement yield undefined. */
function parseImportRow(row: string): ParsedImport | undefined {
	const at     = commentIndex(row)                                                                                                                                                           ;
	const core   = at < 0 ? row : row.slice(0, at).trimEnd()                                                                                                                                   ;
	const suffix = at < 0 ? "" : row.slice(at)                                                                                                                                                 ;
	const match  = /^(import(?:[ \t]+type)?)[ \t]+([^{}'"]*?)\{([^{}]*)\}[ \t\r\n]*from[ \t]+(["'][^"'\n]+["'])([ \t]+(?:with|assert)[ \t\r\n]*\{[^{}]*\})?[ \t\r\n]*(;?)[ \t]*$/su.exec(core) ;
	if (!match) return undefined;
	const before = (match[2] ?? "").replace(/[ \t]+$/u, "").length > 0 ? `${(match[2] ?? "").replace(/[ \t]+$/u, "")} ` : "" ;
	const named  = match[3] ?? ""                                                                                            ;
	return {
		head        : `${match[1]} ` ,
		before                       ,
		entries       : named.split(",").map(value => value.trim()).filter(Boolean) ,
		trailingComma : /,[ \t\r\n]*$/u.test(named)                                 ,
		module        : match[4] ?? ""                                              ,
		attributes    : (match[5] ?? "").replace(/[ \t\r\n]+$/u, "") || undefined   ,
		terminator    : (match[6] ?? "") === ";" ? ";" : ""                         ,
		suffix                       ,
	};
}

/** A brace import ready for the table: head cell, names, module, terminator and trailing comment. */
export interface TableImport {
	readonly head          : string            ;
	readonly entries       : readonly string[] ;
	readonly trailingComma : boolean           ;
	readonly module        : string            ;
	readonly terminator    : string            ;
	readonly suffix        : string            ;
}

/** Width the head cell always reserves, so `{` sits in one column whether or not a section has a type import. */
const HEAD_WIDTH  = "import type".length ;
/** An import goes vertical when its one-line form exceeds this width. */
const MAX_WIDTH   = 120                  ;
/** An import also goes vertical when its names are this much wider than the second-widest names in the section. */
const OUTLIER_GAP = 20;

const pad = (value: string, width: number): string => value + " ".repeat(Math.max(0, width - displayWidth(value)));

/** Parses a brace import for the table, or returns undefined for forms that stay as written (after safety checks). */
export function tableImport(row: string, file: string): TableImport | string {
	const parsed = parseImportRow(row);
	if (!parsed) {
		if (commentIndex(row) >= 0) throw new Error(`imports with comments are not fixed automatically: ${file}`);
		return row;
	}
	if (parsed.entries.some(value => /[\/\n]/u.test(value))) throw new Error(`imports with comments are not fixed automatically: ${file}`);
	if (parsed.attributes) {
		const names   = `${parsed.entries.join(", ")}${parsed.trailingComma ? "," : ""}`                                           ;
		const oneLine = `${parsed.head}${parsed.before}{ ${names} } from ${parsed.module}${parsed.attributes}${parsed.terminator}` ;
		if (oneLine !== row) throw new Error(`imports with attributes are not fixed automatically: ${file}`);
		return row;
	}
	return toTableImport(parsed);
}

function toTableImport(parsed: ParsedImport): TableImport {
	return {
		head          : `${parsed.head}${parsed.before}`.trimEnd() ,
		entries       : parsed.entries                             ,
		trailingComma : parsed.trailingComma                       ,
		module        : parsed.module                              ,
		terminator    : parsed.terminator                          ,
		suffix        : parsed.suffix                              ,
	};
}

const renderedEntries = (row: TableImport): string => `${row.entries.join(", ")}${row.trailingComma ? "," : ""}`;

const compactLine = (row: TableImport): string =>
	`${row.head} { ${renderedEntries(row)} } from ${row.module}${row.terminator}${row.suffix ? ` ${row.suffix}` : ""}`;

/**
 * Renders the brace imports of one section as one table (contract rules 8 and 35). Every row reserves the
 * `import type` head width, so `{` shares one column; `}`, `from`, the module and `;` share columns across all
 * blocks of the section. A row goes vertical when its one-line form exceeds MAX_WIDTH or its names outgrow the
 * second-widest names by OUTLIER_GAP; a vertical row lists one name per line on the names column with aligned
 * commas and closes on the table's `}` column. When the aligned table is still wider than MAX_WIDTH (long names and
 * a long module on different rows), the row with the widest names goes vertical, one row at a time.
 * A section with a single brace import keeps the compact form.
 */
export function renderSection(rows: readonly TableImport[], newline: string): readonly string[] {
	if (rows.length === 1) {
		const row = rows[0]!;
		if (row.entries.length > 1 && displayWidth(compactLine(row)) > MAX_WIDTH) return renderTable(rows, new Set([0]), newline);
		return [compactLine(row)];
	}
	const vertical = new Set<number>();
	rows.forEach((row, index) => { if (row.entries.length > 1 && displayWidth(compactLine(row)) > MAX_WIDTH) vertical.add(index); });
	const widths = rows.map((row, index) => vertical.has(index) ? -1 : displayWidth(renderedEntries(row)))                                            ;
	const order  = widths.map((width, index) => ({ width, index })).filter(entry => entry.width >= 0).sort((left, right) => right.width - left.width) ;
	const [first, second] = order;
	if (
		   first
		&& second
		&& first.width - second.width >= OUTLIER_GAP
		&& rows[first.index]!.entries.length > 1
	) vertical.add(first.index);
	for (;;) {
		if (Math.max(...renderTable(rows, vertical, newline).flatMap(text => text.split(newline)).map(line => displayWidth(line))) <= MAX_WIDTH) break;
		const widest = rows
			.map((row, index) => ({ index, width: vertical.has(index) || row.entries.length < 2 ? -1 : displayWidth(row.entries.join(", ")) }))
			.sort((left, right) => right.width - left.width)[0];
		if (!widest || widest.width < 0) break;
		vertical.add(widest.index);
	}
	return renderTable(rows, vertical, newline);
}

function renderTable(rows: readonly TableImport[], vertical: ReadonlySet<number>, newline: string): readonly string[] {
	const headWidth   = Math.max(HEAD_WIDTH, ...rows.map(row => displayWidth(row.head)));
	const namesWidth  = Math.max(...rows.map((row, index) => vertical.has(index)
		? Math.max(...row.entries.map(entry => displayWidth(entry))) + 2
		: displayWidth(renderedEntries(row))));
	const moduleWidth = Math.max(...rows.map(row => displayWidth(row.module))) ;
	const namesColumn = headWidth + 3                                          ;
	return rows.map((row, index) => {
		const tail   = row.terminator ? `${pad(row.module, moduleWidth)} ;` : row.module ;
		const suffix = row.suffix ? ` ${row.suffix}` : ""                                ;
		if (!vertical.has(index)) return `${pad(row.head, headWidth)} { ${pad(renderedEntries(row), namesWidth)} } from ${tail}${suffix}`;
		const names = row.entries.map((entry, entryIndex) => {
			const comma = entryIndex < row.entries.length - 1 || row.trailingComma;
			return `${" ".repeat(namesColumn)}${comma ? `${pad(entry, namesWidth - 2)} ,` : entry}`;
		});
		return [`${pad(row.head, headWidth)} {`, ...names, `${" ".repeat(namesColumn + namesWidth + 1)}} from ${tail}${suffix}`].join(newline);
	});
}

export const TYPE_SCRIPT_IMPORT_AXES: Readonly<Record<string, string>> = {
	"import-open-brace"  : "Opening brace of the named import list."   ,
	"import-close-brace" : "Closing brace of the named import list."   ,
	"import-from"        : "`from` keyword of the import declaration." ,
	"import-module"      : "Start of the module specifier."            ,
	"semicolon"          : "Existing statement terminator."            ,
};

interface ImportStatement {
	readonly node      : ImportDeclaration ;
	readonly start     : number            ;
	readonly end       : number            ;
	readonly startLine : number            ;
	readonly endLine   : number            ;
	readonly text      : string            ;
}

/** Read an AST-confirmed import and its optional trailing line comment. */
function importStatement(source: SourceFile, node: Node): ImportStatement | undefined {
	if (!isImportDeclaration(node) || !node.importClause || !isStringLiteral(node.moduleSpecifier)) return;
	const start     = node.getStart(source)                            ;
	const startLine = source.getLineAndCharacterOfPosition(start).line ;
	if (start !== source.getPositionOfLineAndCharacter(startLine, 0))                               return;

	const nodeEnd = node.getEnd()                                       ;
	const newline = source.text.indexOf("\n", nodeEnd)                  ;
	const end     = newline < 0 ? source.text.length : newline          ;
	const suffix  = source.text.slice(nodeEnd, end).replace(/\r$/u, "") ;
	if (!/^[ \t]*(?:\/\/[^\r\n]*)?$/u.test(suffix))                                                 return;

	return {
		node  ,
		start ,
		end   ,
		startLine : startLine + 1                                              ,
		endLine   : source.getLineAndCharacterOfPosition(nodeEnd - 1).line + 1 ,
		text      : source.text.slice(start, nodeEnd) + suffix                 ,
	};
}

interface InspectedImport {
	readonly statement  : ImportStatement ;
	readonly layout     : TableImport     ;
	readonly inlineType : boolean         ;
}

function inspectedImport(statement: ImportStatement): InspectedImport | undefined {
	const { node, text } = statement;
	const clause = node.importClause!   ;
	const names  = clause.namedBindings ;
	if (node.attributes || !names || !isNamedImports(names) || names.elements.length === 0)                                  return;
	if (clause.phaseModifier !== undefined && clause.phaseModifier !== SyntaxKind.TypeKeyword)                               return;

	const parsed = parseImportRow(text);
	if (!parsed || parsed.entries.length !== names.elements.length || parsed.entries.some(entry => /[\/\r\n]/u.test(entry))) return;

	return {
		statement                                                                                                          ,
		layout     : toTableImport(parsed)                                                                                 ,
		inlineType : clause.phaseModifier !== SyntaxKind.TypeKeyword && names.elements.some(element => element.isTypeOnly) ,
	};
}

function multiline(statement: ImportStatement): boolean {
	return statement.startLine !== statement.endLine;
}

function importTable(rows: readonly InspectedImport[], newline: string, suggestions: ResultGroup[]): TableGroup | undefined {
	const ordinary = rows.filter(row => !row.inlineType);
	if (ordinary.length === 0) return;

	const multilineReason = "This multiline import was not compared because establishing its columns requires a structural layout change." ;
	const verticalReason  = "This import was not compared because its named list must be opened across lines before alignment."            ;

	const uninspected: Array<{ readonly row: InspectedImport; readonly reason: string }> = [];

	const widthReason = "This import would exceed the horizontal alignment width limit.";
	// A single binding cannot be split. Exclude it before its width forces unrelated rows vertical.
	let comparableRows = ordinary.filter(row => {
		if (multiline(row.statement) || row.layout.entries.length > 1 || displayWidth(compactLine(row.layout)) <= MAX_WIDTH) return true;
		uninspected.push({ row, reason: widthReason });
		return false;
	});
	while (comparableRows.length > 0) {
		const rendered = renderSection(comparableRows.map(row => row.layout), newline);
		const structural = comparableRows
			.map((row, index) => ({ row, output: rendered[index]! }))
			.filter(({ row, output }) => multiline(row.statement) ? row.statement.text !== output : output.includes(newline));
		if (structural.length === 0) {
			const tooWide = comparableRows.filter(({ statement }, index) => !multiline(statement) && displayWidth(rendered[index]!) > MAX_WIDTH);
			if (tooWide.length === 0) break;
			uninspected.push(...tooWide.map(row => ({ row, reason: widthReason })));
			const excluded = new Set(tooWide);
			comparableRows = comparableRows.filter(row => !excluded.has(row));
			continue;
		}

		uninspected.push(...structural.map(({ row }) => ({
			row    ,
			reason : multiline(row.statement) ? multilineReason : verticalReason ,
		})));
		const statements = new Set(structural.map(({ row }) => row.statement));
		comparableRows = comparableRows.filter(row => !statements.has(row.statement));
	}

	suggestions.push(...uninspected.map(({ row: { statement }, reason }): ResultGroup => ({
		kind      : "import-declarations" ,
		context   : "SourceFile"          ,
		depth     : 0                     ,
		startLine : statement.startLine   ,
		endLine   : statement.endLine     ,
		rows      : 1                     ,
		axes      : []                    ,
		state     : "SUGGEST"             ,
		edits     : 0                     ,
		reason                            ,
	})));
	if (comparableRows.length < 2) return;

	const comparableRendered = renderSection(comparableRows.map(row => row.layout), newline)                                       ;
	const comparable         = comparableRows.map(({ statement }, index) => ({ statement, rendered: comparableRendered[index]! })) ;
	const first              = comparable[0]!                                                                                      ;

	// Render only changed physical rows. Exclude the CR of a CRLF pair from the replacement span.
	const changed = comparable.filter(({ statement, rendered }) => statement.text !== rendered);
	if (changed.some(({ statement, rendered }) => multiline(statement) || /[\r\n\u2028\u2029]/u.test(rendered) || !preservesTokens(statement.text, rendered))) return;

	const startLine = first.statement.startLine            ;
	const endLine   = comparable.at(-1)!.statement.endLine ;
	return {
		kind     : "import-declarations" ,
		context  : "SourceFile"          ,
		depth    : 0                     ,
		vertical : 0                     ,
		skipped  : []                    ,
		startLine                    ,
		endLine                      ,
		rowCount : comparable.length ,
		...(endLine - startLine + 1 !== comparable.length ? { rowLines: comparable.map(row => row.statement.startLine) } : {}),
		axes  : Object.keys(TYPE_SCRIPT_IMPORT_AXES).filter(axis => axis !== "semicolon" || comparableRows[0]!.layout.terminator !== ""),
		edits : changed.map(({ statement, rendered }) => ({
			start : statement.start                         ,
			end   : statement.start + statement.text.length ,
			text  : rendered                                ,
		})),
	};
}

/** Check and both write pipelines use the same AST-confirmed, token-preserving import rows. */
export function collectTypeScriptImports(source: SourceFile, suggestions: ResultGroup[]): TableGroup[] {
	const newline                       = source.text.includes("\r\n") ? "\r\n" : "\n" ;
	const groups    : TableGroup[]      = []                                           ;
	let rows        : InspectedImport[] = []                                           ;
	let previousEnd : number | undefined                                               ;
	const flush = () => {
		const group = importTable(rows, newline, suggestions);
		if (group) groups.push(group);
		rows = [];
		previousEnd = undefined;
	};

	for (const node of source.statements) {
		const statement = importStatement(source, node);
		if (!statement) {
			flush();
			continue;
		}
		if (previousEnd !== undefined && /\S/u.test(source.text.slice(previousEnd, statement.start))) flush();

		const row = inspectedImport(statement);
		if (!row) {
			previousEnd = statement.end;
			continue;
		}
		if (row.inlineType) {
			suggestions.push({
				kind      : "import-declarations"                                                           ,
				context   : "SourceFile"                                                                    ,
				depth     : 0                                                                               ,
				startLine : statement.startLine                                                             ,
				endLine   : statement.endLine                                                               ,
				rows      : 1                                                                               ,
				axes      : []                                                                              ,
				state     : "SUGGEST"                                                                       ,
				edits     : 0                                                                               ,
				reason    : "Move inline type specifiers into an import type declaration before alignment." ,
			});
		}

		const previous = rows.at(-1);
		if (previous && row.layout.terminator !== previous.layout.terminator) flush();
		rows.push(row);
		previousEnd = statement.end;
	}
	flush();
	return groups;
}
