import { codexWorkspace, type WorkspaceBinding } from "./codex-workspace.ts";
import      { randomUUID         } from "node:crypto"                                ;
import      { isAbsolute         } from "node:path"                                  ;
import      { fileURLToPath      } from "node:url"                                   ;
import      { createInterface    } from "node:readline"                              ;
import      {
              CODEX_STATUSLINE          ,
              CODEX_STATUSLINE_RESOURCE ,
              codexStatuslineResource
                                    } from "@/engine/operations/statusline.ts"       ;

import type { Readable, Writable } from "node:stream"                                ;
import type { ApprovalRequest    } from "@/engine/workflow/conversation/approval.ts" ;

type Choice  = "approve" | "keep-preview"                                                  ;
type Prepare = (root: string, file: string, key: string) => Promise<ApprovalRequest>       ;
type Decide  = (root: string, request: ApprovalRequest, choice: Choice) => Promise<string> ;
type Id      = string | number                                                             ;

class WorkspaceChanged extends Error {}

interface Transport {
	readonly input      : Readable ;
	readonly output     : Writable ;
	readonly deadlineMs : number   ;
}

export interface RuleApprovalForm {
	message : string ;
	digest  : string ;
}

export interface RuleApprovalHandlers {
	prepare(root: string, file: string, key: string, signal: AbortSignal): Promise<RuleApprovalForm>;
	commit(root: string, form: RuleApprovalForm, signal: AbortSignal, recheck?: () => Promise<void>): Promise<string>;
}

const parameters = {
	file    : { type: "string", description: "Project-relative target file"   } ,
	key     : { type: "string", description: "Exact rule key from Check"      } ,
};

const tool = {
	name        : "request_alignment_approval"                                                                                                                                                                                                        ,
	description : "Show one file-scoped alignment proposal to the user. An explicit host choice and verified rule proof are required before applying. If native delivery is unavailable, open a conversation prompt through the active host session." ,
	inputSchema : { type: "object", properties: parameters, required: Object.keys(parameters), additionalProperties: false }                                                                                                                          ,
	annotations : { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false }                                                                                                                                         ,
};

const ruleTool = {
	name        : "request_rule_approval"                                                                                    ,
	description : "Request host approval to register one file-scoped rule without formatting source."                        ,
	inputSchema : { type: "object", properties: parameters, required: Object.keys(parameters), additionalProperties: false } ,
	annotations : { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }               ,
};

const object     = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value) ;
const textResult = (text: string, isError = false) => ({ content: [{ type: "text", text }], isError })                                        ;

function inputOf(value: unknown, rule?: RuleApprovalHandlers) {
	if (!object(value) || (value.name !== tool.name && !(rule && value.name === ruleTool.name)) || !object(value.arguments)) throw new Error("Unknown tool or missing arguments");
	const args = value.arguments;
	if (Object.keys(args).some(key => !Object.hasOwn(parameters, key))) throw new Error("Unexpected argument");
	const { file, key } = args;
	if (typeof file !== "string" || !file || isAbsolute(file) || /^[a-z]:|^[\\/]/iu.test(file) || file.split(/[\\/]/u).includes("..")) throw new Error("A project-relative file is required");
	if (typeof key !== "string" || !key) throw new Error("An exact rule key is required");

	return { file, key, isRule: value.name === ruleTool.name };
}

function display(root: string, file: string, request: ApprovalRequest): string {
	const ranges = request.groups.slice(0, 3).map(({ startLine, endLine }) => startLine === endLine ? `L${startLine}` : `L${startLine}–${endLine}`);
	if (request.groups.length > ranges.length) ranges.push(`+${request.groups.length - ranges.length} more groups`);
	let edits = 0;
	for (const example of request.examples) {
		if (example.label !== "fixed") continue;
		const after = example.after.split("\n");
		edits += example.before.split("\n").filter((line, index) => line !== after[index]).length;
	}
	// Claude initially shows three lines of the elicitation message.
	return [
		`Align ${JSON.stringify(file)} · ${ranges.join(", ")} · ${edits} changed ${edits === 1 ? "line" : "lines"}`,
		`Rule ${request.ruleKey}`,
		"Approve applies if checks pass. Keep preview writes nothing.",
		JSON.stringify({ workspace: root, project: request.projectRoot, file: request.projectRelativeFile, scope: request.fileScope, key: request.ruleKey, groups: request.groups, examples: request.examples, source: request.targetSha256 }, null, 2),
		`Proposal ${request.digest} (${request.correlation})`,
	].join("\n");
}

function fallback(request?: ApprovalRequest): string {
	const message = "Native delivery could not be confirmed. Open approval-preview --session with this conversation's SessionStart key and show the two reply lines from the newly registered prompt.";
	if (!request) return message;
	return `${message} Confirm its digest matches ${request.digest}; if it differs, show the changed proposal for a new decision.`;
}

function workspace(value: unknown): string | undefined {
	if (!object(value) || !Array.isArray(value.roots) || value.roots.length !== 1) return undefined;
	const root = value.roots[0];
	if (!object(root) || typeof root.uri !== "string") return undefined;
	try {
		const uri = new URL(root.uri);
		if (uri.protocol !== "file:" || uri.hostname || uri.search || uri.hash) return undefined;
		return fileURLToPath(uri);
	} catch { return undefined; }
}

function formChoice(value: unknown): Choice | undefined {
	if (!object(value)                                                                                ) return undefined;
	if (value.action === "decline" || value.action === "cancel"                                       ) return "keep-preview";
	if (value.action !== "accept" || !object(value.content) || Object.keys(value.content).length !== 1) return undefined;
	if (value.content.choice === "Approve"                                                            ) return "approve";
	if (value.content.choice === "Keep preview"                                                       ) return "keep-preview";
	return undefined;
}

/** The local host owns stdio. Decisions arrive on its outstanding form request, never in tool arguments. */
export async function runApprovalMcp(prepare: Prepare, decide: Decide, current = "0.0.0", transport: Transport = {
	input: process.stdin, output: process.stdout, deadlineMs: 30_000,
}, rule?: RuleApprovalHandlers, bind = codexWorkspace): Promise<number> {
	const lines = createInterface({ input: transport.input, crlfDelay: Infinity })                                   ;
	const send  = (message: object) => transport.output.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n") ;
	const error = (id: Id | null, code: number, message: string) => send({ id, error: { code, message } })           ;
	let version : string | undefined                                                                                 ;
	let ready   = false                                                                                              ;
	let form    = false                                                                                              ;
	let roots   = false                                                                                              ;
	let active  : { id: Id; abort: AbortController; work: Promise<void>; rule: boolean } | undefined                 ;
	let pending : { id: string; receive: (message: Record<string, unknown>) => void } | undefined                    ;

	function exchange(method: string, params: object, signal: AbortSignal): Promise<unknown> {
		const id = randomUUID();
		return new Promise(resolve => {
			const finish = (value?: unknown) => {
				clearTimeout(timer);
				pending = undefined;
				signal.removeEventListener("abort", cancel);
				resolve(value);
			};
			const cancel = () => {
				send({ method: "notifications/cancelled", params: { requestId: id } });
				finish();
			};
			const timer = setTimeout(cancel, transport.deadlineMs);
			signal.addEventListener("abort", cancel, { once: true });
			pending = { id, receive: message => finish("error" in message ? undefined : message.result) };
			send({ id, method, params });
		});
	}

	async function call(id: Id, params: unknown, signal: AbortSignal): Promise<void> {
		let binding: WorkspaceBinding | undefined;
		try {
			const { file, key, isRule } = inputOf(params, rule);
			if (isRule && !roots && form && object(params)) {
				binding = await bind(params._meta, signal).catch(() => undefined);
			}
			const ruleFallback = "No rule was approved. Continue with read-only Check. Register a rule only with one stable local workspace and an interactive host form.";
			if (isRule && ((!roots && !binding) || !form)) {
				const missing = [roots ? undefined : "workspace roots", form ? undefined : "interactive form"].filter(Boolean);
				send({ id, result: textResult(`This host does not advertise ${missing.join(" or ")}. ${ruleFallback} Do not retry on this connection.`) });
				return;
			}
			const root = binding ? await binding.read() : roots && form ? workspace(await exchange("roots/list", {}, signal)) : undefined;
			if (signal.reason instanceof WorkspaceChanged) throw signal.reason;
			if (signal.aborted) return;
			if (!root) {
				send({ id, result: textResult(isRule ? ruleFallback : fallback()) });
				return;
			}
			if (isRule && rule) {
				const request = await rule.prepare(root, file, key, signal);
				if (signal.reason instanceof WorkspaceChanged) throw signal.reason;
				if (signal.aborted) return;
				const requestedSchema = {
					type: "object", properties: { choice: { type: "string", title: "Rule decision", enum: ["Keep preview", "Approve"] } }, required: ["choice"],
				};
				const question = { ...(version === "2025-11-25" ? { mode: "form" } : {}), message: request.message.includes(request.digest) ? request.message : `${request.message}\n${request.digest}`, requestedSchema } ;
				const choice   = formChoice(await exchange("elicitation/create", question, signal))                                                                                                                        ;
				if (signal.reason instanceof WorkspaceChanged) throw signal.reason;
				if (signal.aborted) return;
				if (choice !== "approve") {
					send({ id, result: textResult(choice === "keep-preview" ? "Rule approval declined; nothing was approved." : ruleFallback) });
					return;
				}
				const current = binding ? await binding.read() : workspace(await exchange("roots/list", {}, signal));
				if (signal.reason instanceof WorkspaceChanged) throw signal.reason;
				if (signal.aborted) return;
				if (current !== root) { send({ id, result: textResult(ruleFallback) }); return; }
				const bound = binding;
				const summary = bound ? await rule.commit(root, request, signal, async () => {
					if (await bound.read() !== root) throw new WorkspaceChanged("Host workspace changed. No rule was approved.");
				}) : await rule.commit(root, request, signal);
				if (!transport.output.destroyed && !transport.output.writableEnded) send({ id, result: textResult(summary) });
				return;
			}
			const request = await prepare(root, file, key);
			if (signal.aborted) return;

			const requestedSchema = {
				type: "object", properties: { choice: { type: "string", title: "Alignment decision", enum: ["Keep preview", "Approve"] } }, required: ["choice"],
			};
			const question = { ...(version === "2025-11-25" ? { mode: "form" } : {}), message: display(root, file, request), requestedSchema } ;
			const choice   = formChoice(await exchange("elicitation/create", question, signal))                                                ;
			if (signal.aborted) return;
			const current = choice === "approve" ? workspace(await exchange("roots/list", {}, signal)) : root;
			if (signal.aborted) return;
			const summary = choice && current === root ? await decide(root, request, choice) : fallback(request);
			send({ id, result: textResult(summary) });
		} catch (failure) {
			if (signal.reason instanceof WorkspaceChanged) {
				if (!transport.output.destroyed && !transport.output.writableEnded) send({ id, result: textResult("Host workspace changed. No rule was approved; request a new preview.", true) });
			} else if (!signal.aborted) send({ id, result: textResult(failure instanceof Error ? failure.message : String(failure), true) });
		} finally { binding?.close(); }
	}

	for await (const line of lines) {
		let message: unknown;
		try { message = JSON.parse(line); }
		catch { error(null, -32700, "Invalid JSON"); continue; }
		if (!object(message) || message.jsonrpc !== "2.0") { error(null, -32600, "Invalid JSON-RPC message"); continue; }

		const { id, method, params } = message;
		if (method === undefined                                                                                                              ) {
			if (pending && id === pending.id) pending.receive(message);
			continue;
		}
		if (id === undefined                                                                                                                  ) {
			if (method === "notifications/initialized" && version) ready = true;
			if (method === "notifications/cancelled" && object(params) && active && params.requestId === active.id) active.abort.abort();
			if (method === "notifications/roots/list_changed" && active?.rule) active.abort.abort(new WorkspaceChanged());
			continue;
		}
		if (typeof id !== "string" && typeof id !== "number"                                                                                  ) { error(null, -32600, "Invalid request ID"); continue; }
		if (method === "ping"                                                                                                                 ) { send({ id, result: {} }); continue; }
		if (method === "initialize" && !version && object(params) && typeof params.protocolVersion === "string" && object(params.capabilities)) {
			version = params.protocolVersion === "2025-06-18" ? "2025-06-18" : "2025-11-25";
			roots = object(params.capabilities.roots);
			const offered = params.capabilities.elicitation;
			form = object(offered) && (Object.keys(offered).length === 0 || object(offered.form));
			send({ id, result: { protocolVersion: version, capabilities: { tools: {}, resources: {} }, serverInfo: { name: "boxbox", version: "1" } } });
			continue;
		}
		if (!ready                     ) { error(id, -32600, "Initialize the connection first")                                                 ; continue; }
		if (method === "tools/list"    ) { send({ id, result: { tools: rule ? [tool, ruleTool, CODEX_STATUSLINE] : [tool, CODEX_STATUSLINE] } }); continue; }
		if (method === "resources/list") { send({ id, result: { resources: [CODEX_STATUSLINE_RESOURCE] } })                                     ; continue; }

		if (method === "resources/read") {
			if (!object(params) || params.uri !== CODEX_STATUSLINE_RESOURCE.uri) { error(id, -32002, "Resource not found"); continue; }
			const tree = codexStatuslineResource(params._meta, current);
			send({ id, result: { contents: [{ uri: CODEX_STATUSLINE_RESOURCE.uri, mimeType: CODEX_STATUSLINE_RESOURCE.mimeType, text: JSON.stringify(tree) }] } });
			continue;
		}

		if (method !== "tools/call") { error(id, -32601, "Method not found"); continue; }

		if (object(params) && params.name === CODEX_STATUSLINE.name) {
			send({ id, result: textResult("Select BoxBox from Codex /statusline to display the local project mode.") });
			continue;
		}

		if (active) { send({ id, result: textResult("An approval request is already active on this connection", true) }); continue; }

		const abort = new AbortController()                                                 ;
		const work  = call(id, params, abort.signal).finally(() => { active = undefined; }) ;
		active = { id, abort, work, rule: object(params) && params.name === ruleTool.name };
	}
	active?.abort.abort();
	await active?.work;
	return 0;
}
