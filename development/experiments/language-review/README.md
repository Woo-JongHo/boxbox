# BoxBox implementation language review

**Decision:** keep the existing TypeScript engine. Use the existing multi-file check for independent files
when the caller already has the full selection. Keep single-file commands for interactive operations and
per-file approvals. No language migration or shipping change is part of this trial.

## Whole CLI first

The recorded trace predates the combined planner. Replaying `cli_probe.py` now times `planRun`,
including report widths and fallback groups. The original measured kernel was [alignRun](../../../product/engine/core/planning/plan-run.ts), used by
the Python line planner. The TypeScript adapter uses its own grid, JSON and YAML share the structured
planner, and Java and CSS have their own planners. The trace confirms this distinction for the cases below.

The current Node CLI checked six small files individually in **1,116.8 ms** and in one command in
**393.2 ms** (seven paired trials, alternating order, 64.8% lower median elapsed time). Each file had
one three-row example. The file results matched on every pair, and source bytes were unchanged.
This measures the current multi-file path on these inputs. It does not predict savings for individual edits.

| Source | Unmodified CLI median (ms) | Calls in traced copy | Median sum inside alignRun (ms) |
| --- | ---: | ---: | ---: |
| a.ts | 210.21 | 0 | 0.000 |
| a.py | 208.85 | 1 | 0.119 |
| a.json | 138.28 | 0 | 0.000 |
| a.yaml | 150.06 | 0 | 0.000 |
| a.css | 139.03 | 0 | 0.000 |
| A.java | 230.46 | 0 | 0.000 |
| tables.py | 218.27 | 9 | 0.414 |

The trace times come from a second process with timers around the call and identical reported file
results. They indicate scale only. A faster kernel cannot account for most of the elapsed time here.
The CLI samples include process startup and output capture. They do not measure editor, hook or network latency.

## Prepared rows

Each entry is one implementation, including its standard library, JSON decoder and allocation strategy.
The seven-process medians below are local observations. Column one measures the 144-row fixture kernel.
The remaining columns use 10,105 synthetic rows. RSS is peak resident memory for the single-shot child.

| Runtime | Fixture kernel (ms) | Large kernel (ms) | Large kernel range (ms) | Large one-shot (ms) | Peak RSS (MiB) |
| --- | ---: | ---: | ---: | ---: | ---: |
| C++ | 0.0573 | 3.382 | 3.35–4.19 | 52.34 | 68.27 |
| Go | 0.0689 | 4.196 | 4.12–4.37 | 38.92 | 14.50 |
| Rust | 0.0747 | 4.692 | 4.58–13.29 | 20.25 | 10.16 |
| C | 0.1490 | 6.702 | 6.15–7.38 | 54.84 | 66.00 |
| Java | 0.1090 | 7.697 | 7.19–9.86 | 261.87 | 110.09 |
| Kotlin | 0.1636 | 8.530 | 8.21–18.65 | 291.41 | 103.77 |
| Dart | 0.1566 | 9.314 | 9.26–11.14 | 95.64 | 78.78 |
| Swift | 0.2083 | 10.892 | 10.04–14.45 | 105.82 | 21.66 |
| Bun | 0.2341 | 13.776 | 13.42–14.59 | 120.00 | 56.45 |
| Node | 0.2725 | 16.047 | 15.48–58.14 | 113.95 | 74.45 |
| Python | 0.7184 | 54.860 | 48.46–62.81 | 109.81 | 43.48 |
| Ruby | 1.1794 | 85.969 | 81.49–108.01 | 240.23 | 63.97 |

C++ had the lowest median kernel time. Rust had the lowest median single-shot time and peak RSS.
Go was competitive on computation with modest single-shot memory. C and C++ used json-c. Their
allocation and input representations contribute to the one-shot difference. The JVM entries use Gson,
and neither uses native-image compilation. Dart uses a compiled executable. Python and Ruby use their
standard JSON libraries. These implementations were not individually tuned for maximum speed.

All 12 single-shot outputs matched byte for byte on both datasets in every round. The fixture baseline
also matches output captured from the current engine. The generator uses seven Python fixtures and a
seeded synthetic workload including mixed terminal slots, tabs and Unicode. Some synthetic rows would
be refused by upstream checks. No benchmark port parses source, selects groups or authorizes edits.

- Single-shot time includes process launch, JSON input, alignment, JSON output and exit.
- Separate processes run ten warm-up batches followed by 400 timed fixture batches or ten timed large
  batches. The table reports mean time per batch within each process, then the median across processes.
  Timed loops consume results differently and exclude JSON I/O. Only single-shot output is compared.
- Order is shuffled with a fixed seed. Runtime warm-up, GC and scheduling affect results. In particular
  Bun one-shot times for the larger input varied from 42.6 to 158.3 ms. Do not infer stable rankings
  from small differences or compare directly to the earlier trial with different iteration counts.
- [Raw samples, runtime versions, input/output hashes and CLI digest](results.json) include both workloads.
  The CLI was rebuilt locally from a working tree with uncommitted Java support.

## Engineering tradeoffs

| Option | Fit for BoxBox | Main cost or uncertainty |
| --- | --- | --- |
| TypeScript on Node or Bun | Existing engine, parser API, CLI and integrations. Keep Node as the shipped baseline. | Profile startup, parser invocation and repeated project setup before changing runtime. |
| Rust | First candidate for a self-contained native CLI prototype if distribution becomes a priority. | Replacing parsers, preserving approval and file safety, and supporting platform binaries. |
| C++ | Consider for a verified CPU hotspot in a persistent host. | Native build matrix, memory ownership, FFI and input conversion. |
| Go | Candidate for a standalone helper if simplicity of deployment is the main objective. | Validate parser parity, platform distribution and process boundaries. |
| C | Useful as a low-level reference. | Additional allocation and input validation work for production. |
| Java and Kotlin | Candidates for a persistent JVM host with existing Java tooling. | One-shot JVM cost on this machine. No AOT measurements. |
| Swift and Dart | Native builds worked locally. | No evidence of a cross-platform or integration advantage here. |
| Python and Ruby | Useful for fixtures, analysis and automation. | Higher repeated computation time for these ports. |

Other candidates remain unmeasured. [.NET Native AOT](https://learn.microsoft.com/en-us/dotnet/core/deploying/native-aot/)
and [Zig cross-compilation](https://ziglang.org/learn/overview/) merit attention if standalone distribution
becomes a requirement. [GraalVM Native Image](https://www.graalvm.org/latest/reference-manual/native-image/)
would be a separate Java configuration. For an in-process native component, assess
[Node-API](https://nodejs.org/api/n-api.html) with actual transfer costs before committing to a rewrite.

## Reproduce locally

Run from the repository root on a Mac with the toolchains recorded in the results file, the project's
installed dependencies, json-c and Gradle's bundled Kotlin compiler, standard library and Gson jars.
The driver uses Homebrew under /opt/homebrew by default. Override HOMEBREW_PREFIX or GRADLE_LIB if needed.
The earlier [Rust experiment](../rust-alignment/README.md) provides the generator, Node/Bun baseline,
Rust source, and per-child timing helper. Use only the generated trusted inputs in these experimental ports.

```sh
bun run build:cli
python3 -B development/experiments/language-review/cli_probe.py
python3 -B development/experiments/language-review/batch.py
python3 -B development/experiments/language-review/compare.py
```

The drivers print JSON. The stored results combine the three runs with environment and build metadata.
No benchmark source is shipped. No external package installation or product edits are required by the probes.
