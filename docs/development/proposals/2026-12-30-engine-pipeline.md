# Proposal for a shared engine pipeline and language modules

**Status** Proposed, 2026-12-30. This plan describes the local working tree based on
`77638f2`, including new files such as `pipeline/run.ts` and the adapters. The commit
alone does not reproduce that tree. Paths below are relative to [the engine](../../../product/engine/)
unless stated otherwise. The [inspection contract](../inspection-process.md) and
[per-group Align policy](../per-group-align.md) govern observable behavior.

## Decision

Keep one owner for the write transaction and distinct policies for source inspection,
approved alignment and full formatting. Give all languages the same four responsibilities
inside eight named stages. Expose the same names in the adapter and in the source tree.
Allow a single analysis to supply several answers. A stage name identifies where to look
for a decision. It does not imply a new process, parser invocation or mandatory file.

Do not expand public language support, change approvals, rewrite parser algorithms,
change the CLI schema or replace the transaction mechanism in this migration.

## What the code does today

| Local source | Consequence for the design |
| --- | --- |
| `workflow/check.ts` 136–193, `pipeline/03_detect.ts` | Source results and optional formatter-based canonical verification have separate meanings. The latter uses a dry run. Check can stop before any transaction. |
| `pipeline/run.ts` 43–125, `pipeline/07_approve.ts`, `changes/writing/selective-align.ts` 112–242 | Format inspects and approves the whole candidate set before calling a writer. Align selects individual plans, rechecks ownership and identity after edits, and rejects newly eligible groups. Both repeat the outer operation to check byte stability. |
| `pipeline/04_group.ts`, `05_measure.ts`, `10_report.ts` | Group tests line membership and overlap. Its only engine importer is selective Align. Measurement has two engine callers, both development tools. Report supplies the developer report CLI and types for hooks. None represents a universal pass through every command. |
| `contracts/language.ts` 33–44, `pipeline/languages.ts` 18–48, `pipeline/08_verify.ts` 12–15 | The registry joins five adapters to three writer families. TypeScript's native SourceFile type leaks into shared verification. Python's profile and minimum row settings are wired again at registration. |
| `languages/python/analysis/inspection.ts` 66–115, `languages/python/adapter.ts` 17–40, `changes/writing/line-aligner.ts` 117–143 | Check, Align and Format each derive an answer from alignSource. Check reports pairs, suggestions, unsupported rows and coverage. Align's plans contain tables and refusals. Projecting a single list into both would lose information or change eligibility. |
| `inspection/planning/table-engine.ts` 437–625, `languages/python/layout/prepare.ts` | One function prepares rows, builds runs, measures related groups, creates edits, refuses unsafe combinations and computes coverage. Python is the only current language using this line planner. A file move alone would leave this coupling intact. |
| `languages/typescript/core/align.ts` 409–471, `changes/writing/typescript-aligner.ts` 69–140 | Detection already computes edits. Full formatting may perform several passes with fresh native reads, token, layout and parse checks. Horizontal Align excludes vertical edits. |
| `inspection/planning/document.ts`, `structured.ts` 113–160, `languages/css/layout.ts` 147–200 | JSON and YAML share scalar planning. CSS uses its own declaration rules. All three derive findings and proposed text from one kind of analysis, but separate inspect and write calls can recompute it. |

### Local observations to reproduce before changing code

Run the source entry with Bun from an empty temporary directory, with default presets and no formatter.
Use `bun <checkout>/product/packages/cli/entry.ts check --source --file table.py --json`,
then substitute `align --dry-run` and `format --dry-run`. Compare the source bytes after each invocation.

| Fixture | Source Check exit | Align preview exit | Format preview exit |
| --- | ---: | ---: | ---: |
| Three TypeScript const declarations and three Python assignments, tested separately | 1 | 0 | 0 |
| Three JSON properties, YAML keys or CSS declarations, each in its own file | 1 | 2 | 2 |
| Already aligned Python assignments | 0 | 0 | 0 |
| Two Python assignments | 0 | 2 | 2 |
| Python syntax error | 2 | 2 | 2 |

Use names a, longer, mid with values 1, 22, 333, one assignment per line with no
padding. For TypeScript use const and semicolons. JSON uses two spaces of indentation,
YAML uses no indentation, both use a single space after the colon. CSS uses color red,
background blue and display block in one .a rule, one declaration per line. Each of the
five misaligned files produced one finding group. Only the observed TS and Python keys
were approved. The other three reported no matching convention. These are fixture outcomes,
not a capability matrix. The two-line Python case was a SUGGEST pair.

A temporary python3 forwarding wrapper counted calls by script and recorded input checksums.
A second run without the wrapper matched stdout, stderr, exit status and unchanged input
for all 12 Python cases. Counts below are launches of the AST/token analysis script alone.
They exclude availability probes, syntax diagnostics and independent AST comparison.

| Python source | Check | Align preview | Format preview |
| --- | ---: | ---: | ---: |
| Three unaligned assignments | 1 | 3 | 4 |
| Same assignments already aligned | 1 | 2 | 4 |
| Pair | 1 | 1 | 1 |
| Syntax error | 0 | 0 | 0 |

The four Format launches are two analyses per cycle across two cycles. First target
**two** for each three-line Format case, preserving the second cycle and all independent
checks. Do not infer speedup from process counts. Recheck output and verification behavior
before accepting the reduction.

## Proposed ownership and migration map

| Stage | Existing code and proposed responsibility | Language contribution |
| --- | --- | --- |
| 01 Load | Keep target containment and strict decoding. Capture immutable input bytes, text, display path and effective options for one read scope. | Encoding constraints only |
| 02 Parse | Keep valid, invalid and tool-error outcomes distinct. Establish a bounded read scope. | Native parser or diagnostic implementation |
| 03 Detect | Discover groups and findings. Actual grouping belongs here. Keep line ownership and overlap predicates available to selection. | Syntax-specific candidates, boundaries, refusals and suggestions |
| 04 Plan | Move current 06 plan logic here. Derive edits, ranges, widths and candidate text. Keep reusable width math in inspection. Move the current 05 measurement CLI helpers to development tooling within engine/tools. | Layout rules and edit generation |
| 05 Approve | Move current 07 policy here. Reuse registry evidence. Keep whole-file and selected-group decisions explicit. | No permission to approve |
| 06 Verify | Move current 08 checks here. Verify input and candidate as required, preservation per pass, fixed point and provenance. | Token, AST, scalar or gap preservation |
| 07 Apply | Retain current 09 transaction, lock, single-link checks, verified bytes and final replacement. A transaction can start before analysis. Only publication is last. | No target writes |
| 08 Report | Project existing results, skips, recovery and comparison evidence into the current public responses. Keep CLI printing outside the engine. Move the developer alarm report to results and update its callers separately. | Language-specific facts only |

Keep workflow orchestration outside the language modules. The sequence above describes
responsibilities. Verification also runs before work, after mutations and immediately
before commit. Report failures even when execution ends early.

### Interface and file rules

- Register each language once in `pipeline/languages.ts`. Keep language IDs and extensions in
  dependency-free metadata consumed by project discovery and session validation. Retain
  explicit tool-specific subsets. The report CLI currently has narrower coverage than discovery.
- Use `languages/<id>/adapter.ts` as the index of parse, detect, plan and verify. Use matching
  `02_parse`, `03_detect`, `04_plan`, `06_verify` stems for substantial implementations. Use a file
  for a small implementation, a directory for several files and direct bindings for a shared
  implementation. Avoid pass-through files. Shared language-local types may live beside the adapter.
- Own the native AST inside a language-specific read scope. Expose a typed view with syntax,
  findings, selectable plans, and a way to verify a candidate against the captured input.
  Allow asynchronous operations. A fused detector can supply findings and plans from one analysis.
  Never require a universal AST. Preserve context, kind, ordered axes, depth, rowLines,
  unsupported reasons, coverage, suggestions and vertical flags.
- Distinguish the inspection result, approval decision and verified bytes. Bind edits to one
  source version. Recheck exact bytes after external calls and before staging. Invalidate the
  view on a formatter invocation, a write, a configuration change or scope exit. No process-wide cache.
  Keep the independent write checks even when the analysis was reused.
- Keep the existing public write coordinator and the three writer strategies during migration.
  Writers receive only staging authority. A private verified result alone cannot prevent filesystem
  races. Continue checking target identity, bytes and approval provenance before replacement.

### First change in detail

Start with a three-row Python Format test that counts analyzer launches and compares
the approved output with the original implementation. Isolate the counter to the test process.
Use a separate case for a denied rule, with no stage write.

1. At the start of a Format cycle, after any formatter, read and validate the exact working
   bytes once for the Python planner. Resolve the minimum row count and structured options once.
2. Retain the safe table edits returned by `alignSource` alongside the inspection result.
   With `apply: false`, `output` is the source and the top-level edit count is zero.
   Extract the existing line reconstruction at `table-engine.ts` 584–587 and share it with
   the current raw writer. Use the surviving table details, never refused edits or suggestions.
3. Run full-group approval on the original findings. On success, recheck the working bytes
   and settings. Abort on drift. Materialize the approved text from those edits and retain
   the independent diagnostic and AST comparisons in `line-aligner.ts` 126–132 before staging.
4. Discard the scoped result and run the complete second cycle afresh. Compare both
   previews and real writes in temporary projects, including refusal, zero-edit and
   formatter-changed inputs. Do not share the result between commands.

Use the migration to make code navigation predictable. The Python parser, decoder and
protocol belong under 02. Row classification, source ownership and grouping belong under
03. Widths, gaps and text reconstruction belong under 04. Python-specific structure
comparison and string protection supply 06. Retain shared source facts for detection
and verification without introducing a reverse import. The shared preservation module
currently contains Python scripts for syntax and AST comparison. Move those separately
from the embedded analyzer and preserve their distinct failure contracts.

## Mode behavior to pin first

| Entry | Required differences |
| --- | --- |
| Check and Guide | Source checks never format or stage. Configured Check reports source and canonical separately. Preserve Guide and source-free authoring behavior, including missing targets. |
| Approval preview and apply | Allow exact-key proposals without granting write authority. Preserve request digest, source and candidate hash checks and the no-write choice. |
| Align and hooks | Never run a formatter. Preserve approved horizontal edits only, line ownership, edited-line scope, skip reasons, conflicts and the five-pass convergence limit. Revalidate original identities and newly eligible groups. Keep automatic hook drift checks and actual edited-line counts. |
| Format | Validate before a configured formatter, check the executable and inspect fresh output. Compare BoxBox edits to that output. Reject REFUSE, no eligible groups or missing approval for any PASS/FIXABLE group. Keep separate formatter, BoxBox and canonical change flags. |
| Both write modes | Repeat the outer operation and prove a byte fixed point. Dry run leaves the target unchanged. Preserve per-file atomicity, refusal recovery, and the distinction between staged edits and final replacement. |

## Delivery order and stop conditions

Each slice must pass its named checks before the next one. Keep mechanical moves separate
from algorithm or policy changes. Do not mix in unrelated working-tree edits.

1. **Freeze behavior.** Capture the actual tree including untracked modules. Add a
   registry-driven contract suite with per-language fixtures for valid, invalid, tool fault
   where applicable, already aligned, unsupported, approved and unapproved inputs. Use synthetic
   approvals for positive document writes. Compare exit codes, stable JSON fields, group keys,
   locations, skip reasons, resulting bytes, fixed point and absence of writes on refusal.
   Start with the matrix above and the existing syntax-validation, approval-snapshot,
   alignment-only, format-pipeline, structured-pipeline, css-cli and transaction-safety tests.
   Stop on unexplained drift. Do not update expected output to accommodate the refactor.
2. **Introduce the read scope without moving files.** In contracts and the registry, adapt
   the current methods to the version-bound view. First migrate Python Format only. Reuse
   the inspected plan after approval when source and options still match. Keep the raw Python
   command functional. Test a change during approval, parser failure, clean and dirty inputs,
   pairs, CRLF, strings and Unicode. Require the two-launch target above, fresh verification
   after mutation and unchanged safety tests. Revert the consumer to the previous writer if
   these disagree.
3. **Separate Python responsibilities.** Split row preparation and run membership from
   measurement and editing at the runs boundary in table-engine. Keep region widths, call
   envelopes and their claimed rows together until parity is demonstrated. Preserve coverage,
   refusal iteration and the measurement observer. Move Python-specific rules into Python.
   Check python-source-analysis, python-assignment-envelope, python-layout-coverage,
   python-align, column-measurement and mutation suites. Compare development grouping,
   measurement and alignment output as well as the public CLI.
4. **Migrate the remaining adapters independently.** Start with JSON/YAML, then CSS, then
   TypeScript. Retain scalar skeleton, comment and CSS gap checks. Cover TSX, BOM refusal,
   structural suggestions, vertical candidates, changed-on-disk reads and bounded staged
   passes. Run structured-align, css-adapter, typescript-inspection-reuse,
   typescript-token-preservation and typescript-write-safety tests. Remove native SourceFile
   from shared verification only after all consumers use the scoped verifier.
5. **Consolidate policy and stage names.** Separate shared proof lookup from mode-specific
   selection. Move ownership helpers with their callers, isolate measurement tools and
   developer alarms, then renumber the pipeline once. Migrate language paths one language
   at a time with exact layout allowlists. Update check-layout, test/layout.test.ts, the
   Python script URL and both artifact builders in the same slice as affected paths.
   Preserve independent tool IDs, TypeScript rule-data lookup and package exclusions.
   Validate CLI, approval, hook, report, session, comparison and alias-portability behavior.
6. **Enforce onboarding and finish.** Cross-check registered IDs, discovery extensions,
   session flag handling, fixture coverage and supported public lists. Add negative layout
   fixtures for direct sibling-language imports, missing registration, duplicate extensions,
   reverse dependencies and type-only cycles. Check that shared or inline implementations
   pass. Update AGENTS, architecture, layout, inspection-process and change-patterns.
   Keep historical evidence intact. Verify both Node artifacts with Python outside the
   checkout, copied installation, public artifact and plugin contracts. Run `bun run check`
   once on the frozen candidate. Record any platform-specific exclusions separately.

For a rollback, undo only the failing slice and restore its path checks and build inputs
together. Preserve the baseline tests and previously verified safety checks. A new language
must require no changes to existing language algorithms or transaction policy. A new Python
detector should require only Python rules, relevant fixtures and rule metadata when applicable.
A change to approval authority remains a separate human decision.
