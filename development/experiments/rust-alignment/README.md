# Rust alignment trial

This local experiment replays the [alignRun](../../../product/engine/core/planning/plan-run.ts)
function and compares its output with a Rust port. There is no production dependency on Rust. The trial
cannot edit source files or grant approval.

## Reproduce

From the BoxBox root on macOS or Linux, with repository dependencies installed, Bun, Node, Python 3,
and a recent Rust toolchain supporting edition 2024 and let chains:

```sh
python3 development/experiments/rust-alignment/bench.py
```

The script builds and tests a locked release binary in a temporary directory. Bun exposes the existing
kernel in a temporary bundle and records the inputs and results at its call site. No export or
instrumentation is added to the shipped engine. If that call site changes, review the capture step.

- The fixture workload collects 41 groups from seven Python fixtures. The reference is the original
  alignment output at the call site, before subsequent comment handling and preservation checks.
- A deterministic generator also builds 1,000 groups with tabs, wide characters, mixed lengths,
  common terminal commas and additional measurement rows. These profiles exercise the kernel directly.
  Some would be excluded by upstream source or width checks.
- Both workloads use the Python column policy. Rust receives a Unicode width table derived from Bun's
  current implementation. A different runtime may use a different Unicode version.
- Each one-shot process reads the same JSON and writes a full JSON result. The driver compares every
  result byte for byte, using Node as the synthetic reference. Wall time covers spawn through exit
  including input and output. RSS is the one-shot child's peak resident memory, collected via wait4.
- The kernel measurement uses a separate process with ten warm-ups then 1,500 fixture or 20 synthetic
  iterations. It excludes input decoding and output encoding. Each figure is the median of seven
  processes with rotating runtime order. The script also prints the range of kernel times.

## Local observations

Apple M1, Darwin 25.2 arm64, Node 22.22.3, Bun 1.4.0, rustc 1.99.1, release build.
All 10,249 rendered rows matched across the three implementations. Three Rust unit tests passed.

| Workload | Runtime | Kernel per batch (ms) | One shot (ms) | Peak RSS (MiB) |
| --- | --- | ---: | ---: | ---: |
| 144 fixture rows | Node | 0.2332 | 64.239 | 40.41 |
| 144 fixture rows | Bun | 0.2176 | 14.714 | 24.52 |
| 144 fixture rows | Rust | 0.0757 | 2.591 | 1.73 |
| 10,105 synthetic rows | Node | 16.0294 | 108.363 | 74.61 |
| 10,105 synthetic rows | Bun | 13.6579 | 44.701 | 56.09 |
| 10,105 synthetic rows | Rust | 4.5895 | 17.462 | 10.12 |

The fixture batch saves about 0.16 ms of computation versus Node. Launching a Rust child for each batch
would cost more than that in this trial. For the larger batch the entire standalone Rust job also takes
longer than the warm Node kernel. Keep the current engine for now. A future integration trial should
measure the data transfer and total check latency inside a running host.

These samples do not measure the whole CLI, source parsing, group detection, approval checks, source
preservation, file writes or other language adapters. RSS includes the runtime. Neither runtime startup
alone nor the memory cost of an embedded Rust library can be inferred from these numbers.
