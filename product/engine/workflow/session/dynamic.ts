import { existsSync, lstatSync, readFileSync, unlinkSync } from "node:fs";
import      { dirname, isAbsolute, join, relative, sep    } from "node:path"                                         ;
import      { createHash                                  } from "node:crypto"                                       ;
import      { acquireProcessLock                          } from "@/engine/changes/process-lock.ts"                  ;
import      { approvalReply                               } from "@/engine/workflow/conversation/approval.ts"        ;
import      { resolveMode                                 } from "@/engine/operations/mode.ts"                       ;
import      { snapshot, snapshotSelected, SnapshotTimeout } from "@/engine/workflow/guarded-run.ts"                  ;
import type { Snapshot                                    } from "@/engine/workflow/guarded-run.ts"                  ;
import { captureLifecycleBaseline, decodeLifecycleBaseline } from "@/engine/workflow/session/baseline-hashes.ts";
import { captureSourceBaselines, openSession, snapshotExclusions } from "@/engine/workflow/session/baseline.ts";
import { captureEditRows, type EditRows } from "@/engine/workflow/session/edit-scope.ts";
import { isExternalApprovalData, pluginData, authoringInstruction, baselinePath, registeredSessionRoots, sessionIdentity, stateDirectory, writePrivateFile } from "@/engine/workflow/session/state.ts";
import type { SessionInput                                } from "@/engine/workflow/session/state.ts"                ;
import      { authoringGuideScope, resolveToolScopes      } from "@/engine/workflow/session/scope.ts"                ;
import      { runSessionEvent                             } from "@/engine/workflow/session/events.ts"               ;
import type { LifecycleHookOptions                        } from "@/engine/workflow/session/events.ts"               ;
import type { Inspection                                  } from "@/engine/inspection/context/session-inspection.ts" ;
import type { HookResponse                                } from "@/engine/results/feedback.ts"                      ;

/** A null watch covers an identified project; otherwise only explicit paths are watched, including absent files. */
type Watch = readonly string[] | null;

function localPath(root: string, file: string): string | undefined {
	const path = relative(root, file);
	return path && path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path) ? path.split(sep).join("/") : undefined;
}

function readBaseline(path: string) {
	const raw      = JSON.parse(readFileSync(path, "utf8")) ;
	const baseline = decodeLifecycleBaseline(raw)           ;
	const watch    = raw.watch as unknown                   ;
	if (watch !== null && (!Array.isArray(watch) || watch.some(file => typeof file !== "string" || !file || isAbsolute(file) || file.split(/[\\/]/u).includes("..")))) throw new Error("Invalid dynamic baseline watch");
	return { baseline, watch: watch as Watch };
}

function snapshotWatch(root: string, watch: Watch, exclusions: ReadonlySet<string>, deadline: number): Snapshot {
	if (watch !== null) return snapshotSelected(root, watch, deadline);
	return snapshot(root, "", {}, [], exclusions, true, deadline);
}


function prepareScope(root: string, id: string, input: SessionInput, files: readonly string[], whole: boolean, deadline: number): void {
	if (resolveMode(root) === "off") return;
	openSession(root, input, { lightweight: true });
	const directory = stateDirectory    (root, id                            ) ;
	const release   = acquireProcessLock(directory, "dynamic-baseline", 3_000) ;
	if (!release) throw new Error("BoxBox baseline acquisition busy; this tool's coverage is incomplete");
	try {
		const path     = join(directory, "baseline.json")                  ;
		const previous = existsSync(path) ? readBaseline(path) : undefined ;
		if (previous?.watch === null) return;
		const oldFiles   = previous?.watch ?? [];
		const requested  = files.map(file => localPath(root, file)).filter((file): file is string => file !== undefined);
		const additional = requested.filter(file => !oldFiles.includes(file));
		if (previous && !whole && !additional.length) return;
		const captured = snapshotWatch(root, whole ? null : additional, snapshotExclusions(root), deadline);
		// Existing watch entries retain their first observed state, including files absent at first touch.
		for (const file of oldFiles) delete captured[file];
		const mode = resolveMode(root);
		if (mode === "auto" || (mode === "refactor" && !whole)) captureSourceBaselines(root, directory, captured, deadline);
		const fresh = captureLifecycleBaseline(root, captured, deadline)        ;
		const watch = whole ? null : [...new Set([...oldFiles, ...additional])] ;
		writePrivateFile(path, JSON.stringify({
			schemaVersion : 2                                                         ,
			hashes        : { ...fresh.hashes, ...previous?.baseline.hashes }         ,
			footprints    : { ...fresh.footprints, ...previous?.baseline.footprints } ,
			watch,
		}));
	} finally { release(); }
}

function covers(root: string, id: string, files: readonly string[], whole: boolean): boolean {
	const path = baselinePath(root, id);
	if (!existsSync(path)) return false;
	const { watch } = readBaseline(path);
	return watch === null || (!whole && files.every(file => watch.includes(localPath(root, file) ?? "")));
}

function mergeResponse(responses: HookResponse[]): HookResponse {
	const context       = responses.flatMap(response => response.context ? [response.context] : []).join("\n")             ;
	const systemMessage = responses.flatMap(response => response.systemMessage ? [response.systemMessage] : []).join("\n") ;
	return { ...(context ? { context } : {}), ...(systemMessage ? { systemMessage } : {}) };
}

export async function runDynamicSessionEvent(mode: "pre" | "post" | "stop" | "approval", event: string, input: SessionInput, inspect: Inspection, options: LifecycleHookOptions, deadline = Date.now() + 75_000): Promise<HookResponse> {
	// Leave time for hook delivery and optional inspection metadata within the native 120s budget.
	let pendingTimeout: string | undefined;
	const onTimeout = (): HookResponse => {
		if (mode === "stop" && pendingTimeout) {
			writePrivateFile(pendingTimeout, "timeout");
			return {};
		}
		return { context: "[boxbox] I ran out of time checking which files changed. Explain any remaining gap once in the user's language." };
	};
	const currentScope = (root: string, directory: string, exclusions: ReadonlySet<string>) => snapshotWatch(root, readBaseline(join(directory, "baseline.json")).watch, exclusions, deadline) ;
	try {
		const { root, id } = sessionIdentity(undefined, input);
		const cwd        = typeof input.cwd === "string" ? input.cwd : root ;
		const registered = registeredSessionRoots(root, id)                 ;
		if (registered.length) pendingTimeout = join(dirname(baselinePath(registered[0]!, id)), "timeout.pending");
		const markers          = registered.map(project => join(dirname(baselinePath(project, id)), "coverage-incomplete"));
		const incompleteMarker = markers.find(marker => existsSync(marker)) ?? markers[0];
		if (mode === "approval") {
			if (input.event !== "UserPromptSubmit" || typeof input.prompt !== "string") return {};
			if (!/^BoxBox (?:Approve|Keep preview)\b/u.test(input.prompt)) {
				if (!registered.length) return {};
				if (pendingTimeout && existsSync(pendingTimeout)) {
					unlinkSync(pendingTimeout);
					return { context: authoringInstruction + "\n[boxbox] I ran out of time checking the previous turn. If the user still needs to know, explain the gap once in their language." };
				}
				return { context: authoringInstruction };
			}
			const reply = approvalReply(input.prompt);
			if (!reply) return {};
			// A user reply can arrive from the launch directory after an approval was requested in a different project.
			const matches = registered.filter(project => {
				const marker = join     (stateDirectory(project, id), "approval.pending") ;
				const status = lstatSync(marker, { throwIfNoEntry: false }              ) ;
				if (!status?.isFile() || status.size > 65_536) return false;
				const pending = JSON.parse(readFileSync(marker, "utf8"));
				return pending.correlation === reply.correlation && pending.digest === reply.digest;
			});
			if (matches.length !== 1) return { context: "[boxbox] Approval request refused: No unique matching active request" };
			return runSessionEvent(mode, event, matches[0], () => input, inspect, { ...options, scopedSnapshot: currentScope, conversationFeedback: true, onTimeout });
		}
		if (!registered.length) return { context: "[boxbox] Session registration unavailable; automatic change coverage is incomplete." };
		if (mode === "stop") {
			const responses: HookResponse[] = [];
			for (const project of registered) {
				if (!existsSync(baselinePath(project, id)) || resolveMode(project) === "off") continue;
				responses.push(await runSessionEvent(mode, event, project, () => input, inspect, { ...options, scopedSnapshot: currentScope, conversationFeedback: true, onTimeout }));
			}
			return mergeResponse(responses);
		}
		if (mode === "pre" && !input.remote) {
			const authoringRoot = authoringGuideScope(cwd, input.tool, input.toolInput);
			if (authoringRoot && resolveMode(authoringRoot) === "auto") {
				openSession(authoringRoot, input, { lightweight: true });
				writePrivateFile(join(stateDirectory(authoringRoot, id), "workflow"), "author");
			}
		}
		const token = typeof input.toolId === "string" && input.toolId.length
			? join(dirname(baselinePath(root, id)), `tool-${createHash("sha256").update(input.toolId).digest("hex")}.json`) : undefined;
		const saved   = mode === "post" && token && existsSync(token);
		const binding = createHash("sha256").update(JSON.stringify([cwd, input.tool, input.toolInput])).digest("hex");
		const scope: ReturnType<typeof resolveToolScopes> & { editHashes?: Snapshot; rows?: EditRows; binding?: string } = saved
			? JSON.parse(readFileSync(token!, "utf8"))
			: input.remote ? { roots: [], files: [], incomplete: true } : resolveToolScopes(cwd, input.tool, input.toolInput);
		if (saved) unlinkSync(token!);
		const responses  : HookResponse[] = []     ;
		const editHashes : Snapshot       = {}     ;
		const rows       : EditRows       = {}     ;
		let remaining                     = 40_000 ;
		for (const project of scope.roots) {
			const whole = "wholeRoots" in scope ? scope.wholeRoots?.includes(project) ?? false : input.tool === "Bash";
			if (resolveMode(project) === "off") continue;
			const files = scope.files.filter(file => scope.roots.filter(candidate => localPath(candidate, file) !== undefined).sort((a, b) => b.length - a.length)[0] === project);
			if (mode === "pre") {
				prepareScope(project, id, input, files, whole, deadline);
				if (token && !whole && !scope.incomplete && ["Write", "Edit", "MultiEdit", "apply_patch"].includes(input.tool ?? "")
					&& ["auto", "refactor"].includes(resolveMode(project))) {
					const local  = files.map       (file => localPath(project, file)!) ;
					const hashes = snapshotSelected(project, local, deadline         ) ;
					for (const file of local) {
						const path = join(project, file);
						editHashes[path] = hashes[file] ?? "";
						if (remaining <= 0 || input.event !== "PreToolUse" || input.remote || resolveMode(project) !== "auto"
							|| !isExternalApprovalData(project, pluginData())) continue;
						const captured = captureEditRows(path, hashes[file] ?? "");
						if (!captured || captured.length > remaining) continue;
						rows[path] = captured;
						remaining -= captured.length + 1;
					}
				}
				continue;
			}
			if (!covers(project, id, files, whole)) {
				if (incompleteMarker) writePrivateFile(incompleteMarker, "missing-before-state");
				responses.push({ context: `[boxbox] Before-state unavailable for ${project}; automatic change coverage is incomplete. Run an explicit check on affected files.` });
				continue;
			}
			const selectedFiles = whole ? undefined : files.map(file => localPath(project, file)!);
			responses.push(await runSessionEvent(mode, event, project, () => input, inspect, {
				...options, conversationFeedback: true, onTimeout,
				editRows       : saved && !input.remote && input.event === "PostToolUse" && scope.binding === binding
					&& !scope.incomplete && !whole && isExternalApprovalData(project, pluginData()) ? scope.rows : undefined,
				editHashes     : saved ? scope.editHashes : undefined                                                    ,
				selectedFiles                                                                                            ,
				scopedSnapshot : selectedFiles ? () => snapshotSelected(project, selectedFiles, deadline) : currentScope ,
			}));
		}
		if (mode === "pre" && token && (scope.roots.length || scope.incomplete)) {
			stateDirectory(root, id);
			writePrivateFile(token, JSON.stringify({ ...scope, editHashes, rows, binding }));
		}
		if (scope.incomplete && mode === "post" && (scope.roots.some(project => resolveMode(project) !== "off") || (!scope.roots.length && resolveMode(root) !== "off"))) {
			if (!incompleteMarker || !existsSync(incompleteMarker)) responses.push({ context: "[boxbox] I couldn't tell which files this tool may have changed. Check any affected files you can identify. If a gap remains, explain it once in the user's language alongside what you verified. If you already explained it, there's no need to repeat it." });
			// Retain the first reason, never command text, arguments or environment values.
			if (incompleteMarker && !existsSync(incompleteMarker)) {
				const reason = input.remote ? "remote-tool" : input.tool === "Bash" ? "shell-scope" : "unknown-tool-scope";
				writePrivateFile(incompleteMarker, reason);
			}
		}
		return mergeResponse(responses);
	} catch (error) {
		if (error instanceof SnapshotTimeout) return onTimeout();
		const reason  = error instanceof Error ? error.message : String(error)       ;
		const message = `[boxbox] I couldn't finish checking for changes. ${reason}` ;
		return mode === "stop" ? { systemMessage: message } : { context: message };
	}
}
