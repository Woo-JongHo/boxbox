import { expect, test                         } from "bun:test"                            ;
import { codexHookReport, inspectCodexHooks  } from "@/engine/operations/codex-hooks.ts" ;

const root   = process.cwd()                                                             ;
const events = ["sessionStart", "userPromptSubmit", "preToolUse", "postToolUse", "stop"] ;
const hooks  = events.map(eventName => ({
	eventName                             ,
	pluginId    : "boxbox@boxbox-plugins" ,
	source      : "plugin"                ,
	handlerType : "command"               ,
	enabled     : true                    ,
	trustStatus : "trusted"
}));
const entry = { cwd: root, hooks, errors: [], warnings: [] };

test("doctor separates missing, disabled, untrusted, modified and unknown events", () => {
	const data = [{ ...entry, hooks: [
		{ ...hooks[0], pluginId: "other"       },
		{ ...hooks[1], enabled: false          },
		{ ...hooks[2], trustStatus: "untrusted" },
		{ ...hooks[3], trustStatus: "modified"  },
		{ ...hooks[4], trustStatus: "future"    }
	] }];
	const report = codexHookReport(root, { data });
	expect(report.ok                           ).toBe     (false                                                      ) ;
	expect(report.events.map(row => row.status)).toEqual  (["missing", "disabled", "untrusted", "modified", "unknown"]) ;
	expect(report.detail                       ).toContain("/hooks"                                                   ) ;
});

test("doctor never treats partial, duplicate or cross-project responses as trusted", () => {
	for (const row of [{ ...entry, errors: ["failure"] }, { ...entry, cwd: root + "-other" }, { ...entry, hooks: [...hooks, hooks[0]] }]) {
		expect(codexHookReport(root, { data: [row] }).events[0].status).toBe("unknown");
	}
});

test("doctor requests only initialization and a scoped read-only hook list", async () => {
	const script = `
		const expected = ["initialize", "initialized", "hooks/list"];
		require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
			const request = JSON.parse(line);
			if (request.method !== expected.shift()) process.exit(3);
			if (request.id === 1) console.log(JSON.stringify({ id: 1, result: {} }));
			if (request.id === 2 && request.params.cwds[0] === ${JSON.stringify(root)}) {
				console.log(JSON.stringify({ id: 2, result: { data: [${JSON.stringify(entry)}] } }));
			}
		});
	`;
	const report = await inspectCodexHooks(root, [process.execPath, "-e", script]);
	expect(report.events.map(row => row.status)).toEqual  (events.map(() => "trusted")) ;
	expect(report.registrationOk               ).toBe     (true                       ) ;
	expect(report.detail                       ).toContain("do not prove delivery"    ) ;
});

test("doctor bounds hanging or unavailable app servers", async () => {
	const timeout = await inspectCodexHooks(root, [process.execPath, "-e", "setInterval(() => {}, 1000)"], 100);
	expect(timeout.detail).toContain("timed out");
	const missing = await inspectCodexHooks(root, []);
	expect(missing.ok).toBe(false);
	expect(missing.events.every(row => row.status === "unknown")).toBe(true);
});

test("trusted hooks require current delivery without a coverage gap for a successful doctor", () => {
	const observed = {
		status       : "observed"                 ,
		version      : "0.3.0-rc.6"               ,
		excluded     : 0                          ,
		postToolUses : 1                          ,
		stops        : 0                          ,
		fileChecks   : 0                          ,
		alignedEdits : 0                          ,
		unreadable   : 0                          ,
		lastAt       : "2026-12-29T00:00:00.000Z" ,
		incomplete   : false                      ,
		detail       : "One PostToolUse receipt."
	};
	const response = { data: [entry] }                                    ;
	const ready    = codexHookReport(root, response, undefined, observed) ;
	expect(ready.registrationOk).toBe(true);
	expect(ready.ok).toBe(ready.mode !== "off");

	for (const delivery of [
		{ ...observed, status: "registered", postToolUses: 0 },
		{ ...observed, incomplete: true },
		{ status: "unknown" as const, detail: "No session." }
	]) {
		const report = codexHookReport(root, response, undefined, delivery);
		expect(report.registrationOk).toBe(true);
		expect(report.ok).toBe(false);
	}
	const partial = codexHookReport(root, undefined, undefined, observed, true);
	expect(partial                                                                              ).toMatchObject({ ok: false, registrationOk: false, registrationAccessDenied: true, status: ready.mode === "off" ? "not-ready" : "partial" }) ;
	expect(partial.detail                                                                       ).toContain    ("/hooks"                                                                                                                    ) ;
	expect(partial.delivery                                                                     ).toEqual      (observed                                                                                                                    ) ;
	expect(codexHookReport(root, undefined, undefined, { ...observed, incomplete: true }).status).toBe         ("not-ready"                                                                                                                 ) ;
	const blocked = { ...entry, hooks: hooks.map(row => ({ ...row, trustStatus: "untrusted" })) };
	expect(codexHookReport(root, { data: [blocked] }, undefined, observed).status).toBe("not-ready");
});

test("doctor distinguishes a denied registration probe without exposing stderr", async () => {
	const script = 'console.error("private host path\\nError: Operation not permitted (os error 1)");process.exitCode=1' ;
	const denied = await inspectCodexHooks(root, [process.execPath, "-e", script])                                       ;
	expect(denied.registrationAccessDenied)    .toBe     (true               ) ;
	expect(denied.registrationOk          )    .toBe     (false              ) ;
	expect(JSON.stringify(denied)         ).not.toContain("private host path") ;
	const other = await inspectCodexHooks(root, [process.execPath, "-e", 'console.error("unavailable");process.exitCode=1']);
	expect(other.registrationAccessDenied).toBe(false);
});
