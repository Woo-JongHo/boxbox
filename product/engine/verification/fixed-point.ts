/** @file Require a stable byte result across successive formatting passes. */
import      { readFileSync } from "node:fs" ;
import      { PipelineError, operationRecovery } from "@/engine/results/recovery.ts" ;

/** The second pass must reproduce the exact bytes approved after the first pass. */
export function verifyFixedPoint(working: string, firstOutput: Buffer, display: string): void {
	if (!readFileSync(working).equals(firstOutput)) throw new PipelineError("format pipeline did not reach a byte fixed point", operationRecovery(display, "safety", "The verified pipeline output is not stable"));
}
