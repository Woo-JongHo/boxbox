import      { spawnSync                          } from "node:child_process"                         ;
import      { detectFormatters, formatterWarning } from "@/engine/operations/formatter-detection.ts" ;
import      { resolveFormatterExecutable         } from "@/engine/changes/formatter.ts"              ;
import      { resolveConfig                      } from "@/engine/operations/config.ts"              ;
import type { PublicLanguage                     } from "@/engine/operations/config.ts"              ;
import      { messageOf                          } from "@/engine/workflow/file-request.ts"          ;
import      { approvalContext                    } from "@/engine/rules/approval-context.ts"         ;

export function doctorReport(root: string) {
	const nodeParts = process.versions.node.split(".").map(Number) ;
	const node = {
		ok: (nodeParts[0] ?? 0) > 22
			|| ((nodeParts[0] ?? 0) === 22
				&& ((nodeParts[1] ?? 0) > 22
					|| ((nodeParts[1] ?? 0) === 22 && (nodeParts[2] ?? 0) >= 3))),
		detail: `Node ${process.versions.node} (artifact candidate minimum: 22.22.3)`
	} ;
	const pythonProbe = spawnSync("python3", ["--version"], { encoding: "utf8", timeout: 5_000, maxBuffer: 64 * 1024 }) ;
	const python = {
		ok: pythonProbe.status === 0,
		detail: pythonProbe.status === 0 ? (pythonProbe.stdout || pythonProbe.stderr).trim() : "python3 is unavailable or failed to start"
	} ;
	let config: {
		ok           : boolean            ;
		detail       : string             ;
		fingerprint? : string             ;
		layers?      : readonly unknown[] ;
		formatters?  : readonly string[]  ;
		languages?: readonly PublicLanguage[]
	} ;
	try {
		const resolved   = resolveConfig        (root                                ) ;
		const project    = resolved.sources.find(source => source.layer === "project") ;
		const formatters = Object          .keys(resolved.effective.formatters       ) ;
		config = {
			ok          : true                 ,
			detail      :
				`schema 2; languages=${resolved.effective.languages.join(",")}; project=${project?.present ? "present" : "absent, inherited defaults"}`,
			fingerprint : resolved.fingerprint ,
			layers      : resolved.sources     ,
			formatters                         ,
			languages   : resolved.effective.languages
		};
	} catch (error) {
		config = { ok: false, detail: messageOf(error) };
	}
	let approval: { ok: boolean; detail: string };
	try {
		const context  = approvalContext(root)                                                              ;
		const approved = context.registry.conventions.filter(record => record.status === "approved").length ;
		approval = approved > 0
			? {
				ok: true,
				detail: `${approved} approved convention record(s) loaded; proof remains file-specific`
			}
			: { ok: false, detail: "approved convention registry is empty" };
	} catch (error) {
		approval = { ok: false, detail: messageOf(error) };
	}
	const detectedFormatters = detectFormatters(root)                                                                                                                                                   ;
	const warnings           = detectedFormatters.map(formatterWarning)                                                                                                                                 ;
	let formatter            = { ok: true, detail: detectedFormatters.length > 0 ? "standalone alignment; no formatter configured in BoxBox" : "standalone alignment; no external formatter required" } ;
	try {
		const formatters = Object.entries(resolveConfig(root).effective.formatters);
		for (const [, configured] of formatters) resolveFormatterExecutable(configured.command, root);
		if (formatters.length > 0) formatter = {
			ok: true,
			detail: `executable resolved for ${formatters.map(([language]) => language).join(",")}; execution is verified by format --dry-run`
		};
	} catch (error) {
		formatter = { ok: false, detail: messageOf(error) };
	}
	const limitations = [
		"format readiness is finally decided per file by exact approval proof",
		"Align and Guide take one file. Check and Format also accept multiple files or a directory.",
		"CLI checks do not verify native hook delivery. If Codex reports changed plugin contents, review BoxBox in /hooks and start a fresh session."
	] ;
	const pythonRequired   = config.languages?.includes("python") ?? true           ;
	const runtimeUsable    = node.ok && config.ok && (!pythonRequired || python.ok) ;
	const formatConfigured = runtimeUsable && approval.ok && formatter.ok           ;
	const ok               = runtimeUsable                                          ;
	const result = {
		schemaVersion : 1        ,
		tool          : "boxbox" ,
		command       : "doctor" ,
		ok                                                                    ,
		runtimeUsable                                                         ,
		formatConfigured                                                      ,
		releaseReady : false                                                  ,
		checks       : { runtime: node, python, config, approval, formatter } ,
		detectedFormatters                                                    ,
		warnings                                                              ,
		limitations
	} ;
	return result;
}
