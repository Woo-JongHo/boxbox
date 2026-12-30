# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [0.3.1] - 2026-12-30

### Added

- **Conversation preferences.** Set `BOXBOX_COMMUNICATION` before starting Codex or Claude Code. Choose `silent` for essential interruptions, `brief` for a short start and finish, `normal` for a plan and verified results, `detailed` for an example, or `learning` for the reasoning behind the rule. Unset or unknown values use `normal`. Run `mode --json` to see the effective `communication` value.

### Changed

- **Shared inspection pipeline.** TypeScript, Python, JSON, YAML and CSS now share the same inspection, planning, approval and verification stages. Check and previews preserve source files. The default set of approved writes is unchanged.
- **Python formatting.** Format reuses the analysis from each formatting cycle and independently checks the changed bytes before writing.
- **Task updates.** BoxBox asks the host agent to explain the next step in your language, combine routine checks into the task summary and distinguish agent edits from automatic alignment. The host controls the wording. Conversation preferences leave checks, write permissions and explicit reports unchanged.

### Fixed

- **File replacement safety.** BoxBox rejects a staged file that changes after verification and isolates the published file from open formatter handles. A new writer can recover a lock abandoned by an exited process while a live writer keeps its lock.
- **Prompts starting with BoxBox.** Ordinary requests beginning with “BoxBox ” now receive task guidance. Approval replies still require a matching pending request and digest.

### Development

- **TypeScript structure preview.** Contributors can preview block expansion suggestions and review findings with `bun development/tools/preview-structure.ts <file>`. The preview is read-only and grants no new automatic write approvals.

## [0.3.0] - 2026-12-29

### Added

- Enable five more TypeScript rules by default in .ts files. These cover single-line named imports, block declarations with plain values or calls, and multiline function parameters with or without defaults.
- Show hook delivery and registration separately in Codex diagnostics. If registration access is denied while activity is confirmed, the diagnostic reports partial and exits nonzero.

### Changed

- Keep automatic edits to horizontal spacing in approved groups touched by direct edits. Projects with a detected formatter receive checks only.
- Shorten edit feedback and suppress duplicate reminders. Keep detailed findings in local session records.
- Resolve Windows Codex marketplace paths using native filesystem identities.
- After installation or an update, restart the host and review the five BoxBox commands in Codex /hooks before starting a new session. The installer does not grant trust.

## [0.3.0-rc.8] - 2026-12-29

### Changed

- Keep edit feedback short. Count aligned lines once, suppress repeated layout reminders and retain detailed inspection records.
- Show observed Codex activity separately when the host cannot check hook registration. Keep incomplete diagnostics nonzero.
- Verify all five new TypeScript patterns with LF and CRLF in the installed archive smoke test.

## [0.3.0-rc.7] - 2026-12-29

### Changed

- Add five exact default rules for TypeScript named imports, block declarations, block calls and multiline function parameters with and without defaults. Preserve indentation, line breaks, token content and order.
- When no fixable group is approved, source Check can return a read-only comparison command for the first unknown rule.
- Auto aligns approved groups touched by a matched direct coding edit, then checks the result. Other groups, uncertain edits and files with detected competing formatters remain inspection-only. Use `mode check` for inspection without automatic writes.
- Codex setup scopes discovery to BoxBox and verifies the registered version. `doctor --codex` reports hook registration and trust separately from actual delivery.
- Restricted process inspection no longer prevents uncontended session locks. A live or inaccessible owner keeps its lock.
- On macOS, the installed Codex adapter can verify a single live local workspace when MCP roots are absent. Rule registration still needs an explicit host form decision.
- Recognize literal text queries and multi-line read batches without scanning the project. Preserve a private reason for incomplete coverage without recording shell commands.

## [0.2.14] - 2026-12-27

### Added

- Explicit host approval can register a file-scoped rule for subsequent alignment. See [#111](https://github.com/Woo-JongHo/boxbox/issues/111).
- The optional Codex footer displays the project mode, model, context usage and the percentage used for each reported Codex rate limit.

### Changed

- Installed hook smoke checks cover session initialization. Diagnostics distinguish host approval failures from missing BoxBox session state. See [#106](https://github.com/Woo-JongHo/boxbox/issues/106) and [#107](https://github.com/Woo-JongHo/boxbox/issues/107).

## [0.2.12] - 2026-12-18

### Changed

- BoxBox tracks edits and authoring guidance by target project, including sessions launched from a parent directory. See [#100](https://github.com/Woo-JongHo/boxbox/pull/100).
- Hook writes report compact summaries, and meaningful BoxBox activity is reported through the host agent's conversational progress. See [#97](https://github.com/Woo-JongHo/boxbox/pull/97) and [#102](https://github.com/Woo-JongHo/boxbox/issues/102).

### Fixed

- Read-only shell exploration avoids false-positive write-scope warnings, and repeated unresolved-scope notices are deduplicated. See [#101](https://github.com/Woo-JongHo/boxbox/issues/101) and [#103](https://github.com/Woo-JongHo/boxbox/issues/103).

## [0.2.11] - 2026-12-07

### Added

- Engine packages record the build commit and a SHA-256 fingerprint of the CLI. The installer verifies the installed CLI against its host payload before registration. See [#73](https://github.com/Woo-JongHo/boxbox/pull/73).
- Check identifies three or more adjacent single-line CSS declarations at the same indentation in one block. With complete project approval, Align adjusts only whitespace before the declaration colon. Custom properties, CSS-in-JS and preprocessor files stay outside this alignment. See [#89](https://github.com/Woo-JongHo/boxbox/pull/89).
- The installed plugin can ask for a one-time alignment decision in a native form or in the conversation. The request identifies the file, rule and source digest. Applying it requires matching human rule proof, unchanged source and a successful Align preview. See [#76](https://github.com/Woo-JongHo/boxbox/pull/76) and [#90](https://github.com/Woo-JongHo/boxbox/pull/90).
- TypeScript Check suggests a separate row for each outer alternative of a long inline `if` guard. The suggestion preserves the source. See [#86](https://github.com/Woo-JongHo/boxbox/pull/86).

### Changed

- The installer and first-use guide start with one read-only Check, then show how to preview and apply approved whitespace alignment and check the file again.
- BoxBox conversations summarize Check and Align in a compact card. Previews and applied results show only changed lines in separate diff hunks, preserving their exact whitespace. A check with missing rule approval explains what can be detected and why automatic alignment is unavailable.
- TypeScript checks reuse parsing and approval evidence within one inspection. Align rechecks source bytes and approval evidence before writing. See [#74](https://github.com/Woo-JongHo/boxbox/pull/74).
- PostToolUse can reuse a previous inspection when the source, tools, configuration and approval context still match. Stop inspects the current source again. Check and Format report the source location and next action for recoverable failures, including preservation refusals. See [#75](https://github.com/Woo-JongHo/boxbox/pull/75) and [#88](https://github.com/Woo-JongHo/boxbox/pull/88).

### Fixed

- An unrelated regular expression in JSX no longer blocks safe alignment of a TypeScript interface. Changed regex literals or JSX text, stale parser snapshots and ambiguous slash contexts still cause refusal. See [#62](https://github.com/Woo-JongHo/boxbox/issues/62).

## [0.2.10] - 2026-12-02

### Added

- Python source checks recognize a table of plain and annotated assignments that initialize local values with zero-argument calls or flat, string-keyed dictionaries. This finds the four related assignments in Requests' `help.py`. See [#80](https://github.com/Woo-JongHo/boxbox/pull/80).
- Python source checks recognize simple annotated class fields separated by directly attached `#:` documentation, including multiline documentation blocks. This finds the four fields of pytest's `ParamArgKey`. See [#82](https://github.com/Woo-JongHo/boxbox/pull/82).

Both groups have distinct approval keys. Align skips them until an applicable write approval exists.

### Fixed

- The Python alignment runner now checks every path supplied after `--file`. Previously a 37-file Requests corpus run could report success after inspecting only the first file. See [#80](https://github.com/Woo-JongHo/boxbox/pull/80).
- Check explains when an approved convention applies to a different file scope. Align continues to skip that group in the current file. See [#68](https://github.com/Woo-JongHo/boxbox/issues/68).

## [0.2.9] - 2026-11-22

### Added

- Automatic session mode is the default for unset preferences. The host can choose Write, Align or Quiet from the request. Explicit mode settings continue to work, including `boxbox mode off`.
- `guide --authoring --brief` provides compact, scoped rule and column information before the file exists.
- Source checks report inspection coverage and attach line ranges to approval findings.

- YAML mappings keep an existing `key : value` house style instead of
  reporting every aligned run as FIXABLE; such runs report the
  `key | colon | value` axes, so an approval of one style never writes the
  other (#51).
- YAML runs align trailing `#` comments into one column and report a `comment`
  axis. A row more than 20 columns wider than the median commented row keeps
  its comment attached; a remaining value with wide characters leaves the run's
  comments unchanged unless the `east-asian-width` policy applies (#50).
- Project and user config accept `"wideCharacters": "east-asian-width"`. The
  Python line engine then aligns runs whose columns follow Hangul, Han or Kana,
  measuring them as two columns, instead of refusing them; runs with
  ambiguous-width characters stay refused. The default (`refuse`) and existing
  effective configs are unchanged (#56).

### Changed

- Session hook findings are advisory. Automatic edit feedback covers groups that intersect new or edited rows. Unchanged safe-to-reuse results avoid repeat inspection. Stop records a read-only completion receipt.
- Explicit `align` applies independent groups with complete approval proof. Skipped groups report their ranges and reasons. The existing configured Format workflow retains its file-level approval checks.
- Existing explicit `boxbox mode align` settings continue to opt into post-edit alignment. Inferred Align only provides feedback and leaves application to a requested Align command.

- Python runs of the same shape inside one bracket (call arguments, literals,
  parameters) now share their columns when a multiline argument or an
  undecomposable row splits them, and a same-shape pair in that bracket widens
  them without being rewritten. Statement paragraphs keep their own widths and
  approval keys are unchanged (#52).
- Consecutive Python call-valued assignments of one block share their
  `name =` columns across different callees when they hold a table; rows
  outside every table align on the outer `assignment-value` projection, and
  same-callee rows keep their inner argument table (#55).

- YAML runs of one block mapping that are split by a nested collection, block
  scalar, comment or a single pair now share the mapping's widest key instead
  of shrinking to each run's own minimum width.

### Fixed

- Subcommand help returns command-specific usage. The macOS system path aliases work for targets inside the project.
- Format reports the TypeScript structural prerequisite and location when the writer declines a compressed interface.
- Plugin documentation explains how to use the host launcher when the bare terminal command is unavailable.

- A single-file `check`, `guide`, `align` or `format` run from a parent folder
  now reads the project layer of the nearest `.boxbox/` directory between the
  file and the working root, instead of silently using inherited defaults
  (#53). The search never leaves the working root.
- PostToolUse and Stop hooks keep the session baseline when the host moves the
  hook cwd or project directory below the folder where the session started,
  instead of reporting `Missing SessionStart baseline` on every edit (#54).
  Hook inspections also read the nearest nested project layer.

## [0.2.8] - 2026-11-10

### Changed

- Advance development to 0.2.8 after publishing the immutable
  `boxbox-plugin@0.2.7` registry artifact.

### Fixed

- Preserve every argument in the generated Windows `update.cmd` launcher instead
  of dropping arguments after the ninth position.
- Avoid waiting for stdin when `boxbox statusline` is invoked interactively from
  a terminal.

## [0.2.7] - 2026-11-10

### Added

- `check` and `format` accept repeated `--file` selectors or `--directory`.
  Configured-formatter checks compare the complete formatter-then-BoxBox result
  with original bytes, including when both stages change a file and restore its
  canonical content. Batch formatting reports each completed or refused file;
  replacement remains atomic per file.
- On-demand `monitor` reports recorded Claude/Codex usage and source volume in
  JSON and a self-contained host-data HTML page. Baseline v2 preserves hash-only
  baseline compatibility; unavailable fingerprints and legacy footprints remain
  explicit. Reports omit conversation, command and source text and dollar cost.
- Session `off`, `check`, `align` and `refactor` modes, source-based updates with
  installed-version verification, and an optional status-line segment. Check is
  the default; only explicitly selected align mode can apply approved horizontal
  changes after a tool call. Stop never writes source.
- Python descriptive kinds and source-free authoring variants, including bounded
  whole-line `from` imports and conditional returns. Display names preserve
  legacy approval identities; unprofiled comma runs and complex forms remain
  visibly unsupported. No new Python write rule is approved.
- TypeScript vertical function-parameter detection, retaining existing final
  commas and refusing bounded unsupported lists. Detection grants no write
  approval.
- Required documented data fields retain their name/colon/type/semicolon table
  across attached JSDoc in bounded data-only interfaces; Port methods and mixed
  optional interfaces retain their existing boundaries.
- `doctor`, `init`, `align` and `format` detect Prettier, Black and Ruff's
  formatter from configuration at the project root and warn that they revert
  alignment. A hook or script that rewrites files is reported as running; a
  configuration alone, or check mode, is reported as possibly in use. `align` and
  `format` warn only for a formatter of the file's language. Detection only reads
  files and changes no exit code.
- Versioned, bounded lifecycle receipts with explicit inspection coverage,
  advisory `SUGGEST`, `NO_GROUPS` and `DELETED_ONLY` states. Legacy receipts
  remain readable evidence without acquiring rule-approval authority.

- Three approved TypeScript rules for top-level declarations: simple values
  (`ts-sourcefile-value-declarations`), direct calls with arguments
  (`ts-sourcefile-call-envelope-declarations`) and empty calls
  (`ts-sourcefile-empty-call-declarations`). `align` and `format` can now write
  these shapes, so the README's value-declaration example works.
- `check` reports `fixableGroups` and `approvedFixableGroups`. Without a configured
  formatter, its exit-code policy is unchanged. A file with an unapproved group is still refused as a whole, so an
  approved count above zero does not mean `align` will write it.
- The `declaration-values` kind, reported only when every initializer in a run
  is a string, number, boolean or null. Other initializers keep
  `declaration-equals`, which stays unapproved.

- Recognize standalone multiline scalar-literal arrays in `const` declarations
  asserted `as const` as TypeScript `LIST` tables. Align existing commas only;
  do not insert a missing comma or add automatic write approval.

### Fixed

- Keep installer capability probes out of normal output while retaining their
  diagnostics on failure.
- Transition an installer-owned Codex marketplace from an older versioned
  source to the new source, restoring the previous registration when the new
  registration fails and refusing same-named foreign marketplaces.
- Resolve the locally built update archive by an absolute file URL on POSIX
  instead of npm's inherited invocation directory.
- Direct public update notices to the published installer, infer the active
  host for installed development updates, require an explicit source checkout,
  and report failed explicit release checks as non-success.
- Name affected files in failing hook feedback and suppress duplicate
  PostToolUse feedback until the observed source snapshot changes. Interrupted
  TypeScript alignment tests keep temporary workspaces inside BoxBox's excluded
  project namespace, so hooks do not report test staging files as user edits.
- Keep the host's fixed session project when payload cwd moves into a nested
  repository or outside scratch directory; external edits report their scope.
- Compare bounded mixed Python call/string assignments through their shared outer
  assignment columns without borrowing the detailed assignment approval.
- Honor shell escapes, continuations and physical newlines in formatter warnings;
  verify Codex updates as well as Claude updates and honor both color controls.
- Verify the bundled engine archive's SHA-256 before engine installation or
  host registration; preserve the previous installation when a prepared
  repair fails integrity validation.
- Include host-normalized `Bash` calls in PostToolUse inspection. Default check/refactor hooks remain
  read-only and recheck session changes rather than identifying the writer.
  Shell feedback is advisory and preserves command output and exit status;
  existing edit-tool feedback and the at-most-once Stop continuation remain.
- Acquire the Stop continuation marker exclusively, support fresh host data
  ancestors and canonical project aliases, and refuse symbolic owned
  namespace directories without writing through them.
- Feed Python syntax validation through stdin, removing a temporary-file
  dependency that failed in native read-only Codex sessions. Syntax diagnostics,
  parser-fault rejection and write safeguards retain their existing contract.

- A marketplace-only install no longer blocks the host: without an engine, hooks
  exit 0 instead of 2 and no checks run. Previously every edit and response
  reported a blocking hook error, and a one-line file write took 17 turns in a
  real Claude session. Hook decisions with an engine are unchanged.
- The missing-engine message now links the setup steps. The installer still
  refuses a same-named marketplace from another source, now without a stack
  trace. It gives removal commands only for a registration of this repository
  with no other plugins, because removing a marketplace removes its plugins.
- Rebuilding the installer removes older archives, so the documented install
  command always expands to one archive.

### Changed

- Value-only declaration runs now report `declaration-values` instead of
  `declaration-equals`, so a project approval of that exact key no longer
  matches them.
- An axis present on only one row, such as a member call, type annotation or
  comment, now stays in the reported axes, so the row no longer shares a lookup
  key with plain rows. Alignment is unchanged. A same-call declaration run with
  one such row therefore no longer matches `ts-sourcefile-call-declarations`. A
  lone `call-envelope-close` stays omitted, as the empty-call rule documents.
- A declaration row holding a comment that is not reported as its comment axis,
  such as `/* note */` or a `//` with no space before it, no longer reports
  `declaration-values` or `declaration-call-envelope`. Comments inside a call's
  argument list stay part of that opaque cell.
- An installed-artifact test now pins the output of the README's first example. The install section gives commands
  that work from a fresh clone and states that no one-command install exists yet.

## [0.2.6] - 2026-10-25

### Added

- Expanded TypeScript layout detection and authoring guidance for comparable
  property and comma-bearing rows, logical prefixes, return guards, multiline
  calls, and comparison or ternary expressions inside matching call arguments.
  Detection and guidance do not approve these shapes for automatic fixes;
  automatic formatting stays limited to the already approved TypeScript
  declaration and Python assignment rules.

### Changed

- Public `align` remains horizontal-only: it changes approved spacing while
  preserving physical lines and indentation. B-style authoring and refactoring
  can use the expanded layout guidance without changing that command contract.
- TypeScript import normalization preserves whether a trailing comma was
  present in compact and multiline forms.
- Existing automatic limits remain: the import 120-column/20-column outlier,
  four-operand conditions, and call outliers. General 120-column width remains
  an authoring consideration.

### Fixed

- TypeScript layout checks now account for existing punctuation and nested
  expression columns while keeping braced and unbraced return-guard groups
  separate.
- Condition authoring preserves tokens, comments and structural AST, reuses
  existing multiline condition boundaries, and refuses unsafe rewrites.
- Import layout-only writes detect external edits before replacing a file.

## [0.2.5] - 2026-10-22

### Added

- Public engine CLI (`boxbox`) with `init`, `doctor`, `check`, `guide`,
  `format`, `run`, `status`, and `db init/status` for TypeScript and Python.
- Thin agent plugins for Claude Code and Codex: session hooks that check
  changed files read-only, a read-only inspector agent, and a skill that
  drives the engine through a permanent local Node launcher.
- The first two approved alignment rules, shipped in the recommended preset:
  top-level single-call variable declaration tables (two or more rows) in TypeScript and
  simple assignment tables (three or more rows at one indentation level)
  in Python — each with positive examples, forbidden-shape counterexamples,
  and hash-pinned public decision documents.
- Format safety pipeline: optional configured formatter, human-approval proof,
  re-parse comparison, and a two-run byte fixed point with atomic replace.
- Setup-free refusal guarantees: rows that cannot be decomposed losslessly
  are never rewritten; parsers that fail or go missing block writes.

- JSON and YAML inspection and approval-gated structured writes through the same
  CLI; their default preset rules and examples remain unapproved.
- One source for the model and effort of the plugin's AI-judgment roles
  (`product/models.json`), stamped into the Claude and Codex agent definitions.
- Engine support for listing column sets and checking requested axes.

### Changed

- The installer and engine packages declare the `MIT` license and ship the `LICENSE` file; the installer
  previously declared `UNLICENSED`.
- Python tables: the `:` column now keeps one space after the longest cell
  (`NAME : type`), the same as the `=` column (issue #7).
- Python field tables stay whole across string annotations, unions and default
  values instead of splitting into partial tables (issue #11).
- Rows that end in a comma — keyword arguments, parameters and tuples — are
  detected as tables and align the `,` column (issue #8).
- Line-engine tables whose columns would follow CJK characters are refused,
  because the display width of those characters depends on the viewer (issue #8).

### Fixed

- Newlines inside multi-line strings are counted when masking source lines.
- Test fixture paths resolve with `fileURLToPath` on Windows.

### Removed

- Line-engine profiles for Java, Go, Rust, JavaScript, C, C++, Swift and Kotlin;
  the public scope is TypeScript, Python, JSON and YAML.
- The opt-in terminal HUD.

### Security

- Records from plugin hooks stay in the host's plugin data folder; nothing
  is written into the inspected project.

### Development

- Separate product sources, development tools and generated distributions.
- Issue/PR intake, required-parser verification, and manually generated same-archive release candidates.
- A `release` workflow: a pushed `v*` tag on `main` builds and smoke-tests the archive once and creates a
  draft GitHub pre-release with the archive, `SHA256SUMS`, `candidate.json` and the matching changelog section.
  It never publishes; a maintainer publishes the draft by hand.
- Candidate smoke reruns consume the producer's artifact by ID instead of guessing the run attempt.
- An on-request installed-plugin status panel for Codex in the development checkout.
