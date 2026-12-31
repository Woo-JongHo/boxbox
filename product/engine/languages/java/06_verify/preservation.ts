/** @file Validate Java alignment independently against both source versions. */

import      { parseJava } from "@/engine/languages/java/02_parse/source.ts"  ;
import      { tables    } from "@/engine/languages/java/03_detect/tables.ts" ;

/** Removes only eligible gaps from the comparison text and retains tokens and group locations. */
function snapshot(source: string) {
	const parsed = parseJava   (source) ;
	const lines  = source.split("\n"  ) ;
	const { runs } = tables(parsed, lines);
	for (const rows of runs) for (const row of rows) lines[row.line - 1] = row.left + row.right;

	return {
		text   : lines.join("\n")                                                 ,
		tokens : parsed.tokens                                                    ,
		groups : runs.map(rows => [rows[0]!.context, rows[0]!.line, rows.length]) ,
	};
}

/** Requires identical tokens, group contexts and text outside eligible gaps. Either parse can veto the edit. */
export function preservesJava(before: string, after: string): boolean {
	try {
		const left  = snapshot(before) ;
		const right = snapshot(after ) ;
		return left.text === right.text
			&& JSON.stringify(left.groups) === JSON.stringify(right.groups)
			&& left.tokens.length === right.tokens.length
			&& left.tokens.every((token, index) => {
				const other = right.tokens[index]!;
				return token.image === other.image && token.tokenType === other.tokenType;
			});
	} catch { return false; }
}
