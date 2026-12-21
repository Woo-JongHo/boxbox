# Python packed-region inspection

Tracking: [issue 109](https://github.com/Woo-JongHo/boxbox/issues/109), following issue 108.

## Reproduction and authority

Source inspection at `ea6e518` of a diagnostic script found two alignment groups, 30 structural suggestions and one
advisory pair. Already multiline `rows.append(dict(...))` and summary records had no packed-field suggestion.
Two fields per row in a larger dictionary were only generically unsupported, and a two-role loop body had no
paragraph candidates. The original program was never executed or changed. Public regressions use small generic
examples rather than private paths or a simulation dependency.

The primary authority is the readability contract's Goal, Python bracket ownership in Column-sharing regions and
Grid-first authoring. Confirmed rule 36 preserves short standalone forms; useful complex-pair review remains advisory
and does not create a reusable two-row table or write exception. Semantic names, table synthesis, redundant-expression
simplification and pre/post-mutation or interruption changes require agent judgment and behavior verification.

The initial 27-case regression run had 15 passes and 12 failures on the old implementation. These are preserved as
expected baseline failures, not passing source verification. Current focused coverage includes 33 packed-region
cases, with CRLF/Unicode, nested ownership, continuation values, unpacking, literals/comments, short vectors and
already vertical forms. The independent read-only review passed 33 cases/129 assertions and found no blocker within
this bounded diagnostic scope. It performed no build or full check.

## Implemented boundaries

| Shape | Detection | Retained boundary |
| --- | --- | --- |
| Multiline keyword-bearing call | At least two named keywords, three total arguments and direct sibling spans sharing a row | No flattening, reordering, rewriting or new approval |
| Mapping | At least three entries in one owner and a packed pair, including value-continuation endings | Short pairs and already vertical owners remain |
| Already multiline list | At least three direct elements with a packed pair | Nested vectors remain individual elements |
| Long one-line list | Literal width or direct assignment/return plus indentation exceeds 80; a pair needs two computation/call cells | Comments, unrelated prefixes and simple vectors do not qualify |
| Paragraph | At least six statements; two-role suites need two eligible physical role transitions | Attached guards, header-only ranges and semantic uncertainty remain |

The shared span helper compares original coordinates. Findings have zero edits and exact collision-row ranges.
The original one-line keyword policy remains in place. Generic unsupported multiline-assignment coverage remains
explicit even after inner fields are expanded; no complete-file certificate or automatic structural editor is added.
Agent guidance now asks for a complete owning-container and phase review, separating semantic findings from layout.

On the unchanged diagnostic input, current inspection reports 66 groups: two alignment groups, 63 structural
suggestions and one advisory pair. New findings include the previously missed record rows, two packed-list rows,
two long lists and two additional paragraph boundaries. The explicit authoring gate remains review-required;
unsupported rows and missing exact approvals are retained. The simulation was not replayed.

## Verification

The first current Windows Python run passed 187 tests and failed two POSIX executable-mock launch cases in
`python-kinds.test.ts` (189 total). These platform failures are retained; native Linux verification is the relevant
remaining gate for those mocks. Source type checking passed before final source freeze. The active checker accepts
the new TypeScript test tables after explicit column authoring. Final frozen integration, stable lint and installed
CLI evidence follow after all required checks; source publication and active installation are separate actions.


Native Ubuntu verification passed 217 tests in 11 files, zero failures and 1,128 assertions (24.64 seconds), including
the two executable mocks that failed to launch on Windows. Type checking passed. Preliminary immutable lint passed
all four language targets with the existing exclusions, one no-group file and 13 unsupported JSON ranges; those
limits remain explicit. Test import/table authoring preserved all tokens and statement order, allowing only the
intentional import line breaks. The final source candidate is captured before full checks and final read-only review.


## Final frozen result

The complete `bun run check` passed on the frozen source: **1566 tests, zero failures, 8,775 assertions,
114 files, 588.23s**. This includes issue-library/catalog/identity/layout checks, issue-loop tests, TypeScript type
checking and shell syntax. Native Ubuntu 24.04 used CI-pinned Bun 1.4.0, Node 24.12.0 and TypeScript 7.0.2; all
launchers were checked before the full run. Selected Windows/Linux hashes matched before execution, and both
snapshots matched afterward. Final independent read-only review found no blocker and verified all 11 selected paths.
Only this evidence review and record 033 are updated after the source gate.

Stable changed-file lint runs after mutation tests and the evidence update with the unchanged immutable checker
and exclusions. Unsupported JSON rows, the no-group source file and advisory suggestions remain explicit rather
than being treated as complete style coverage. Official `claude plugin validate --strict ./plugin` passed.

An isolated offline Windows CLI installation from the frozen working tree passed doctor, the original 66-group
comparison (63 structural hints), exact previously missed rows, ordinary-versus-authoring Check and primary plain
status order. The input remained byte-identical and the execution sentinel was absent. Unknown alignment preview
refused without writing; the approved control wrote once, rechecked, and stayed byte-identical on the second Align.
The local CLI archive SHA-256 is `0bfac875c9afff2cd53ff3fbb9a42b5f8f6403ab85bc1e261f3727bd250198de`; it is validation evidence, not a release artifact claim.

The active host emitted snapshot-budget warnings and one lock-owner identification warning during development.
Those dynamic-coverage warnings are retained as a host limitation; explicit selected-file snapshots, native checks
and direct source inspection validate this change independently. No active plugin replacement, native host/UI
acceptance, macOS cell or hosted CI result is claimed. Semantic review remains agent-owned, and no preset rule,
checker exclusion or automatic two-row/structural write permission changed.
