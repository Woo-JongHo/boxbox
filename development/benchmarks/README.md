# Alignment planner comparison

Build the CLI in both the pre-migration checkout and this checkout with `bun run build:cli`.
Use identical dependencies and fixtures. From this checkout on macOS or Linux, run

```sh
python3 -B development/benchmarks/compare.py /path/to/baseline/dist/cli
```

Append `--smoke` for a wiring check. Use a full run for timings. Both CLIs must resolve to
different builds. The experiment creates temporary inputs under the repository root.

## Measurements

The Bun test captures Python profiles with the [capture tool](../experiments/rust-alignment/prepare.mjs).
It compares the existing separate width and rendering calls to the production
[planner](../../product/engine/core/planning/plan-run.ts). A deep comparison checks every width
and output string before timing. Each method runs two warm-up rounds followed by eight measured
rounds in alternating order. A round runs 500 fixture passes or ten stress passes.

The Node test launches each CLI eight times per file in alternating order. It times the entire
`check --source --file ... --json` child process, including startup, parsing and output.
It requires exit code 1, detected groups, byte-identical reports and unchanged source bytes.
Peak memory covers the direct child only. The larger input has 500 classes and 2,000 assignments.

## Local observation, 2026-12-31

Apple M1, macOS arm64, Bun 1.4.0 and Node 22.22.3. The baseline bundle was built from the
working tree immediately before extraction, including the in-progress Java adapter.

| Workload | Baseline median | New median | Baseline / new median peak RSS |
| --- | ---: | ---: | ---: |
| Planner, 41 groups and 144 rows | 0.335 ms | 0.131 ms | — |
| Planner, 1,000 groups and 10,105 rows | 18.959 ms | 9.321 ms | — |
| CLI, tables.py | 219.27 ms | 221.17 ms | 68.26 / 68.14 MiB |
| CLI, generated large.py | 358.35 ms | 357.87 ms | 85.23 / 86.16 MiB |

Planning took 51–61% less time on these inputs. Both CLI medians changed by less than 1%.
This run provides no evidence of a user-visible speedup or a consistent memory reduction.
The measurements cover Python profile planning. Other language adapters retain their own policies.
