import type { ResultGroup            } from "@/engine/contracts/file-result.ts"                ;
import      { PYTHON_STRUCTURE_KINDS } from "@/engine/languages/python/03_detect/structure.ts" ;
import      {
              PYTHON_ROW_KINDS      ,
              PythonSourceSyntaxError
                                      } from "@/engine/languages/python/02_parse/types.ts"     ;
import type {
              PythonAnalysis        ,
              PythonAssignment      ,
              PythonLayout          ,
              PythonRow             ,
              PythonToken
                                      } from "@/engine/languages/python/02_parse/types.ts"     ;

const KINDS = new Set(PYTHON_ROW_KINDS);

const integer = (value: unknown): value is number =>
	Number.isSafeInteger(value) && (value as number) >= 0;
function range(a: unknown, b: unknown, length: number): a is number {
	return    integer(a)
	       && integer(b)
	       && a < b
	       && b <= length;
}
function fail(): never { throw new Error("Python source analysis returned an invalid response"); }

export function decodeAnalysis(source: string, response: string): PythonAnalysis {
	let value: any;
	try { value = JSON.parse(response); } catch { fail(); }
	if (!value || typeof value !== "object" || value.version !== 1) fail();
	if (value.status === "syntax-invalid") throw new PythonSourceSyntaxError("Python source is invalid");
	if (
	        value.status               !== "ok"
	    ||  value.sourceLength         !== source.length
	    || !Array.isArray(value.pythonVersion)
	    ||  value.pythonVersion.length !== 3
	    || !value.pythonVersion.every(integer)
	    ||  value.pythonVersion[0]     !== 3
	    || !Array.isArray(value.owners)
	    || !Array.isArray(value.rows)
	    || !Array.isArray(value.tokens)
	    || !Array.isArray(value.formatted)
	) fail();
	const owners = value.owners.map((o: unknown, index: number) => {
		if (
		       !Array.isArray(o)
		    ||  o.length    !== 4
		    ||  o[0]        !== index
		    ||  typeof o[1] !== "string"
		    ||  typeof o[2] !== "string"
		    || !KINDS.has(o[3])
		) fail();
		const allowed = ["statement", "import-from", "return-guard"].includes(o[3]) ? [
				"Module",
				"FunctionDef",
				"AsyncFunctionDef",
				"ClassDef",
				"If",
				"For",
				"AsyncFor",
				"While",
				"With",
				"AsyncWith",
				"Try",
				"TryStar",
				"ExceptHandler",
				"match_case"
			].includes(o[1]) && ["body", "orelse", "finalbody"].includes(o[2])
			: o[3] === "bundle" ? ["List", "Tuple"].includes(o[1]) && o[2] === "elts"
			: o[3] === "keyword" ? o[1] === "Call" && o[2] === "keywords"
			: o[3] === "parameter" ? o[1] === "arguments" && o[2] === "parameters"
			: o[3] === "positional" ? o[1] === "Call" && o[2] === "args" || ["List", "Tuple"].includes(o[1]) && o[2] === "elts"
			: o[1] === "Dict" && o[2] === "entries";
		if (!allowed) fail();
		return o;
	});
	const lines             = source.split("\n") ;
	const offsets: number[] = []                 ;
	let off                 = 0                  ;
	for (const line of lines) {
		offsets.push(off);

		off += line.length + 1;
	}
	const rows: PythonRow[] = value.rows.map((r: unknown) => {
		if (
		       !Array.isArray(r)
		    || ![5, 6].includes(r.length)
		    || !integer(r[0])
		    ||  r[0] >= lines.length
		    || !integer(r[1])
		    ||  r[1] >= owners.length
		    || !KINDS.has(r[2])
		    ||  owners[r[1]]![3] !== r[2]
		    || !range(r[3], r[4], source.length)
		) fail();
		if (r[3] < offsets[r[0]]! || r[4] > offsets[r[0]]! + lines[r[0]]!.replace(/\r$/u, "").length) fail();
		const special        = r[2] === "import-from" || r[2] === "return-guard";
		const initialization = r[2] === "statement" && r.length === 6 && Array.isArray(r[5]) && r[5][0] === "initialization";
		const expectedLength = special || initialization ? 6 : 5;
		if (r.length !== expectedLength) fail();
		let slots: { axis: string; start: number; end: number }[] | undefined;
		if (special && r[5] !== null) {
			const axes = r[2] === "import-from" ? ["from", "module", "import", "names"] : ["if", "condition", "colon", "return", "value"];
			if (!Array.isArray(r[5]) || r[5].length !== axes.length) fail();
			let previous = r[3];
			slots = r[5].map((slot: unknown, index: number) => {
				if (
					   !Array.isArray(slot)
					||  slot.length !== 3
					||  slot[0]     !== axes[index]
					|| !range(slot[1], slot[2], source.length)
					||  slot[1] < previous
					||  slot[2] > r[4]
					|| !/^[ \t]*$/u.test(source.slice(previous, slot[1]))
				) fail();
				if (index === 0 && slot[1] !== r[3]) fail();
				const keyword = ({ from: "from", import: "import", if: "if", return: "return", colon: ":" } as Record<string, string>)[slot[0]];
				if (keyword !== undefined && source.slice(slot[1], slot[2]) !== keyword) fail();
				previous = slot[2];
				return { axis: slot[0], start: slot[1], end: slot[2] };
			});
			if (previous !== r[4]) fail();
		}
		let initializationData: PythonRow["initialization"];
		if (initialization) {
			const data = r[5];
			if (
			        data.length !== 8
			    || !["plain", "annotated"].includes(data[1])
			    || !range(data[2], data[3], source.length)
			    || !range(data[4], data[5], source.length)
			    || !range(data[6], data[7], source.length)
			    ||  data[2] !== r[3]
			    ||  data[3] > data[4]
			    ||  source.slice(data[4], data[5]) !== "="
			    || !/^[ \t]*$/u.test(source.slice(data[3], data[4]))
			    || !/^[ \t]*$/u.test(source.slice(data[5], data[6]))
			    ||  data[7] !== r[4]
			) fail();
			initializationData = {
				style  : data[1]                          ,
				target : { start: data[2], end: data[3] } ,
				equal  : { start: data[4], end: data[5] } ,
				value  : { start: data[6], end: data[7] } ,
			};
		}
		return {
			line      : r[0]             ,
			owner     : r[1]             ,
			ownerType : owners[r[1]]![1] ,
			kind      : r[2]             ,
			start     : r[3]             ,
			end       : r[4]             ,
			...(slots === undefined ? {} : { slots }),
			...(initializationData === undefined ? {} : { initialization: initializationData }),
		};
	});
	let prev = 0;
	const tokens: PythonToken[] = value.tokens.map((t: unknown) => {
		if (
		       !Array.isArray(t)
		    ||  t.length !== 3
		    || !integer(t[0])
		    || !range(t[1], t[2], source.length)
		    ||  t[1] < prev
		) fail();
		prev = t[2];

		return {
			type  : t[0] ,
			start : t[1] ,
			end   : t[2]
		};
	});
	prev = 0;
	const formatted: { start: number; end: number }[] = value.formatted.map((r: unknown) => {
		if (
		       !Array.isArray(r)
		    ||  r.length !== 2
		    || !range(r[0], r[1], source.length)
		    ||  r[0] < prev
		) fail();
		prev = r[1];

		return { start: r[0], end: r[1] };
	});
	// Both validated sequences are sorted and non-overlapping. Coalesce each outer formatted
	// range into one original-source slice and reject any token crossing its boundary.
	const segments: PythonToken[] = [] ;
	let formatIndex               = 0  ;
	for (const token of tokens) {
		while (formatIndex < formatted.length && formatted[formatIndex]!.end <= token.start) {
			segments.push({ ...formatted[formatIndex++]!, type: -1 });
		}
		const outer = formatted[formatIndex];
		if (outer && token.start < outer.end && token.end > outer.start) {
			if (token.start < outer.start || token.end > outer.end) fail();
		} else segments.push(token);
	}
	while (formatIndex < formatted.length) segments.push({ ...formatted[formatIndex++]!, type: -1 });
	return {
		rows                                                       ,
		tokens                                                     ,
		formatted                                                  ,
		layout          : parsePythonLayout(source, value, owners) ,
		unsafeEditLines : edits => edits
			.filter(e => !safeEdit(source, lines, offsets, segments, e.index, e.after))
			.map(e => e.index)
	};
}

/** Conservative whitespace gap test; all spelling comes from original source slices. */
function safeEdit(source: string, lines: string[], offsets: number[], segments: readonly PythonToken[], index: number, after: string): boolean {
	if (!integer(index) || index >= lines.length || /\r(?!$)|\n/u.test(after))                return false;
	const before = lines[index]!        ,
	      start  = offsets[index]!      ,
	      end    = start + before.length;
	if ((before.endsWith("\r")) !== after.endsWith("\r")                                    ) return false;
	if ((before.match(/^[ \t]*/u)?.[0] ?? "") !== (after.match(/^[ \t]*/u)?.[0] ?? "")      ) return false;
	if ((before.match(/[ \t]*\r?$/u)?.[0] ?? "") !== (after.match(/[ \t]*\r?$/u)?.[0] ?? "")) return false;
	// Find the first segment whose end is after this physical line's start.
	let low = 0, high = segments.length;
	while (low < high) {
		const middle = Math.floor((low + high) / 2);
		if (segments[middle]!.end <= start) low = middle + 1;
		else high = middle;
	}
	const intersect: PythonToken[] = [];
	for (let i = low; i < segments.length && segments[i]!.start < end; i += 1) intersect.push(segments[i]!);
	if (intersect.some(t => t.start < start || t.end > end) || intersect.length === 0) return false;
	let cursor   = 0 ,
	    old      = 0 ,
	    previous = "";
	for (const t of intersect) {
		const a    = t.start - start             ,
		      b    = t.end - start               ,
		      gap  = before.slice(old, a)        ,
		      text = source.slice(t.start, t.end);
		if (!/^[ \t]*$/u.test(gap)         ) return false;
		const match   = /^[ \t]*/u.exec(after.slice(cursor))!;
		const nextGap = match[0];

		cursor += nextGap.length;
		if (old === 0 && gap !== nextGap   ) return false;
		if (
		        gap.length
		    && !nextGap.length
		    && !/^[,:\]\)}]$/u.test(text)
		    && !/^[([{]$/u.test(previous)
		) return false;
		if (!after.startsWith(text, cursor)) return false;
		cursor += text.length;
		old = b;
		previous = text;
	}
	return before.slice(old) === after.slice(cursor);
}

/** Validate the internal wire response before admitting ranges into grouping or reporting. */
function parsePythonLayout(source: string, value: any, owners: readonly any[]): PythonLayout {
	const lines   = source.split("\n") ;
	const offsets = [0]                ;
	for (const line of lines) offsets.push(offsets.at(-1)! + line.length + 1);

	const fail     = (): never => { throw new Error("Python source analysis returned invalid layout evidence"); } ;
	const integer  = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0                   ;
	const interval = (a: unknown, b: unknown): boolean => integer(a) && integer(b) && a < b && b <= source.length ;

	if (!Array.isArray(value.assignments) || !Array.isArray(value.suggestions)) fail();

	const assignments: PythonAssignment[] = value.assignments.map((row: any) => {
		if (!Array.isArray(row) || row.length !== 7) fail();
		const [line, endLine, owner, start, end, reason, slots] = row;
		if (!integer(line) || !integer(endLine) || line > endLine || endLine >= lines.length
			|| !integer(owner) || owners[owner]?.[3] !== "statement" || !interval(start, end)
			|| start < offsets[line]! || start >= offsets[line + 1]! || end > offsets[endLine + 1]! - 1
			|| typeof reason !== "string" || slots === null && reason === "") fail();
		if (slots !== null) {
			if (
			       !Array.isArray(slots)
			    ||  slots.length !== 6
			    ||  line         !== endLine
			    ||  reason       !== ""
			) fail();
			const [ta, tb, ea, eb, va, vb] = slots;
			if (!interval(ta, tb) || !interval(ea, eb) || !interval(va, vb)
				|| ta !== start || vb !== end || tb > ea || eb > va
				|| !/^[_\p{ID_Start}][_\p{ID_Continue}]*$/u.test(source.slice(ta, tb))
				|| source.slice(ea, eb) !== "="
				|| !/^[ \t]*$/u.test(source.slice(tb, ea)) || !/^[ \t]*$/u.test(source.slice(eb, va))) fail();
		}
		return { line, endLine, owner, start, end, reason, slots };
	});

	const suggestions: ResultGroup[] = value.suggestions.map((row: any) => {
		if (!Array.isArray(row) || row.length !== 5) fail();
		const [line, endLine, rows, semanticKind, reason] = row;
		if (!integer(line) || !integer(endLine) || line > endLine || endLine >= lines.length
			|| !integer(rows) || rows < 2 || !["semicolon-statements", "compact-keyword-call", ...PYTHON_STRUCTURE_KINDS].includes(semanticKind)
			|| typeof reason !== "string" || reason === "") fail();
		return { kind: "structure", startLine: line + 1, endLine: endLine + 1, rows, axes: [], state: "SUGGEST", edits: 0, semanticKind, reason };
	});

	return { assignments, suggestions };
}
