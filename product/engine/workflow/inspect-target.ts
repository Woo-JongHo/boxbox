import      { inspectFile                       } from "@/engine/pipeline/03_detect.ts"              ;
import      { createHash                        } from "node:crypto"                                 ;
import      { sep                               } from "node:path"                                   ;
import      { resolveConfig                     } from "@/engine/operations/config.ts"               ;
import      { inspectionRuntimeIdentity         } from "@/engine/inspection/context/context.ts"      ;
import      { projectForFile, resolveFileTarget } from "@/engine/workflow/targets.ts"                ;
import      { approvalContext                   } from "@/engine/rules/approval/approval-context.ts" ;

/** A missing dependency identity disables reuse; approval proof is reread at both hook boundaries. */
export function hookInspectionContext(root: string, files: readonly string[]): string | null {
	const runtime = inspectionRuntimeIdentity();
	if (runtime === null) return null;
	const projects = new Set(files.map(file => projectForFile(root, file).root));
	const hash     = createHash("sha256").update(runtime);
	for (const project of [...projects].sort()) hash.update(JSON.stringify([project, approvalContext(project).fingerprint]));
	return hash.digest("hex");
}

export async function inspectGuardedFile(root: string, file: string) {
	const target = resolveFileTarget(root, file);
	if (!resolveConfig(root).effective.languages.includes(target.language)) throw new Error("LANGUAGE_DISABLED");
	return (await inspectFile(target, root)).result;
}

export async function inspectSessionFile(project: string, file: string) {
	const scope  = projectForFile   (project, file         ) ;
	const parsed = resolveFileTarget(scope.root, scope.file) ;
	const { result, syntax } = await inspectFile(parsed, scope.root);
	if (scope.root === project) return { result, syntax };

	// Receipts name the file relative to the session root, in the separator style the inspector reported.
	const original = resolveFileTarget(project, file).file;
	return { result: { ...result, file: result.file === parsed.file ? original : original.split(sep).join("/") }, syntax };
}
