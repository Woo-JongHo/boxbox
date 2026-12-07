import      {
              SyntaxKind                     ,
              isIdentifier                   ,
              isInterfaceDeclaration         ,
              isPropertySignatureDeclaration ,
                                               } from "typescript/unstable/ast"                                         ;
import type {
              Node                           ,
              SourceFile
                                               } from "typescript/unstable/ast"                                         ;
import      { spacesOnly                       } from "@/engine/inspection/languages/typescript/core/11_grid-tokens.ts" ;
import type {
              DetectedRow                    ,
              RowBoundary                    ,
              RowKind
                                               } from "@/engine/inspection/languages/typescript/core/13_grid-kinds.ts"  ;
import      { detectMember                     } from "@/engine/inspection/languages/typescript/members/properties.ts"  ;

const DATA_TYPE_BARRIERS = new Set([
	SyntaxKind.FunctionType,
	SyntaxKind.ConstructorType,
	SyntaxKind.TypeLiteral,
	SyntaxKind.MappedType,
]);

/** Required data fields form one record; callable or nested object types retain their own role boundaries. */
function dataFieldType(node: Node): boolean {
	if (DATA_TYPE_BARRIERS.has(node.kind)) return false;
	let supported = true;
	node.forEachChild(child => {
		if (!dataFieldType(child)) supported = false;
		return undefined;
	});
	return supported;
}

function detectDocumentedDataMember(source: SourceFile, node: Node): readonly RowBoundary[] | undefined {
	if (
		   !isPropertySignatureDeclaration(node)
		|| !isIdentifier(node.name)
		||  node.postfixToken
		|| !node.type
	) return undefined;
	if (node.modifiers?.some(modifier => modifier.kind !== SyntaxKind.ReadonlyKeyword)) return undefined;
	if (!dataFieldType(node.type))                                                      return undefined;
	const boundaries = detectMember(source, node)                              ;
	const colon      = boundaries?.find(boundary => boundary.axis === "colon") ;
	if (!boundaries || !colon)                                                          return undefined;
	const start = node.type.getStart(source);
	if (!spacesOnly(source, colon.at + 1, start))                                       return undefined;
	return [
		boundaries[0]!,
		{ axis: "member-type", from: colon.at + 1, at: start },
		...boundaries.slice(1).map(boundary => boundary.axis === "semicolon" ? { ...boundary, insert: true } : boundary),
	];
}

/** Mixed Port interfaces keep the legacy comment barriers; only an entirely data-shaped interface opts in. */
function documentedDataMembers(node: Node): readonly Node[] | undefined {
	if (!isInterfaceDeclaration(node)) return undefined;
	const source = node.getSourceFile();
	return node.members.every(member => detectDocumentedDataMember(source, member) !== undefined) ? node.members : undefined;
}

/** Readonly and writable properties belong to separate comparison runs. */
function dataFieldKey(_source: SourceFile, node: Node): string | undefined {
	if (!isPropertySignatureDeclaration(node)) return undefined;
	return node.modifiers?.some(modifier => modifier.kind === SyntaxKind.ReadonlyKeyword) ? "readonly" : "mutable";
}

/** Attached field documentation is transparent only inside the dedicated data-record kind. */
const DOCUMENTED_DATA_GAP = /^[ \t]*\r?\n(?:[ \t]*\/\*\*(?:[^*]|\*(?!\/))*\*\/[ \t]*\r?\n)*[ \t]*$/u;

/** A bridged field document needs the new identity; uninterrupted ordinary fields retain their legacy identity. */
function hasFieldDocumentation(source: SourceFile, run: readonly DetectedRow[]): boolean {
	return run.some((row, index) => {
		if (index === 0) return false;
		const previous = run[index - 1]!.node                                            ;
		const gap      = source.text.slice(previous.getEnd(), row.node.getStart(source)) ;
		return gap.includes("/**");
	});
}

export const documentedDataMemberCheck: RowKind = {
	name       : "documented-data-members"  ,
	gap        : DOCUMENTED_DATA_GAP        ,
	containers : documentedDataMembers      ,
	detect     : detectDocumentedDataMember ,
	runKey     : dataFieldKey               ,
	acceptRun  : hasFieldDocumentation      ,
	claim      : "rows"                     ,
};
