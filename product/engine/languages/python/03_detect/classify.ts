/**
 * Python line profiler. Structure is judged on `masked` (string contents and comments blanked), and cell text
 * is sliced from `code` at the same coordinates (match.indices from the /d flag). Additional statement boundaries
 * below come only from the prepared source's validated AST/token intervals.
 *
 * Table forms:
 * 1. Annotated assignment `name: Type = value` → name, colon, type, equal, value
 * 2. Class field          `name: Type`         → name, colon, type
 * 3. Dictionary row       `"key": value[,]`    → key (with quotes), colon, value, optional comma
 * 4. Plain assignment     `name = value`       → name, equal, value
 * 5. Bundle row           `["a", 1, "x"],`     → cell/arg columns with open, comma, close separators
 * 6. Assigned call row    `name = call(a, b)`  → name, equal, call cell (callee in the axis name), argument cells;
 *                                                one flat bundle argument folds its cells inside the call
 * 7. From-import row      `from module import names` → from, module, import, opaque names
 * 8. Return guard         `if condition: return value` → if, opaque condition, colon, return, opaque value
 *
 * Refused (null) when uncertain: bracket syntax outside the specialized profiles; rows ending in a continuation (\);
 * decorator, def and class rows; control-flow/import rows outside the bounded AST-backed forms; empty values or
 * values starting with =; unsupported statement
 * separators and top-level value commas; rows with trailing whitespace.
 * Quoted dictionary values remain opaque balanced expressions and may omit the final entry comma.
 * A separate bounded outer expression projection compares unclaimed simple assignments, including ordinary strings,
 * without decomposing their RHS. Unsupported imports, guards and unprofiled comma-row runs are reported separately.
 * Its distinct assignment-value axis never inherits approval for the detailed value axis.
 * Refusal is safe; misrecognition is dangerous.
 */
import type { RowProfile, Slot                              } from "@/engine/inspection/planning/table-engine.ts"    ;
import      { assignedCallProfile, bundleProfile            } from "@/engine/languages/python/03_detect/calls.ts"       ;
import      { annotatedAssignmentProfile, assignmentProfile } from "@/engine/languages/python/03_detect/assignments.ts" ;
import      {
              GAP                                         ,
              INDENT                                      ,
              NAME                                        ,
              TYPE                                        ,
              VALUE                                       ,
              isAnnotation                                ,
              slotAt
                                                           } from "@/engine/languages/python/03_detect/rows.ts"       ;

const QUOTED = "(\"[^\"]*\"|'[^']*')";

/**
 * A single expression cell: brackets balance and no comma sits outside them, so the cell is one
 * expression such as `len(rows)` or `(KEY,)`. Continuations and statement separators are refused.
 */
function isValueCell(masked: string): boolean {
	let depth = 0;
	for (const character of masked) {
		if      ("([{".includes(character))        depth += 1;
		else if (")]}".includes(character))        depth -= 1;
		else if (character === "," && depth === 0) return false;
		if (depth < 0) return false;
	}
	return    depth         === 0
		  &&  masked.trim() !== ""
		  && !masked.startsWith("=")
		  && !/[;\\]/u.test(masked)
		  && !/\s$/u.test(masked);
}

/** Statement starts that cannot be table rows — control flow, declarations, imports. match/case are soft keywords and excluded. */
const RESERVED_START = /^(?:if|elif|else|for|while|try|except|finally|with|def|class|return|raise|import|from|pass|break|continue|lambda|yield|assert|del|global|nonlocal|async|await)\b/;

const DICT_ROW = new RegExp(`^${INDENT}${QUOTED}${GAP}:${GAP}${VALUE}${GAP}(,)?$`              , "du") ;

/** Rows ending in a top-level `,`: parameters `name : Type [= default],` and keyword arguments `name = value,`. */
const PARAMETER_DEFAULT = new RegExp(`^${INDENT}${NAME}${GAP}:${GAP}${TYPE}${GAP}=${GAP}${VALUE}${GAP},$`, "du") ;
const PARAMETER         = new RegExp(`^${INDENT}${NAME}${GAP}:${GAP}${TYPE}${GAP},$`                     , "du") ;
const KEYWORD           = new RegExp(`^${INDENT}([A-Za-z_][A-Za-z0-9_]*)${GAP}=${GAP}${VALUE}${GAP},$`   , "du") ;

/** Parameter and keyword-argument rows. The trailing comma is the row's terminal cell. */
function commaRowProfile(code: string, masked: string): RowProfile | null {
	const cell  = (match: RegExpExecArray, group: number): string => masked.slice(match.indices![group]![0], match.indices![group]![1]);
	const comma = (match: RegExpExecArray, gap: number): Slot     => ({
		axis      : "comma" ,
		text      : ","     ,
		gapBefore : slotAt(code, match, gap)
	});

	const withDefault = PARAMETER_DEFAULT.exec(masked);
	if (withDefault && isAnnotation(cell(withDefault, 5)) && isValueCell(cell(withDefault, 8))) {
		return {
			indent : slotAt(code, withDefault, 1),
			slots  : [
				{ axis : "name"  , text : slotAt(code, withDefault, 2) , gapBefore : ""                           },
				{ axis : "colon" , text : ":"                          , gapBefore : slotAt(code, withDefault, 3) },
				{ axis : "type"  , text : slotAt(code, withDefault, 5) , gapBefore : slotAt(code, withDefault, 4) },
				{ axis : "equal" , text : "="                          , gapBefore : slotAt(code, withDefault, 6) },
				{ axis : "value" , text : slotAt(code, withDefault, 8) , gapBefore : slotAt(code, withDefault, 7) },
				comma(withDefault, 9),
			],
		};
	}

	const parameter = PARAMETER.exec(masked);
	if (parameter && isAnnotation(cell(parameter, 5))) {
		return {
			indent : slotAt(code, parameter, 1),
			slots  : [
				{ axis : "name"  , text : slotAt(code, parameter, 2) , gapBefore : ""                         },
				{ axis : "colon" , text : ":"                        , gapBefore : slotAt(code, parameter, 3) },
				{ axis : "type"  , text : slotAt(code, parameter, 5) , gapBefore : slotAt(code, parameter, 4) },
				comma(parameter, 6),
			],
		};
	}

	const keyword = KEYWORD.exec(masked);
	if (keyword && isValueCell(cell(keyword, 5))) {
		return {
			indent : slotAt(code, keyword, 1),
			slots  : [
				{ axis : "name"  , text : slotAt(code, keyword, 2) , gapBefore : ""                       },
				{ axis : "equal" , text : "="                      , gapBefore : slotAt(code, keyword, 3) },
				{ axis : "value" , text : slotAt(code, keyword, 5) , gapBefore : slotAt(code, keyword, 4) },
				comma(keyword, 6),
			],
		};
	}
	return null;
}

export function profilePython(code: string, masked: string): RowProfile | null {
	const trimmed = masked.trim();
	if (trimmed === "" || trimmed.startsWith("@") || RESERVED_START.test(trimmed)) return null;
	// Bundle rows keep their brackets, so decompose them before plain assignments. Assigned call rows decompose
	// into the call cell and its argument cells the same way. Dictionary values below also admit balanced brackets;
	// the plain assignment check refuses remaining bracket syntax after these specialized profiles have had their turn.
	const bundle = bundleProfile(code, masked);
	if (bundle)       return bundle;
	const assignedCall = assignedCallProfile(code, masked);
	if (assignedCall) return assignedCall;
	const commaRow = commaRowProfile(code, masked);
	if (commaRow)     return commaRow;
	const typed = annotatedAssignmentProfile(code, masked);
	if (typed)        return typed;

	const dictRow = DICT_ROW.exec(masked);
	if (dictRow) {
		const range = dictRow.indices?.[5];
		if (!range || !isValueCell(masked.slice(range[0], range[1]))) return null;

		const slots: Slot[] = [
			{ axis : "key"   , text : slotAt(code, dictRow, 2)       , gapBefore : ""                       },
			{ axis : "colon" , text : ":"                            , gapBefore : slotAt(code, dictRow, 3) },
			{ axis : "value" , text : code.slice(range[0], range[1]) , gapBefore : slotAt(code, dictRow, 4) },
		];
		if (dictRow[7]) slots.push({
			axis      : "comma" ,
			text      : ","     ,
			gapBefore : slotAt(code, dictRow, 6)
		});

		return {
			indent               : slotAt(code, dictRow, 1) ,
			slots                                           ,
			optionalTerminalAxis : "comma"
		};
	}

	return assignmentProfile(code, masked);
}
