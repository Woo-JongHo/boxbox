---
name: boxbox
description: Write or refactor TypeScript/Python, or align or check TypeScript, Python, JSON or YAML when the user requests BoxBox or spreadsheet-style readability, comparing same-role rows in minimum-width columns. Also handles on-demand BoxBox session usage reports.
---

# BoxBox Code Readability

Let the reader follow execution top to bottom and compare same-role rows vertically. Rows share a comparison purpose;
columns are corresponding syntax boundaries, and cells hold their content. A comma in a nested call is not the same
axis as an outer argument separator. Use minimum-width columns without inventing work, wrappers or parameters to fill a grid.

Resolve `<PLUGIN_ROOT>` from this skill location (`../..`). Run the bundled launcher from the target repository root.

## Monitor request

When the user supplies `-monitor` (for example `/boxbox -monitor`), run the bundled launcher from the target repository:

```bash
"<PLUGIN_ROOT>/scripts/boxbox" monitor --project --host auto --json
```

Complete this branch by reporting the returned HTML path, headline usage/change numbers and explicit unavailable or
estimated fields; keep the HTML body out of the conversation. The command always writes a self-contained host page
under the host's plugin data, including with `--json`. It requires absolute `CLAUDE_PLUGIN_DATA` or `PLUGIN_DATA`; if absent or relative,
relay the setup error and use the host launcher/environment rather than choosing an arbitrary directory. An optional
`--html <absolute-path>` replaces the default destination and must stay inside that same data folder. Use the user's explicit `--session`, `--host` or
`--no-paths` selection when supplied; `--session` replaces `--project`. Auto host selects Codex when a Codex
thread/session environment is present, otherwise Claude; choose explicitly for standalone sessions.

The report contains no transcript text, commands or source content, makes no model call and shows no dollar cost.
Old baselines can lack footprints, invalid fingerprints remain unknown and Codex exact step attribution is unavailable.
A monitor request is not an instruction to align or refactor source. Continue source work only when it is also requested.

## Choose the workflow

| Request | Workflow | Allowed change |
|---|---|---|
| Write new code using BoxBox readability | **Write** | The agent implements the requested behavior using applicable guidance. |
| Restructure existing code for BoxBox readability | **Refactor** | The agent improves structure within the authorized scope while preserving required behavior. |
| Align existing code without structural changes | **Align** | The engine changes approved horizontal whitespace only. |
| Inspect or review readability | **Check** | Report original-source syntax and readability without changing source. |

Write and Refactor are agent workflows, not CLI generation commands. Follow an explicit mode choice. For an ambiguous
"fix" request, check first and clarify when the choice between structural changes and alignment affects the result.
An explicit request to bring code into BoxBox's row-and-column form authorizes Refactor within that request's scope;
do not turn it into an Align-only task or ask for the same authoring permission again at every finding.
Preview is an execution option for every workflow: present a proposed diff without modifying the target file.
Author one file at a time within the user's authorized scope; continue across authorized files without requiring fresh feedback for each file.
For engine Check or Format, use repeated `--file` or `--directory` for an authorized multi-file selection; Align and Guide remain single-file commands.

## Running the engine

Run deterministic checks and engine writes through the bundled launcher. The standard shim requires `BOXBOX_CLI` to point to a locally installed engine; the BoxBox npm installer configures its own launcher during installation. Never fetch `boxbox` from npm: that registry name is owned by an unrelated package.

Write/Refactor edits remain the host agent's responsibility and must be checked afterward.

```bash
"<PLUGIN_ROOT>/scripts/boxbox" doctor                      # runtime, parser, config and approval data status
"<PLUGIN_ROOT>/scripts/boxbox" check --source --file <file> --json  # source syntax/readability; no formatter or working copy
"<PLUGIN_ROOT>/scripts/boxbox" guide  --file <file> --json  # approved rules and examples that apply to this file
"<PLUGIN_ROOT>/scripts/boxbox" guide  --file <file> --authoring --json
"<PLUGIN_ROOT>/scripts/boxbox" align  --file <file> --dry-run --json
"<PLUGIN_ROOT>/scripts/boxbox" align  --file <file> --json
"<PLUGIN_ROOT>/scripts/boxbox" format --file <file> --dry-run --json
"<PLUGIN_ROOT>/scripts/boxbox" format --file <file> --json
```

- Use `check --source` for readability preflight, selected Check workflows and checks after Write/Refactor/Align. It
  reads source syntax, detected groups and approval facts without a formatter, formatting working copy or write attempt.
  For an authorized formatter/editor/CI canonical check, use `check` without `--source`; the default still verifies the
  configured formatter-then-BoxBox output and requires working-copy write permission.
- If `doctor`, `align` or `format` reports a formatter warning, relay it to the user with its conditions intact: a warning saying a formatter "may be in use" does not establish that it runs.
- The public commands support TypeScript, Python, strict JSON and YAML 1.2. Check and Format accept repeated `--file`
  or bounded recursive `--directory`; each batch format is atomic per file and reports earlier writes if another file
  fails. Align and Guide accept one file. Python inspection and formatting require a runnable `python3`.
- Structured Check accepts `.json`, `.yaml` and `.yml`. It considers only runs of at least three adjacent,
  same-level, single-line scalar mapping entries for alignment. YAML multiline values, block scalars, anchors,
  aliases, tags, complex keys, flow collections, sequences, directives and document markers are unsupported.
  Report those rows and keep their bytes unchanged.
- Engine support is separate from write authorization. The recommended preset contains five approved
  TypeScript/Python conventions. JSON/YAML Align must refuse until a complete applicable approval proof exists.
- `guide --authoring` reads approved guidance for the target language and scope, including a new or empty file.
  Its examples guide composition; they do not prove that a proposed file is approved or safe to write.
- `align` runs without an external formatter and changes horizontal layout only. It preserves non-whitespace tokens,
  comments, identifiers and order, leading indentation, physical lines and structural AST. If the engine needs wrapping,
  operator movement or another structural change, report the refusal; stay within the selected mode.
- A newly detected shape or axis set has its own approval identity and suppresses an overlapping legacy group. Existing
  approvals do not expand to it. A public whole-file write is denied when any candidate `PASS`/`FIXABLE` group lacks
  approval, including an unchanged group. Per-group selective writes remain deferred.
- `format` retains the formatter pipeline for explicit requests to use it. If a formatter is configured for the language, it runs first.
  Canonical Check and `format --dry-run` also execute a configured formatter twice on working copies; inspect its command
  and arguments in the effective config before running them. Use existing authorization; ask only when executing that
  command is outside the authorized work. Canonical Check preserves the target and reports `canonical` verification separately
  from the original source results; exit 0/1 compares final canonical bytes with the source, while an error/refusal exits 2.
  Human approval proof, re-parsing, preservation and a two-run fixed point must pass; report any refusal reason to the user.
- Do not look for or run other alignment scripts or bypass options.

## Write and Refactor

1. Run `guide --authoring --json` for the intended file before composing a change. For TypeScript it also returns
   `columnSets` (every registered kind with its ordered columns; `approved` marks kinds an approved rule covers; `{i}`
   is a per-position column) and `axisNotes` (what each column means). Python returns source-free representative variants
   with exact legacy approval axes; `semanticKind`/`sourceContext` are descriptive labels, not new approval identities.
   Use the returned sets as the vocabulary for naming cells instead of reading the whole readability contract; open the contract sections cited below only for a judgment the
   vocabulary cannot settle. They are vocabulary, not approval. For an existing file, also run
   `check --source --json` and read its definitions, callers and relevant tests before changing its structure.
2. Design the rows before writing. For every group of three or more same-role values you are about to write, name the
   column set they share and compose each value as one row of it, instead of writing a convenient shape and aligning
   afterwards: readers with one argument shape, one field per row, `.map` rows over comparable lists, a branch chosen
   in one row. Follow [grid-first authoring](references/readability-contract.md#grid-first-authoring), including its
   limits: no padding wrappers, keep other roles outside the table, preserve behavior, and measure hot paths.
   Then build a boundary inventory for the requested rows: name each cell, its syntax boundary and its comparison region.
   For a member call, inspect `receiver | final . | method | ( | arguments | )`; for a guard, inspect `condition | return | value`.
   Match roles and nesting depth before matching punctuation. Function signatures, bodies and call sites have separate
   regions. For a vertical call, put one argument per row and align the existing commas within that argument list.
   For a TypeScript `if` disjunction, read each outer alternative as one row. Source Check suggests splitting four or more inline alternatives and measures groups of three or more existing rows.
   Give a nested call its own comma column and preserve the final argument's original comma presence.
   Per-field JSDoc alone does not change the role of ordinary data properties: same-role fields
   share one name/colon/type table. The bounded `documented-data-members` kind handles required properties in data-only
   interfaces; documented Port methods and optional capabilities retain their separate boundaries. Read the rule's
   actual scope and a counterexample before applying an exception. For member calls, early returns or nested type members, read
   [column-sharing regions](references/readability-contract.md#column-sharing-regions) before choosing widths or moving rows.
3. Author the requested implementation or structural improvement. Preserve execution order, public contracts and meaningful
   differences. Separate adjacent declarations by role with blank lines before measuring widths. A long lookup
   initializer sets the width of its own group. Cursor state and output arrays each use their own widths.
   Keep a simple value choice such as `enabled ? on : off` on one row. When a conditional hides a state change,
   write the guarded steps in execution order and keep fallbacks lazy. If two paths perform the same state transition,
   consider naming it once. When a private helper consumes fields from one existing spec, consider passing the spec
   and deriving its offsets inside the helper. Introduce helpers only for an identifiable responsibility.
   Structural guidance is advisory; report unsupported patterns instead of inventing approval data.
   An explicit user request for local row-and-column authoring permits measured local layout edits in this pass, including
   kinds without a reusable approved convention. Record the comparison purpose, axes and preservation checks; do not
   claim that these edits were made by Align or that the request approved a reusable rule. Automatic Align/Format keeps
   its exact-key approval gate. Do not use an alternate aligner or raw engine writer to perform unapproved engine writes.
   When authoring or normalizing internal imports, follow the target project's import conventions and package
   boundaries; retain relative imports where its current contract requires them. Otherwise use its configured alias
   (such as `@/`) where equivalent resolution is verified. Read its effective compiler configuration, including inherited mappings, and
   runtime/build/test resolvers first. An alias is project-relative, not a machine-absolute path. Preserve external
   package and `node:` specifiers, module evaluation order and unresolved dynamic paths. Path changes belong to
   Write/Refactor, not Align. Report unsupported alias resolution; change resolver configuration only within the
   authorized scope. Verify type checking and affected build, runtime or isolated installation paths before claiming
   migration complete.
4. For preview, show the proposed diff and distinguish checks run on a proposal from checks run on the target. For an
   authorized application, inspect the diff, run relevant syntax/type and behavior checks, and assess performance-sensitive
   changes with appropriate evidence. Alignment cannot prove behavioral equivalence or performance.
5. Where approved and requested, use Align below for final whitespace. Then run the final `check --source --json`, passing each
   boundary you named in step 2 as `--expect-axis <axis>` (repeatable). The engine returns `axisExpectation`: `covered`
   (axis, group count, start lines), `missing` (no group carries it) and `unknown` (not an axis name; fix the spelling).
   It never changes the exit status and shows only that a group carries the axis, not that its columns are right.
   Account for every `missing` axis, including unsupported or single-row boundaries. Inspect their actual columns and
   record manual verification or an unresolved coverage gap. Completion requires
   each requested boundary to be verified or explicitly reported unresolved, alongside remaining findings and checks not run.
   When the user or project instructions require issue-history records, use that schema within the authorized scope to
   retain the reproduction, cause, decision and verification evidence, including failed attempts and unresolved work.

### Continue an authorized authoring task

Read `formatReadiness` as eligibility for automatic Align/Format, not as permission for the host to implement an
already authorized Write/Refactor request. A source check can pass while automatic alignment remains ineligible.
For each finding, choose the owner of the next action:

- `FIXABLE`: in Write/Refactor, inspect the actual rows and author their measured layout within the current scope;
  in Align, use only the approved engine pipeline. A calculated layout is not proof that rows share a role.
- Missing reusable approval: leave the registry unchanged unless the human has approved the exact proposed convention.
  It does not by itself stop an authorized local authoring task.
- `REFUSE`, invalid syntax or parser/tool failure: retain the failure and diagnose it. Do not weaken preservation or
  alter correct source expressions merely to conceal a parser coverage defect. An engine fix belongs in the plugin's
  canonical source with a minimized positive case and a counterexample, followed by an installed-artifact check.
- Unsupported or undetected boundaries: inspect them explicitly and name the coverage gap. Do not report them as PASS.

Before returning a requested full-change result, enumerate the actual changed files, including relevant untracked
files and generated structured records. Check every supported selected file and reconcile its axes with the requested
boundaries; review documents and unsupported files separately. Verify behavior for authored structural changes and
freeze the same candidate before final checks. A hook receipt covers its observed session changes, not the whole
commit candidate. Follow the repository's commit/push contract when publishing is already authorized, without asking
for the same permission again. A missing convention, a passing test and a successful push are different facts.

## Check and Align

When using the read-only `readability-inspector`, give it one target file and a report path owned by the calling agent
or controller. Capture its full report from the host result channel and save it at that path using the caller's existing
authorized permissions. Keep the inspector read-only. Return only a 3–5 line verdict and the saved path in the main
conversation.

For several files, batch the original-source preflight with repeated `--file` arguments and retain every per-file
result. In an authorized Align workflow, preview and apply only files with detected fixable groups and complete
approval eligibility. Keep ineligible files unresolved without repeatedly attempting the same refused write; files
with no detected misalignment need no alignment write. Eligibility is not write verification: each selected write
still requires its successful dry-run and guarded pipeline. Preserve unsupported/undetected coverage in the report,
and batch the final source checks after the authorized writes. Reinspect inputs whose source or approval context changed.

1. Run `check --source --json`. Read `syntax.status` (`valid`, `invalid` or parser `error`), `formatReadiness` (approval
   eligibility; write verification is still `not-run`), `unsupported`, `groups` and their `PASS`, `FIXABLE`,
   `REFUSE` states. This source-only report does not verify a formatter canonical result or authorize a write. A refused
   group stays unchanged by alignment.
2. Read `guide --json` for applicable approved rules. With no approved rule, report the candidate and missing evidence;
   in the Align workflow, do not align it by hand, auto-approve it or use a raw writer. For an independently authorized
   Write/Refactor task, use its authoring procedure above; that is not an automatic Align approval.
3. For Check, report findings. For Align preview, run `align --dry-run --json`. For authorized application, inspect the
   dry-run result and then run `align --json`; report refusal reasons without silently broadening an Align-only request
   into `format` or Refactor. An existing broader authoring request retains its own scope and verification duties.
4. After application, rerun `check --source --json`, reconcile user-requested boundaries with the final returned axes, and report
   missing coverage alongside the remaining `misaligned` count. Zero detected groups
   or zero misalignment does not prove that unsupported code follows the requested style. Report only validations actually run.

## Rule documents

Read the documents in this folder when a judgment is needed.

- `references/charter.md` — principles and safety invariants
- `references/grammar.md` — grammar units, patterns, roles, paragraphs (split with a blank line when the property differs)
- `references/readability-contract.md` — confirmed rules, grid-first authoring, discarded rules, column-check order
- `references/typescript-grid-template.md` — per-role TypeScript table templates

## Authoring hooks

The plugin defaults to `check` mode: inspect session changes and report without writing source. `refactor` mode also
keeps hooks read-only; the agent owns structural edits. `off` skips hook inspection. Only the user's explicit
`boxbox mode align` choice enables PostToolUse alignment, through the approved horizontal-whitespace pipeline and
after-write recheck. A refusal leaves that file unchanged. Misalignment and missing automatic-write approval are
reported as unresolved without blocking an edit or completion. Safety, syntax and tool refusals retain blocking
feedback for file edits; Stop inspects without writing and can request at most one continuation for those blockers.
Explicit CLI checks and alignment retain their failure exits. Project mode overrides the global default; a valid
`BOXBOX_MODE` overrides both for the process.
Do not select `align` mode merely because a user requested a Check or Refactor workflow.

The npm-installed launcher requires the host's plugin data folder and writes versioned receipts there. Direct CLI
hooks installed with `hooks install` can fall back to `.boxbox/hooks` when the host provides no data folder. Receipts
record observed mode, coverage and successful alignment; they never approve rules. A failing PostToolUse report names
up to three affected files and suppresses duplicate matched-tool feedback until the observed source snapshot changes;
Stop still performs its read-only completion check. Automatic hooks cover session changes; editor/pre-commit/CI
canonical checks use the default variant in Running the engine.

An update notice is informational. For a user-requested public update, relay `npx boxbox-plugin`; use
`boxbox update --source <checkout>` only as an explicit development override. Its installed-version check must succeed
for the selected host, and the host must restart. An optional `statusline` is one row, separate from monitoring.
