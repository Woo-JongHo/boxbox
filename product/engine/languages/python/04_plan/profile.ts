import      { callEnvelopes            } from "@/engine/languages/python/04_plan/call-envelopes.ts"        ;
import type { CodeSyntax, LineProfiler } from "@/engine/inspection/planning/table-engine.ts"               ;
import      { pythonStringRanges       } from "@/engine/languages/python/06_verify/string-ranges.ts"       ;
import      { assignmentEnvelopes      } from "@/engine/languages/python/03_detect/assignment-envelope.ts" ;
import      { preparePython            } from "@/engine/languages/python/03_detect/prepare.ts"             ;
import      { profilePython            } from "@/engine/languages/python/03_detect/classify.ts"            ;

export const PYTHON_SYNTAX: CodeSyntax = {
	protectedRanges : pythonStringRanges ,
	lineComments    : ["#"]              ,
	blockComments   : []                 ,
	strings       : [
		{ open : '"""' , close : '"""' , escape : true },
		{ open : "'''" , close : "'''" , escape : true },
		{ open : '"'   , close : '"'   , escape : true },
		{ open : "'"   , close : "'"   , escape : true },
	],
};

export const PYTHON_ALIGNER: LineProfiler = {
	prepareSource      : preparePython ,
	planLeadingColumns : callEnvelopes ,
	language           : "python"      ,
	syntax             : PYTHON_SYNTAX ,
	// cell/arg axes of bundle rows are followed by a comma or the close slot, so aligning them never creates trailing whitespace.
	columnAxes    : ["name", "attribute", "chain-target", "initialization-target", "key", "type", "documented-type", "value", "cell", "arg", "module", "condition"],
	// Colon and equal get one space after the longest cell (`name : type = value`), matching the TypeScript tables;
	// comma attaches to the cell. Bundle rows attach the
	// first cell to the opening bracket and attach close too, so the closing bracket shares the last cell's width.
	// The call layer's wrapped bundle attaches its brackets to the call the same way.
	canonicalGaps : {
		name                    : " " ,
		attribute               : " " ,
		"chain-target"          : " " ,
		"initialization-target" : " " ,
		key                     : " " ,
		type                    : " " ,
		value                   : " " ,

		colon : " " ,
		equal : " " ,
		comma : ""  ,

		cell : ""  ,
		arg  : " " ,

		"open[" : "" ,
		"open(" : "" ,
		"open{" : "" ,

		"close]" : "" ,
		"close)" : "" ,
		"close}" : ""
	},
	// A field without a default and a field with one are the same role: `name : type` joins `name : type = value`.
	prefixRuns : true,
	// A parameter list's trailing comma closes every row; it forms its own column after the longest row.
	terminalAxes : ["comma"],
	// `*,` and `/,` mark keyword-only and positional-only parameters inside one parameter table.
	transparentRow : (masked: string): boolean => /^[ \t]*[*/][ \t]*,$/u.test(masked),

	profile : profilePython       ,
	project : assignmentEnvelopes ,
};
