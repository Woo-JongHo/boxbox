# Write and Refactor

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
   in one row. Follow [grid-first authoring](readability-contract.md#grid-first-authoring), including its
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
   [column-sharing regions](readability-contract.md#column-sharing-regions) before choosing widths or moving rows.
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
5. Where approved and requested, follow [Check and Align](inspection.md) for final whitespace. Then run the final `check --source --json`, passing each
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
