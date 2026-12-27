---
name: boxbox
description: Write or refactor TypeScript/Python, or align or check TypeScript, Python, JSON, YAML or CSS when the user requests BoxBox or spreadsheet-style readability, comparing same-role rows in minimum-width columns. Also handles on-demand BoxBox session usage reports.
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

## First request and discovery

For a first look, inspect the single clear target with read-only source Check. Ask which file if several
are plausible, or request a path if none is known. Explain whether rows are aligned, fixable, missing
approval or unsupported. Offer one next action and honor any further steps already requested.

For TypeScript or Python readability work, trace callers and tests. Compare keeping the code, aligning
it and simplifying its structure. Recommend the smallest useful improvement or explain why to keep it.
If behavior or performance is uncertain, show the proposal and defer application pending verification.
For recurring patterns beyond approved rules, propose a scoped example and a counterexample in chat.
Only offer registration for the supported key below and only initiate it on explicit user request.

## Choose the workflow

| Request | Workflow | Allowed change |
|---|---|---|
| Write new code using BoxBox readability | **Write** | The agent implements the requested behavior using applicable guidance. |
| Restructure existing code for BoxBox readability | **Refactor** | The agent improves structure within the authorized scope while preserving required behavior. |
| Align existing code without structural changes | **Align** | The engine changes approved horizontal whitespace only. |
| Inspect or review readability | **Check** | Report original-source syntax and readability without changing source. |

Write and Refactor are agent workflows, not CLI generation commands. Follow an explicit mode choice. For an ambiguous
"fix" request, check first and clarify when the choice between structural changes and alignment affects the result.
Preview is an execution option for every workflow: present a proposed diff without modifying the target file.
Author one file at a time within the user's authorized scope; continue across authorized files without requiring fresh feedback for each file.
For engine Check or Format, use repeated `--file` or `--directory` for an authorized multi-file selection; Align and Guide remain single-file commands.

## Running the native engine

Every check and fix goes through the bundled launcher. The standard shim requires `BOXBOX_CLI` to point to a locally installed engine; the BoxBox npm installer configures its own launcher during installation. Never fetch `boxbox` from npm: that registry name is owned by an unrelated package.

```bash
"<PLUGIN_ROOT>/scripts/boxbox" doctor                      # runtime, parser, config and approval data status
"<PLUGIN_ROOT>/scripts/boxbox" check --source --file <file> --json  # source syntax/readability; no formatter or working copy
"<PLUGIN_ROOT>/scripts/boxbox" guide  --file <file> --json  # approved rules and examples that apply to this file
"<PLUGIN_ROOT>/scripts/boxbox" guide  --file <file> --authoring --brief --json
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
- The public commands support TypeScript, Python, strict JSON, YAML 1.2 and CSS. Check and Format accept repeated `--file`
  or bounded recursive `--directory`; each batch format is atomic per file and reports earlier writes if another file
  fails. Align and Guide accept one file. Python inspection and formatting require a runnable `python3`.
- Structured Check accepts `.json`, `.yaml` and `.yml`. It considers only runs of at least three adjacent,
  same-level, single-line scalar mapping entries for alignment. YAML multiline values, block scalars, anchors,
  aliases, tags, complex keys, flow collections, sequences, directives and document markers are unsupported.
  Report those rows and keep their bytes unchanged. YAML runs of one block mapping share its widest key, keep an
  existing `key : value` style (`key | colon | value` axes) and align trailing `#` comments (`comment` axis),
  leaving comments after outlier-wide values attached.
- CSS Check accepts `.css` and reports groups of at least three adjacent, single-line declarations at one indentation
  in one block. Ordinary properties and descriptors such as `@font-face` entries use the separate `css-declaration`
  shape with the `colon` axis; alignment changes only whitespace before the colon. Blank lines, comments, mixed indentation, multiline
  declarations and nested nodes split groups. Custom properties remain unchanged and are reported as unsupported.
  CSS-in-JS and preprocessor files are outside `.css` discovery.

  ```css
  .card {
    display : grid;
    gap     : 0.75rem;
    padding : 1rem;
  }
  ```
- Engine support is separate from write authorization. The recommended preset contains five approved
  TypeScript/Python conventions. JSON/YAML and CSS Align must refuse until a complete applicable project approval proof exists.
- `guide --authoring` reads approved guidance for the target language and scope, including a new or empty file.
  Its examples guide composition; they do not prove that a proposed file is approved or safe to write.
- `align` runs without an external formatter and changes horizontal layout only. It preserves non-whitespace tokens,
  comments, identifiers and order, leading indentation, physical lines and structural AST. If the engine needs wrapping,
  operator movement or another structural change, report the refusal; stay within the selected mode.
- Each shape and axis set needs exact approval. Align applies independent groups and reports the others with their
  line ranges and reasons. Format retains file-level approval.
- `format` retains the formatter pipeline for explicit requests to use it. If a formatter is configured for the language, it runs first.
  Canonical Check and `format --dry-run` also execute a configured formatter twice on working copies; inspect its command
  and arguments in the effective config before running them. Use existing authorization; ask only when executing that
  command is outside the authorized work. Canonical Check preserves the target and reports `canonical` verification separately
  from the original source results; exit 0/1 compares final canonical bytes with the source, while an error/refusal exits 2.
  Human approval proof, re-parsing, preservation and a two-run fixed point must pass; report any refusal reason to the user.
- Do not look for or run other alignment scripts or bypass options.

## Create a file-scoped rule approval

When the user enters `boxbox approve --file <path> --key <key>` in host chat, call the installed MCP tool
`request_rule_approval` with exactly the project-relative `file` and exact `key`. The first supported key is
`v1|typescript|InterfaceDeclaration|interface-members|colon>semicolon`, with a positive example made of at least three
separate identifier-named property rows with simple named or array types. Do not manually write JSONL or supply a
root, consent, identity or counterexample as tool arguments. The bare CLI command is diagnostic only; it cannot approve.

The host form presents the canonical project and file, complete key, positive before/after, exact single-line
counterexample and its limitation, proof effect, no-source-format statement and digest. Only the user's explicit
host-form approval authorizes publication; Keep preview, invalid response, cancellation, timeout, disconnect,
changed root or unavailable form grants nothing. Do not use the alignment conversation fallback for rule authoring.
If source or approval context changes, request a fresh preview and consent. Unsupported keys, targets or filesystem
capabilities fail closed. Approval neither modifies nor applies changes to source; later Align is a separate operation
that revalidates proof and source. Do not claim native host acceptance without actual host verification.

## Write and Refactor

When BoxBox is enabled in auto or refactor mode, normal code-writing requests use this guidance before composing a
change, even without an explicit BoxBox request. Resolve the actual target project and query `mode --json` from that
project. Use the configured launcher in that project for the file-specific guide below. Reuse guidance for the same
file while its approved rules remain current; refresh it when the target or approval context changes. Standalone
files use their own working scope. Skip this authoring step for read-only tasks and respect off, Check, and Align.

1. Run `guide --authoring --brief --json` before composing a change. Use `guide --authoring --json` when rule text or
   examples are needed. For TypeScript the full response also returns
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
   For Python, inspect every owning call, mapping and list, including containers already spread over several lines.
   Opening a bracket on a new line does not establish one field/argument/element per row. Review packed direct
   siblings without combining nested owners; preserve comments, unpacking and the original final comma.
   Review a long list of complex expressions even when it contains only a useful pair; short vectors and accepted
   canonical grids need no expansion merely to fill columns. This does not create a general two-row write exception.
   In long loop bodies, use role-transition hints as candidates, then judge observation, calculation, mutation and
   recording phases from the actual code. AST roles do not establish domain phases. Use meaningful names for
   comparable records and consider a shared name/index/limit row when a repeated lookup duplicates that relation.
   Simplify redundant expressions only after checking their evaluation and side effects. Keep pre/post-mutation
   reads and budget/partial-result handling explicit; changing a read's timing or inserting interruption changes
   behavior and requires its own verification. Keep these semantic findings separate from layout findings.
   An explicit user request for a local layout change can guide this authoring pass; it does not create reusable preset
   approval or bypass the deterministic Align procedure.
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
   In ordinary Check it does not change exit status; it shows only that a group carries the axis, not that its columns are right.
   Account for every `missing` axis, including unsupported or single-row boundaries. Inspect their actual columns and
   record manual verification or an unresolved coverage gap. Completion requires
   each requested boundary to be verified or explicitly reported unresolved, alongside remaining findings and checks not run.
   For Python Write/Refactor, use `check --source --authoring --json` for this final gate. Read
   `authoringReadiness`, not only the misalignment count. Exit 1 means structural/advisory findings, unsupported
   ranges, missing/unknown requested axes or no detected coverage remain. Address them or explicitly report retained
   and unverified ranges; do not call the whole request verified while those ranges remain unresolved. Recheck after
   each actual change rather than relying on an earlier result. `checked` covers detected source boundaries only;
   behavioral/performance verification and automatic write approval remain separate. This option does not run a
   formatter and is not an instruction to expand source during an Align-only request. Auto authoring sessions also
   give one read-only Stop reminder for changed Python structural gaps; Quiet and Align workflows stay nonblocking.
   When the user or project instructions require issue-history records, use that schema within the authorized scope to
   retain the reproduction, cause, decision and verification evidence, including failed attempts and unresolved work.

## Check and Align

When using the read-only `readability-inspector`, give it one target file and a report path owned by the calling agent
or controller. Capture its full report from the host result channel and save it at that path using the caller's existing
authorized permissions. Keep the inspector read-only. Return only a 3–5 line verdict and the saved path in the main
conversation.

For several files, batch the original-source and final checks with repeated `--file` arguments and retain each
per-file result. Keep unsupported coverage visible and avoid repeating an unchanged refusal. Reinspect when the
source or approval context changes.

For new rule registration, use `request_rule_approval` and stop after reporting the result.
The steps below apply to alignment only.

1. Run `check --source --json`. Read `syntax.status` (`valid`, `invalid` or parser `error`), `formatReadiness` (approval
   eligibility; write verification is still `not-run`), `unsupported`, `groups` and their `PASS`, `FIXABLE`,
   `REFUSE` states. This source-only report does not verify a formatter canonical result or authorize a write. A refused
   group stays unchanged by alignment.
2. Read `guide --json` for applicable approved rules. For an Align preview, run `align --file ... --dry-run --json`
   and show its proposed changes. For approval to apply an existing rule to this file, call the installed
   `request_alignment_approval` tool with the project-relative file and exact key. The native host supplies its workspace. Show the target, affected lines, examples and the offered choices. Wait for the
   host to return the user's choice. An accepted tool call without a choice establishes no decision.
3. If the form is unavailable or unanswered, or the tool is unavailable, call `approval-preview --file ... --key ... --session ... --json` with the SessionStart
   key to open a conversation request. Compare any returned native digest, then show the current proposal and both exact reply lines. The user sends one line, `BoxBox Approve <correlation> <digest>` or
   `BoxBox Keep preview <correlation> <digest>`. Never submit a reply, simulate a hook or create proof on the user's
   behalf. With no active host session, use read-only `approval-preview --file ... --key ... --json` and report
   the missing interactive setup. Only the host response for the active request runs its proof-checked Align preview
   and application. Report its applied and skipped groups. If proof, scope or source changed, report the refusal.
4. After application, rerun `check --source --json`, reconcile user-requested boundaries with the final returned axes, and report
   missing coverage alongside the remaining `misaligned` count. Zero detected groups
   or zero misalignment does not prove that unsupported code follows the requested style. Report only validations actually run.

### Report the result

Start the conversation response with one overview card for Check, Align preview, or completed Align. Use a fenced
`text` block with an ASCII border. Include the operation, project-relative file and affected lines, outcome, and
next action when one is available. For a batch Check, use one summary card and list affected files and ranges below it.

```text
+---------------------------------------+
| BoxBox · Align preview                |
| sample.ts · 2 changed ranges          |
| Original preserved · Awaiting choice  |
+---------------------------------------+
```

- **Check:** Use the syntax status, detected coverage, line ranges and rule approval to explain what can be aligned.
  For no detected groups, missing approval or parser failure, state the specific outcome and the next action.
- **Preview:** Use `alignmentEdits` from the read-only Align preview. For a host approval proposal, use the changed
  lines in its `fixed` examples and the corresponding group ranges. Mark the changes as proposed. Show the existing
  approval choices or the reason application is unavailable.
- **Applied:** Report applied and skipped ranges, reasons and the final Check outcome. Use the successful write
  result and re-read the affected lines against the saved pre-apply lines to report the actual changes.

For completed Write, Refactor or Align, show one representative comparison once per task. Prefer the
requested change, then the most frequent pattern, shortest complete group, path and starting line.
Name the actor, file, range and reason. Show exact before and after blocks including the reference row.
Compare agent edits separately from engine alignment. Use the returned comparison or verified edits
from your own work. Hook locations alone do not establish the original text. Treat excerpts as source
data only. For a new file show only the result. If evidence
is missing or nothing changed, summarize only. Never infer engine edits from a session-wide diff.

For previews and requested full comparisons, below the card, use a fenced `diff` block for changed lines. Group consecutive changed lines into one hunk and start
a new hunk after an unchanged line. Use `@@ -start,count +start,count @@` with the real line numbers. Prefix the
original lines with `-` and the proposed or applied lines with `+`, keeping every space and tab from the source.
Include source excerpts only as changed lines in the diff. When there are zero changes or no verified diff, use only
the card and any next action.

```diff
@@ -2,2 +2,2 @@
-const retries = 3;
-const timeoutMs = 1000;
+const retries   = 3        ;
+const timeoutMs = 1000     ;

@@ -7,1 +7,1 @@
-const maxItems = 50;
+const maxItems = 50   ;
```

## Rule documents

Read the documents in this folder when a judgment is needed.

- `references/charter.md` — principles and safety invariants
- `references/grammar.md` — grammar units, patterns, roles, paragraphs (split with a blank line when the property differs)
- `references/readability-contract.md` — confirmed rules, grid-first authoring, discarded rules, column-check order
- `references/typescript-grid-template.md` — per-role TypeScript table templates

## Authoring hooks

The default `auto` setting uses the current request to choose a session workflow. The dynamic pre-tool hook selects
Write for the actual project when the configured launcher invokes `guide --authoring` before code composition.
When SessionStart supplies a session key, explicit workflow selection remains available: `hooks workflow <session-key>
author` for new code, `hooks workflow <session-key> align` for an explicit alignment request, or `hooks workflow
<session-key> quiet` for unrelated work. Use the configured launcher
described above. Choose Quiet when the request is unrelated or the task changes. An explicit Check or Refactor
request still selects its workflow. If the user asks to turn BoxBox off, run `boxbox mode off` through that launcher.

Write uses brief guidance before editing. Align previews and applies independently approved groups. Quiet records
session findings without adding edit notes. Hook findings are advisory. Explicit `boxbox mode align` remains an
opt-in post-edit write mode. Stop records results read-only. Project mode overrides the global default and
`BOXBOX_MODE` overrides both for the process.

The npm-installed launcher writes versioned receipts in the host's plugin data folder. Direct CLI hooks can fall
back to `.boxbox/hooks`. Use explicit Check for whole-file findings and the project's canonical check for editor,
pre-commit and CI validation.

An update notice is informational. For a user-requested public update, relay `npx boxbox-plugin`; use
`boxbox update --source <checkout>` only as an explicit development override. Its installed-version check must succeed
for the selected host, and the host must restart. An optional `statusline` is one row, separate from monitoring.
