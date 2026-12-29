#!/usr/bin/env bun
import { forwardTool } from "@/engine/forward-tool.ts";
export * from "@/engine/languages/typescript/tools/10_observe-shapes.ts";

if (import.meta.main) forwardTool(import.meta.resolve("@/engine/languages/typescript/tools/10_observe-shapes.ts"));
