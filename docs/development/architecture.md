# BoxBox architecture

## Purpose and scope

BoxBox detects consecutive rows that can be represented as a table, then aligns their syntax boundaries to the
minimum required widths. Its own rewrite stage preserves content and execution order. Human-approved rule data
controls public formatting; inspection observations never approve a rule.

The current unreleased checkout CLI can inspect TypeScript, Python, strict JSON, guarded YAML and CSS. TypeScript and Python have code-language engines; JSON and YAML use structured adapters, while CSS uses a PostCSS-backed declaration adapter. Parser/detector availability does not grant write authorization. The default public preset still approves only the existing TypeScript and Python rules; JSON/YAML and CSS candidates require applicable approval records before Align or Format may write them. The published installer remains `boxbox-plugin`; this checkout statement does not expand the capabilities of an already published version.

## Interface

The public CLI entry is [packages/cli/entry.ts](../../product/packages/cli/entry.ts). Existing commands include `init`, `doctor`, `check`,
`guide`, `align`, `format`, `db init`, `db status`, `run`, `status` and `hook`. Public file commands recognize
TypeScript, Python, JSON, YAML (`.yaml` and `.yml`) and CSS (`.css`).

The 0.2.4 source candidate adds pre-authoring guidance and an alignment-only safety gate. Write and Refactor are
host-agent workflows; Align is a deterministic engine operation. All share approval data and Check, while behavior
and performance verification remain separate. See [modes](../user/modes.md) and the
[inspection process](inspection-process.md) for the exact boundary and preview contract.
See [inspection-process.md](inspection-process.md) for exact distinctions between inspection, readiness and verified writes.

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
    Hook -->|PostToolUse, Stop, approval reply| Session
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

SessionStart opens the baseline once per session and returns the selected mode. A repeated start reuses the baseline.
Project mode `off` returns startup feedback without opening a baseline. Follow-on events use the existing session
state. Ordinary UserPromptSubmit payloads leave it alone. A BoxBox approval reply takes the existing approval path.
Direct `check --source` inspects original source. Default `check` also verifies the canonical result when a formatter
is configured. Align and Format share the guarded working-copy pipeline.

| Module | Responsibility | Canonical source |
| --- | --- | --- |
| CLI | Command arguments, hook input/output, stdout and exit codes | [cli.ts](../../product/packages/cli/cli.ts), [hooks.ts](../../product/packages/cli/hooks.ts) |
| Connection | SessionStart feedback and optional update notice | [connection.ts](../../product/engine/workflow/connection.ts) |
| Workflow | Requests, targets, session changes, Check, Guide and approval replies | [workflow/](../../product/engine/workflow/) |
| Pipeline | Numbered processing steps and the [language registry](../../product/engine/pipeline/languages.ts) | [pipeline/](../../product/engine/pipeline/) |
| Contracts | Language adapter, file result, edit plan and parsed mapping types | [contracts/](../../product/engine/contracts/) |
| Languages | Separate TypeScript, Python, JSON, YAML and CSS adapters | [languages/](../../product/engine/languages/) |
| Inspection | Context, grouping, measurement and planning | [inspection/](../../product/engine/inspection/) |
| Changes | Process locks, preservation checks and writing | [changes/](../../product/engine/changes/) |
| Results | Summaries, changed-row feedback, recovery and receipts | [results/](../../product/engine/results/) |
| Operations | Initialization, diagnostics, mode, updates, monitor and statusline | [operations/](../../product/engine/operations/) |
| Rule evaluation | Registry, approval proof and conventions | [rules/](../../product/engine/rules/) |
| Data | Surface forms, references and approved preset | [product/rules/](../../product/rules/) |
| Advisory pattern catalog | Nine-family design inventory and rebuildable development SQLite index; never runtime approval | [patterns/catalog.json](../../product/rules/patterns/catalog.json), [pattern-catalog.ts](../../development/tools/pattern-catalog.ts) |
| Distribution | Host templates, launcher and installer | [product/plugin/](../../product/plugin/), [product/installer/](../../product/installer/) |
| Development | Corpus learning, builds, tests and release evidence | [development/](../../development/) |

## Reading the engine

Step numbers identify responsibilities. Source Check runs syntax validation and detection. Align uses the same
language registry to plan edits. Format checks the working copy after the configured formatter, including a
second pass to prove stability. Development tools keep their historical command numbers.

| Step | Owner |
| --- | --- |
| 01 Load | Target containment and strict UTF-8 reads |
| 02 Parse | Syntax diagnostics with explicit invalid and tool-error outcomes |
| 03 Detect | Each language owns its read-only detection entry point |
| 04 Group | Exact row ownership and overlap checks. Language code forms the groups |
| 05 Measure | Column measurement contract and diagnostic output. Adapters compute widths while analyzing rows |
| 06 Plan | Group edits in source order, reject overlaps and build the candidate in memory |
| 07 Approve | Whole-file approval and proof requirements. Selective alignment evaluates each group separately |
| 08 Verify | Preservation, approved bytes, fixed point and provenance |
| 09 Apply | Exclusive lock, staged update, identity check and atomic replacement |
| 10 Report | Diagnostic alarms and baseline comparison |

Inspection modules cannot import writers or development tools. The layout check enforces this direct dependency rule.
Language-specific steps share their pipeline number only where they need a separate implementation.
The inspection pipeline tests compare detection and planning for all five languages, including a second pass.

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
The current audit and bounded test runs are recorded in [the review](reviews/2026-10-21-maintainer-docs.md).
