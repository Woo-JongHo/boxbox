# Write, Refactor, Align and Check

[Install BoxBox](../../product/installer/README.md) · [Try a first check](#first-check-and-alignment) ·
[Choose a workflow](#choose-a-workflow) · [Set conversation preferences](#conversation-preferences) ·
[Check hook activity](#check-hook-activity) · [Change modes](#session-modes-and-updates) ·
[Verify results](#understand-verification)

## First check and alignment

The [README example](../../README.md) lines up module names. Here you’ll use the same spacing-only operation
to compare three timeouts.

One of these requests gets ten times as long as the others. Try lining up the values to see which one.

Save these lines as `sample.ts` in an empty folder so project rules do not affect this timeout exercise.
After installation, restart Codex or Claude Code, review the BoxBox hooks and start a new chat in that folder.

```typescript
const loginTimeoutMs = 3000;
const imageUploadTimeoutMs = 30000;
const searchTimeoutMs = 3000;
```

**Start with a preview.** Copy this into your chat.

> Use BoxBox to check `sample.ts` and show me how the three timeouts would look lined up. Leave the file unchanged.

The default rules recognize one group. The preview should show 30,000 milliseconds for image uploads
and 3,000 each for login and search. The file still contains your original three lines.

**Apply it when you're ready.**

> Apply that alignment and check the file again. Confirm that the numbers stayed the same.

Review any approval prompt from the host. After the edit, expect the README's `After` block and zero
remaining misaligned groups. That result tells you the columns line up. You still decide whether a
30-second upload timeout is right for your application.

A preview needs permission to create a temporary lock beside the file. In a read-only directory, ask for
a source check alone. If you see no feedback, [check hook activity](#check-hook-activity).

## Choose a workflow

BoxBox 0.3.1 checks TypeScript, Python, strict JSON, YAML 1.2 and CSS. Its default preset approves nine
TypeScript rules and one Python rule. JSON, YAML and CSS alignment requires an applicable project approval.
[Java declarations](#java-declarations) are available only in the development checkout.

In the command examples, `boxbox` stands for the installed engine launcher. Ask the agent to run it from the
target project. The npm command `npx boxbox-plugin` installs the plugin and engine without adding a global command.

| Workflow | Use it for | Who changes the file? |
|---|---|---|
| Write | Implementing requested behavior using BoxBox readability | The host agent |
| Refactor | Improving existing structure while preserving required behavior | The host agent |
| Align | Aligning approved tables without changing structure | The engine |
| Check | Inspecting original-source syntax and readability with `check --source` | No source edits during the check |

Write and Refactor are skill workflows, not CLI generation commands. Their names do not grant permission to change
unrelated files or add abstractions just to fill columns. Agent authoring proceeds one file at a time. Engine `check`
and `format` also accept repeated `--file` arguments or a bounded recursive `--directory` selection; `align` and
`guide` retain a single-file scope.

For ordinary code-writing requests, the dynamic host session hook supplies an instruction to consult the mode and
approved authoring guidance of the actual target project before composing a change. In auto or refactor mode the
agent obtains that guidance for the intended file, including a file that does not exist yet. Read-only tasks skip
authoring guidance, and off, Check and Align retain their selected behavior. This guidance is advisory to the host
agent: the tool's edit payload may already contain composed code by the time a pre-tool hook runs. Use the actual
guide invocation and subsequent inspection as evidence of the workflow.

In Check mode, the host agent can still implement requested changes using its normal workflow.
BoxBox inspects those edits without directing authoring or rewriting source. An explicit request
to check readability alone is read-only.

## Conversation preferences

Set `BOXBOX_COMMUNICATION` in the environment of the process that starts Codex or Claude Code. It changes
how the host agent explains its work in your language. Checks, permissions and explicit reports stay the same.
The host chooses the wording.

| Value | What to expect |
|---|---|
| `silent` | Blocking errors, material gaps in verification and decisions that need your input |
| `brief` | A short opening sentence and the verified outcome |
| `normal` (default) | The goal and next step before editing, then verified results with agent and engine changes distinguished |
| `detailed` | The normal update plus one verified example when available and an explanation of the finding |
| `learning` | The detailed update plus why the rule helps and when it applies |

For example, start a Codex CLI session with explanations of the rules.

```sh
BOXBOX_COMMUNICATION=learning codex
```

In PowerShell, set `$env:BOXBOX_COMMUNICATION = "learning"` and then run `codex`. For Claude Code, start
`claude` instead. In that session, ask the agent to run the BoxBox launcher with `mode --json`. Look for
`"communication":"learning"`. Unset, empty or unknown values use `normal`.

In Check mode an agent might say, “I'll update the settings and use BoxBox to inspect the changed lines.”
The agent makes the requested edit. BoxBox only inspects it. Routine checks stay quiet, and the agent is
asked to give the plan once per task, including when the task spans several files. You can always request a
specific report. Use [session modes](#session-modes-and-updates) to change what hooks do.

## Dynamic host inspection scope

The installed host hooks register a session without walking the launch directory. The pre-tool hook captures the
before-state of explicit file targets, including new files and files in other repositories. A trusted authoring guide
invocation selects Write for the target's auto mode without requiring the agent to write private host receipt data.
The post-tool hook checks changed files and Stop rechecks the watched projects. Project settings and approval requests
remain scoped to their actual projects, even when the host starts in a parent workspace.

Auto supplies writing guidance and checks matched edits without requiring a skill invocation or a mode command.
It aligns approved groups touched by the current direct Write, Edit, MultiEdit or
`apply_patch` call, then rechecks the file. This can change horizontal spacing on other rows of the same group.
An unrelated group in the same file stays unchanged. Automatic alignment needs external host data, matching
pre/post tool events and a new row fingerprint. Moved or duplicate rows, deletions alone, ambiguous scopes,
shell edits, missing before-state and detected competing formatters receive inspection only. Fingerprint capture
is bounded to 1 MiB and 20,000 rows per file and 40,000 rows per call. Existing mode choices are preserved.

Recognized read-only commands do not create source baselines. Literal read batches may use separate lines.
On Unix, common queries such as `find . -name file.ts`, `nl -ba file.ts`, `wc -l file.ts` and `shasum -a 256 file.ts` qualify.
A literal trailing `2>/dev/null` is allowed on Unix. Other redirects, expansions, unknown stages and unguarded Git diffs still require conservative inspection.
For a read-only diff use `git diff --no-ext-diff --no-textconv -- file.ts`.
The private coverage marker distinguishes shell uncertainty, missing before-state, remote tools and
unknown tool scopes without storing arguments. Shell commands may write to paths that are not visible
in their input, so BoxBox snapshots identified project scopes and literal standalone write targets within the hook
budget. An unresolved scope is reported as incomplete, with a deduplicated session notice if any such tools occurred. Run an
explicit check on other affected files. A missing before-state is never reconstructed from only the post-tool state.
The explicit-root CLI hook contract remains available for integrations that use a fixed project baseline.

Set `dynamicExclusions` in the project's `.boxbox/config.json` to omit generated directories from recursive
snapshots. For example, `{"schemaVersion":2,"dynamicExclusions":[".www/evidence",".www/profiles"]}` skips
those directories during project scans. Use project-relative paths with forward slashes. Direct file checks
and explicit edit targets still use the project's inspection rules.

## Check hook activity

Ask “Is BoxBox working in this Codex session?” to run `boxbox doctor --codex` in the project. Interpret the signals separately.

| Signal | What it tells you |
|---|---|
| Mode | Which behavior the project requests. Auto alone cannot confirm activity. |
| Hook registration and trust | Whether Codex reports all five hooks and allows them to run. Review changed hooks in `/hooks` and start a new session after approval. |
| Current session | `checks.codexHooks.delivery` in JSON summarizes recent evidence for this project and session, bounded to 20 records. A registration lookup can fail even when a receipt exists. Missing evidence leaves delivery unconfirmed. |
| Applied change | Verify the corresponding edit and source diff. A check can finish without changing any code. |

In Codex, `checks.codexHooks.registrationOk` reports trust for all five events. The separate
`delivery` summary reads at most 20 recent receipts for the active project and session. It excludes missing or mismatched engine versions and marks the sample incomplete. It counts file checks
(including repeat checks) and individual automatic edits. A registered session alone does not confirm delivery.
The Codex check succeeds only with an enabled mode, trusted registration, observed delivery and no known gap
in that sample. A successful check does not imply any file was changed. A standalone terminal without a session
ID cannot confirm delivery. Run plain `doctor` for runtime checks alone.

With complete delivery evidence and unknown registration, `doctor --codex` reports `partial`.
The command retains a nonzero exit status. `registrationAccessDenied` indicates an explicit permission
error. Missing receipts, coverage gaps and known disabled or untrusted hooks remain `not-ready`.

A sandbox can prevent `doctor` from starting a nested Codex app-server. If registration is `unknown`
while delivery is `observed`, inspect the five BoxBox entries in the host's `/hooks` view. Compare the
session's `alignedEdits` with the actual diff. Keep the combined diagnostic unresolved until both checks
succeed. Do not relax sandbox permissions or reinstall just to clear an unknown registration result.

For a shell scope warning, check known changed paths with `boxbox check --source --file <path>`.
A check without `--source` can invoke a configured formatter. A shell command can affect additional files,
so a successful check of a single path does not prove full coverage.

Rule registration requires an interactive host form and a stable workspace. When MCP roots are absent,
the installed macOS Codex adapter can query the same profile’s local app-server for the live thread.
It requires one local environment with one runtime workspace root matching the thread and server working
directories. It checks again after assent and before publication. Multiple roots, detached threads,
unavailable sockets and unsupported hosts fall back to inspection. Never substitute a path or retry
a failed roots lookup through another channel. This compatibility path was exercised with Codex 0.180.0.
It trusts the local account, its private Codex daemon and host-supplied thread metadata.

## Start with an existing file

In `.ts` files, try two or more single-line named imports ending in semicolons, a group of
compatible declarations inside a function, or a function declaration with at least three
parameters written one per line. Parameter groups with and without defaults have separate
rules. BoxBox keeps line breaks, indentation and tokens intact. Auto only aligns approved
groups touched by your direct edit. Ask for an Align preview to compare existing groups
across the file. If no group is approved, Check may offer a read-only comparison through
`formatReadiness.previewArgs`. It leaves the file and its approval status unchanged.

Try “Use BoxBox to show me what could be easier to read in this file.” With one clear target,
the agent checks it first. If several files are plausible, it asks you to choose. The result
distinguishes aligned rows, changes available now, missing approval and unsupported ranges.

For a structural change, the agent compares the current code with a smaller alternative and
checks callers and behavior. A recurring pattern can become a rule proposal with an example
and a counterexample. Registration requires explicit approval and only works for supported keys.

After an edit, expect one representative before/after example when both versions are available.
The agent identifies the file, lines and whether it edited the structure or BoxBox aligned it.
New files show the result alone. Ask for the full diff to inspect every change. Approval previews
still show the complete proposed scope.

Automatic hook feedback sends the verified file, range and actor by default. To send the
bounded before/after text to the host as well, set BOXBOX_SHOW_EXCERPTS=1 in its environment.
The host then receives source text, including literals in the selected rows. This setting
does not change explicit CLI output or the approval preview.

## Ask the agent

- "Use BoxBox to write this TypeScript function. Keep the requested behavior and compare same-role rows."
- "Use BoxBox Refactor on this Python file. Preserve its API and behavior, and verify the changed paths."
- "Use BoxBox Align on this file. Change only horizontal layout whitespace."
- "Use BoxBox Check and report supported, misaligned and unverified regions. Do not modify the file."

Add "preview only" to request a proposed diff without changing the target. For Write and Refactor, the agent prepares
the proposal; for Align, the engine supports `--dry-run`. A preview is not evidence that the target file was changed or
that tests passed. An ambiguous "fix this" request starts with inspection; the agent clarifies the change scope when needed.

## Guidance before writing

From the target repository root, using your installed BoxBox CLI or the plugin's configured launcher:

```bash
boxbox guide --file src/example.ts --authoring --brief --json
```

This read-only request returns approved guidance for the file's language and scope even when the file is empty or does
not exist yet. The examples are composition guidance, not approval to rewrite arbitrary code. Ordinary `guide --file`
remains based on groups found in an existing file. Missing guidance is reported; it is not replaced with invented approval.

When writing new code the agent also designs the rows first: for each group of three or more same-role values it names
the shared columns and writes every value as one row of them (for example one reader shape for several options, one field
per row, or `.map` rows over comparable lists), instead of aligning an arbitrary shape afterwards. This is guidance,
not approval, and it carries limits: no wrappers added only to fill a column, other roles stay outside the table,
behavior is preserved, and hot paths are measured. See [grid-first authoring](../../product/rules/references/readability-contract.md#grid-first-authoring).

Omit `--brief` for rule text and examples. For TypeScript the full response lists `columnSets` (each registered row kind with its ordered columns, marking the
kinds an approved rule covers), their exact `approvedKeys`, and `axisNotes` (what each column means). The kind-level
`approved` flag means that an approved variant exists; it does not approve every column or context in that vocabulary.
Python guidance lists representative variants
with their exact legacy approval axes. Its `semanticKind` and `sourceContext` describe detected rows; they do not
replace the `table`/`pair` kind or change approval keys. These fields are row-design vocabulary, not approval. After
writing, `boxbox check --source --file <file> --expect-axis <axis> --json` reports which of the axes you meant are carried by a
detected group (`covered`), which are not (`missing`) and which are not axis names (`unknown`); it does not change the
exit status.

The agent identifies a comparison purpose before choosing axes. Function signatures, bodies and calls are separate
regions. Necessary differences remain visible. A long expression can justify inspecting responsibility and data flow,
but does not automatically justify extraction, parameter changes or new wrappers.

## Align an existing file

Use `boxbox check --help`, `boxbox guide --help`, `boxbox align --help` or `boxbox format --help` to see that
command's options without opening a project or source file. A plugin can be available inside its host even when a
separate terminal cannot find the bare `boxbox` command. In that case, use the plugin's configured launcher from its
skill instructions; installing a second global launcher is not required.

Plain-text Check starts with compact `status`, `coverage` and `approval` fields for every inspected file. Together
they distinguish aligned detected groups, alignment needed, missing or denied approval, limited unsupported coverage,
no detected groups, safety refusal, invalid syntax and parser/tool failure. Unsupported coverage can still exit `0`
when the supported part is clean. Existing exit codes and structured JSON remain the automation contract.

Python results also include `assignmentCoverage`: discovered assignment `statements`, `grouped` statements
(including advisory/refused groups), eligible ungrouped `single` statements, and `unsupported` statements. These
counts describe outer-assignment coverage, not whole-file compliance or write approval. Mixed one-line RHS forms
can expose a distinct `expression-value` axis whose exact rule still needs approval. Two-row groups remain advisory.
Semicolon-separated statements and compact calls with at least two named keyword arguments and either three total
arguments or a physical line longer than 120 characters produce read-only Refactor suggestions. Align never splits them.

```bash
boxbox check --source --file src/example.ts --json
boxbox guide --file src/example.ts --json
boxbox align --file src/example.ts --dry-run --json
boxbox align --file src/example.ts --json
boxbox check --source --file src/example.ts --json
```

The `--source` flag keeps preflight and after-alignment checks on original source, even in a formatter project. It
reads syntax, detected groups and approval facts without executing the formatter or staging a formatting working copy.
The same flag works with repeated files or a directory selection; it does not approve writes.

Check distinguishes a missing convention from a verified approval of the exact rule for a different file scope.
Align skips that group until an applicable approval is available for the current file.

### Approve a new rule for one file

In an active BoxBox host session, enter `boxbox approve --file <path> --key <key>` in host chat. The installed skill
calls `request_rule_approval` with the project-relative file and exact key. The first supported key is
`v1|typescript|InterfaceDeclaration|interface-members|colon>semicolon`, with a positive example made of at least three
separate identifier-named property rows with simple named or array types. The bare CLI `boxbox approve` is diagnostic
only and cannot grant approval; do not manually create JSONL records.

Review the host form's canonical project and file, full key, positive before/after, exact single-line counterexample
and limitation, proof effect, no-source-format statement and digest. Only an explicit Approve on the outstanding
form authorizes publication. Keep preview, an invalid response, cancellation, timeout, disconnect, changed root or
unavailable form grants no approval. Unsupported keys, files or filesystem capabilities fail closed. Source or approval
context changes require a fresh proposal and consent. This request does not modify or apply changes to source; a later
Align separately checks current source and proof. The alignment conversation fallback below cannot create rule approval.
Host and platform acceptance requires actual installed-host verification, not just a protocol test.

### Apply an existing approval

For a fixable exact key, `approval-preview --file <file> --key <key> --json` returns the current source hash,
file scope, affected groups, before/after and preservation examples. To open a request, the npm-installed host tool
`request_alignment_approval` uses the local workspace reported by the connected host to send a form with **Approve** and **Keep preview**.
When a form or a single local workspace is unavailable, the agent opens the same proposal in the conversation
with a fresh correlation ID and shows its choices. The launcher opens that flow with `approval-preview --file <file> --key <key> --session <session-key> --json`.
The session key comes from the trusted SessionStart hook. The fallback requires the trusted UserPromptSubmit hook
and host plugin data outside the workspace.

Send the exact reply shown for your choice. It starts with `BoxBox Approve` or `BoxBox Keep preview` and includes the
one-time correlation ID and proposal digest. A new request replaces the previous one in that session. Requests expire
after 15 minutes. A matching choice consumes the request once, including when the proof or source check refuses
application. Approval checks the current project, source and exact key, independently validates applicable human
rule proof, then runs a dry run and the guarded Align writer on the proposed groups. The result lists applied and
skipped groups. This action grants no new convention. The raw marketplace plugin can use the conversation path
when a current engine is configured. Without an active session the CLI only previews.

Align preserves physical line structure, indentation and non-layout content. It does not reorder statements, rename
symbols, extract functions, wrap lines or execute an external formatter. If an engine proposal requires one of those
changes, that group is skipped. Independently applicable groups with complete approval can still be aligned. The
result reports skipped groups with line ranges and reasons.

The engine requires applicable human-approved rules, parser availability, preservation and fixed-point checks before
replacing the file atomically. A dry-run also verifies the proposal but leaves the target untouched. Python alignment
requires a runnable `python3`.

TypeScript preservation uses explicit value-ending and expression-prefix contexts. It refuses a changed file when
a slash remains ambiguous, including after `)` or `}`, a line-break-separated value, contextual keywords, non-null
assertions or generic closing tokens. This also refuses
otherwise safe division padding and edits on other lines in that file. The refusal protects regex and template
contents; it is a current coverage limit, not a syntax error or a new formatting rule.

The existing `format` command is retained separately. A configured external formatter runs before alignment, including
during `format --dry-run`. Use it when that broader pipeline is intended; use Align for whitespace-only work.

### Structured JSON and YAML

For `.json`, `.yaml` and `.yml`, Check validates syntax and considers only runs of at least three adjacent,
same-level, single-line scalar mapping entries. Align can adjust horizontal whitespace around their key/colon/value
columns through the same approval, parser, preservation, fixed-point and atomic-write pipeline. A valid file may still
report unsupported rows; those bytes remain unchanged while eligible supported groups are processed. A `REFUSE` group
or invalid syntax prevents the file from being written.

JSON uses strict `JSON.parse` syntax. YAML uses the YAML 1.2 core schema. YAML block scalars, anchors, aliases, tags,
complex keys, flow collections, sequence entries, directives and document markers are reported as unsupported for
alignment. Multiline mapping values and non-scalar mapping values are also unsupported. These boundaries describe
engine coverage, not default permission: the recommended preset has no approved JSON or YAML rule, so ordinary
structured Align remains ineligible until a complete applicable approval proof is supplied.

### Java declarations

**Development checkout only.** The npm release `boxbox-plugin@0.3.1` does not include Java support.

Use `boxbox check --source --file Settings.java --json` to inspect a Java source file. Check uses `java-parser`
to find syntax boundaries. It does not compile the project or resolve types.

A group needs at least three consecutive rows in the same enclosing construct, with the same context and
indentation. Each row occupies its own line. Comments, blank lines and changes of owner break the group.
The prefix between the indentation and the alignment gap must be printable ASCII and cannot contain `@`.
A named annotation argument can still qualify when it occupies a separate line inside the annotation.
Files with Unicode escape sequences or standalone carriage returns are outside parser coverage.
The bundled parser can also reject valid hexadecimal floating-point literals with digit separators,
such as `0x1.00000_ffff_ffffp500`. A parser diagnostic blocks alignment. Confirm these cases with
the project's Java compiler before treating the diagnostic as a source error.

Each group has one axis. The context distinguishes rules even when their kind and axis match.

| Eligible rows | Context | Kind | Axis | Align before |
| --- | --- | --- | --- | --- |
| Simple initialized fields | `field` | `java-declaration` | `equals` | `=` |
| Simple initialized local variables | `local` | `java-declaration` | `equals` | `=` |
| Method parameters | `method` | `java-parameter` | `name` | Parameter name |
| Constructor parameters | `constructor` | `java-parameter` | `name` | Parameter name |
| Record components | `record` | `java-component` | `name` | Component name |
| Named annotation arguments | `annotation` | `java-annotation` | `equals` | `=` |
| Enum constants with arguments | `enum` | `java-enum` | `open-paren` | `(` |
| Simple method call statements | `statement` | `java-call` | `open-paren` | `(` |
| Fluent call chain steps | `chain` | `java-call` | `open-paren` | `(` |
| Switch rules | `switch` | `java-switch` | `arrow` | `->` |
| Simple assignments | `assignment` | `java-assignment` | `equals` | `=` |
| Simple single-line method declarations | `signature` | `java-method` | `name` | Method name |

Call statements must share a receiver. Assignments to bare names group separately from assignments to
`this` members. Method declarations with and without bodies form separate groups, as do static and instance
methods. An enum constant with its own class body is excluded.

Align changes only horizontal whitespace before the indicated token. The widest prefix sets the column,
with a minimum gap of zero spaces before `(` and one space for the other axes. For example, the following
record components share a name column, while the fields share an equals column.

```java
record Settings(
    int     min,
    String  label,
    boolean enabled
) {
    static final int MIN          = 1;
    static final int DEFAULT_SIZE = 8;
    static final int MAX          = 32;
}
```

Use `boxbox align --file Settings.java --dry-run --json` to see which groups have complete project approval.
The default preset has no Java rule. Approving `v1|java|field|java-declaration|equals` covers only fields.
Local variables and record components require their own rules.

### CSS declarations

For `.css`, Check uses PostCSS 8.5.34 and detects at least three adjacent, single-line declarations in one block at
the same indentation. Ordinary properties and descriptors such as `@font-face` entries produce the `css-declaration`
shape with a `colon` axis. Blank lines, comments, mixed indentation, multiline declarations and nested nodes split
groups. Custom properties remain unchanged and are reported as unsupported. CSS-in-JS and preprocessor files are
outside `.css` discovery.

Align changes only horizontal whitespace before each declaration colon. Values, spacing after the colon, comments,
declaration order, indentation and line endings are preserved. CSS has no default preset write approval: an application
requires a complete applicable project approval proof, followed by reparsing, preservation and fixed-point checks.

## Formatter projects and multiple files

A formatter such as Prettier, Black or Ruff can remove BoxBox padding. Configure one formatter for the language, then
have your editor, pre-commit hook and CI call BoxBox instead of invoking that formatter directly:

```bash
boxbox check --file src/first.ts --file src/second.ts --json
boxbox check --directory src --json
boxbox format --directory src --dry-run --json
boxbox format --directory src --json
```

With a configured formatter, default `check` without `--source` verifies `boxbox(formatter(file))` on working copies through the same approval,
parser, preservation and two-cycle fixed-point gates as `format`, preserving the source. It reports the original
source's `results`, `syntax` and `formatReadiness`, plus `canonical` verification. Exit `0` means the final canonical
bytes equal the original, `1` means they differ, and `2` means an error or refusal. A formatter may remove padding and
BoxBox restore it, so the intermediate change flags alone do not decide the result. Without a configured formatter,
Check keeps its existing source-inspection behavior and exit codes. Read the effective formatter command and arguments
before running either canonical Check or `format --dry-run`; both execute that configured program and need working-copy
write permission. Use `check --source` for original-source readability inspection in a read-only environment.
Canonical Check also takes the same exclusive per-file writer lock. Concurrent requests for that target can fail;
after a killed process, inspect and remove only its stale `.<filename>.boxbox-write.lock` before retrying. Source-only Check
does not create the working copy or writer lock.

Directory selection skips `.git`, `.boxbox`, `node_modules` and `dist`, uses bounded recursive traversal, and rejects
symbolic links, duplicate targets and paths outside the root. It is path-based rather than a Git-ignore filter; select
the intended source directories. On macOS, absolute paths through the system `/var` and `/tmp` aliases are normalized
to their `/private` locations before containment checks. Paths and symbolic links that resolve outside the project
remain refused. Supplied POSIX paths containing a literal backslash are refused because they cannot be represented
consistently by every approval and runtime adapter. Directory preselection validates entries before language
filtering, so an unsupported non-source name can also stop the batch. A hook inspection error leaves that
event without a success receipt. Batch formats are atomic **per file**. Results retain successful earlier writes if
another file fails. Format continues to require file-level approval for every selected file. A positive approved-group
count in source Check does not guarantee that Align can safely isolate the group.

## Session modes and updates

The plugin defaults to `auto` when no mode preference is saved. Explicit project and global settings are retained.
The session mode controls how hooks respond to the workflow you request.

| Mode | Hook behavior |
|---|---|
| `auto` | In Write, align approved groups touched by this direct edit and recheck. Quiet records silently. Inferred Align provides advice. |
| `off` | Skip inspection |
| `check` | Record inspections without changing source |
| `align` | After a matched tool call, attempt approved horizontal-only alignment and inspect again; Stop remains read-only |
| `refactor` | Record inspections; structural edits remain the agent's work |

```bash
boxbox mode
boxbox mode off
boxbox mode auto --global
boxbox update --check
boxbox statusline --install-shim
```

Codex CLI users can opt into the native BoxBox footer. Start a new conversation after installing or updating the
plugin, open `/statusline`, choose **Choose a status line provider**, and select **BoxBox**. The segment reads the
displayed thread's project path and the local BoxBox mode state on every refresh. It
shows `▣ BB·AUTO`, `OFF`, `CHECK`, `ALIGN` or `REFACTOR`; `↑` means the existing cached update check found a newer
version. When Codex supplies them, the footer also shows the model, context used and usage percentages for Codex rate limits. It does not make a network request while rendering. **Default status line** restores the host's built-in
footer. Codex surfaces without the custom-provider picker cannot embed this segment; use `boxbox statusline --no-color`
in a shell, tmux or another external status bar there.

Project mode overrides the global default. A valid `BOXBOX_MODE` overrides both for that process. An explicit
`mode align` setting opts into approved alignment after an edit. Align inferred from the conversation only provides
advisory notes. In automatic Write and Align, edit notes cover groups that intersect new or changed rows from the
session. Auto stores a private baseline copy of tracked supported files in the hook data folder to compare rows.
In a project without Git, row notes cover new files. Routine inspection receipts stay in local hook data.
During dynamic host sessions, the agent reports changes and outstanding findings in normal conversation. Confirmed alignment and inspection outcomes are supplied as factual context for the agent; repeated
checks of the same source and routine reads remain quiet. Alignment summaries count the lines and files whose spacing changed.
A separate sentence describes remaining groups, including untouched ones. Auto reports the first relevant range and suppresses repeated layout reminders at the same location during a session. Use `check --source` for all ranges. Machine-readable receipts keep their original states.
Stop records its read-only check without repeating the summary. Off skips snapshots and
inspection. After turning Off back on, start a fresh session to receive edit notes.

Run these commands through the host's configured plugin launcher if `boxbox` is unavailable in a separate terminal.
For whole-file diagnostics, run `check --source --file <path>`. Its coverage distinguishes detected groups,
undetected groups, known unsupported structures and files that could not be inspected.

SessionStart checks GitHub release tags when its cached update check is at least 24 hours old. This sends no source
content. Set `BOXBOX_UPDATE_CHECK=0` in the host environment to disable the automatic network probe. Its update cache
and explicitly selected modes live under `$XDG_CONFIG_HOME/boxbox/state` (default `~/.config/boxbox/state`);
hook baselines and receipts remain in host plugin data.

An update notice does not install anything. To update from npm, run `npx boxbox-plugin@latest` or
`npx.cmd boxbox-plugin@latest` in Windows PowerShell. Restart the host, review any changed hooks and
start a fresh session. For a development build, run
`boxbox update --source /absolute/path/to/boxbox --host codex` from a checkout with its build prerequisites.
A standalone source update requires an explicit host. The updater verifies the
installed engine version before requesting a restart.

`statusline` is an optional one-row Claude segment.
`--install-shim` prints a version-independent command for the host setting. `NO_COLOR` or `BOXBOX_COLOR=0` disables
update/status-line color. These commands do not establish native acceptance on every host or operating system. The
Claude command shim and the Codex native provider are independent opt-in integrations and preserve each host's
existing HUD until selected.

## Inspect session usage

Ask for `/boxbox -monitor` to generate an on-demand report before continuing source work, or run from the target
repository with the host's plugin-data environment:

```bash
boxbox monitor --project --host codex --json
boxbox monitor --session <session-id> --host claude --no-paths --json
```

Every invocation, including `--json`, writes one self-contained `monitor-<host>.html` page under host plugin data and
returns its path with headline numbers. `--html <absolute-path>` replaces the default destination with a `.html` file
inside that same data folder and outside its reserved `hooks` namespace;
relative paths and destinations inside the project or outside plugin data are refused. The command requires the
host's absolute `CLAUDE_PLUGIN_DATA` or `PLUGIN_DATA`; a missing or relative value produces setup guidance rather than choosing another
folder. `--project` defaults to the current project and cannot be combined with `--session`.

`--host auto` is the default: a Codex thread/session environment selects Codex, otherwise it selects Claude. Use an
explicit host in standalone sessions. Reports contain allowed token counters, hook states and per-file byte/line
changes, without transcript text, commands or source content. They make no model call and show no dollar cost.
`--no-paths` hides relative source filenames, while the resulting HTML destination remains visible. Old baselines
report unavailable footprints; malformed fingerprints remain unknown. Codex exact step attribution is unavailable;
estimates and lower bounds stay labeled. Growth measurements do not establish semantic or alignment correctness.

## Understand verification

After Python Write/Refactor, run `check --source --authoring --file <path> --json`. This explicit source-only gate
does not invoke a formatter or write source. `authoringReadiness.status` is `blocked` for syntax/parser errors,
`review-required` for unresolved findings or requested axes, `unverified` when no groups are detected, and `checked`
only for the detected source boundaries. Errors exit 2; unresolved or unverified authoring exits 1. Ordinary Check
keeps its existing exit-code contract. Resolve findings or explicitly report retained/unverified ranges before
claiming completion; `checked` does not prove whole-file coverage, behavior, performance or write approval.

Structural suggestions also cover packed direct fields/elements in already multiline calls, mappings and lists.
Opening a bracket on a new line does not establish one item per row. Short vectors and already vertical owners
remain counterexamples; nested owners are not flattened. Long complex lists and repeated two-role transitions
receive bounded review hints. Names, phase meanings and read/interruption timing remain separate agent judgments.

Structural suggestions include compressed suites and dictionaries, long calls/chains, return tuples, arithmetic,
conditions and role transitions without paragraphs. They never authorize automatic structural edits. Expanded
multiline assignments can remain unsupported even after their internal rows are aligned; report that limit.
Auto Write/Refactor Stop emits a deduplicated read-only reminder for changed Python ranges with structural or
unsupported findings. Quiet and Align workflows stay silent at this gate, and the reminder never blocks the host.

| Result | What it establishes | What it does not establish |
|---|---|---|
| Authoring guidance | Approved rules and examples are available for the target language/scope | Every proposed row is approved or safe to write |
| `check --source` | Original-source syntax, detected groups and approval facts | Formatter canonical output, complete style coverage, behavior or performance |
| Default Check with a configured formatter | Final formatter-then-BoxBox difference and guarded canonical verification | A target write, complete style coverage, behavior or performance |
| Successful Align | The engine's approval and write-safety checks passed for the transformation | The program is functionally correct or fast |
| Write/Refactor verification | The specific syntax, type, test or performance checks actually run | Guarantees beyond those checks |

`formatReadiness` in a check report is eligibility, not completed write verification. Zero misalignment or zero detected
groups is not a whole-file style certificate. The agent reports refused and unsupported regions, relevant tests and any
checks not run. Structural changes require behavior verification and performance evidence when the changed work warrants it.

Plugin hooks inspect session changes after matched tool calls and at session boundaries. Auto limits writes to touched approved groups. Explicit `align` uses the full file. Stop is read-only. For installation,
see [the main README](../../README.md).
