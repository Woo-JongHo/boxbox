#!/usr/bin/env bun
import { runInternal } from "@/packages/node/internal-runner.ts";
export { runInternal };

if (import.meta.main) process.exitCode = await runInternal(process.argv.slice(2));
