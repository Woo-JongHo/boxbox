import      { inspectFile             } from "@/engine/pipeline/03_detect.ts"                                  ;
import      { evaluateDetected        } from "@/engine/rules/registry/registry.ts"                             ;
import      {
              authoringGuide       ,
              columnSetGuide       ,
              cssColumnSetGuide    ,
              javaColumnSetGuide   ,
              pythonColumnSetGuide
                                     } from "@/engine/rules/registry/authoring-guide.ts"                              ;
import      { resolveConfig           } from "@/engine/operations/config.ts"                                   ;
import      { AXIS_NOTES, KIND_AXES   } from "@/engine/languages/typescript/03_detect/grid-kinds.ts"           ;
import      { TYPE_SCRIPT_IMPORT_AXES } from "@/engine/languages/typescript/03_detect/imports/declarations.ts" ;
import type { FileWorkflowRequest     } from "@/engine/workflow/file-request.ts"                               ;
import      { CommandError            } from "@/engine/workflow/file-request.ts"                               ;
import      { approvalContext         } from "@/engine/rules/approval/approval-context.ts"                     ;

export async function guideFile(parsed: FileWorkflowRequest, root: string) {
	const config = resolveConfig(root).effective;
	if (!config.languages.includes(parsed.language)) throw new CommandError("LANGUAGE_DISABLED", `${parsed.language} is not enabled by the effective configuration`);
	if (parsed.authoring) {
		const context = approvalContext(root                                                                   ) ;
		const advice  = authoringGuide (context.registry, parsed.file, parsed.language, context.resolveDocument) ;
		if (approvalContext(root).fingerprint !== context.fingerprint) throw new Error("configuration or approval data changed while preparing guidance");
		if (parsed.brief) {
			const rules = advice.rules.map(({ id, key }) => ({ id, key }));
			const columns = rules.map(({ key }) => {
				const [, , , kind, axes] = key.split("|");

				return { kind, columns: axes?.split(">") ?? [] };
			});
			const guidance = "Keep same-role rows together. Identify matching syntax boundaries and use minimum column widths.";
			const output = {
				schemaVersion: 1, tool: "boxbox", command: "guide", basis: "authoring" as const, brief: true as const, ok: rules.length > 0,
				file: parsed.file, language: parsed.language, rules, columns, guidance, verification: "not-run", writeAuthorized: false,
			};
			return output;
		}
		const approvedKeys = advice.rules.map(rule => rule.key);
		const sets = parsed.language === "typescript" ? columnSetGuide(
			{ ...KIND_AXES, "import-declarations": { gap: Object.keys(TYPE_SCRIPT_IMPORT_AXES), insert: [] } },
			{ ...TYPE_SCRIPT_IMPORT_AXES, ...AXIS_NOTES }                                                     ,
			approvedKeys
		)
			: parsed.language === "python" ? pythonColumnSetGuide(approvedKeys)
			: parsed.language === "css" ? cssColumnSetGuide(approvedKeys)
			: parsed.language === "java" ? javaColumnSetGuide(approvedKeys)
			: { columnSets: [], axisNotes: {} };
		const output = {
			schemaVersion: 1, tool: "boxbox", command: "guide", basis: "authoring" as const, ok: advice.rules.length > 0,
			file: parsed.file, language: parsed.language, verification: "not-run", writeAuthorized: false, ...advice, ...sets,
		};
		return output;
	}
	const { result: inspected } = await inspectFile(parsed, root) ;
	const context   = approvalContext(root)           ;
	const evaluated = evaluateDetected(
		context.registry,
		inspected.groups
			.filter(group => group.state === "PASS" || group.state === "FIXABLE")
			.map(group => ({
				language : inspected.language ,
				context  : group.context      ,
				kind     : group.kind         ,
				axes     : group.axes         ,
				file     : parsed.file
			})),
		context.resolveDocument
	);
	const approved    = evaluated.filter(item => item.result.status === "approved" && item.result.writable);
	const guides      = [...new Map(approved.flatMap(item => item.result.guide).map(example => [example.id, example])).values()];
	const conventions = [...new Set(approved.flatMap(item => item.result.conventionId ? [item.result.conventionId] : []))].sort();
	const output = {
		schemaVersion : 1                 ,
		tool          : "boxbox"          ,
		command       : "guide"           ,
		ok            : guides.length > 0 ,
		file          : parsed.file       ,
		language      : parsed.language   ,
		conventions,
		guides
	} ;
	return output;
}
