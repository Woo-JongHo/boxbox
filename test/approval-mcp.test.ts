import { localRoot, type codexWorkspace } from "@/packages/cli/codex-workspace.ts";
import      { expect, test         } from "bun:test"                                   ;
import      { PassThrough          } from "node:stream"                                ;
import      { createInterface      } from "node:readline"                              ;

import      { runApprovalMcp       } from "@/packages/cli/approval-mcp.ts"             ;
import      { approvalRequest      } from "@/engine/workflow/conversation/approval.ts" ;
import type { RuleApprovalHandlers } from "@/packages/cli/approval-mcp.ts"             ;

const proposal = approvalRequest({
	projectRoot         : "/work/nested"                                                                                          ,
	projectRelativeFile : "pilot.ts"                                                                                              ,
	fileScope           : "pilot.ts"                                                                                              ,
	ruleKey             : "key"                                                                                                   ,
	targetSha256        : "sha256:" + "a".repeat(64)                                                                              ,
	groups              : [{ startLine: 2, endLine: 4, kind: "table" }]                                                           ,
	examples            : [{ label: "fixed", before: "a=1", after: "a = 1" }, { label: "preservation", before: "x", after: "x" }] ,
});

async function connection(capabilities: object, deadlineMs = 10_000, rule?: RuleApprovalHandlers, bind?: typeof codexWorkspace) {
	const input                   = new PassThrough()                                          ;
	const output                  = new PassThrough()                                          ;
	const replies                 = createInterface({ input: output })[Symbol.asyncIterator]() ;
	const decisions : unknown[][] = []                                                         ;
	const prepared  : unknown[][] = []                                                         ;

	const server = runApprovalMcp(async (...args) => {
		prepared.push(args);
		return proposal;
	}, async (...args) => {
		decisions.push(args);
		return "recorded";
	}, "99.0.0", { input, output, deadlineMs }, rule, bind);
	const next     = async () => JSON.parse((await replies.next()).value!)                                                                                        ;
	const send     = (message: object) => input.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n")                                                      ;
	const args     = { file: "nested/pilot.ts", key: "key" }                                                                                                      ;
	const call     = (id = 2, extra = {}) => send({ id, method: "tools/call", params: { name: "request_alignment_approval", arguments: { ...args, ...extra } } }) ;
	const callRule = (id = 2, extra = {}) => send({ id, method: "tools/call", params: { name: "request_rule_approval", arguments: { ...args, ...extra } } })      ;
	const close    = async () => { input.end(); await server; output.end(); }                                                                                     ;
	send({ id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities, clientInfo: { name: "test", version: "1" } } });
	expect((await next()).result.capabilities).toEqual({ tools: {}, resources: {} });
	send({ method: "notifications/initialized" });

	const root = async (uri = "file:///work") => {
		const lookup = await next();
		expect(lookup.method).toBe("roots/list");
		send({ id: lookup.id, result: { roots: [{ uri }] } });
	};
	return { next, send, call, callRule, close, decisions, prepared, root };
}

test("Codex discovers and refreshes the BoxBox status-line resource from local project state", async () => {
	const originalMode = process.env.BOXBOX_MODE ;
	const host         = await connection({})    ;

	try {
		host.send({ id: 2, method: "tools/list" });
		const statusline = (await host.next()).result.tools.find((candidate: { name: string }) => candidate.name === "boxbox_statusline");
		expect(statusline.annotations.readOnlyHint).toBe(true);
		expect(statusline._meta["openai/ui"].entrypoints).toEqual([{ type: "statusline", resourceUri: "ui://boxbox/footer" }]);

		const read = async (id: number, cwd: unknown, details = {}) => {
			const state = { thread: { workspace: { cwd } }, ...details };

			const params = { uri: "ui://boxbox/footer", _meta: { "com.openai/codex-statusline-state": state } };

			host.send({ id, method: "resources/read", params });

			return JSON.parse((await host.next()).result.contents[0].text);
		};

		process.env.BOXBOX_MODE = "align";
		expect(await read(3, "/work/one")).toMatchObject({ type: "text", children: ["▣ BB·ALIGN"] });
		process.env.BOXBOX_MODE = "off";
		expect(await read(4, "/work/two")).toMatchObject({ type: "text", children: ["▣ BB·OFF"] });
		const details = {
			thread  : { workspace: { cwd: "/work/two" }, model: { display_name: "Model" }, usage: { context: { used_percentage: 32 } } },
			account : { rate_limits: [{ limit_id: "codex", primary_limit: { window_minutes: 300, used_percent: 10 } }] },
		};

		expect(await read(6, "/work/two", details)).toMatchObject({ children: ["▣ BB·OFF · Model · Context 32% · 5h 10% used"] });
		const partial = {
			thread  : { workspace: { cwd: "/work/two" }, model: { display_name: "x".repeat(20000) }, usage: { context: null } },
			account : { rate_limits: [{ limit_id: "codex", primary_limit: null, secondary_limit: { window_minutes: 10080, used_percent: 42 } }] },
		};

		expect(await read(7, "/work/two", partial)                                ).toMatchObject({ children: [`▣ BB·OFF · ${"x".repeat(80)} · 168h 42% used`] }              ) ;
		expect(await read(8, "/work/two", { account: { rate_limits: "invalid" } })).toMatchObject({ children: ["▣ BB·OFF"] }                                                  ) ;
		expect(await read(5, "relative")                                          ).toMatchObject({ type: "text", props: { color: "yellow" }, children: ["▣ BB·UNAVAILABLE"] }) ;
	} finally {
		if (originalMode === undefined) delete process.env.BOXBOX_MODE;
		else process.env.BOXBOX_MODE = originalMode;
		await host.close();
	}
});

test.each([
	[{ action: "accept", content: { choice: "Approve"      } }, "approve"     ],
	[{ action: "accept", content: { choice: "Keep preview" } }, "keep-preview"],
	[{ action: "decline"                                     }, "keep-preview"],
	[{ action: "cancel"                                      }, "keep-preview"],
] as const)("native form consumes its host response once: %j", async (answer, choice) => {
	const host = await connection({ roots: {}, elicitation: { form: {} } });
	try {
		host.call();
		await host.root();
		const form = await host.next();
		expect(form.method        ).toBe     ("elicitation/create") ;
		expect(form.params.message).toContain(proposal.projectRoot) ;
		expect(form.params.message).toContain(proposal.digest     ) ;
		expect(form.params.message).toContain("preservation"      ) ;
		expect(form.params.message.split("\n").slice(0, 3)).toEqual([
			'Align "nested/pilot.ts" · L2–4 · 1 changed line',
			"Rule key",
			"Approve applies if checks pass. Keep preview writes nothing.",
		]);
		expect(form.params.requestedSchema.properties.choice.default).toBeUndefined();
		host.send({ id: "unrelated", result: { action: "accept", content: { choice: "Approve" } } });
		host.send({ id: form.id, result: answer });
		host.send({ id: form.id, result: answer });
		if (choice === "approve") await host.root();
		expect((await host.next()).result.isError).toBe(false);
		expect(host.decisions).toEqual([["/work", proposal, choice]]);
	} finally { await host.close(); }
});

test("hosts without workspace or form capabilities request registration through the active conversation", async () => {
	for (const capabilities of [{}, { roots: {}, elicitation: { url: {} } }, { elicitation: { form: {} } }]) {
		const host = await connection(capabilities);
		try {
			host.call();
			const text = (await host.next()).result.content[0].text;
			expect(text          )    .toContain   ("approval-preview --session") ;
			expect(text          ).not.toContain   (proposal.correlation        ) ;
			expect(host.prepared )    .toHaveLength(0                           ) ;
			expect(host.decisions)    .toHaveLength(0                           ) ;
		} finally { await host.close(); }
	}
});

test("expiry cancels the outstanding form and a late response cannot consume the preview", async () => {
	const host = await connection({ roots: {}, elicitation: {} }, 25);
	try {
		host.call();
		await host.root();
		const form = await host.next();
		expect((await host.next()).params.requestId).toBe(form.id);
		host.send({ id: form.id, result: { action: "accept", content: { choice: "Approve" } } });
		expect((await host.next()).result.content[0].text).toContain("Native delivery could not be confirmed");
		expect(host.decisions).toHaveLength(0);
	} finally { await host.close(); }
});

test("a supplied tool decision and malformed form reply authorize nothing", async () => {
	const host = await connection({ roots: {}, elicitation: {} });
	try {
		for (const unexpected of [{ choice: "Approve" }, { session: "other" }, { root: "/elsewhere" }]) {
			host.call(2, unexpected);
			expect((await host.next()).result.isError).toBe(true);
		}
		expect(host.prepared).toHaveLength(0);
		host.call(3);
		await host.root();
		const form = await host.next();
		host.send({ id: form.id, result: { action: "accept", content: {} } });
		expect((await host.next()).result.content[0].text).toContain("Native delivery could not be confirmed");
		expect(host.decisions).toHaveLength(0);
	} finally { await host.close(); }
});


test("ambiguous roots and a workspace switched while answering never reach application", async () => {
	const host = await connection({ roots: {}, elicitation: {} });
	try {
		host.call();
		const first = await host.next();
		host.send({ id: first.id, result: { roots: [{ uri: "file:///a" }, { uri: "file:///b" }] } });
		expect((await host.next()).result.content[0].text).toContain("approval-preview --session");
		expect(host.prepared).toHaveLength(0);
		host.call(3);
		await host.root();
		const form = await host.next();
		host.send({ id: form.id, result: { action: "accept", content: { choice: "Approve" } } });
		await host.root("file:///elsewhere");
		const summary = (await host.next()).result.content[0].text;
		expect(summary       )    .toContain   (proposal.digest     ) ;
		expect(summary       ).not.toContain   (proposal.correlation) ;
		expect(host.decisions)    .toHaveLength(0                   ) ;
	} finally { await host.close(); }
});

test("rule tool is conditional and rejects extra arguments without preparing", async () => {
	const prepared : unknown[][]          = []                                                                                                                                       ;
	const rule     : RuleApprovalHandlers = { prepare: async (...args) => { prepared.push(args); return { message: "proof", digest: "digest" }; }, commit: async () => "committed" } ;
	for (const handlers of [undefined, rule]) {
		const host = await connection({ roots: {}, elicitation: {} }, 10_000, handlers);
		try {
			host.send({ id: 8, method: "tools/list" });
			const tools = (await host.next()).result.tools;
			const expected = handlers
				? ["request_alignment_approval", "request_rule_approval", "boxbox_statusline"]
				: ["request_alignment_approval", "boxbox_statusline"];

			expect(tools.map((item: { name: string }) => item.name)).toEqual(expected);
			if (handlers) expect(tools[1].inputSchema.additionalProperties).toBe(false);
			host.callRule(2, { choice: "Approve" });
			expect((await host.next()).result.isError).toBe(true);
		} finally { await host.close(); }
	}
	expect(prepared).toHaveLength(0);
});

test("a form without host roots keeps Check available and ignores workspace hints", async () => {
	const attempts : string[]             = [] ;
	const rule     : RuleApprovalHandlers = {
		prepare : async () => { attempts.push("prepare"); throw new Error("unexpected proposal"); } ,
		commit  : async () => { attempts.push("commit");  throw new Error("unexpected write");    } ,
	};
	const host = await connection({ elicitation: { form: {} } }, 10_000, rule);
	try {
		const params = {
			name      : "request_rule_approval"                                                ,
			arguments : { file: "nested/pilot.ts", key: "key" }                                ,
			_meta     : { threadId: "example", thread: { workspace: { cwd: "/unverified" } } } ,
		};
		host.send({ id: 2, method: "tools/call", params });
		const reply = await host.next();
		expect(reply.id).toBe(2);
		expect(reply.result.isError).toBe(false);
		const text = reply.result.content[0].text;
		expect(text)    .toContain("does not advertise workspace roots") ;
		expect(text)    .toContain("No rule was approved"              ) ;
		expect(text)    .toContain("read-only Check"                   ) ;
		expect(text)    .toContain("Do not retry on this connection"   ) ;
		expect(text).not.toContain("approval-preview"                  ) ;

		expect(attempts).toHaveLength(0);
		host.send({ id: 3, method: "ping" });
		expect((await host.next()).result).toEqual({});
	} finally { await host.close(); }
});

test("rule approval without a host form never offers alignment fallback", async () => {
	let prepared                     = false                                                                                                                         ;
	const rule: RuleApprovalHandlers = { prepare: async () => { prepared = true; return { message: "proof", digest: "digest" }; }, commit: async () => "committed" } ;
	const host                       = await connection({ roots: {} }, 10_000, rule)                                                                                 ;
	try {
		host.callRule();
		const text = (await host.next()).result.content[0].text;
		expect(text    )    .toContain("No rule was approved") ;
		expect(text    ).not.toContain("approval-preview"    ) ;
		expect(prepared)    .toBe     (false                 ) ;
	} finally { await host.close(); }
});

test.each([
	[{ action: "accept", content: { choice: "Approve" } }, true],
	[{ action: "decline" }, false],
	[{ action: "accept", content: { choice: "Keep preview" } }, false],
	[{ action: "accept", content: { choice: "Approve", extra: true } }, false],
] as const)("rule form accepts only explicit approval: %j", async (answer, approved) => {
	const form                             = { message: "complete proof\ndigest", digest: "digest" }                                                                                         ;
	const prepared  : unknown[][]          = []                                                                                                                                              ;
	const committed : unknown[][]          = []                                                                                                                                              ;
	const rule      : RuleApprovalHandlers = { prepare: async (...args) => { prepared.push(args); return form; }, commit: async (...args) => { committed.push(args); return "committed"; } } ;
	const host                             = await connection({ roots: {}, elicitation: {} }, 10_000, rule)                                                                                  ;
	try {
		host.callRule();
		await host.root();
		const question = await host.next();
		expect(question.params.message).toBe(form.message);
		host.send({ id: question.id, result: answer });
		if (approved) await host.root();
		const result = await host.next();
		expect(result.result.content[0].text).toContain     (approved ? "committed" : "approved") ;
		expect(prepared[0].slice(0, 3)      ).toEqual       (["/work", "nested/pilot.ts", "key"]) ;
		expect(prepared[0][3]               ).toBeInstanceOf(AbortSignal                        ) ;
		expect(committed                    ).toHaveLength  (approved ? 1 : 0                   ) ;
		if (approved) expect(committed[0]).toEqual(["/work", form, prepared[0][3]]);
	} finally { await host.close(); }
});

test("rule approval rejects root drift", async () => {
	let committed                    = false                                                                                                                            ;
	const rule: RuleApprovalHandlers = { prepare: async () => ({ message: "proof", digest: "digest" }), commit: async () => { committed = true; return "committed"; } } ;
	const host                       = await connection({ roots: {}, elicitation: {} }, 10_000, rule)                                                                   ;
	try {
		host.callRule();
		await host.root();
		const question = await host.next();
		expect(question.params.message).toBe("proof\ndigest");
		host.send({ id: question.id, result: { action: "accept", content: { choice: "Approve" } } });
		await host.root("file:///elsewhere");
		expect((await host.next()).result.content[0].text).toContain("No rule was approved");
		expect(committed).toBe(false);
	} finally { await host.close(); }
});

test.each(["notifications/cancelled", "notifications/roots/list_changed"])("%s after assent aborts the in-flight rule commit", async (method) => {
	let start!: () => void;
	const started = new Promise<void>(resolve => { start = resolve; });
	let didAbort!: () => void;
	const aborted = new Promise<void>(resolve => { didAbort = resolve; });
	const rule: RuleApprovalHandlers = {
		prepare: async () => ({ message: "proof", digest: "digest" }),
		commit: async (_root, _form, signal) => {
			start();
			await new Promise<void>(resolve => signal.addEventListener("abort", () => { didAbort(); resolve(); }, { once: true }));
			signal.throwIfAborted();
			throw new Error("expected the in-flight request to be aborted");
		},
	};
	const host = await connection({ roots: {}, elicitation: {} }, 10_000, rule);
	try {
		host.callRule();
		await host.root();
		const question = await host.next();
		host.send({ id: question.id, result: { action: "accept", content: { choice: "Approve" } } });
		await host.root();
		await started;
		host.send({ method, params: { requestId: 2 } });
		await aborted;
		if (method === "notifications/roots/list_changed") {
			const result = await host.next();
			expect(result.result.content[0].text).toContain("Host workspace changed. No rule was approved");
		}
	} finally { await host.close(); }
});

test("Codex requires one matching loaded local environment and one runtime root", () => {
	const env    = { environmentId: "local", cwd: "/work", runtimeWorkspaceRoots: ["/work"] }      ;
	const thread = { id: "thread", status: { type: "active" }, cwd: "/work", environments: [env] } ;
	expect(localRoot({ thread }, "thread")).toBe("/work");
	expect(localRoot({ thread }, "other")).toBeUndefined();
	for (const type of ["notLoaded", "systemError"]) {
		expect(localRoot({ thread: { ...thread, status: { type } } }, "thread")).toBeUndefined();
	}
	for (const environments of [
		null, [], [env, env], [{ ...env, environmentId: "remote" }], [{ ...env, cwd: "/elsewhere" }],
		...[[], ["/other"], ["/work", "/other"]].map(runtimeWorkspaceRoots => [{ ...env, runtimeWorkspaceRoots }]),
	]) {
		expect(localRoot({ thread: { ...thread, environments } }, "thread")).toBeUndefined();
	}
});

test.each([
	["stable", ["/work", "/work", "/work"], true],
	["drift", ["/work", "/other"], false],
	["disconnect", ["/work", undefined], false],
	["late change", ["/work", "/work", "/other"], false],
] as const)("Codex form checks the live binding through publication: %s", async (_, sequence, expected) => {
	const roots = [...sequence] ;
	let written = false         ;
	let closed  = false         ;
	const rule: RuleApprovalHandlers = {
		prepare: async () => ({ message: "file proof", digest: "proof" }),
		commit: async (_root, _form, _signal, check) => {
			await check!();
			written = true;
			return "registered";
		},
	};
	const host = await connection({ elicitation: { form: {} } }, 1000, rule, async meta => {
		expect(meta).toEqual({ threadId: "host" });
		return { read: async () => roots.shift(), close: () => { closed = true; } };
	});
	try {
		host.send({ id: 2, method: "tools/call", params: { name: "request_rule_approval", arguments: { file: "pilot.ts", key: "key" }, _meta: { threadId: "host" } } });
		const question = await host.next();
		expect(question.method).toBe("elicitation/create");
		host.send({ id: question.id, result: { action: "accept", content: { choice: "Approve" } } });
		const reply = await host.next();
		expect(reply.result.content[0].text === "registered").toBe(expected);

		expect(written).toBe(expected);
		expect(roots).toHaveLength(0);
	} finally { await host.close(); }
	expect(closed).toBe(true);
});

test("a failed advertised roots lookup cannot switch to Codex discovery", async () => {
	let attempted = false;
	const rule: RuleApprovalHandlers = {
		prepare: async () => { throw new Error("unexpected proposal"); },
		commit: async () => { throw new Error("unexpected publication"); },
	};
	const host = await connection({ roots: {}, elicitation: {} }, 1000, rule, async () => { attempted = true; return undefined; });
	try {
		host.callRule();
		const lookup = await host.next();
		expect(lookup.method).toBe("roots/list");
		host.send({ id: lookup.id, result: { roots: [] } });
		expect((await host.next()).result.content[0].text).toContain("No rule was approved");
		expect(attempted).toBe(false);
	} finally { await host.close(); }
});
