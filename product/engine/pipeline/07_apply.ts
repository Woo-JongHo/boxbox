/** @file Apply a synchronous or asynchronous update within a single file transaction. */
import      { cleanupUpdate, commitUpdate, prepareUpdate } from "@/engine/changes/writing/atomic-write.ts" ;
import type { SafeFileOperations, StagedFile             } from "@/engine/changes/writing/atomic-write.ts" ;

export      { readStage, writeStage            } from "@/engine/changes/writing/atomic-write.ts";
export type { SafeFileOperations, StagedFile   } from "@/engine/changes/writing/atomic-write.ts";

/**
 * Finishes the change in a working copy with the same directory and extension as the target, then replaces it exactly once.
 * The lock only coordinates writers that use this helper, and identity and bytes are rechecked right before commit.
 */
export async function updateFileAtomically(target: string, update: (file: StagedFile) => Promise<void>, operations: SafeFileOperations = {}): Promise<boolean> {
	const prepared = prepareUpdate(target);
	try {
		await update(prepared);
		return commitUpdate(prepared, operations);
	} finally { cleanupUpdate(prepared); }
}

/** Synchronous entry point with the same safety contract, for line engines that use synchronous parsers. */
export function updateFileAtomicallySync(target: string, update: (file: StagedFile) => void, operations: SafeFileOperations = {}): boolean {
	const prepared = prepareUpdate(target);
	try {
		update(prepared);
		return commitUpdate(prepared, operations);
	} finally { cleanupUpdate(prepared); }
}
