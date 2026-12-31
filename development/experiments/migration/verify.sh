#!/bin/sh
set -eu
log=$(mktemp)
trap 'rm -f "$log"' EXIT
cd ../../..
bun test --preload ./development/experiments/migration/shadow.mjs test/python-align.test.ts \
    test/python-assignment-envelope.test.ts test/python-packed-regions.test.ts \
    test/python-kinds.test.ts test/python-layout-coverage.test.ts test/python-mixed-initialization.test.ts \
    > "$log" 2>&1 || { cat "$log"; exit 1; }
tail -4 "$log"
awk '/^Planner shadow / {count++; if ($3 > $4) used=1; last=$0}
    END {print count, "observations", last; if (!used) exit 1}' "$log"
