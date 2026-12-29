import      { isAlias, isNode, isScalar, parseDocument, visit, } from "yaml"                          ;
import type { Parsed, Row, StructuredRefusal                   } from "@/engine/contracts/mapping.ts" ;

const YAML_ROW = /^(?<indent>[ ]*)(?<key>[A-Za-z0-9_.-]+)(?<before>[ \t]*):(?<after>[ \t]*)(?<tail>[^\r\n]+?)(?<eol>\r?)$/u;

function lineStarts(source: string): readonly number[] {
	const starts = [0];
	for (let index = 0; index < source.length; index += 1) if (source[index] === "\n") starts.push(index + 1);
	return starts;
}

function yamlUnsupported(text: string): string | null {
	const trimmed = text.trimStart();
	if (/^(?:---|\.\.\.|%)/u.test(trimmed)) return "YAML directives and document markers are not alignable";
	if (/^(?:\?|\{|\[|-\s)/u.test(trimmed)) return "complex keys, flow collections, and sequence entries are not alignable";
	return null;
}

function splitYamlTail(tail: string): { value: string; suffix: string } | null {
	let single = false, double = false, escaped = false;
	for (let index = 0; index < tail.length; index += 1) {
		const character = tail[index]!;
		if (double && escaped) { escaped = false; continue; }
		if (double && character === "\\") { escaped = true; continue; }
		if (!double && character === "'") single = !single;
		else if (!single && character === '"') double = !double;
		else if (
			!single
			&& !double
			&& character === "#"
			&& (index === 0 || /\s/u.test(tail[index - 1]!))
		) {
			const value = tail.slice(0, index).trimEnd();
			return value === "" ? null : { value, suffix: tail.slice(value.length) };
		}
	}
	const value = tail.trimEnd();
	return value === "" ? null : { value, suffix: tail.slice(value.length) };
}

export function parseYaml(source: string): Parsed {
	if (/^%YAML[ \t]+(?!1\.2(?:[ \t]|$))/mu.test(source)) throw new Error("only the YAML 1.2 directive is supported");
	const document = parseDocument(source, { schema: "core", version: "1.2", strict: true });
	if (document.errors.length > 0) throw new Error(document.errors.map(error => error.message).join("; "));
	visit(document, {
		Alias(_, node) {
			if (!isAlias(node) || node.resolve(document)) return;
			throw new Error(`Unresolved alias (the anchor must be set before the alias): ${node.source}`);
		},
	});
	const starts = lineStarts(source);
	interface PairRange {
		readonly parent     : string        ;
		readonly keyStart   : number        ;
		readonly keyEnd     : number        ;
		readonly valueStart : number        ;
		readonly valueEnd   : number        ;
		readonly reason     : string | null ;
	}
	const pairByLine     = new Map<number, PairRange>();
	const ambiguousLines = new Set<number>();
	let mapId            = 0;
	visit(document, {
		Map(_, node) {
			if (node.flow) return visit.SKIP;
			const id = `map:${++mapId}`;
			for (const pair of node.items) {
				if (!isNode(pair.key) || !pair.key.range) continue;
				let line = 0;
				while (line + 1 < starts.length && starts[line + 1]! <= pair.key.range[0]) line += 1;
				const value      = pair.value;
				const valueRange = isNode(value) ? value.range : undefined;
				const reason = !isScalar(pair.key) || pair.key.type !== "PLAIN"
					? "only simple plain-scalar YAML keys are alignable"
					: pair.key.anchor || pair.key.tag || (isScalar(value) && (value.anchor || value.tag))
						? "YAML anchors, aliases, and tags are not alignable"
						: isScalar(value) && (value.type === "BLOCK_LITERAL" || value.type === "BLOCK_FOLDED")
							? "YAML block scalars are not alignable"
							: !isScalar(value) ? "only scalar YAML mapping values are alignable" : null;
				if (pairByLine.has(line)) { ambiguousLines.add(line); continue; }
				pairByLine.set(line, {
					parent: id, keyStart: pair.key.range[0], keyEnd: pair.key.range[1],
					valueStart: valueRange?.[0] ?? -1, valueEnd: valueRange?.[1] ?? -1,
					reason,
				});
			}
		},
	});
	const rows: Row[] = [], refusals: StructuredRefusal[] = [];
	source.split("\n").forEach((text, index) => {
		const unsupported = yamlUnsupported(text);
		if (unsupported) { refusals.push({ line: index + 1, reason: unsupported }); return; }
		const pair = pairByLine.get(index);
		if (!pair) return;
		if (ambiguousLines.has(index)) { refusals.push({ line: index + 1, reason: "multiple YAML pairs on one physical line are not alignable" }); return; }
		const match = YAML_ROW.exec(text);
		if (!match?.groups) { refusals.push({ line: index + 1, reason: "only simple plain-scalar YAML keys are alignable" }); return; }
		const lineEnd = (starts[index + 1] ?? source.length) - (starts[index + 1] === undefined ? 0 : 1);
		if (pair.reason) { refusals.push({ line: index + 1, reason: pair.reason }); return; }
		if (
			   pair.keyStart < starts[index]!
			|| pair.keyEnd > lineEnd
			|| pair.valueStart < starts[index]!
			|| pair.valueEnd > lineEnd
		) {
			refusals.push({ line: index + 1, reason: "only single-line scalar YAML pairs are alignable" }); return;
		}
		const split = splitYamlTail(match.groups.tail);
		if (!split || /^(?:\{|\[)/u.test(split.value)) {
			refusals.push({ line: index + 1, reason: "only simple scalar YAML mapping values are alignable" }); return;
		}
		const relativeValueStart = pair.valueStart - starts[index]!                ;
		const relativeValueEnd   = pair.valueEnd - starts[index]!                  ;
		const colon              = text.indexOf(":", pair.keyEnd - starts[index]!) ;
		const keyStart           = pair.keyStart - starts[index]!                  ;
		if (
			   keyStart !== match.groups.indent.length
			|| text.slice(keyStart, pair.keyEnd - starts[index]!) !== match.groups.key
			|| colon < 0
			|| text.slice(colon + 1, relativeValueStart).trim() !== ""
		) {
			refusals.push({ line: index + 1, reason: "YAML value properties are not alignable" }); return;
		}
		const row = {
			line        : index                                                               ,
			parent      : pair.parent                                                         ,
			indent      : match.groups.indent                                                 ,
			key         : match.groups.key                                                    ,
			beforeColon : text.slice(pair.keyEnd - starts[index]!, colon)                     ,
			afterColon  : text.slice(colon + 1, relativeValueStart)                           ,
			tail        : text.slice(relativeValueStart, relativeValueEnd)                    ,
			suffix      : text.slice(relativeValueEnd, text.length - match.groups.eol.length) ,
			eol         : match.groups.eol
		};
		if (!/^[ \t]*$/u.test(row.beforeColon) || !/^[ \t]*$/u.test(row.afterColon) || `${row.indent}${row.key}${row.beforeColon}:${row.afterColon}${row.tail}${row.suffix}${row.eol}` !== text) {
			refusals.push({ line: index + 1, reason: "YAML row decomposition is not lossless horizontal whitespace" }); return;
		}
		rows.push(row);
	});
	return { rows, refusals };
}
