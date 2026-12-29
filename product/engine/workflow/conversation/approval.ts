import      { createHash, randomUUID } from "node:crypto" ;

import      {
              lstatSync            ,
              mkdirSync            ,
              readFileSync         ,
              renameSync           ,
              rmdirSync            ,
              unlinkSync           ,
              writeFileSync
                                     } from "node:fs"     ;
import      { join                   } from "node:path"   ;

export interface ApprovalPreview {
	readonly projectRoot         : string                                                                        ;
	readonly projectRelativeFile : string                                                                        ;
	readonly targetSha256        : string                                                                        ;
	readonly ruleKey             : string                                                                        ;
	readonly fileScope           : string                                                                        ;
	readonly groups              : readonly { startLine: number; endLine: number; kind: string }[]               ;
	readonly examples            : readonly { label: "fixed" | "preservation"; before: string; after: string }[] ;
}
export interface ApprovalRequest extends ApprovalPreview {
	readonly schemaVersion : 1                                    ;
	readonly kind          : "boxbox-approval-request"            ;
	readonly digest        : string                               ;
	readonly correlation   : string                               ;
	readonly choices       : readonly ["approve", "keep-preview"] ;
}
export interface HostDeliveryObservation {
	readonly interactiveControls : boolean ;
	readonly requestAccepted     : boolean ;
	readonly visibleConfirmed    : boolean ;
}
export interface ApprovalDelivery {
	readonly channel : "native-card" | "conversation" ;
	readonly request : ApprovalRequest                ;
	readonly notice  : string                         ;
}

const sha256 = (value: string): string => `sha256:${createHash("sha256").update(value).digest("hex")}`;

function canonical(preview: ApprovalPreview): string {
	return JSON.stringify({ projectRoot: preview.projectRoot, projectRelativeFile: preview.projectRelativeFile, targetSha256: preview.targetSha256, ruleKey: preview.ruleKey, fileScope: preview.fileScope, groups: preview.groups.map(group => [group.startLine, group.endLine, group.kind]), examples: preview.examples.map(example => [example.label, example.before, example.after]) });
}

function validatePreview(preview: ApprovalPreview): void {
	if (!preview.projectRelativeFile || preview.projectRelativeFile.startsWith("/") || preview.projectRelativeFile.split(/[\\/]/u).includes("..")) throw new Error("approval target must be a project-relative file");
	if (!/^sha256:[0-9a-f]{64}$/u.test(preview.targetSha256)) throw new Error("approval request needs the current target SHA-256");
	if (!preview.ruleKey || !preview.fileScope) throw new Error("approval request needs an exact rule key and file scope");
	if (preview.groups.length === 0) throw new Error("approval request needs at least one affected group");
	if (!preview.examples.some(example => example.label === "fixed") || !preview.examples.some(example => example.label === "preservation")) throw new Error("approval request needs fixed and preservation examples");
}

/** Builds an immutable request whose digest binds the exact file, rule, scope, groups and preview bytes. */
export function approvalRequest(preview: ApprovalPreview): ApprovalRequest {
	validatePreview(preview);
	return { schemaVersion: 1, kind: "boxbox-approval-request", ...preview, digest: sha256(canonical(preview)), correlation: randomUUID(), choices: ["approve", "keep-preview"] };
}

/** Host acceptance is not visibility. Without observable confirmation, use the conversation fallback. */
export function approvalDelivery(request: ApprovalRequest, observation: HostDeliveryObservation): ApprovalDelivery {
	const visible = observation.interactiveControls && observation.requestAccepted && observation.visibleConfirmed;
	return visible ? { channel: "native-card", request, notice: `Approval card visible for ${request.digest} (${request.correlation})` } : { channel: "conversation", request, notice: `Native approval visibility was not confirmed. Reply with exactly "BoxBox Approve ${request.correlation} ${request.digest}" or "BoxBox Keep preview ${request.correlation} ${request.digest}".` };
}

export type ApprovalChoice = "approve" | "keep-preview";

interface PendingApproval {
	readonly project     : string ;
	readonly file        : string ;
	readonly key         : string ;
	readonly digest      : string ;
	readonly correlation : string ;
	readonly expiresAt   : number ;
}

export function approvalReply(text: string): { choice: ApprovalChoice; correlation: string; digest: string } | undefined {
	const match = /^BoxBox (Approve|Keep preview) ([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}) (sha256:[0-9a-f]{64})$/u.exec(text.trim());
	if (!match) return undefined;

	return { choice: match[1] === "Approve" ? "approve" : "keep-preview", correlation: match[2]!, digest: match[3]! };
}

/** Only the current request may be consumed; a crashed lock leaves the session closed to writes. */
function withRequestLock<T>(directory: string, action: (path: string) => T): T {
	const lock = join(directory, "approval.lock");
	mkdirSync(lock, { mode: 0o700 });
	try { return action(join(directory, "approval.pending")); }
	finally { rmdirSync(lock); }
}

export function registerApproval(directory: string, request: ApprovalRequest): void {
	const pending: PendingApproval = {
		project     : request.projectRoot         ,
		file        : request.projectRelativeFile ,
		key         : request.ruleKey             ,
		digest      : request.digest              ,
		correlation : request.correlation         ,
		expiresAt   : Date.now() + 15 * 60_000    ,
	};
	withRequestLock(directory, path => {
		const temporary = `${path}.${randomUUID()}.tmp`;
		writeFileSync(temporary, JSON.stringify(pending), { flag: "wx", mode: 0o600 });
		try { renameSync(temporary, path); }
		catch (error) { unlinkSync(temporary); throw error; }
	});
}

export function consumeApproval(directory: string, correlation: string, digest: string): PendingApproval {
	return withRequestLock(directory, path => {
		const status = lstatSync(path, { throwIfNoEntry: false });
		if (!status?.isFile() || status.nlink !== 1 || status.size > 65_536) throw new Error("No active BoxBox approval request");
		const record = JSON.parse(readFileSync(path, "utf8")) as Partial<PendingApproval> | null;
		if (!record || record.correlation !== correlation || record.digest !== digest) throw new Error("Approval does not match the active request");
		if (
		       typeof record.expiresAt !== "number"
		    || typeof record.project   !== "string"
		    || typeof record.file      !== "string"
		    || typeof record.key       !== "string"
		) throw new Error("Invalid pending approval");
		unlinkSync(path);
		if (Date.now() >= record.expiresAt) throw new Error("Approval request expired");

		return { project: record.project, file: record.file, key: record.key, correlation, digest, expiresAt: record.expiresAt };
	});
}
