import type { PythonRow        } from "@/engine/languages/python/02_parse/types.ts"  ;
import      {
              GAP            ,
              INDENT         ,
              NAME           ,
              TYPE           ,
              VALUE          ,
              isAnnotation   ,
              slotAt
                               } from "@/engine/languages/python/03_detect/rows.ts" ;
import type { RowProfile, Slot } from "@/engine/inspection/planning/table-engine.ts" ;

const ANNOTATED = new RegExp(`^${INDENT}${NAME}${GAP}:${GAP}${TYPE}${GAP}=${GAP}${VALUE}${GAP}$`, "du");

const DECLARED = new RegExp(`^${INDENT}${NAME}${GAP}:${GAP}${TYPE}$`, "du");

const ASSIGNED = new RegExp(`^${INDENT}${NAME}${GAP}=${GAP}${VALUE}${GAP}$`, "du");

/** If an opening paren, brace, bracket or continuation (\) remains in the mask, the row is a call, container, index or continuation row. */
function isUnsafe(masked: string): boolean {
	return /[(){}[\]]/.test(masked) || masked.includes("\\");
}

/** Cuts the value cell by source coordinates and refuses uncertain values. It must not be empty, start with = (== comparison), or contain ; or ,. */
function valueSlot(code: string, masked: string, match: RegExpExecArray, gapGroup: number, textGroup: number): Slot | null {
	const gapRange  = match.indices?.[gapGroup ] ;
	const textRange = match.indices?.[textGroup] ;
	if (!gapRange || !textRange)                               return null;
	const text = code.slice(textRange[0], textRange[1]);
	if (text.trim() === "" || text.startsWith("="))            return null;
	if (/[;,]/.test(masked.slice(textRange[0], textRange[1]))) return null;
	return {
		axis      : "value" ,
		text                ,
		gapBefore : code.slice(gapRange[0], gapRange[1])
	};
}

/**
 * Annotated assignment `name : Type = value` and field `name : Type`. The annotation may hold brackets, so the
 * call/container refusal applies to the value cell only.
 */
export function annotatedAssignmentProfile(code: string, masked: string): RowProfile | null {
	const annotated = ANNOTATED.exec(masked);
	if (annotated) {
		const typeRange  = annotated.indices![5]! ;
		const valueRange = annotated.indices![8]! ;
		if (slotAt(code, annotated, 9) !== ""                      ) return null;
		if (!isAnnotation(masked.slice(typeRange[0], typeRange[1]))) return null;
		if (isUnsafe(masked.slice(valueRange[0], valueRange[1]))   ) return null;
		const value = valueSlot(code, masked, annotated, 7, 8);
		if (!value)                                                  return null;
		return {
			indent : slotAt(code, annotated, 1),
			slots  : [
				{ axis : "name"  , text : slotAt(code, annotated, 2) , gapBefore : ""                         },
				{ axis : "colon" , text : ":"                        , gapBefore : slotAt(code, annotated, 3) },
				{ axis : "type"  , text : slotAt(code, annotated, 5) , gapBefore : slotAt(code, annotated, 4) },
				{ axis : "equal" , text : "="                        , gapBefore : slotAt(code, annotated, 6) },
				value,
			],
		};
	}

	const declared = DECLARED.exec(masked);
	if (declared) {
		const typeRange = declared.indices![5]!;
		if (!isAnnotation(masked.slice(typeRange[0], typeRange[1]))) return null;
		return {
			indent : slotAt(code, declared, 1),
			slots  : [
				{ axis : "name"  , text : slotAt(code, declared, 2) , gapBefore : ""                        },
				{ axis : "colon" , text : ":"                       , gapBefore : slotAt(code, declared, 3) },
				{ axis : "type"  , text : slotAt(code, declared, 5) , gapBefore : slotAt(code, declared, 4) },
			],
		};
	}
	return null;
}

export function assignmentProfile(code: string, masked: string): RowProfile | null {
	if (isUnsafe(masked)) return null;

	const assigned = ASSIGNED.exec(masked);
	if (assigned) {
		if (slotAt(code, assigned, 6) !== "") return null;
		const value      = valueSlot(code, masked, assigned, 4, 5);
		const name       = slotAt(code, assigned, 2);
		const valueRange = assigned.indices![5]!;
		const chained    = /(?<![=!<>:])=(?!=)/u.test(masked.slice(valueRange[0], valueRange[1]));
		const targetAxis = name.includes(".") ? "attribute" : chained ? "chain-target" : "name";
		if (!value) return null;
		return {
			indent : slotAt(code, assigned, 1),
			slots  : [
				{ axis : targetAxis , text : name , gapBefore : ""                        },
				{ axis : "equal"    , text : "="  , gapBefore : slotAt(code, assigned, 3) },
				value,
			],
		};
	}

	return null;
}

/** Collect eligible mixed initializations within one contiguous suite. */
export function collectInitializationProfiles(
	source     : string               ,
	rows       : readonly PythonRow[] ,
	lines      : readonly string[]    ,
	codeStarts : readonly number[]    ,
	indents    : readonly string[]
): ReadonlyMap<number, RowProfile> {
	const initializationProfiles = new Map<number, RowProfile>()                                                                 ;
	const initializationProfile = (row: PythonRow): RowProfile | null => {
		const data = row.initialization;
		if (!data) return null;
		const lineStart = codeStarts[row.line]! - indents[row.line]!.length;
		const lineEnd   = lineStart + lines[row.line]!.replace(/\r$/u, "").length;
		const suffix    = source.slice(row.end, lineEnd);
		if (suffix !== "" && !/^[ \t]*#/u.test(suffix)) return null;

		return {
			indent : indents[row.line]! ,
			slots: [
				{ axis : "initialization-target" , text : source.slice(data.target.start, data.target.end) , gapBefore : ""                                              },
				{ axis : "equal"                 , text : "="                                              , gapBefore : source.slice(data.target.end, data.equal.start) },
				{ axis : "initialization-value"  , text : source.slice(data.value.start, data.value.end)   , gapBefore : source.slice(data.equal.end, data.value.start)  },
			],
		};
	};
	type InitializationCandidate = { readonly row: PythonRow; readonly profile: RowProfile };
	let initializationRun: InitializationCandidate[] = [];
	const flushInitializations = (): void => {
		const styles = new Set(initializationRun.map(candidate => candidate.row.initialization!.style));
		if (styles.size === 2) for (const candidate of initializationRun) initializationProfiles.set(candidate.row.line, candidate.profile);
		initializationRun = [];
	};
	const initializationRows = rows
		.filter(row => row.kind === "statement" && row.initialization && row.start === codeStarts[row.line])
		.sort((left, right) => left.line - right.line);
	for (const row of initializationRows) {
		const profile = initializationProfile(row);
		if (!profile) {
			flushInitializations();

			continue;
		}
		const previous   = initializationRun.at(-1)?.row;
		const sameSuite  = previous !== undefined && row.line === previous.line + 1 && row.owner === previous.owner;
		const sameIndent = previous !== undefined && indents[row.line] === indents[previous.line];
		if (previous && (!sameSuite || !sameIndent)) flushInitializations();
		initializationRun.push({ row, profile });
	}
	flushInitializations();
	return initializationProfiles;
}
