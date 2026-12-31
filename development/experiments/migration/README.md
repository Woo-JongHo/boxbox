# One-day BoxBox planner migration decision

Scope of this trial is the development checkout on Apple M1, macOS 26.2, Node 22.22.3.
The checkout has 183 TypeScript files under product/engine (23,286 lines, including comments and
whitespace). Of these, 71 are in languages and 19 in inspection. File count describes the boundary,
not engineering velocity. A planner port leaves the host, parser dependencies and installer intact.

## Decision

Select an in-process TypeScript planner that returns both widths and aligned lines. Keep the current
plan for split terminals and non-prefix measurements. Use a single group boundary in the TS host.
A future Rust implementation should handle a complete file per call and return both outputs.
Do not ship this native experiment. Reconsider if full command profiles show material planning
cost on representative repositories and a new challenger beats the fused path after conversion,
verification, memory and deployment costs. The goal is lower command latency with exact behavior.

Median milliseconds per sample batch from [the final run](results.json).

| Strategy | 6 fixture files, 173 rows | 10,105 rows | Unique suffixes, 10,105 rows |
|---|---:|---:|---:|
| Existing TS | 0.4837 | 31.6686 | 30.4760 |
| Reuse report widths in TS | 0.3583 | 22.2546 | 22.6643 |
| Rust per group | 0.5010 | 31.7451 | 27.7386 |
| Packed TS per file, TS report | 0.4493 | 25.9993 | 28.2280 |
| Rust per file, TS report | 0.4307 | 24.8894 | 26.5913 |
| Rust per file, combined | 0.2773 | 19.3659 | 17.8496 |
| Fused TS | 0.1856 | 15.4389 | 15.8791 |

The two synthetic runs execute sequentially. Compare strategies within a column. The current
Python command trace in the [earlier review](../language-review/README.md) spent about 0.414 ms
in alignRun across nine calls on tables.py. The selected candidate saves roughly 0.30 ms across
the six measured fixture files here. Prioritize end-to-end measurement before broad refactoring.

## Decisions tested

1. Can Rust be called in-process without starting a second CLI? Yes. A synchronous Node-API addon
   links the existing Rust experiment and returns bytes to a caller-owned buffer. The new FFI
   includes unsafe pointer operations. It accepts only trusted local fixture buffers. It is unsuitable
   for distribution or external input. Only the current macOS machine was tested.
2. Does replacing alignRun eliminate duplicate work? No. The Python caller still needs columnWidths
   for the public report. For ordinary rows a TS candidate reuses those widths. A shared terminal
   with unequal row lengths needs a separate calculation after stripping the terminal.
3. Can a whole-file batch take over both outputs? The second Rust build returns widths and lines
   together. A split group still requests the original unstripped widths from TS. The final column
   needs the maximum over all cells present there even if no row continues. Rendering alone cannot
   detect an incorrect report width.
4. Does the same algorithmic improvement require a native artifact? The fused TS candidate calculates
   cell display widths once per column and uses them for both padding and reporting. It retains the
   original split-terminal implementation. A separate synthetic case suffixes each name and value
   with a unique identifier to test sensitivity to cache reuse and longer strings.

## Trial boundaries

The recorded results predate the extraction of [planRun](../../../product/engine/core/planning/plan-run.ts).
On replay, the reference uses the current planner. The historical `current` strategy passes four
arguments to `alignRun` so it recomputes widths. The `reuse` strategy passes the measured widths
as a fifth argument. The temporary bundle exposes both strategies without changing product sources.

The entry point is [planSourceRuns](../../../product/engine/inspection/planning/table-engine.ts).
Temporary bundles instrument the real call. Eight Python files plus CRLF, empty and wide examples
are each run with apply false and true, in memory only. The reference is the unchanged planner body.
The reuse and per-group Rust versions replace the call directly. For the fused TS and Rust widths
versions the probe captures one file, computes plans, replays them in order and compares the complete
alignSource return value and report widths. This two-pass test checks downstream compatibility.
The batch timing excludes capture and replay. Cases with no calls test preservation only.

The timer starts on accepted rows and ends at arrays of report widths and aligned strings.
It includes JS packing, Rust allocation, the output buffer copy and UTF-8 decoding
where applicable. Each timed call also consumes the UTF-8 byte length of every returned line.
This does not model full serialization.
The fixture sample sums the files with calls, batching separately per file. Synthetic inputs are
one batch each. Seven warmup rounds precede fourteen measured rounds with rotating order inside
one Node process. Each sample averages 100 fixture repetitions or two synthetic repetitions.
Deep equality is checked before timing and after each sample. Individual runs share JIT and GC
state. This experiment does not measure CLI startup, parser runtime, real writes or installation.

## Proposed production boundary

- Keep CLI, MCP, hooks, configuration resolution and exact approvals in TypeScript. The host owns
  loading, decoding, source freshness, protection of non-whitespace text, syntax checks, repeated
  application and atomic writes. Preserve [verification](../../../product/engine/pipeline/06_verify.ts)
  and [application](../../../product/engine/pipeline/07_apply.ts) as independent decision points.
- Keep parser-specific detection in the existing adapters. Java's
  [planner](../../../product/engine/languages/java/04_plan/alignment.ts) uses UTF-16 length,
  context and a zero or one space minimum. Python uses display columns. Sharing a planner must
  never silently substitute byte offsets, UTF-16 positions or display columns for one another.
- Collect accepted runs after minimum-row and wide-character refusals. Maintain original row IDs,
  group order, comment handling and separate measurement membership. Processing a file has three
  steps: collect eligible runs, plan them, then materialize edits and verify the resulting file.
  Retain the original reference path during differential testing.
- A future native request carries version, source snapshot ID, policy, row IDs, UTF-8 text,
  group IDs, ordered output row IDs and separate measurement row IDs. The response echoes the
  version and snapshot and returns widths and proposed edits keyed by group and row. A native
  worker receives no paths, approval grants or write handles. Host checks bounds, uniqueness,
  order, line endings, unchanged tokens and approval scope before accepting any edit.
- A synthetic non-prefix case checks fallback in the fused and combined candidates.
  The experimental binary layout assumes that output rows lead the measurement list. The real
  regionMeasures function can return a whole family in source order. Reject unsupported shapes
  before dispatch. A production bridge needs explicit membership, validated lengths, resource
  limits, lossless encoding and error handling. A malformed response or disagreement invalidates
  the whole candidate. No partial writes. A future production shadow run should use the existing plan. The test preload uses the checked candidate.
- Keep the source of truth in one implementation after rollout. An optional native build would
  require versioned artifacts, per-platform loader tests, package integrity checks and an installed
  host smoke test. A native process crash cannot be caught by a JS fallback inside the same process.

## One-day work plan for a bounded conversion

| Time budget | Owner and deliverable | Exit condition |
|---|---|---|
| 0–1 h | Host captures representative Python files and current public results | Reproducible snapshots, including zero edits and refusals |
| 1–3 h | Planner extracts the eligible-run boundary with explicit row identity | Original backend exactly reproduces reports and edits |
| 3–5 h | Implement the selected candidate behind the internal boundary | Compare widths, proposed lines and group order, including non-prefix peers |
| 5–7 h | Verification exercises dry run, approved write in a temporary project, stale source, missing approval, parser refusal, Unicode, CRLF and second application | Zero unexplained differences, no unauthorized edit, stable second pass |
| 7–8 h | Compare real file latency and memory, perform independent review, rehearse rollback | Archive evidence and keep the reference active if any gate fails |

This is a proposed eight-hour allocation, not a measured delivery estimate. Revert the isolated
dispatch change to roll back. If packaging changes, verify installed artifacts and hook/MCP
consumption on each target before release. Further adapters must independently meet the same
conditions. TypeScript has multiple passes, JSON and YAML share structured planning, CSS has
bounded declarations, and Java needs context-specific approval. Replacing every parser, launcher
and host in a day has no supporting evidence.

## Reproduce

Use the repository dependencies, Bun, Node with matching headers, Python 3, rustc and Apple clang.
Run from this directory. Builds and patched bundles stay in the temporary directory.

```sh
work=$(mktemp -d)
sh run.sh "$work"
cat "$work/results.json"
```

## Existing test integration

Run `sh verify.sh` here to preload [the comparison](shadow.mjs) into six existing Bun Python
test files. It substitutes only the pair of calculations at the planner call site in memory.
For each hit it compares the original width and line calculations with both the experimental
variant and the product plan, then passes the product result to downstream code. The script requires evidence that the preload reached the candidate.

The recorded run passed 153 tests with zero failures. The comparison saw 288 calls including
12 reference fallbacks, leaving 276 candidate calculations. Fallback calls exercise dispatch,
not independent implementations. Child processes that do not inherit the preload are outside
these counts. The remaining product, packaging and host suites have not been validated here.

## Promotion and rollback

The checkout now uses [planRun](../../../product/engine/core/planning/plan-run.ts) to return
widths and alignedCodes. Keep planSourceRuns responsible for refusal, metadata, comments, raw
line endings and edit assembly. Leave region selection and envelope leftovers intact. The
new function should take the effective terminal axes, not assume the language defaults.
Use a direct reference calculation on unsupported shapes. Do not compute both paths in normal
production. Keep differential checks in tests. Add targeted regressions for later runs in a
shared region, extra peers, split terminals, comments, tabs and CRLF before enabling any change.

After the focused comparison, run the existing inspection, formatting and transaction safety
suites, verify dry runs and real authorized writes in temporary projects, and compare process
latency and peak memory on multiple real repositories. If correctness differs or command-level
benefit is negligible relative to maintenance cost, retain the existing production implementation.
