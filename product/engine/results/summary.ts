import type { Mode                 } from "@/engine/operations/mode.ts"  ;
import type {
              LifecycleEvent     ,
              LifecycleReceiptV2
                                   } from "@/engine/results/receipts.ts" ;

export function summarizeInspection(
	event       : string                        ,
	setting     : Mode                          ,
	tool        : string | undefined            ,
	files       : readonly string[]             ,
	checked     : LifecycleReceiptV2["checked"] ,
	unsupported : readonly string[]             ,
	deleted     : readonly string[]             ,
	aligned     : LifecycleReceiptV2["aligned"]
): LifecycleReceiptV2 {
	const failed = checked.some(item => item.result.summary.misaligned || item.result.summary.refused);

	const groups          = checked.reduce((total, item) => total + item.result.summary.groups, 0)    ;
	const suggested       = checked.reduce((total, item) => total + item.result.summary.suggested, 0) ;
	const filesWithGroups = checked.filter(item => item.result.summary.groups > 0).length             ;
	const state =
		  failed             ? "FAIL"
		: unsupported.length ? "UNSUPPORTED"
		: suggested          ? "SUGGEST"
		: groups             ? "PASS"
		: checked.length     ? "NO_GROUPS"
		: deleted.length     ? "DELETED_ONLY"
		: "NO_CHANGES";

	return {
		schemaVersion : 2                       ,
		event         : event as LifecycleEvent ,
		state                                   ,

		files       ,
		checked     ,
		unsupported ,
		deleted     ,
		coverage: {
			changedFiles     : files.length       ,
			checkedFiles     : checked.length     ,
			unsupportedFiles : unsupported.length ,
			deletedFiles     : deleted.length     ,
			filesWithGroups ,
			groups          ,
		},

		tool : tool ?? null  ,
		at   : new Date().toISOString() ,

		mode                  : setting ,
		aligned                         ,
		automaticFixPerformed : aligned.length > 0
	};
}
