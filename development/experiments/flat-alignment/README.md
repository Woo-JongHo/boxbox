# BoxBox alignment engine comparison

Keep TypeScript in the product. This experiment isolates column planning and byte rendering inside
[the Python table planner](../../../product/engine/inspection/planning/table-engine.ts). The Java
adapter has its own planning path. No production entry point imports this experiment.

## Reproduce on Apple Silicon

Use the checkout's installed dependencies and the tools recorded in [results.json](results.json).
From this directory run the following commands. Use a fresh absolute temporary directory.
Zig 0.14.1 targets macOS 14 to avoid a default SDK link failure on the test machine.

```sh
work=$(mktemp -d)
ZIG=$(command -v zig) python3 compare.py "$work" &&
  bun differential.mjs "$work"
cat "$work/results.json"
```

The preparation step reuses [the existing capture](../rust-alignment/prepare.mjs) to bundle the
current alignRun with a temporary observation hook. It checks 41 groups and 144 emitted
rows from seven Python fixtures against captured outputs. The seeded stress case uses 1,000
groups, 10,105 emitted rows and 400 additional measurement rows. One fixture group and 91 stress
groups split a shared terminal comma. The stress generator reuses a small vocabulary, which helps
the per-batch text cache. Results on mostly unique identifiers may differ.

## What the numbers mean

- The [layout](FORMAT.md) precomputes gap policy and four tab-dependent display widths. All eight
  configurations receive identical bytes. Each uses preallocated scratch and output buffers.
  The standalone replay has the exact output size in its header. It does no parsing of source code.
- Eight rounds rotate the first process. Each round checks every byte from a new single-shot process.
  Wall time includes startup, file read, setup, one execution, stdout to a file and termination.
  Peak RSS comes from wait4 on that process and includes its runtime. Filesystem caches stay warm.
- A second process performs ten warmups then 5,000 fixture or 80 stress batches. Its timed mean
  excludes startup, input, allocation of the main buffers and final hashing. Every final FNV-1a
  matches the reference. The table reports medians of eight process means with ranges.
  The small samples, scheduler and CPU frequency variation make close ranks uncertain.
- All implementations use the same logical layout. Rust and Go copy words during setup. Copy
  primitives, bounds checks, runtimes, optimizers, allocator behavior and targets differ. The two
  Zig modes are intentionally separate. See the [Zig build modes](https://ziglang.org/documentation/0.14.1/#Build-Mode).
  Node and Bun run identical JS after Node strips the TypeScript types.
- The binary format trusts this generator. In particular the C and C++ copies use unchecked
  offsets. Do not pass external data to these executables. The format assumes single-line cells,
  measurement rows beginning with output rows, uniform split terminals and ASCII gaps of zero
  or one space. No hostile input, full parser, IPC or native extension is tested.

## Measurements

Apple M1, macOS 26.2. Times in milliseconds per batch. RSS in MiB.

| Implementation | 144 warm | 10,105 warm | Large warm range | Large single shot | Large RSS |
|---|---:|---:|---:|---:|---:|
| C | 0.01089 | 0.6853 | 0.682–0.698 | 2.96 | 3.25 |
| C++ | 0.01032 | 0.6940 | 0.691–0.773 | 3.07 | 3.28 |
| Go | 0.01151 | 0.8214 | 0.818–0.854 | 4.64 | 7.78 |
| Rust | 0.01019 | 0.7018 | 0.698–0.709 | 3.35 | 5.00 |
| Zig ReleaseFast | 0.00874 | 0.6300 | 0.628–0.704 | 2.77 | 4.78 |
| Zig ReleaseSafe | 0.01067 | 0.7082 | 0.706–0.735 | 3.05 | 4.91 |
| Node | 0.01627 | 1.0324 | 1.016–1.077 | 69.03 | 44.45 |
| Bun | 0.01428 | 0.8501 | 0.823–0.856 | 15.81 | 23.58 |

## Cost of returning to strings in one process

| Case | Existing | Simple pack | Direct pack | Prepacked kernel | Decode | Direct path combined | Reduction | Capacity (bytes) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| fixtures node | 0.2180 | 0.2068 | 0.1350 | 0.0221 | 0.0041 | 0.1673 | 23.3% | 63770 |
| fixtures bun | 0.2151 | 0.2536 | 0.1216 | 0.0132 | 0.0047 | 0.1477 | 31.3% | 63770 |
| stress node | 15.7920 | 19.1921 | 8.9885 | 1.4310 | 1.1177 | 11.1678 | 29.3% | 2392007 |
| stress bun | 13.6909 | 18.3066 | 6.4334 | 0.9354 | 0.5635 | 7.9444 | 42.0% | 2392007 |

The existing path reuses prepared accepted-row wrappers and returns nested strings. The combined
path starts from the corresponding row profiles, sizes and packs the batch, initializes the kernel,
runs it, decodes UTF-8 and restores the same nested strings. It computes an upper bound from the
input, allowing four display columns per UTF-16 unit, plus gaps, line feeds and text bytes. The
large case reserves 2,392,007 output bytes for 302,209 actual bytes. This trades space for time.
Only the simple pack and the isolated prepacked replay use a known output length in these timings.
The simple pack constructs intermediate arrays and per-string buffers. Direct packing also caches
widths by text and writes into one buffer. The comparison does not isolate caching from layout.

For each dataset, fresh processes run in Node, Bun, Bun, Node order. Within each, six rotating
warmup rounds precede six measured rounds. The table pools the twelve batch means from two
processes per runtime. Each mean uses 120 small or three large calls, multiplied by 16 for
the isolated kernel and four for decoding. These samples share JIT and GC state within each
process. Phase medians need not add to the independently timed combined result. Standalone and
in-process kernel numbers have different warmup and runtime contexts.

The extra deterministic differential test compares 350 groups (3,767 emitted rows) with mixed
indentation, empty strings, embedded NUL, long cells, tabs, combining marks, supplementary Unicode,
varied axes and extra measurement peers. All eight outputs matched the engine's 1,154,199 bytes
(SHA-256 `008ab0ae7bfb974c0d3c2a3038f1c9c0ccc5e44471c89a95ba8262c84cffa612`).
These are generated profiles, not claims about syntax accepted by a parser.

## Engineering decision

1. In the [earlier comparison](../language-review/README.md) C++ led the JSON-based implementations.
   C went from 6.702 ms versus Rust's 4.692 ms to 0.685 versus 0.702 ms here. Width resolution,
   data structures, allocation and rendering all changed. The comparison cannot attribute the gain
   to one of those changes. The C/C++/Rust cluster is close enough to prioritize integration costs.
2. Zig ReleaseFast had the lowest median. ReleaseSafe was close to Rust. Keep runtime checks for
   any future evaluation involving untrusted inputs. The measured C and C++ implementations would
   need input validation or a strictly internal representation. Rust uses safe slices without unsafe
   blocks. [Ownership checks](https://doc.rust-lang.org/book/ch04-01-what-is-ownership.html) occur at
   compile time. Copies and bounds checks can still cost time. Go's kernel reuses its slices, making
   GC a weak explanation for the observed gap without a separate profile.
3. The practical opportunity is reducing repeated width calculations and allocations in TypeScript.
   Test that first on real repositories with many unique identifiers and per-group calls. This replay
   batches all groups, sharing a cache that a single planner call would lack. The estimate excludes
   source parsing, row selection, reviews, editing and process startup. A native extension would add
   platform-specific builds and a data boundary. No native bridge was timed.
4. The earlier CLI trace found only 0.414 ms in nine calls on tables.py, versus 218.27 ms for a
   separate uninstrumented command. A language change here cannot explain most of that latency.
   For multi-file workloads the existing batch command has stronger measured evidence. Profile Java
   independently before considering changes to its planner.
