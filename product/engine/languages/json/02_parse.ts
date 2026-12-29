import type { Parsed, Row, StructuredRefusal } from "@/engine/contracts/mapping.ts";

const JSON_ROW = /^(?<indent>[ \t]*)(?<key>"(?:\\[\s\S]|[^"\\])*")(?<before>[ \t]*):(?<after>[ \t]*)(?<tail>"(?:\\[\s\S]|[^"\\])*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)(?<suffix>[ \t]*,?[ \t]*)(?<eol>\r?)$/u;

function jsonParents(source: string): readonly string[] {
	const parents : string[]                                   = [] ;
	const stack   : { kind: "object" | "array"; id: number }[] = [] ;
	let id = 0, line = 0, string = false, escaped = false;
	parents[0] = "root";
	for (const character of source) {
		if (character === "\n") { line += 1; parents[line] = stack.map(item => `${item.kind}:${item.id}`).join("/"); continue; }
		if (string) {
			if (escaped) escaped = false;
			else if (character === "\\") escaped = true;
			else if (character === '"') string = false;
			continue;
		}
		if (character === '"') string = true;
		else if (character === "{") stack.push({ kind: "object", id: ++id });
		else if (character === "[") stack.push({ kind: "array", id: ++id });
		else if (character === "}" || character === "]") stack.pop();
	}
	return parents;
}

export function parseJson(source: string): Parsed {
	JSON.parse(source);
	const parents = jsonParents(source), rows: Row[] = [], refusals: StructuredRefusal[] = [];
	source.split("\n").forEach((text, index) => {
		const match = JSON_ROW.exec(text);
		if (match?.groups) rows.push({
			line        : index                    ,
			parent      : parents[index] ?? "root" ,
			indent      : match.groups.indent      ,
			key         : match.groups.key         ,
			beforeColon : match.groups.before      ,
			afterColon  : match.groups.after       ,
			tail        : match.groups.tail        ,
			suffix      : match.groups.suffix      ,
			eol         : match.groups.eol
		});
		else if (/^\s*"/u.test(text) && text.includes(":")) refusals.push({ line: index + 1, reason: "only single-line scalar JSON properties are alignable" });
	});
	return { rows, refusals };
}
