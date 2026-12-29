#!/usr/bin/env bun
import      { runAlignCli    } from "@/engine/changes/writing/line-aligner.ts"     ;
import      { PYTHON_ALIGNER } from "@/engine/languages/python/core/03_profile.ts" ;

const result = runAlignCli(PYTHON_ALIGNER, process.argv.slice(2), { groupsOnly: true });

console.log(result.report);

process.exit(result.code);
