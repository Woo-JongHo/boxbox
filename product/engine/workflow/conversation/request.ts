import      { existsSync, lstatSync, realpathSync } from "node:fs"                                    ;
import      { isAbsolute, join                    } from "node:path"                                  ;
import      { projectScope                        } from "@/engine/workflow/session/scope.ts";
import      { resolveMode                         } from "@/engine/operations/mode.ts"                ;
import      { approvalReply, consumeApproval      } from "@/engine/workflow/conversation/approval.ts" ;
import      { applyHostChoice                     } from "@/engine/changes/preview.ts"                ;
import type { Workflow                            } from "@/engine/workflow/session/state.ts"         ;
import      {
              baselinePath                      ,
              registeredSessionRoots            ,
              registerSessionScope              ,
              sessionRoot                       ,
              stateDirectory                    ,
              activeApprovalSession             ,
              writePrivateFile
                                                  } from "@/engine/workflow/session/state.ts"         ;

export async function conversationApprovalChoice(project: string, session: string, prompt: string): Promise<string | undefined> {
	const reply = approvalReply(prompt);
	if (!reply) return undefined;

	const active  = activeApprovalSession(project, session                                 ) ;
	const pending = consumeApproval      (active.directory, reply.correlation, reply.digest) ;
	return applyHostChoice(active.root, pending, reply.choice);
}

export function setSessionWorkflow(start: string, key: string, workflow: Workflow): void {
	const parts = /^([a-f0-9]{64})(?:\.([a-zA-Z0-9_-]+))?$/u.exec(key);
	if (!parts) throw new Error("Expected hooks workflow <session-key> author|align|quiet");
	const id   = parts[1]!                                                           ;
	const data = parts[2] ? Buffer.from(parts[2], "base64url").toString("utf8") : "" ;
	if (data && !isAbsolute(data)) throw new Error("Invalid BoxBox session key");

	const canonical = realpathSync(start);
	if (registeredSessionRoots(canonical, id, data).length) {
		const root = projectScope(canonical) ?? canonical;
		if (resolveMode(root) !== "auto") throw new Error("Session workflow requires BoxBox mode auto");
		const directory = registerSessionScope(root, id, data);
		writePrivateFile(join(directory, "workflow"), workflow);
		return;
	}
	const root = sessionRoot(canonical, id, data);
	if (!existsSync(baselinePath(root, id, data))) throw new Error("No matching BoxBox session. Start a new host session.");
	const directory = stateDirectory(root, id, data              ) ;
	const baseline  = lstatSync     (baselinePath(root, id, data)) ;
	if (!baseline.isFile() || baseline.isSymbolicLink()) throw new Error("Unsafe session baseline");
	if (resolveMode(root) !== "auto") throw new Error("Session workflow requires BoxBox mode auto");

	writePrivateFile(join(directory, "workflow"), workflow);
}
