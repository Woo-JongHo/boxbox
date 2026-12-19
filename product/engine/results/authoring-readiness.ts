import type { FileResult      } from "@/engine/results/file-result.ts"                 ;
import      { summarize       } from "@/engine/results/file-result.ts"                 ;
import type { AxisExpectation } from "@/engine/inspection/tables/axis-expectations.ts" ;

/** Source layout gate only; approval and behavioral verification have independent owners. */
export interface AuthoringReadiness {
	readonly status: "blocked" | "review-required" | "unverified" | "checked";
	readonly scope: "detected-source-boundaries";
	readonly unresolved: {
		readonly alignment   : number            ;
		readonly structural  : number            ;
		readonly advisory    : number            ;
		readonly refused     : number            ;
		readonly unsupported : number            ;
		readonly missingAxes : readonly string[] ;
		readonly unknownAxes : readonly string[] ;
	};
	readonly next: string;
}

/** Recomputed from the current source result; no completion marker or rule approval is persisted. */
export function authoringReadiness(result: FileResult, syntax: "valid" | "invalid" | "error", axes?: Pick<AxisExpectation, "missing" | "unknown">): AuthoringReadiness {
	const structural = result.groups.filter(group => group.kind === "structure" && group.state === "SUGGEST").length ;
	const summary    = summarize(result.groups)                                                                      ;
	const unresolved = {
		alignment   : summary.misaligned              ,
		structural  : structural                      ,
		advisory    : summary.suggested - structural  ,
		refused     : summary.refused                 ,
		unsupported : result.unsupported?.length ?? 0 ,
		missingAxes : axes?.missing ?? []             ,
		unknownAxes : axes?.unknown ?? []             ,
	};
	const pending = unresolved.alignment + unresolved.structural + unresolved.advisory + unresolved.refused + unresolved.unsupported + unresolved.missingAxes.length + unresolved.unknownAxes.length ;
	const status  = syntax !== "valid" ? "blocked" : pending ? "review-required" : result.groups.length ? "checked" : "unverified"                                                                   ;
	const next = status === "checked"
		? "Detected source boundaries are checked; separately verify behavior and performance. This is not whole-file compliance or write approval."
		: "Address findings or explicitly report retained/unverified ranges, then rerun check --source --authoring. Do not claim complete authoring coverage from zero misalignment or no detected groups.";
	return { status, scope: "detected-source-boundaries", unresolved, next };
}
