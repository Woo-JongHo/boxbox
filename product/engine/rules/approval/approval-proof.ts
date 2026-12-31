import type { Convention                   } from "@/engine/rules/conventions/conventions.ts"                     ;
import type { Decision, Example            } from "@/engine/rules/conventions/examples.ts"                        ;
import      { lookupKeyOf                  } from "@/engine/inspection/grouping/signature.ts"                     ;
import      { displayWidth, displayWidthAt } from "@/engine/core/measurement/display-width.ts"                    ;
import      { preservesTokens              } from "@/engine/languages/typescript/06_verify/token-preservation.ts" ;

export type ApprovalBundle = {
	readonly schemaVersion : 1                  ;
	readonly scopeKind     : "literal-file"     ;
	readonly file          : string             ;
	readonly convention    : Convention         ;
	readonly examples      : readonly Example[] ;
	readonly decision      : Decision           ;
	readonly document      : string             ;
};

const interfaceKey = lookupKeyOf("typescript", "InterfaceDeclaration", "interface-members", ["colon", "semicolon"]);
const limitation   = "Multiple members on one physical line are not an alignment table. Expanding them requires a separate structural edit.";

export const INTERFACE_RULE = {
	key             : interfaceKey                                             ,
	positiveFinding : "interface-members"                                      ,
	counterFinding  : "interface-members-compressed"                           ,
	counterexample  : "interface Compact { a: string; b: number; c: boolean }" ,
	limitation,
} as const;

const identifier = String.raw`[$_\p{ID_Start}][$\p{ID_Continue}]*`        ;
const name       = String.raw`[\t ]+(?:readonly[\t ]+)?${identifier}\??`  ;
const namedType  = String.raw`${identifier}(?:\.${identifier})*(?:\[\])*` ;

const propertyRow = new RegExp(
	String.raw`^(${name})[\t ]*(:[\t ]*${namedType})[\t ]*(;[\t ]*)$`,
	"u",
);

/** Check a bounded property-row witness, not arbitrary TypeScript source or a replacement for AST planning. */
function positiveWitness(before: string, after: string): boolean {
	if (
	        before === after
	    ||  before.length > 12_288
	    ||  after.length > 12_288
	    || !preservesTokens(before, after)
	) return false;
	const lines = before.split("\n");
	if (lines.length < 3) return false;

	const rows = [];
	for (const line of lines) {
		const row = propertyRow.exec(line);
		if (!row) return false;
		const [, property, type, tail] = row;
		rows.push({ name: property!, type: type!, tail: tail!, width: displayWidth(property!) });
	}

	const colon     = Math.max(...rows.map(row => row.width)) + 1;
	const ends      = rows.map(row => colon + displayWidthAt(row.type, colon));
	const semicolon = Math.max(...ends) + 1;
	const aligned = rows.map((row, index) => {
		const beforeColon     = " ".repeat(colon - row.width       ) ;
		const beforeSemicolon = " ".repeat(semicolon - ends[index]!) ;
		return row.name + beforeColon + row.type + beforeSemicolon + row.tail;
	});
	return aligned.join("\n") === after;
}

function isOwnedExample(example: Example, file: string): boolean {
	return   example.verdict === "after-better"
		  && positiveWitness(example.before, example.after)
		  && example.source.kind === "own-code"
		  && example.source.path === file
		  && example.asserts.before?.has?.includes(INTERFACE_RULE.positiveFinding) === true;
}

function isCounterexample(counter: Example, positive: Example): boolean {
	return   counter.verdict === "bad"
		  && counter.before === INTERFACE_RULE.counterexample
		  && counter.after === counter.before
		  && counter.before !== positive.before
		  && counter.before !== positive.after
		  && counter.source.kind === "synthetic"
		  && counter.asserts.before?.has?.includes(INTERFACE_RULE.counterFinding) === true
		  && counter.note === INTERFACE_RULE.limitation;
}

/** Both records must link exactly the two examples owned by this bundle. */
export function validateBundleProof(bundle: ApprovalBundle): void {
	const { convention, decision, examples, file } = bundle;
	const [positive, counter] = examples;
	const message = "approval bundle: invalid owned positive or counterexample proof";
	if (
	       !positive
	    || !counter
	    ||  examples.length !== 2
	    ||  positive.id     === counter.id
	) throw new Error(message);

	const linksBoth = (ids: readonly string[] = []) =>
		ids.length === 2 && ids.includes(positive.id) && ids.includes(counter.id);

	if (!linksBoth(convention.examples) || !linksBoth(decision.examples)) throw new Error(message);
	if (convention.key !== INTERFACE_RULE.key || convention.pattern !== "DESCRIBE") throw new Error(message);
	if (!isOwnedExample(positive, file) || !isCounterexample(counter, positive)) throw new Error(message);
}
