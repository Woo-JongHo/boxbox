import type { PythonRow        } from "@/engine/inspection/languages/python/core/05_analysis.ts"   ;
import      {
              GAP            ,
              INDENT         ,
              NAME           ,
              TYPE           ,
              VALUE          ,
              isAnnotation   ,
              slotAt
                               } from "@/engine/inspection/languages/python/core/09_row-syntax.ts" ;
import type { RowProfile, Slot } from "@/engine/inspection/tables/table-engine.ts"                 ;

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
		const value      = valueSlot(code, masked, assigned, 4, 5)                                ;
		const name       = slotAt(code, assigned, 2)                                              ;
		const valueRange = assigned.indices![5]!                                                  ;
		const chained    = /(?<![=!<>:])=(?!=)/u.test(masked.slice(valueRange[0], valueRange[1])) ;
		const targetAxis = name.includes(".") ? "attribute" : chained ? "chain-target" : "name"   ;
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
		const lineStart = codeStarts[row.line]! - indents[row.line]!.length       ;
		const lineEnd   = lineStart + lines[row.line]!.replace(/\r$/u, "").length ;
		const suffix    = source.slice(row.end, lineEnd)                          ;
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
		const previous   = initializationRun.at(-1)?.row                                                            ;
		const sameSuite  = previous !== undefined && row.line === previous.line + 1 && row.owner === previous.owner ;
		const sameIndent = previous !== undefined && indents[row.line] === indents[previous.line]                   ;
		if (previous && (!sameSuite || !sameIndent)) flushInitializations();
		initializationRun.push({ row, profile });
	}
	flushInitializations();
	return initializationProfiles;
}

/** AST and token eligibility for mixed initialization rows in the shared CPython analysis. */
export const PYTHON_INITIALIZATION_CHECK = String.raw`def initialization_slots(n):
	if n.lineno != n.end_lineno: return None
	if isinstance(n, ast.Assign):
		if len(n.targets) != 1 or not isinstance(n.targets[0], ast.Name): return None
		target = n.targets[0]
		target_end = loc(target)[1]
		style = 'plain'
	elif isinstance(n, ast.AnnAssign):
		if not isinstance(n.target, ast.Name) or n.value is None or n.simple != 1: return None
		def reference(a):
			return isinstance(a, ast.Name) or isinstance(a, ast.Attribute) and reference(a.value)
		def annotation(a):
			if reference(a): return True
			if isinstance(a, ast.Subscript): return annotation(a.value) and annotation(a.slice)
			if isinstance(a, ast.Tuple): return bool(a.elts) and all(annotation(e) for e in a.elts)
			if isinstance(a, ast.BinOp) and isinstance(a.op, ast.BitOr): return annotation(a.left) and annotation(a.right)
			return isinstance(a, ast.Constant) and (isinstance(a.value, str) or a.value is None)
		if not annotation(n.annotation): return None
		target = n.target
		target_end = loc(n.annotation)[1]
		style = 'annotated'
	else: return None

	value = n.value
	zero_call = (
		isinstance(value, ast.Call)
		and isinstance(value.func, ast.Name)
		and not value.args
		and not value.keywords
	)
	def reference(v):
		return isinstance(v, ast.Name) or isinstance(v, ast.Attribute) and reference(v.value)
	def scalar(v):
		if isinstance(v, ast.Constant): return True
		if reference(v): return True
		return isinstance(v, ast.UnaryOp) and isinstance(v.op, (ast.UAdd, ast.USub)) and isinstance(v.operand, ast.Constant)
	flat_dict = (
		isinstance(value, ast.Dict)
		and bool(value.keys)
		and all(
			isinstance(k, ast.Constant)
			and isinstance(k.value, str)
			and scalar(v)
			for k, v in zip(value.keys, value.values)
		)
	)
	if not (zero_call or flat_dict): return None

	statement_start, statement_end = loc(n)
	target_start = statement_start
	value_start, value_end = loc(value)
	if loc(target)[0] != target_start or value_end != statement_end: return None
	if any(t[2] >= statement_end for t in line_tokens.get(n.lineno, [])): return None
	items = [t for t in line_tokens.get(n.lineno, []) if target_start <= t[2] and t[3] <= value_start]
	equals = [t for t in items if t[:2] == (token.OP, '=')]
	if len(equals) != 1: return None

	equal = equals[0]
	if any(target_end <= t[2] and t[3] <= equal[2] for t in items): return None
	return ['initialization', style, target_start, target_end, equal[2], equal[3], value_start, value_end]`;
