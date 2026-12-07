import      {
              isArrayLiteralExpression  ,
              isObjectLiteralExpression ,
              isPropertyAssignment
                                          } from "typescript/unstable/ast"                                         ;
import type {
              Node                      ,
              PropertyAssignment        ,
              SourceFile
                                          } from "typescript/unstable/ast"                                         ;
import      {
              onePhysicalLine           ,
              ownLineOf                 ,
              physicalLine              ,
              spacesOnly                ,
              syntaxKindName            ,
              tokenAfter                ,
                                          } from "@/engine/inspection/languages/typescript/core/11_grid-tokens.ts" ;
import      { COMMA_REST, objectLiteralOf } from "@/engine/inspection/languages/typescript/core/13_grid-kinds.ts"  ;
import type { RowBoundary, RowKind        } from "@/engine/inspection/languages/typescript/core/13_grid-kinds.ts"  ;
import      { skipTrivia                  } from "typescript/unstable/ast/scanner"                                 ;

/** Tail after an object row's closing `}`: allows `)`, `;`, `,`, `as const` and `satisfies X`. */
const CLOSER_REST = /^[ \t]*(?:(?:as const|satisfies [A-Za-z_$][\w$.<>[\]"']*)?[ \t]*(?:\)|;|,))?[ \t]*(?:\/\/.*)?$/u;

/** Returns the start of the tail after the closing `}` (`as const`/`satisfies`/`)`/`;`/`,`); undefined when there is no tail. */
function closerTail(source: SourceFile, node: Node): number | undefined {
	const lineEnd = source.text.indexOf("\n", node.getEnd())                                                         ;
	const rest    = source.text.slice(node.getEnd(), lineEnd < 0 ? source.text.length : lineEnd).replace(/\r$/u, "") ;
	const match   = /^[ \t]*((?:as const|satisfies [A-Za-z_$][\w$.<>[\]"']*)[ \t]*)?(\)|;|,)/u.exec(rest)            ;
	if (!match) return undefined;
	const tailLength = (match[1]?.length ?? 0) + (match[2]?.length ?? 0);
	return node.getEnd() + match[0].length - tailLength;
}

function detectObjectRow(source: SourceFile, node: Node): readonly RowBoundary[] | undefined {
	if (!isObjectLiteralExpression(node) && objectLiteralOf(node) === undefined) return undefined;
	if (!ownLineOf(source, node, CLOSER_REST))                                   return undefined;
	const obj        = objectLiteralOf(node)! ;
	const properties = [...obj.properties]    ;
	if (properties.length === 0 || !properties.every(isPropertyAssignment))      return undefined;
	const openBrace = obj.getStart(source);
	if (source.text[openBrace] !== "{")                                          return undefined;
	const boundaries: RowBoundary[] = [{ axis: "open-brace", from: openBrace, at: openBrace, insert: true }] ;
	let propertyAnchor              = openBrace + 1                                                          ;
	for (let index = 0; index < properties.length; index += 1) {
		const property  = properties[index]! as PropertyAssignment          ;
		const nameStart = property.name.getStart(source)                    ;
		const nameEnd   = (property.postfixToken ?? property.name).getEnd() ;
		const colon     = tokenAfter(source, nameEnd, ":")                  ;
		if (!spacesOnly(source, propertyAnchor, nameStart)) return undefined;
		boundaries.push({ axis: `property${index + 1}`, from: propertyAnchor, at: nameStart });
		if (!colon) return undefined;
		boundaries.push({ axis: `colon${index + 1}`, from: nameEnd, at: colon });
		if (spacesOnly(source, colon + 1, property.initializer.getStart())) {
			boundaries.push({ axis: `value${index + 1}`, from: colon + 1, at: property.initializer.getStart() });
		}
		const last        = index === properties.length - 1            ;
		const valueEnd    = property.initializer.getEnd()              ;
		const comma       = tokenAfter(source, valueEnd, ",")          ;
		const closeAnchor = comma === undefined ? valueEnd : comma + 1 ;
		if (!last && comma === undefined) return undefined;
		if (comma !== undefined) boundaries.push({ axis: `comma${index + 1}`, from: valueEnd, at: comma });
		if (!last) {
			propertyAnchor = comma! + 1;
			continue;
		}
		const closeBrace = tokenAfter(source, closeAnchor, "}");
		if (closeBrace === undefined) return undefined;
		boundaries.push({ axis: "close-brace", from: closeAnchor, at: closeBrace });
	}
	const tail = closerTail(source, node);
	if (tail !== undefined) boundaries.push({ axis: "tail", from: node.getEnd(), at: tail, insert: true });
	return boundaries;
}

function detectRegistrationRow(source: SourceFile, node: Node): readonly RowBoundary[] | undefined {
	if (!isPropertyAssignment(node))          return undefined;
	if (!ownLineOf(source, node, COMMA_REST)) return undefined;
	const nameEnd = (node.postfixToken ?? node.name).getEnd() ;
	const colon   = tokenAfter(source, nameEnd, ":")          ;
	if (!colon)                               return undefined;
	const boundaries: RowBoundary[] = [{ axis: "colon", from: nameEnd, at: colon }];
	if (spacesOnly(source, colon + 1, node.initializer.getStart())) {
		boundaries.push({ axis: "value", from: colon + 1, at: node.initializer.getStart() });
	}
	// A row without a trailing comma (the last property) simply has no comma cell; the other rows still align theirs.
	const comma = tokenAfter(source, node.initializer.getEnd(), ",");
	if (comma) boundaries.push({ axis: "comma", from: node.initializer.getEnd(), at: comma });
	return boundaries;
}

function extendedObjectProperties(node: Node): readonly Node[] | undefined {
	if (!isObjectLiteralExpression(node)) return undefined;
	const source     = node.getSourceFile() ;
	const properties = [...node.properties] ;
	if (properties.length === 0) return undefined;
	const extended = properties.some(property => syntaxKindName(property) === "ShorthandPropertyAssignment" || !onePhysicalLine(source, property));
	return extended ? properties : undefined;
}

interface ObjectPropertyFamily {
	readonly suffix : string  ;
	readonly legacy : boolean ;
}

/**
 * Keeps each legacy-compatible run's local minima while the extended kind owns the whole object. Properties that
 * do not form a three-row ordinary run share one fallback family; shorthand rows own only an existing comma gap.
 */
function objectPropertyFamilies(source: SourceFile, parent: Node): ReadonlyMap<Node, ObjectPropertyFamily> {
	const properties           = extendedObjectProperties(parent) ?? [] ;
	const runs      : Node[][] = []                                     ;
	let current     : Node[]   = []                                     ;
	let previousEnd : number | undefined                                ;
	for (const property of properties) {
		const eligible  = isPropertyAssignment(property) && onePhysicalLine(source, property) && ownLineOf(source, property, COMMA_REST) ;
		const gap       = previousEnd === undefined ? "" : source.text.slice(previousEnd, property.getStart(source))                     ;
		const continues = eligible && current.length > 0 && /^[ \t]*,?[ \t]*\r?\n[ \t]*$/u.test(gap)                                     ;
		if (!eligible || !continues) {
			if (current.length > 0) runs.push(current);
			current = eligible ? [property] : [];
		} else current.push(property);
		previousEnd = property.getEnd();
	}
	if (current.length > 0) runs.push(current);

	const legacyRuns = runs.filter(run => run.length >= 3)                      ;
	const legacyRows = new Set(legacyRuns.flat())                               ;
	const fallback   = properties.filter(property => !legacyRows.has(property)) ;
	const families   = [...legacyRuns, ...(fallback.length > 0 ? [fallback] : [])]
		.sort((left, right) => left[0]!.getStart(source) - right[0]!.getStart(source));
	const result = new Map<Node, ObjectPropertyFamily>();
	for (const [index, family] of families.entries()) {
		const value = { suffix: index === 0 ? "" : String(index + 1), legacy: legacyRuns.includes(family) };
		for (const property of family) result.set(property, value);
	}
	return result;
}

/** One property header row. Multiline values own only the header colon; single-line rows may also own an existing comma. */
function detectObjectProperty(source: SourceFile, node: Node): readonly RowBoundary[] | undefined {
	const kind = syntaxKindName(node);
	if (kind !== "PropertyAssignment" && kind !== "ShorthandPropertyAssignment")           return undefined;
	const parent = (node as unknown as { readonly parent?: Node }).parent;
	if (parent === undefined || extendedObjectProperties(parent)?.includes(node) !== true) return undefined;
	const property  = node as unknown as { readonly name: Node; readonly initializer?: Node; readonly postfixToken?: Node } ;
	const nameStart = property.name.getStart(source)                                                                        ;
	const line      = physicalLine(source, nameStart)                                                                       ;
	const lineStart = source.getPositionOfLineAndCharacter(line, 0)                                                         ;
	if (skipTrivia(source.text, lineStart) !== nameStart)                                  return undefined;
	const family = objectPropertyFamilies(source, parent).get(node);
	if (family === undefined)                                                              return [];
	const axis = (name: string): string => `${name}${family.suffix}`;

	const boundaries: RowBoundary[] = [];
	if (kind === "PropertyAssignment") {
		const nameEnd = (property.postfixToken ?? property.name).getEnd() ;
		const colon   = tokenAfter(source, nameEnd, ":")                  ;
		if (colon === undefined || physicalLine(source, colon) !== line) return undefined;
		boundaries.push({ axis: axis("property-colon"), from: nameEnd, at: colon });
		if (family.legacy && property.initializer !== undefined && spacesOnly(source, colon + 1, property.initializer.getStart(source))) {
			boundaries.push({ axis: axis("property-value"), from: colon + 1, at: property.initializer.getStart(source) });
		}
	}
	if (onePhysicalLine(source, node)) {
		const comma = tokenAfter(source, node.getEnd(), ",");
		if (comma !== undefined) boundaries.push({ axis: axis("property-comma"), from: node.getEnd(), at: comma });
	}
	return boundaries;
}

export const objectRowCheck: RowKind = {
	name       : "object-rows"   ,
	gap        : "comma"         ,
	containers : node => {
		if (!isArrayLiteralExpression(node)) return undefined;
		if (!node.elements.every(element => objectLiteralOf(element) !== undefined)) return undefined;
		return node.elements;
	},
	detect     : detectObjectRow ,
	claim      : "candidates"    ,
};

export const objectPropertyCheck: RowKind = {
	name       : "object-properties"                    ,
	gap        : "comma"                                ,
	containers : node => extendedObjectProperties(node) ,
	detect     : detectObjectProperty                   ,
	claim      : "container"                            ,
};

export const registrationCheck: RowKind = {
	name       : "registration"        ,
	gap        : "comma"               ,
	containers : (node, seen) => {
		if (!isObjectLiteralExpression(node) || seen.has(node)) return undefined;
		return node.properties;
	},
	detect     : detectRegistrationRow ,
};
