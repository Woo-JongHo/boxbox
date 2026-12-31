/** @file Check file identity, approved bytes and configuration provenance before replacement. */
import      { createHash          } from "node:crypto"                     ;
import      { lstatSync           } from "node:fs"                         ;
import      { PipelineSafetyError } from "@/engine/results/recovery.ts"    ;
import type { ApprovalSelection   } from "@/engine/contracts/alignment.ts" ;

/** Metadata captured from the original file or a private working copy. */
export interface FileIdentity {
	readonly dev     : number ;
	readonly ino     : number ;
	readonly mode    : number ;
	readonly size    : number ;
	readonly mtimeMs : number ;
	readonly ctimeMs : number ;
}

/** Fields that must agree across snapshots of the same file. */
const IDENTITY_FIELDS = ["dev", "ino", "mode", "size", "mtimeMs", "ctimeMs"] as const;

/** Refuse links and non-regular files before reading or replacing a path. */
export function identity(path: string): FileIdentity {
	const value = lstatSync(path);
	if (value.isSymbolicLink()) throw new Error(`refusing to replace symbolic link: ${path}`);
	if (!value.isFile()) throw new Error(`refusing to replace non-regular file: ${path}`);
	if (value.nlink !== 1) throw new Error(`refusing to replace multiply-linked file: ${path}`);
	return {
		dev     : value.dev     ,
		ino     : value.ino     ,
		mode    : value.mode    ,
		size    : value.size    ,
		mtimeMs : value.mtimeMs ,
		ctimeMs : value.ctimeMs ,
	};
}

/** Compare all recorded metadata, including mode and change time. */
export function sameIdentity(left: FileIdentity, right: FileIdentity): boolean {
	return IDENTITY_FIELDS.every(field => left[field] === right[field]);
}

/** Bind an explicit approval to the input bytes before alignment. */
export function verifySourceHash(initial: Buffer, selection?: ApprovalSelection): void {
	if (selection && `sha256:${createHash("sha256").update(initial).digest("hex")}` !== selection.sourceHash) throw new PipelineSafetyError("Approval source changed before alignment");
}

/** Require the first output to match the approved preview when supplied. */
export function verifyCandidate(firstOutput: Buffer, selection?: ApprovalSelection): void {
	if (selection && `sha256:${createHash("sha256").update(firstOutput).digest("hex")}` !== selection.candidateHash) throw new PipelineSafetyError("Alignment differs from the approved preview");
}

/** Reject changes to the configuration or approval evidence since startup. */
export function verifyProvenance(options: { readonly provenance?: () => string }, initialProvenance: string | undefined): void {
	if (options.provenance && options.provenance() !== initialProvenance) throw new PipelineSafetyError("configuration or approval provenance changed before commit");
}
