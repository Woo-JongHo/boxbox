import type { ActiveSession } from "@/engine/workflow/session/baseline.ts" ;
import type { SessionInput  } from "@/engine/workflow/session/state.ts"    ;
import      { openSession   } from "@/engine/workflow/session/baseline.ts" ;
import      { updateNotice  } from "@/engine/operations/update.ts"         ;
import type { Mode          } from "@/engine/operations/mode.ts"           ;

export function prepareConnection(root: string | undefined, readInput: () => SessionInput, version?: string) {
	let session: ReturnType<typeof openSession>;
	try {
		session = openSession(root, readInput());
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		return { context: `[boxbox] hook error: ${reason}` };
	}

	if (session.mode === "off") return { context: modeMessage("off") };

	return startupFeedback(session, optionalUpdateNotice(version));
}

function optionalUpdateNotice(version?: string) {
	if (!version) return;
	try {
		return updateNotice(version);
	} catch {
		// Update advice is optional when opening a session.
		return;
	}
}

function startupFeedback(session: ActiveSession, update: ReturnType<typeof updateNotice>) {
	const lines = [
		modeMessage(session.mode),
		`Results are recorded in ${session.directory}.`,
	];

	if (session.approvalKey    ) {
		lines.push(`For a requested BoxBox approval, the active session key is ${session.approvalKey}.`);
	}
	if (session.mode === "auto") {
		lines.push(
			`Use the BoxBox launcher with hooks workflow ${session.key} followed by author, align, or quiet.`,
			"Start Write with guide --authoring --brief.",
		);
	}
	if (update                 ) {
		lines.push(update.context);
		return { systemMessage: update.user, context: lines.join(" ") };
	}

	return { context: lines.join(" ") };
}

function modeMessage(mode: Mode): string {
	return `[boxbox] Mode ${mode}. ${MODE_DESCRIPTIONS[mode]}`;
}

const MODE_DESCRIPTIONS: Readonly<Record<Mode, string>> = {
	off      : "Automatic checks and alignment are disabled."                                                                                                     ,
	auto     : "Infer Write for new code, Align for an explicit layout request and Quiet for other work."                                                         ,
	check    : "Session changes are checked after matched file-edit and shell tools and again on completion."                                                     ,
	align    : "Matched tools are checked; approved horizontal whitespace may be aligned after tool completion. Session changes are checked again on completion." ,
	refactor : "Hooks only inspect and guide; structural refactoring remains explicit agent work."                                                                ,
};
