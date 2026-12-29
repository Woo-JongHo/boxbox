import      { lstatSync, readdirSync, readFileSync                  } from "node:fs"                            ;
import      { homedir                                               } from "node:os"                            ;
import      { dirname, isAbsolute, join                             } from "node:path"                          ;
import      { readLifecycleReceipt                                  } from "@/engine/results/receipts.ts"       ;
import      { baselinePath, isExternalApprovalData, sessionIdentity } from "@/engine/workflow/session/state.ts" ;

const unavailable = (detail: string) => ({ status: "unknown" as const, detail });

/** Read only this project's current session. Never create a session or search other projects. */
export function codexDelivery(root: string, env: NodeJS.ProcessEnv = process.env, version?: string) {
	const session = env.CODEX_THREAD_ID || env.CODEX_SESSION_ID;
	if (!session) return unavailable("No Codex session ID. Run doctor inside the active Codex thread.");

	const home = env.CODEX_HOME || join(homedir(), ".codex")                         ;
	const data = env.PLUGIN_DATA || join(home, "plugins/data/boxbox-boxbox-plugins") ;
	if (!isAbsolute(data)) return unavailable("Codex plugin data must be absolute.");

	try {
		const identity  = sessionIdentity(root, { id: session }                         ) ;
		const directory = dirname        (baselinePath(identity.root, identity.id, data)) ;
		const marker    = join           (directory, "registration.json"                ) ;

		if (!isExternalApprovalData(identity.root, data)) return unavailable("Project-local data cannot confirm hook delivery.");
		for (const path of [data, join(data, "hooks"), dirname(directory), directory]) {
			if (!lstatSync(path).isDirectory()) return unavailable("Invalid host receipt directory.");
		}
		const file = lstatSync(marker);
		if (!file.isFile() || file.size > 65536 || JSON.parse(readFileSync(marker, "utf8")).root !== identity.root) {
			return unavailable("Invalid project registration for this session.");
		}
		return recentDelivery(directory, version);
	} catch {
		return unavailable("No readable registration for this project and session. Check the project and start a fresh session after reviewing /hooks.");
	}
}

function recordedVersion(path: string, event: string): string | undefined {
	const metadata = path + ".inspection"                           ;
	const status   = lstatSync(metadata, { throwIfNoEntry: false }) ;
	if (!status?.isFile() || status.size > 4096) return undefined;

	const entry = JSON.parse(readFileSync(metadata, "utf8"));
	if (entry?.schemaVersion !== 1 || entry.event !== event || typeof entry.engineVersion !== "string") return undefined;
	return entry.engineVersion;
}

function recentDelivery(directory: string, version?: string) {

	const names = readdirSync(directory).filter(name => /^\d+-[a-f0-9-]{36}\.json$/u.test(name)).sort().slice(-20).reverse();

	let postToolUses = 0 ;
	let stops        = 0 ;
	let fileChecks   = 0 ;
	let alignedEdits = 0 ;
	let unreadable   = 0 ;
	let excluded     = 0 ;

	let lastAt: string | undefined;

	for (const name of names) {
		try {
			const receipt = readLifecycleReceipt(join(directory, name));
			if (receipt.schemaVersion === undefined) {
				unreadable++;
				continue;
			}
			if (version && recordedVersion(join(directory, name), receipt.event) !== version) {
				excluded++;
				continue;
			}
			lastAt ??= receipt.at;
			if (receipt.event === "PostToolUse") postToolUses++;
			else stops++;
			fileChecks += receipt.coverage.checkedFiles;
			if (receipt.schemaVersion === 2) {
				for (const change of receipt.aligned) alignedEdits += change.edits;
			}
		} catch {
			unreadable++;
		}
	}
	const incomplete = !!lstatSync(join(directory, "coverage-incomplete"), { throwIfNoEntry: false }) || unreadable > 0 || excluded > 0 ;
	const status     = postToolUses + stops ? "observed" : "registered"                                                                 ;

	const detail = [
		"Current project and session registered.",
		excluded ? `Excluded ${excluded} receipt(s) with a different or unverified engine version. Restart the host and check again in a new session with BoxBox ${version}.` : "",
		lastAt ? "Latest recorded event: " + lastAt + "." : "No verified PostToolUse or Stop receipt yet.",
		`Recent receipts (up to 20): PostToolUse=${postToolUses}, Stop=${stops}, file checks=${fileChecks}, automatic edits=${alignedEdits}.`,
		incomplete ? "Incomplete coverage. Check affected files with check --source." : ""
	].filter(Boolean).join(" ");

	return { status, version, excluded, postToolUses, stops, fileChecks, alignedEdits, unreadable, lastAt, incomplete, detail };
}
