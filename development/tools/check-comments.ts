/** @file Check the documentation attached to managed TypeScript declarations without rewriting source. */

import      { lstatSync, readdirSync           } from "node:fs"                                                    ;
import      { join, resolve                    } from "node:path"                                                  ;
import      { API                              } from "typescript/unstable/async"                                  ;
import type { Node, SourceFile                 } from "typescript/unstable/ast"                                    ;
import {
	isClassDeclaration,
	isEnumDeclaration,
	isExportAssignment,
	isFunctionDeclaration,
	isIdentifier,
	isInterfaceDeclaration,
	isPropertySignatureDeclaration,
	isTypeAliasDeclaration,
	isVariableStatement,
	SyntaxKind,
} from "typescript/unstable/ast";

import      { parserFileSystem, repositoryFile } from "@/engine/languages/typescript/02_parse/load-source-file.ts" ;

/** Adding a directory opts its current and future TypeScript sources into the CI check. */
const managed = [
	"product/engine/languages/java",
	"product/engine/languages/shared",
	"product/engine/contracts/plan.ts",
	"product/engine/changes/writing/atomic-write.ts",
	"product/engine/core",
	"product/engine/verification",
	"development/tools/check-comments.ts",
];

/** Reject empty summaries, placeholder text and tag-only documentation. */
function hasSummary(text: string) {
	const prose = text.replace(/^\s*\*\s?/gmu, "").split(/^\s*@/mu)[0].trim();
	return /[\p{L}\p{N}]/u.test(prose) && !/^(?:todo|fixme|tbd|placeholder)\b/iu.test(prose);
}

/** Only the closest attached JSDoc can explain a declaration in the editor. */
function documented(node: Node, source: SourceFile) {
	const doc = node.jsDoc?.at(-1);
	if (!doc) return false;
	const gap = source.text.slice(doc.end, node.getStart(source));
	return /^[ \t]*(?:\r?\n[ \t]*)?$/u.test(gap) && hasSummary(doc.getText(source).slice(3, -2));
}

/** Report one-based locations so a reviewer can jump directly to each uncovered contract. */
function inspect(source: SourceFile, file: string) {
	const findings: { file: string; line: number; symbol: string; rule: string }[] = [];

	let declarations = 0;

	const header = /^(?:#![^\n]*\n)?\s*\/\*\*\s*@file\s+([\s\S]*?)\*\//u.exec(source.text);
	if (!header || !hasSummary(header[1])) findings.push({ file, line: 1, symbol: file, rule: "file-purpose" });

	function check(node: Node, symbol: string, rule = "declaration-summary") {
		declarations++;
		if (documented(node, source)) return;
		const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
		findings.push({ file, line, symbol, rule });
	}

	for (const node of source.statements) {
		if (isVariableStatement(node)) {
			const names = node.declarationList.declarations.map(item => item.name.getText(source));
			check(node, names.join(", "));
			continue;
		}
		if (isExportAssignment(node) && !isIdentifier(node.expression)) check(node, "default");
		if (isFunctionDeclaration(node) || isInterfaceDeclaration(node) || isTypeAliasDeclaration(node)
			|| isClassDeclaration(node) || isEnumDeclaration(node)) check(node, node.name?.getText(source) ?? "default");

		if (isInterfaceDeclaration(node)) for (const member of node.members) {
			if (isPropertySignatureDeclaration(member) && member.postfixToken?.kind === SyntaxKind.QuestionToken) {
				check(member, node.name.getText(source) + "." + member.name.getText(source), "optional-property");
			}
		}
	}
	return { file, declarations, findings };
}

/** Directory scans include nested sources and reject empty targets to prevent silent coverage loss. */
function filesIn(path: string): string[] {
	const status = lstatSync(path);
	const files = status.isDirectory()
		? readdirSync(path, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name))
		: [path];
	const targets = files.filter(file => /\.[cm]?tsx?$/u.test(file));
	if (!targets.length) throw new Error("No TypeScript files in " + path);
	return targets;
}

/** A single compiler snapshot keeps the declaration list and source locations in sync. */
export async function checkComments(root: string, paths: readonly string[]) {
	const targets = [...new Set(paths.flatMap(path => filesIn(resolve(root, path))))].sort().map(path => repositoryFile(root, path));
	if (!targets.length) throw new Error("No comment check targets");
	const api = new API({ cwd: root, fs: parserFileSystem() });
	try {
		const state = await api.updateSnapshot({ openFiles: targets.map(target => target.absolute) });
		const files = [];
		for (const target of targets) {
			const project = await state.getDefaultProjectForFile(target.absolute) ;
			const source  = await project?.program.getSourceFile(target.absolute) ;
			if (!source || !project) throw new Error("Missing TypeScript AST for " + target.relative);
			const errors = await project.program.getSyntacticDiagnostics(target.absolute);
			if (errors.length) throw new Error(target.relative + ": " + errors[0].text);
			files.push(inspect(source, target.relative));
		}
		return {
			files        : files.length                                                ,
			declarations : files.reduce((total, file) => total + file.declarations, 0) ,
			findings     : files.flatMap(file => file.findings)                        ,
		};
	} finally { await api.close(); }
}

if (import.meta.main) {
	const args  = process.argv.slice(2                      ) ;
	const paths = args.filter       (arg => arg !== "--json") ;
	try {
		const report = await checkComments(process.cwd(), paths.length ? paths : managed);
		if (args.includes("--json")) console.log(JSON.stringify(report));
		else {
			for (const item of report.findings) console.log(`${item.file}:${item.line} ${item.rule} ${item.symbol}`);
			console.log(`Comments: ${report.files} files, ${report.declarations} declarations, ${report.findings.length} findings`);
		}
		process.exitCode = report.findings.length ? 1 : 0;
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		process.exitCode = 2;
	}
}
