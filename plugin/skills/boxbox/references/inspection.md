# Check and Align

When using the read-only `readability-inspector`, give it one target file and a report path owned by the calling agent
or controller. Capture its full report from the host result channel and save it at that path using the caller's existing
authorized permissions. Keep the inspector read-only. Return only a 3–5 line verdict and the saved path in the main
conversation.

For several files, batch the original-source and final checks with repeated `--file` arguments and retain each
per-file result. Keep unsupported coverage visible and avoid repeating an unchanged refusal. Reinspect when the
source or approval context changes.

For new rule registration, use `request_rule_approval` and stop after reporting the result.
For Check, stop after step 1 and report the findings. Continue only for an authorized Align request.

1. Run `check --source --json`. Read `syntax.status` (`valid`, `invalid` or parser `error`), `formatReadiness` (approval
   eligibility; write verification is still `not-run`), `unsupported`, `groups` and their `PASS`, `FIXABLE`,
   `REFUSE` states. This source-only report does not verify a formatter canonical result or authorize a write. A refused
   group stays unchanged by alignment. When a single-file Check returns `formatReadiness.previewArgs` and
   the user wants an alignment review, run that argument array with the same launcher and project root, without
   a shell or session key. Show one short before/after example from the read-only result. If preview fails, report
   the reason. Never treat a comparison as approval or retry it with write access.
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

## Java declarations and statements

For `.java`, Check uses `java-parser` to group at least three consecutive rows with the same owner, context and
indentation. Each row must occupy its own line. Comments break groups. The prefix after indentation and before
the alignment gap must be printable ASCII.

- `equals` aligns `=` in initialized fields, initialized locals, named annotation arguments or simple assignments.
- `name` aligns method or constructor parameter names, record component names or names in simple method signatures.
- `open-paren` aligns `(` in enum constants with arguments, call statements or fluent chain steps.
- `arrow` aligns `->` in switch rules.

Report each context separately. Align changes only horizontal whitespace before the indicated token. The minimum
gap is zero spaces before `(` and one space elsewhere. Require project approval for the exact context, kind and
axis. The default preset contains no Java rule.

## JSON, YAML and CSS coverage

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
