#!/bin/sh
# Invoke from development/experiments/migration with a fresh absolute output directory.
set -eu
work=${1:?supply an absolute temporary directory}
case "$work" in /*) ;; *) exit 2 ;; esac
python3 build.py "$work"
(cd ../../.. && bun development/experiments/rust-alignment/prepare.mjs "$work" &&
    bun build product/engine/languages/python/04_plan/profile.ts --target=node --outfile="$work/profile.mjs" &&
    cp product/engine/languages/python/02_parse/analyze.py "$work/")
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON probe.mjs "$work" > "$work/results.json"
