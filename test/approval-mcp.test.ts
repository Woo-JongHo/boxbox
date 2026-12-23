import      { expect, test    } from "bun:test"                                   ;
import      { PassThrough     } from "node:stream"                                ;
import      { createInterface } from "node:readline"                              ;

import      { runApprovalMcp  } from "@/packages/cli/approval-mcp.ts"             ;
import      { approvalRequest } from "@/engine/workflow/conversation/approval.ts" ;

const proposal = approvalRequest({
	projectRoot         : "/work/nested"                                                                                          ,
	projectRelativeFile : "pilot.ts"                                                                                              ,
	fileScope           : "pilot.ts"                                                                                              ,
	ruleKey             : "key"                                                                                                   ,
	targetSha256        : "sha256:" + "a".repeat(64)                                                                              ,
	groups              : [{ startLine: 2, endLine: 4, kind: "table" }]                                                           ,
	examples            : [{ label: "fixed", before: "a=1", after: "a = 1" }, { label: "preservation", before: "x", after: "x" }] ,
});

async function connection(capabilities: object, deadlineMs = 10_000) {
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
	}, "99.0.0", { input, output, deadlineMs });
	const next  = async () => JSON.parse((await replies.next()).value!)                                                                                        ;
	const send  = (message: object) => input.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n")                                                      ;
	const args  = { file: "nested/pilot.ts", key: "key" }                                                                                                      ;
	const call  = (id = 2, extra = {}) => send({ id, method: "tools/call", params: { name: "request_alignment_approval", arguments: { ...args, ...extra } } }) ;
	const close = async () => { input.end(); await server; output.end(); }                                                                                     ;
	send({ id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities, clientInfo: { name: "test", version: "1" } } });
	expect((await next()).result.capabilities).toEqual({ tools: {}, resources: {} });
	send({ method: "notifications/initialized" });

	const root = async (uri = "file:///work") => {
		const lookup = await next();
		expect(lookup.method).toBe("roots/list");
		send({ id: lookup.id, result: { roots: [{ uri }] } });
	};
	return { next, send, call, close, decisions, prepared, root };
}

test("Codex discovers and refreshes the BoxBox status-line resource from local project state", async () => {
	const originalMode = process.env.BOXBOX_MODE ;
	const host         = await connection({})    ;

	try {
		host.send({ id: 2, method: "tools/list" });
		const statusline = (await host.next()).result.tools.find((candidate: { name: string }) => candidate.name === "boxbox_statusline");
		expect(statusline.annotations.readOnlyHint).toBe(true);
		expect(statusline._meta["openai/ui"].entrypoints).toEqual([{ type: "statusline", resourceUri: "ui://boxbox/footer" }]);

		const read = async (id: number, cwd: unknown) => {
			const state = { thread: { workspace: { cwd } } };

			const params = { uri: "ui://boxbox/footer", _meta: { "com.openai/codex-statusline-state": state } };

			host.send({ id, method: "resources/read", params });

			return JSON.parse((await host.next()).result.contents[0].text);
		};

		process.env.BOXBOX_MODE = "align";
		expect(await read(3, "/work/one")).toMatchObject({ type: "text", children: ["▣ BB·ALIGN"] });
		process.env.BOXBOX_MODE = "off";
		expect(await read(4, "/work/two")).toMatchObject({ type: "text", children: ["▣ BB·OFF"] });
		expect(await read(5, "relative")).toMatchObject({ type: "text", props: { color: "yellow" }, children: ["▣ BB·UNAVAILABLE"] });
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
