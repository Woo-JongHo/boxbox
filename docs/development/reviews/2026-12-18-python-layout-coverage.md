# Python outer-assignment coverage

Tracking: [issue 108](https://github.com/Woo-JongHo/boxbox/issues/108).

## Reproduction and contract

`test/python-layout-coverage.test.ts` retains a four-row inference-loop example mixing an array call,
comparison, indexed call and comprehension. The previous source inspector emitted no assignment group for that
block. All five initial regression cases failed before implementation. A separate compact-statement example
exposes semicolon siblings and a call with three keyword arguments. No real project source is needed to reproduce it.

The relevant authority is the readability contract's Goal, Column-sharing regions and Grid-first authoring,
plus the inspection process's distinction between detected coverage and whole-file compliance. Existing
three-row automatic-write and exact-approval gates remain in place. Different callees never acquire shared
inner argument columns from the new outer projection.

## Implementation

The existing CPython process records assignment statements and bounded structural suggestions. An AST/token-backed
outer projection uses a distinct `name > equal > expression-value` key when the older bounded projection cannot
describe a contiguous block. RHS bytes remain opaque. Detailed tables retain priority. New runs carry their own
source region through the planner so a comment boundary cannot be lost when profiles are regrouped.

`assignmentCoverage` partitions statements into grouped, eligible singles and unsupported statements. Multiline and
unsupported-target assignments receive explicit reasons. This is an outer-assignment census, not every language
boundary or a claim that eligible singles need a table. Structural suggestions are read-only `SUGGEST` groups with
reasons and zero edits. They do not change ordinary Check exit semantics or authorize automatic Refactor.

## Review dispositions

An independent read-only review found two mandatory defects and one inaccurate diagnostic: Unicode names could
abort analysis, comment-split runs could rejoin, and surrounding parentheses were misreported as sibling statements.
All three findings were accepted, fixed and retained as regressions. The fix-only review reran 25 cases with zero
failures and reported no remaining mandatory finding. That review did not exercise full checks or native hosts.

## Verification and limits

- Windows: eight new regressions passed, including public Source Check, exact unknown approval and preview/apply
  refusal without a source write. Type checking passed.
- WSL Ubuntu 24.04, Bun 1.4.4: seven Python suites passed 135 tests, zero failures, 712 assertions.
- Existing Windows shebang-based process mocks fail before this change; POSIX coverage was checked in WSL.
- The initial numbered-core placement failed the layout contract; the module was moved to
  `product/engine/inspection/languages/python/declarations/outer-layout.ts` without changing its implementation.
- The first complete isolated Linux run had 1,451 passes and 44 failures. Its strict lifecycle reader rejected
  `assignmentCoverage`; other failures included missing npm offline cache and an unsupported system Node 18.
  The receipt and inspection-cache boundaries now validate the optional exact partition. Both receipt versions
  have positive round-trip and malformed-partition regressions. Independent fix review passed ten assertions.
- Earlier mounted-checkout integration was stopped after detecting absent Linux TypeScript binaries, Windows
  worktree paths and non-POSIX symlink representations. These environment failures are not a passing source gate.
  The isolated copy restores Git history, native dependencies and symlinks, and selected source hashes match.

## Earlier candidate result (2026-12-18)

The valid isolated Linux environment uses the CI-pinned Bun 1.4.0, Node 24.12.0 and native TypeScript 7.0.2.
Selected source hashes matched the Windows working copy before execution, and both snapshots matched afterward.
The final `bun run check` completed 111 files in 548.51 seconds: **1,495 passed, one failed, 8,530 assertions**.
The aggregate command exited 1; this is not a green full check. Type checking and shell syntax passed separately.

The remaining failure is `test/cli-session-controls.test.ts`, "Auto scopes notes to current rows, keeps Quiet
silent and never aligns in its Align workflow": the latest receipt remained `PostToolUse` where the test expected
`Stop`. An independent narrow investigation on the same toolchain passed the case alone (23 assertions) and the
whole file (13 tests, 138 assertions). Auto Quiet/Stop can suppress internal errors, but the failing fixture was
already removed by cleanup, so neither an internal error nor a timing cause was established. Preserve the full-run
failure; these passes do not prove a fix or a preexisting flaky test. The three-check cause budget was reached.

The final receipt/cache/source focused run passed 49 tests and 379 assertions. Independent reviews closed the
Unicode, comment-region, delimiter-reason and receipt-compatibility findings. Parser-backed token comparison and
physical line counts confirmed that subsequent authoring layout changes preserved all 13 adjusted files.
Stable changed-file lint passed 16 language targets with no exclusion changes; its nine unsupported JSON rows
remain explicit. No-shape and unsupported coverage are not whole-file compliance claims.

`bun run pack:cli` produced a local CLI archive with SHA-256
`e2ca1a21d321be6dfab70698fe322014a8dd6540583276be50dfd218e28ba5e3`.
An isolated native Windows npm installation passed doctor and detected the reported inference rows. An unapproved
preview refused with `ALIGN_NOT_ELIGIBLE` and preserved source bytes. An approved Python fixture wrote once,
rechecked with valid syntax and zero approved fixable groups, then wrote nothing on a second Align.

The source fix remains under verification because the integration failure is unresolved. No public package was
published, preset approval changed or active plugin installation updated. Native-host/UI delivery and hosted CI
were not exercised for this source candidate.


## Authoring safeguard candidate (2026-12-19)

The user authorized completing the safeguards and committing/pushing the feature branch. The new explicit Python
`check --source --authoring` gate recomputes detected findings rather than trusting a stale summary. Pending
structural/advisory/unsupported or requested-axis gaps exit 1; no detected groups remain unverified. Ordinary Check
keeps its exit semantics. The gate never invokes a formatter, executes source, authorizes a rule or writes source.
`checked` applies to detected source boundaries only. Multiline outer assignments can remain unsupported after
internal rows are expanded/aligned, and must be explicitly reported.

The analyzer adds compact suites/dictionaries, long positional calls/chains/tuples/arithmetic/conditions and bounded
paragraph hints. Existing valued-return guards and already vertical/literal examples are counterexamples. Auto
Write/Refactor Stop gives a deduplicated read-only reminder for touched structural/unsupported ranges; Quiet and
Align remain nonblocking and silent at this gate. Independent review found missing try/else/finally suites and a
help-text contradiction. Both were accepted and fixed. Fix review passed 28 cases/64 assertions, also directly
checking TryStar and exact header-only ranges, with no remaining mandatory finding.

The Stop receipt observer now selects files created by the current call instead of assuming filename sort order
is event order. A deterministic wall-clock rollback regression demonstrates the observer defect; it does not
establish the cause of the earlier full-run failure. That failure remains preserved above.

Linux focused verification passed 180 tests in ten files, zero failures and 988 assertions. Windows focused tests
passed 32 tests; two other POSIX executable-mock cases failed to launch python3 there and passed in native Linux.
The type check passed. Full-candidate verification and installed-package evidence are recorded below after freeze.

During source authoring the old pinned checker and the current checker both refused the new test's adjacent awaited
call rows with `the edit would change more than whitespace between tokens`. Three attempts exposed that outer
padding alone could not repair the call-layer candidate. Further same-shape retries stopped. The test calls were
authored with identical multiline argument layouts, retaining await/evaluation order and tokens. The result record
uses explicit key/value rows throughout, rather than mixing shorthand and two-cell comma axes. This is a bounded
source-layout decision, not a fix claim for the existing awaited-call detector. Exclusions and checker pin stay intact.


The final source review additionally found an omitted one-line class body. The finding was accepted; class and
match-case compact suites now have positive and vertical counterexample coverage. Fix-only review checked exact
header ranges for class/case, if/for/while else, try/except*/else/finally, async for/with and the valued-return
exception, with no further mandatory finding within the bounded same-physical-header/body contract. The earlier
v3 full run was explicitly stopped after this shipped-source change; it is not a completed or passing check.
The v4 candidate includes the closure and is frozen separately. Token/order comparison passed for seven authored
TypeScript files, allowing the deliberate shorthand-to-explicit property and wrapped test arguments.


The active installed 0.2.13-rc.1 Source Check additionally found four column-only gaps not reported by the older
pinned checker: the structure-kind literal-array commas and three import tables. The v4 full run was stopped
before these whitespace changes, without a pass claim. Explicit table authoring preserved every token and physical
line in the four files. Active Source Check now exits 0 for all 25 changed language targets (advisory suggestions
remain explicit). The final v5 snapshot freezes these bytes before the one complete current full check. No checker
pin or exclusion changed. Earlier stopped candidates do not count as passing verification.


The complete v5 run finished 113 files in 535.72 seconds with 1,532 passes, one failure and 8,643 assertions.
The failure was the existing plain-text source-check contract: the new authoring line preceded the primary
`status=tool-error` summary. This is a confirmed introduced output-order regression, not the earlier Stop failure.
The v6 fix prints the existing primary status first and keeps authoring details afterward. The new strict-mode CLI
regression also checks its first status row and the retained authoring-review message. V6 is frozen and verified
separately; the failed v5 result is retained here rather than relabeled passed.


## Final source verification (v6)

The frozen v6 test phase passed **1533 tests, zero failures, 8,646 assertions,
113 files, 530.40s**. The aggregate `bun run check` then exited 127 because the private
Linux toolchain lacked its `bunx` launcher; type and shell checks had not run yet. Adding the standard `bunx -> bun`
link in that private toolchain restored the official Bun 1.4.0 executable entry. The remaining `bunx tsc --noEmit`
and `bash -n development/install.sh` commands then passed on the same frozen source, with snapshots matching
before and after. No product source or checker exclusion changed for this environment repair. The initial aggregate
exit 127 is retained; this is component-complete validation, not a claim that that aggregate invocation exited zero.
The already-passed tests were not repeated for a tool-launcher-only repair.

The prerequisites (issue-library, catalog, identity, layout and issue-loop tests) passed in the aggregate run.
The environment was native Ubuntu 24.04 with CI-pinned Bun 1.4.0, Node 24.12.0 and TypeScript 7.0.2.
Selected Windows and isolated Linux source hashes matched before checks, and both snapshots matched afterward.
The native staging inventory was checked explicitly; a verified generated normalization fixture left by the stopped
v4 run was removed before freezing v6. It is not an exclusion or product-source change.

The exact earlier text-output failure passed independently (one case, six assertions), and authoring focused tests
passed four cases/40 assertions. Independent fix review confirmed the primary status stays first, actual newline
splitting is tested, and the authoring message remains present. Existing review verdicts for Unicode, comment
regions, receipt compatibility, class/case and scoped suite headers remain in force, with no remaining blocker.
The older failed and stopped runs above remain historical evidence, not passing runs.

Pinned changed-file lint and the active installed Source Check pass with unchanged checker pin and exclusions;
advisory suggestions, no-group files and unsupported JSON ranges remain explicit. Stable lint is repeated after
mutation tests and the evidence-only update. Its pass does not establish complete style coverage or new approval.
Official `claude plugin validate --strict ./plugin` passed on the unchanged generated plugin payload.

The local CLI archive has SHA-256 `ae0bf471626f0ea01f95d841dfd3bfea9746ef1affc4713fcb14f92c3f165d3d`. An isolated offline Windows npm installation passed doctor,
ordinary-versus-strict Check, class/case header findings, the original mixed outer-assignment example, primary
plain-text status order, unapproved Align preview without source changes, approved Align/recheck and a byte-identical
second Align. Inspection never executed the supplied Python. This working-tree package is verification evidence,
not a published release.

Only this review and the factual issue record are updated after the v6 source gate. A delivery snapshot and
changed-path inventory bind those documentation changes to the same shipped source. The source issue is resolved
within its bounded detector/CLI scope. Native host/UI delivery, macOS cells and hosted CI were not run for this
source delivery; the active plugin installation and public release are unchanged. User authorization covers the
feature-branch commit and push, while installation/publication remain separate actions.
