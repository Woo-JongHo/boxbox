import      { describe, expect, test } from "bun:test"                                   ;
import      {
              mkdtempSync          ,
              readFileSync         ,
              rmSync               ,
              writeFileSync
                                     } from "node:fs"                                    ;
import      { tmpdir                 } from "node:os"                                    ;
import      { join                   } from "node:path"                                  ;

import      {
              approvalDelivery     ,
              approvalReply        ,
              approvalRequest      ,
              consumeApproval      ,
              registerApproval
                                     } from "@/engine/workflow/conversation/approval.ts" ;

const request = () => approvalRequest({
	projectRoot         : "/project"                                                                                                                                                ,
	projectRelativeFile : "src/pilot.ts"                                                                                                                                            ,
	targetSha256        : "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"                                                                                 ,
	ruleKey             : "v1|typescript|SourceFile|declaration-equals|equals>semicolon"                                                                                            ,
	fileScope           : "src/pilot.ts"                                                                                                                                            ,
	groups              : [{ startLine: 2, endLine: 4, kind: "declaration-equals" }]                                                                                                ,
	examples            : [{ label: "fixed", before: "const a = 1;\n", after: "const a = 1;\n" }, { label: "preservation", before: "const a = /x/;\n", after: "const a = /x/;\n" }] ,
});
describe("approval handoff", () => {
	test("uses a native card only after visible delivery is observed", () => {
		const proposal = request();
		expect(approvalDelivery(proposal, { interactiveControls: true, requestAccepted: true, visibleConfirmed: true }).channel).toBe("native-card");
	});
	test("falls back after accepted but unconfirmed delivery and without controls", () => {
		const proposal = request         ()                                                                                        ;
		const accepted = approvalDelivery(proposal, { interactiveControls: true, requestAccepted: true, visibleConfirmed: false }) ;
		expect(accepted                                                                                                           ).toMatchObject({ channel: "conversation", request: proposal }) ;
		expect(accepted.notice                                                                                                    ).toContain    (proposal.digest                               ) ;
		expect(approvalDelivery(proposal, { interactiveControls: false, requestAccepted: false, visibleConfirmed: false }).channel).toBe         ("conversation"                                ) ;
	});
});


test("a conversation decision requires the exact explicit choice and a live session request", () => {
	const directory = mkdtempSync(join(tmpdir(), "boxbox-approval-expiry-"));
	try {
		const first  = request() ;
		const second = request() ;
		expect(first.correlation                                                   ).not.toBe   (second.correlation                                                         ) ;
		expect(first.digest                                                        )    .toBe   (second.digest                                                              ) ;
		expect(approvalReply(`BoxBox Approve ${first.correlation} ${first.digest}`))    .toEqual({ choice: "approve", correlation: first.correlation, digest: first.digest }) ;
		expect(approvalReply(`Approve ${first.digest}`)).toBeUndefined();
		expect(approvalReply(`BoxBox Approve ${first.correlation} ${first.digest} and more`)).toBeUndefined();

		registerApproval(directory, first);
		registerApproval(directory, second);
		expect(() => consumeApproval(directory, first.correlation, first.digest)).toThrow("does not match");
		const path    = join(directory, "approval.pending")                                      ;
		const expired = { ...JSON.parse(readFileSync(path, "utf8")), expiresAt: Date.now() - 1 } ;
		writeFileSync(path, JSON.stringify(expired));
		expect(() => consumeApproval(directory, second.correlation, second.digest)).toThrow("expired");
		expect(() => consumeApproval(directory, second.correlation, second.digest)).toThrow("No active");

		registerApproval(directory, first);
		expect(consumeApproval(directory, first.correlation, first.digest).file).toBe("src/pilot.ts");
		expect(() => consumeApproval(directory, first.correlation, first.digest)).toThrow("No active");
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});
