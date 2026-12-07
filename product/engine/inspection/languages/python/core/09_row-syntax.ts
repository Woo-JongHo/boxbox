export const INDENT = "([ \\t]*)"                                              ;
export const NAME   = "([A-Za-z_][A-Za-z0-9_]*(?:\\.[A-Za-z_][A-Za-z0-9_]*)*)" ;
export const TYPE   = "([A-Za-z_\"'][^=(){};:\\\\]*?)"                         ;
export const GAP    = "(\\s*)"                                                 ;
export const VALUE  = "(.+?)"                                                  ;

/**
 * An annotation cell is one cell: dotted names, `[...]` subscripts, `|` unions and quoted forward references.
 * Commas belong to it only inside brackets, so a parameter or dictionary row never parses as a field.
 */
export function isAnnotation(masked: string): boolean {
	let depth = 0;
	for (const character of masked) {
		if      (character === "[")                depth += 1;
		else if (character === "]")                depth -= 1;
		else if (character === "," && depth === 0) return false;
		if (depth < 0) return false;
	}
	return depth === 0 && !/\s$/u.test(masked);
}

export function slotAt(code: string, match: RegExpExecArray, group: number): string {
	const range = match.indices?.[group];
	return range ? code.slice(range[0], range[1]) : "";
}
