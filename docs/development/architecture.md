# BoxBox architecture

## Purpose and scope

BoxBox detects consecutive rows that can be represented as a table, then aligns their syntax boundaries to the
minimum required widths. Its own rewrite stage preserves content and execution order. Human-approved rule data
controls public formatting; inspection observations never approve a rule.

The [0.3.1 installer](https://www.npmjs.com/package/boxbox-plugin/v/0.3.1) supports TypeScript,
Python, strict JSON, YAML 1.2 and CSS. The recommended preset approves ten rules across TypeScript
and Python. JSON, YAML and CSS writes require separate applicable approval.

The development checkout also recognizes Java. Its `java-parser` adapter groups three or more consecutive
rows of the same kind and owner. Each [Java context](../user/modes.md#java-declarations) identifies a single
gap before a name, `=`, `(` or `->`. A write requires project approval for that context, kind and axis.
Java is outside the published 0.3.1 package.

## Interface

The [CLI entry point](../../product/packages/cli/entry.ts) routes commands to the
[command dispatcher](../../product/host/cli/commands.ts). The [extension map](../../product/engine/contracts/language-metadata.ts)
selects a language for each target. Check inspects source, Guide resolves writing guidance and Align
applies approved horizontal spacing. Format can also run a configured formatter. Write and Refactor
run in the host agent and need their own behavior checks. See [workflow selection](../user/modes.md)
and [inspection and verification](inspection-process.md).

Host adapters invoke an installed engine. Host installation/enabling, permission to run hooks, receipt production,
and native acceptance of hook output are distinct observations. Hook inspection can apply approved horizontal
whitespace in the existing alignment modes.

Product source imports resolve `@/` at the product root. The copied development skill supplies the same module layout,
and the Node builder resolves the aliases before emitting a bundle. See [layout](layout.md) for distribution paths.

## Process

```mermaid
flowchart TD
    Host[Host hook] --> Hook[CLI hook adapter]
    Hook -->|SessionStart| Ready[Connection readiness]
    Ready --> Session[Workflow session state]
    Hook -->|UserPromptSubmit, PreToolUse, PostToolUse, Stop| Session
    CLI[CLI file command] --> Workflow[Target and operation selection]
    Session --> Workflow
    Workflow --> Inspect[Inspection and language adapters]
    Workflow --> Changes[Preview and approved changes]
    Changes --> Rules[Effective rule and approval registry]
    Changes --> Write[Guarded file replacement]
    Inspect --> Results[Results and recovery]
    Changes --> Results
    Results --> Output[CLI output or hook feedback]
    Results --> Receipt[Local session receipt]
```

The [dynamic hooks](../../product/engine/workflow/session/dynamic.ts) register the launch scope at
SessionStart. PreToolUse captures the relevant baseline before a possible edit. PostToolUse checks the
affected files and Stop rechecks session changes without writing. Read-only tools can skip capture.
The [explicit session path](../../product/engine/workflow/session/baseline.ts) captures a baseline at
startup unless the mode is off.

On ordinary UserPromptSubmit events, BoxBox supplies task guidance in the host context.
`BOXBOX_COMMUNICATION` selects the [conversation preference](../user/modes.md#conversation-preferences).
The host writes the user-facing message. Approval replies follow a separate path that checks the pending
request and digest. Changing the communication level leaves inspection and write permissions unchanged.

Direct `check --source` inspects original source. Default `check` also verifies the canonical result when a formatter
is configured. Align and Format share the guarded working-copy pipeline.

| Module | Responsibility | Canonical source |
| --- | --- | --- |
| Host | Command arguments, hook transport, approval MCP, stdout and exit codes | [host/](../../product/host/) |
| Core | Group membership, column widths and rendered lines | [core/](../../product/engine/core/) |
| Verification | Syntax, preservation, byte identity and fixed point | [verification/](../../product/engine/verification/) |
| Connection | SessionStart feedback and optional update notice | [connection.ts](../../product/engine/workflow/connection.ts) |
| Workflow | Requests, targets, session changes, Check, Guide and approval replies | [workflow/](../../product/engine/workflow/) |
| Pipeline | Numbered processing steps and the [language registry](../../product/engine/pipeline/languages.ts) | [pipeline/](../../product/engine/pipeline/) |
| Contracts | Language adapter, file result, edit plan and parsed mapping types | [contracts/](../../product/engine/contracts/) |
| Languages | Separate TypeScript, Python, Java, JSON, YAML and CSS adapters | [languages/](../../product/engine/languages/) |
| Inspection | Context, grouping, measurement and planning | [inspection/](../../product/engine/inspection/) |
| Changes | Process locks, preservation checks and writing | [changes/](../../product/engine/changes/) |
| Results | Summaries, changed-row feedback, recovery and receipts | [results/](../../product/engine/results/) |
| Operations | Initialization, diagnostics, mode, updates, monitor and statusline | [operations/](../../product/engine/operations/) |
| Rule evaluation | Registry, approval proof and conventions | [rules/](../../product/engine/rules/) |
| Data | Surface forms, references and approved preset | [product/rules/](../../product/rules/) |
| Advisory pattern catalog | Nine-family design inventory and rebuildable development SQLite index; never runtime approval | [patterns/catalog.json](../../product/rules/patterns/catalog.json), [pattern-catalog.ts](../../development/tools/pattern-catalog.ts) |
| Distribution | Host templates, launcher and installer | [product/plugin/](../../product/plugin/), [product/installer/](../../product/installer/) |
| Development | Corpus learning, builds, tests and release evidence | [development/](../../development/) |

## Source tree

```text
product/
  packages/cli/               public entry, version and compatibility exports
  host/
    cli/                      dispatch, diagnostics and output
    hooks/                    lifecycle transport
    mcp/                      approval protocol and workspace resolution
  engine/
    contracts/                shared data and interfaces
    pipeline/                 01_load through 08_report, registry and orchestration
    languages/
      typescript/             TypeScript AST and multi-pass planning
      python/                 CPython analysis and line profiles
      java/                   context-specific Java token gaps
      json/  yaml/  css/      document-specific parsers and layouts
      shared/                 document adapter and original line offsets
    inspection/               context, source detection, selection and edit assembly
    core/
      grouping/runs.ts        contiguous groups, prefixes and terminal membership
      measurement/            display columns and tab stops
      planning/plan-run.ts    report widths and aligned lines
      rendering/line.ts       reconstruction from measured widths
    verification/             source, preservation, fixed point and freshness
    changes/writing/          staging, formatters, locks and atomic replacement
    changes/preservation/     syntax-aware content comparisons
    workflow/                 requests, session, Guide and review
    rules/                    registry, proof and conventions
    operations/               setup, configuration and diagnostics
    results/                  reports, recovery and feedback
    tools/                    development commands
  rules/                      data, references and presets
  plugin/                     host templates
  installer/                  distribution and launcher
```

### Planning boundary

[PlanPolicy and PlanResult](../../product/engine/contracts/plan.ts) describe padding rules and a
pair of results. Python supplies accepted lines and an ordered list of all measurement peers.
[planRun](../../product/engine/core/planning/plan-run.ts) measures a column once and uses each
cell's width to update display positions and build the edited lines. Short rows do not widen an
earlier column with their last cell. The final column still contributes its width to the report.
Tab widths depend on the current display column, including preceding gaps and padding.

A later run in a shared region can have earlier measurement peers. If the output rows are not
the same objects at the start of the measurement list, rendering uses the separately measured
widths in output order. Unequal rows with a shared terminal token need a separate body plan,
while the report retains the unstripped widths. The caller still owns comments, line endings,
minimum rows, wide-character refusals, preservation and the selection of edits.
[Regression tests](../../test/differential/plan-run.test.ts) exercise the contract.
The [benchmark](../../development/benchmarks/README.md) measures planning and full CLI checks separately.

This core does not choose parsers or carry credentials, file paths or write callbacks. Java keeps
its token and context policy. JavaScript string offsets and display columns have different units.
JSON and YAML keep their common structured planner. No native library is required. The
[migration experiment](../../development/experiments/migration/README.md) is outside the build.

## Reading the engine

Step numbers identify responsibilities. Source Check runs syntax validation and detection. Align uses the same
language registry to plan edits. Format checks the working copy after the configured formatter, including a
second pass to prove stability. Development tools keep their historical command numbers.

| Step | Owner |
| --- | --- |
| 01 Load | Target containment and strict UTF-8 reads |
| 02 Parse | Syntax diagnostics with explicit invalid and tool-error outcomes |
| 03 Detect | Each language owns its read-only detection entry point |
| 04 Plan | Derive selectable edits from the detected groups and construct candidates in source order |
| 05 Approve | Look up exact proof, require all eligible groups for Format and select individual groups for Align |
| 06 Verify | Check source, preservation, approved bytes, fixed point and provenance at their respective boundaries |
| 07 Apply | Lock, stage, check identity and atomically replace the target |
| 08 Report | Project source coverage and verified write results into public responses |

The numbers describe responsibilities. A write transaction starts before inspection and publishes only after
verification. Source Check never enters a write transaction. A configured canonical Check additionally runs
Format in preview mode. Line ownership and overlap tests live in `inspection/grouping/ownership.ts`.
The measurement commands use `tools/measurement.ts`. Developer alarms and baseline comparisons live in
`results/inspection-report.ts`.

A [language adapter](../../product/engine/contracts/language.ts) parses and detects one input version.
The returned analysis supplies the full findings and a separate plan for selectable edits. Python and the
document adapters use that same analysis to produce a full-file candidate after approval. TypeScript
keeps its native AST behind a verifier and performs fresh reads in its multi-pass writer. No analysis is
reused for a different working copy. The [hook result cache](inspection-process.md#recovery-and-incremental-hooks)
can reuse completed inspections under separate identity and dependency checks.

Inspection modules cannot import writers or development tools. The layout check enforces this direct dependency rule.
[run.ts](../../product/engine/pipeline/run.ts) owns the write sequence. The registry binds each read-only
adapter to its stage writer. Format requires whole-file approval and Align selects only approved groups.
Both paths verify candidate bytes, repeat the operation, and commit once. The standalone developer commands
reuse the stage writers and own a transaction only when invoked independently.
The inspection pipeline tests compare detection and planning across language adapters, including a second pass.

## Data and invariants

- Product sources and runtime imports stay within `product/` or declared external dependencies.
- `plugin/` is regenerated from product templates; `dist/` contains generated archives. See [layout.md](layout.md).
- Configuration precedence is Base → Preset → User → Project. Safety cannot be overridden.
- Only the BoxBox alignment stage promises content-preserving edits. An explicitly configured formatter can make
  its own changes before BoxBox; the report distinguishes both.
- Rule approval, example verification and parser success are separate predicates. None substitutes for another.
- Widths are computed per table. Unknown structure is refused or left untouched; statements are not reordered.
- A successful read-only check is not a proof that a write is authorized or safe.
- `check --json` reports syntax separately as `valid`, `invalid` or `error`. `FileResult.parse` remains write-gate
  evidence and is therefore `not-run` during a successful read-only inspection.
- YAML uses the strict 1.2 core schema. Only runs of at least three adjacent, same-parent, same-indent, single-line
  scalar mappings are candidates; directives, document markers, complex keys, flow/sequence forms, anchors, aliases,
  tags, block scalars and multiline or non-scalar values are reported as unsupported.

## Change points

Keep common lifecycle policy in orchestration/safety modules. Keep AST traversal, masking and syntax slots in language
adapters. Keep approved taste and scope in rule data. Do not force different parsers into one implementation merely
to make the files look alike. The useful common interface is the sequence of responsibilities and observable outcomes.
See [change-patterns.md](change-patterns.md) for a repeatable recipe.

## Verification and limits

The current [package.json](../../package.json) `check` script runs product identity, layout, tests, TypeScript and shell syntax checks. Parser-dependent tests require
installed toolchains; a skipped parser test is unverified. Native host behavior needs actual host evidence separately.
See [the release contract](release-contract.md) for package verification and the [October 2026 review](reviews/2026-10-21-maintainer-docs.md) for the earlier documentation audit.
