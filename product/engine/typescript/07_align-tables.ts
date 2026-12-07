#!/usr/bin/env bun
import { forwardTool } from "@/engine/forward-tool.ts";
export * from "@/engine/inspection/languages/typescript/tools/07_align-tables.ts";

if (import.meta.main) forwardTool(import.meta.resolve("@/engine/inspection/languages/typescript/tools/07_align-tables.ts"));
