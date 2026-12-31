---
name: boxbox
description: Check TypeScript, Python, Java, JSON, YAML and CSS for tabular readability. Write or refactor TypeScript and Python, preview or apply approved spacing, diagnose BoxBox status and report session usage.
---

# BoxBox Code Readability

Let the reader follow execution top to bottom and compare same-role rows vertically. Rows share a comparison purpose;
columns are corresponding syntax boundaries, and cells hold their content. A comma in a nested call is not the same
axis as an outer argument separator. Use minimum-width columns without inventing work, wrappers or parameters to fill a grid.

Resolve `<PLUGIN_ROOT>` from this skill location (`../..`). Run the bundled launcher from the target repository root.

## First request and discovery

- “Is BoxBox working?” Run the launcher below with `doctor --codex --json` in Codex or `doctor --json` elsewhere.
  Separate runtime, mode, hook trust and actual delivery. Use `checks.codexHooks.delivery` when available.
  For `status: partial`, report the observed session activity first. Registration remains unverified.
  Direct the user to review BoxBox in `/hooks`. Never infer trust from receipts or change permissions.
  Missing receipts leave delivery unconfirmed. A receipt alone cannot prove a write. Give one relevant next step.
  Stop here for status-only requests. Do not run Monitor, edit source or change settings.
- “What can I align?” Run read-only source Check on the clear target. Ask for a path only when needed.
  Name the eligible rows and explain any exclusions. Default alignment covers selected TypeScript declarations,
  single-line named imports, one-per-line function parameters and simple Python assignments. Java, JSON, YAML and CSS need project proof. Never offer unsupported rule registration.
- “Show me first” means preview only. If a temporary lock cannot be created, report source Check findings instead.
  Do not create demonstration files unless requested.
- For routine work, merge verified changes and unresolved issues into the task summary. Suppress duplicate
  warnings and unchanged background checks. Keep explicit Check and preview results visible.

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

## Load guidance for this request

Use the launcher below for all commands. Read only the linked guidance needed for the current operation.
Status, usage and mode requests do not need these files.

- **Write or Refactor:** Read [authoring](references/authoring.md) before composing code. Resolve the target
  project's `mode --json`. In Auto or Refactor, obtain `guide --file <file> --authoring --brief --json`, including
  for new files. Verify behavior and source coverage after changes. For Python, include `--authoring` in the final
  source Check and read `authoringReadiness`.
- **Check or Align:** Read [inspection](references/inspection.md) for source findings, structured language limits,
  preview and existing-rule approval. Check alone never applies changes or opens an approval request.
- **Reporting:** Read [reporting](references/reporting.md) for explicit checks, previews and completed source
  work. Follow the communication level from the hook or `mode --json` for background progress.
  Keep routine background checks quiet. Separate approved engine edits from agent changes.
- **New rule:** Follow the file-scoped rule section below. Never substitute an alignment approval for rule registration.

## Monitor request

For usage reports or `-monitor`, run the launcher with `monitor --project --host auto --json`.
Honor explicit `--host`, `--session` (replaces `--project`) and `--no-paths`. Specify the host in standalone sessions.
Even JSON mode writes a self-contained HTML report under absolute `CLAUDE_PLUGIN_DATA` or `PLUGIN_DATA`.
Keep any `--html` override inside that directory. Report setup errors without substituting a directory.
Return the path and headline figures, marking estimates and missing data. Omit HTML, dollar costs and exact
Codex step attribution. Do not change source unless separately requested.

## Running the native engine

Every check and fix goes through the bundled launcher. The standard shim requires `BOXBOX_CLI` to point to a locally installed engine; the BoxBox npm installer configures its own launcher during installation. Never fetch `boxbox` from npm: that registry name is owned by an unrelated package.

Append the arguments for the selected operation to this launcher:

```bash
"<PLUGIN_ROOT>/scripts/boxbox"
```

- Inspect: `check --source --file <file> --json`
- Rules: `guide --file <file> --json` (add `--authoring --brief` before writing)
- Align or Format: `align --file <file> --dry-run --json` or `format --file <file> --dry-run --json`.
  Omit `--dry-run` only for authorized application.

- Use `check --source` for readability preflight, selected Check workflows and checks after Write/Refactor/Align. It
  reads source syntax, detected groups and approval facts without a formatter, formatting working copy or write attempt.
  For an authorized formatter/editor/CI canonical check, use `check` without `--source`; the default still verifies the
  configured formatter-then-BoxBox output and requires working-copy write permission.
- If `doctor`, `align` or `format` reports a formatter warning, relay it to the user with its conditions intact: a warning saying a formatter "may be in use" does not establish that it runs.
- The public commands support TypeScript, Python, Java, strict JSON, YAML 1.2 and CSS. Check and Format accept repeated `--file`
  or bounded recursive `--directory`; each batch format is atomic per file and reports earlier writes if another file
  fails. Align and Guide accept one file. Python inspection and formatting require a runnable `python3`.
- Engine support is separate from write authorization. The recommended preset contains nine TypeScript
  rules and one Python rule. Java, JSON, YAML and CSS Align must refuse until a complete applicable project approval proof exists.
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

In Auto, use brief guidance before writing code. After a direct edit in the author workflow, the hook can adjust
horizontal whitespace only in approved groups changed by that edit and rechecks the result. Other groups receive
inspection only. When a formatter is detected, Auto checks without writing. Use the verified result without asking
the user to invoke BoxBox or confirm an already approved edit. Re-read the file before making further edits if
the hook changed it. Never expand the scope to unrelated groups or approve new rules on the user's behalf.

Quiet records findings without edit notes. Quiet, Check and Stop never change source. An explicit Align request uses
the requested scope. The separate `boxbox mode align` setting applies approved alignment across the edited file.
Project mode overrides the global default and `BOXBOX_MODE` overrides both for the process.

The npm-installed launcher writes versioned receipts in the host's plugin data folder. Direct CLI hooks can fall
back to `.boxbox/hooks`. Use explicit Check for whole-file findings and the project's canonical check for editor,
pre-commit and CI validation.

An update notice is informational. For a user-requested public update, relay `npx boxbox-plugin`; use
`boxbox update --source <checkout>` only as an explicit development override. Its installed-version check must succeed
for the selected host, and the host must restart. An optional `statusline` is one row, separate from monitoring.
