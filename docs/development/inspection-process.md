# Inspection process

## Purpose and scope

The [0.3.1 release](https://github.com/Woo-JongHo/boxbox/tree/v0.3.1) uses one
[pipeline](architecture.md#reading-the-engine) for TypeScript, Python, JSON, YAML and CSS.
Each adapter owns parsing, detection and preservation. Shared stages handle scope, approval, staging
and reporting. The development checkout adds a Java adapter, listed separately below.

Use `check --source` to inspect the original file. To see the effect of an approved alignment, use
`align --dry-run`. To include the project's configured formatter, use `format --dry-run`.
The command examples below use `boxbox` for the [engine launcher](../user/modes.md).
The [October 2026 audit](reviews/2026-10-21-maintainer-docs.md) covers the earlier source baseline.

## Interface

| Existing entry | Supported scope | What it proves | What it does not prove |
| --- | --- | --- | --- |
| `boxbox check --source --file <file> --json` | All five released languages | Original-source syntax/findings and approval facts without a formatter or working copy | Formatter canonical verification, whole-file coverage or write authorization |
| `boxbox check --file <file> --json` | All five released languages | Source syntax/findings and approval facts; configured formatter canonical verification | Whole-file style coverage or authorization to write |
| `boxbox guide --file <file> --json` | All five released languages | Guidance from applicable approved records after syntax acceptance | That the input passed the write pipeline |
| `boxbox guide --file <file> --authoring --json` | All five released languages, including missing/empty targets | Scoped approval proof, contract and examples | Write authorization or verification of target contents |
| `boxbox align --file <file> [--dry-run] --json` | Approved exact keys | Approved horizontal whitespace changes, parser and fixed point; preview includes actual line edits | Approval for currently unapproved JSON/YAML/CSS rules, structural improvement, behavioral equivalence or performance |
| `boxbox format --file <file> --dry-run --json` | All candidates require exact approval | Full working-copy pipeline and fixed point for that invocation | A target write; it preserves original bytes |
| `boxbox format --file <file> --json` | All candidates require exact approval | Verified pipeline and whether a replacement occurred | Future file/config stability or approval beyond the effective registry |
| `boxbox check` / `format` with repeated `--file` or `--directory` | Bounded multiple-file selection across supported languages | Per-file results and aggregate exit status; format is atomic per file | A project-wide transaction or per-group approval |
| TypeScript `product/engine/tools/typescript/07_align-tables.ts` and Python `product/engine/tools/python/02_align-tables.ts` | TypeScript and Python development wrappers | Raw check or engine write safety | Public approval policy; raw writers are excluded from the public CLI artifact |

The dated DOC1 audit reproduced an invalid no-table Python file that passed the old Check path; invalid TypeScript
was not probed. READINESS1 closed that gap by running read-only syntax validation before inspection and returning a
top-level `syntax.status` of `valid`, `invalid` or `error`. `FileResult.parse.status` still remains `not-run` in Check
because it records the separate write-gate comparison. `format --dry-run` is not a general-purpose syntax linter: it
also requires at least one `PASS`/`FIXABLE` group and verified approval for every candidate group.

## Process

### Current read path

Public `check` parses arguments, selects the registered language, validates syntax, resolves configuration,
runs the applicable adapter, then attaches `approvalFacts` from the effective layered registry. With no configured
formatter, it stops there. Explicit `check --source` always stops at those source observations, with no formatter,
formatting working copy or write attempt; it supports the same file/directory selection and expected-axis output.
Default Check with a configured formatter also runs the guarded pipeline in dry-run mode and compares
the final canonical bytes with the original. The source report remains under `results`, `syntax` and `formatReadiness`;
`canonical` separately reports the formatter-then-BoxBox verification or refusal. Intermediate formatter/alignment
changes are not the canonical difference. Exit codes are 0 for unchanged canonical bytes, 1 for differences and 2 for
errors/refusals. Invalid syntax and validator execution errors stop inspection explicitly.
`guide` uses the detected groups and approval records to render guidance. See [guide.ts](../../product/engine/workflow/guide.ts).

`guide --authoring` instead enumerates current language/scope keys and evaluates them through the same approval
gate, including higher-layer rejections and conflicts. It resolves the verified decision section and examples,
then rechecks configuration/approval provenance. TypeScript vocabulary marks kinds with any approved variant and lists
their exact `approvedKeys`; neither that aggregate flag nor the kind's complete column catalog approves an additional
context or axis combination. Python column sets are source-free representative variants with
exact legacy axes, not family-wide approvals; display-only `semanticKind` and `sourceContext` do not change `table`/`pair`
lookup identities. It does not read or create the target. Its response explicitly
reports `verification: "not-run"` and `writeAuthorized: false`. See
[authoring-guide.ts](../../product/engine/rules/registry/authoring-guide.ts).

The file inspector validates the captured text, calls the adapter's `detect` and checks that the source still matches. TypeScript and Python keep
their import, early-return, and variable declaration or assignment detectors in
syntax categories such as `imports/` and `control-flow/`. TypeScript reuses the AST from syntax validation
and uses the same [check order](../../product/engine/languages/typescript/03_detect/check-order.ts) for inspection,
alignment and measurement. Python shares one AST and token analysis among
its detectors. The table utilities share display-width calculation, including tab stops.
Each code adapter selects its own rows, groups, and syntax
boundaries. JSON and YAML share a scalar mapping planner after separate parsing, and CSS uses a declaration adapter. CLI and hook callers
consume the shared result. See [03_detect.ts](../../product/engine/pipeline/03_detect.ts).

TypeScript uses AST container/kind information and TypeScript scanner preservation. Source Check also reports
`import-declarations` for named imports in a section with matching terminator style. Blank lines and default or
namespace imports can share the section, while comments and intervening code separate it. Check reports `FIXABLE`
for same-line spacing differences and `SUGGEST` when a compact list needs a vertical layout or inline type specifiers
need a separate declaration. Sections requiring changes to existing multiline rows are deferred. Import findings
enter the public read path as diagnostics. See
[Import declarations](../../product/engine/languages/typescript/03_detect/imports/declarations.ts).

Python prepares one document-local CPython `ast`/`tokenize` analysis before its profile feeds the shared line planner. Container ownership
constrains rows, and formatted strings remain opaque original-source slices. AST UTF-8 byte columns and tokenizer
character columns map separately to original UTF-16 offsets while retaining physical line separators, including
CRLF. A separate Python AST-structure check guards changed raw/public write candidates; it does not execute source.
Quoted dictionary entries keep balanced single-line values opaque, including nested calls and containers. Dictionary
profiles opt in to a missing final comma while other profiles retain strict terminal matching. Nested entries on the
same physical line cannot displace the line-leading entry's AST owner. Bounded import/guard tables cover whole-line
`from ... import ...` and sibling inline `if condition: return value` rows; plain or multiline/parenthesized imports
and guards with `else`, bare returns or additional statements remain unsupported. This structural AST analysis adds
no compile-time or enclosing-function semantic validation, and detection does not grant write approval.
JSON and YAML use independent adapters and a shared scalar mapping planner. These adapters feed the same result lifecycle but retain separate
parsing, candidate extraction and preservation logic. They emit
[ResultEnvelope](../../product/engine/contracts/file-result.ts).

### Current public write path

For Format, [runFormatPipeline](../../product/engine/pipeline/run.ts) performs the following sequence.

1. Resolve the real root and target; validate formatter settings; snapshot configuration/approval provenance.
2. Enter [updateFileAtomically](../../product/engine/pipeline/07_apply.ts), which creates a working copy and checks target identity.
3. Require lossless UTF-8 before formatting and after any formatter. TypeScript and Python writes refuse a BOM.
   Python also refuses lone carriage returns. Reject formatter timeout, failure, linked outputs and executable drift.
4. Assert syntactic acceptance of the formatter/standalone output.
5. Inspect candidate groups and verify approval proof for every `PASS`/`FIXABLE` group; refuse if any group is
   `REFUSE`, none is a candidate, or any candidate lacks verified approval. `SUGGEST` groups are not approval-evaluated
   and do not themselves block formatting.
6. Confirm the working bytes still match the inspection. For Python, reuse the analysis from this cycle
   to plan edits and independently compare diagnostics and AST structure before staging changed text.
   Document adapters verify their planned output. TypeScript keeps its own bounded passes and parser checks.
7. Repeat the entire formatter/parse/approval/alignment cycle; require byte equality with the first output.
8. Recheck provenance. For dry-run, restore initial bytes in the copy. Otherwise recheck the candidate and original.
   Publish a separate same-directory copy of the verified bytes to keep open formatter descriptors off the target.
   Write locks use an exclusive hard link on the same volume to publish a complete owner marker and recover only a recognized marker with a confirmed absent PID.
   Filesystems without hard links fail closed. Unknown lock entries are left untouched. A crash can leave private staging files.
9. Return formatter changes, BoxBox changes, the final original-versus-canonical difference, approvals, fixed-point status and whether a write occurred.

Repeated `--file` selections and `--directory` traversal use the same per-file pipeline. Selection is resolved before
execution, and results retain completed writes and later errors. Each successful replacement stands if a later file fails. The atomic replacement helper does not make all databases transactional. See [storage.md](storage.md).

`align` uses this pipeline with `alignmentOnly: true` and no formatter. It selects independently approved groups and reports the other ranges in `skippedGroups`. The pipeline rejects a supplied formatter
before execution. After the first cycle, [06_verify.ts](../../product/engine/pipeline/06_verify.ts) compares
the original and proposed bytes: UTF-8 round-trip, physical line separators, BOM, indentation, trailing whitespace,
non-whitespace content and language-specific token/protected-text preservation. A broader proposal is refused.
Dry-run records changed lines as `{line, before, after}` before restoring the working copy. The second cycle and
atomic replacement checks remain required. Write/Refactor occur in the host agent and use separate syntax/type,
behavior and relevant performance verification; see [the workflow contract](../user/modes.md).

### Recovery and incremental hooks

Source Check reports up to 20 recovery issues in `formatReadiness.recovery` and counts further issues in
`omitted`. A finding carries the file, line range, category, reason, responsible owner and next action.
Syntax diagnostics use the reported source line where the parser provides one. A line range after formatter
execution describes the formatted candidate. Refused writes return `error.recovery`, failed canonical checks
return `canonical.recovery`, and failed batch items carry their own `recovery`. Selective Align retains
`skippedGroups` and supplies recovery for the skipped ranges, including when other approved groups are written.
Approval findings carry the exact lookup key. Advice to continue an authorized Write or Refactor grants no
automatic-write approval.

PostToolUse can reuse TypeScript, JSON and YAML source results within a session. It checks the source path
and contents, mode, effective project roots with their config and approval proof, engine, rules, runtime,
parser and environment. The TypeScript parser records the filesystem values it actually observes.
The hook checks these dependencies and the context again before publishing a result. A valid hit preserves
the existing cache entry. An uncertain fingerprint, corrupt entry or unavailable parser triggers inspection.
Python and Java files receive a fresh inspection. Source execution includes host, core and verification
modules in the cache identity. Bundled installations fingerprint the built engine. Stop freshly inspects all supported session changes and never writes
source. Receipt sidecars ending in `.json.inspection` record fresh inspections, cache hits, misses and elapsed
inspection time. The receipt's checked-file count includes reused results.

### Language matrix

| Language | Detector | Parser tool used by the engine write gate | Public format |
| --- | --- | --- | --- |
| TypeScript | AST and kind registry | TypeScript syntactic diagnostics | Yes, approved scope |
| Python | Shared line engine + profile | `python3` / `ast.parse` | Yes, approved scope |
| JSON | Strict structured adapter | `JSON.parse` | Engine support; no default approved write rule |
| YAML | Guarded structured adapter, YAML 1.2 core | `yaml@2.9.1` strict parse | Engine support; no default approved write rule |
| CSS | PostCSS declaration adapter | PostCSS syntax diagnostics and horizontal gap preservation | Engine support; project approval required |

The development checkout also routes `.java` through `product/engine/languages/java/adapter.ts`.
It uses `java-parser` to group three or more adjacent [Java rows](../user/modes.md#java-declarations)
with the same owner and role. Only the detected gap before a name, `=`, `(` or `->` is eligible.
Writes require project approval for the exact context and axis. The five rows above
describe the published package.

Python diagnostic comparison is owned by [diagnostics.ts](../../product/engine/languages/python/02_parse/diagnostics.ts).
Python syntax and diagnostic comparison send source over stdin to isolated CPython rather than creating temporary
source files. This keeps Python source inspection (`check --source`) usable in a read-only host sandbox. Configured
canonical Check and the format pipeline still stage candidates in temporary files and need working-copy write permission.
The parser check is not a full project build with its dependencies. `compareParse`
is a diagnostics comparison, not the formatter-admission decision: matching diagnostics do not establish syntax
validity, behavioral equivalence, or Python AST equality. Public `format` has the separate syntactic-acceptance stage
above; changed Python write candidates also
have the independent AST-structure guard. TypeScript diagnostics are syntactic, not a full semantic type check.
Python formatted-string range extraction and the AST guard are fail-closed; they do not widen the set of approved
rules. Historical verification for candidate `da1e93b36a6ca63a` is retained in the
[2026-11-01 self-use review](reviews/2026-11-01-engine-self-use.md). The later document-local analysis and its bounded
verification are described in the [Python AST review](reviews/2026-11-02-engine-stages-python-ast.md). Those dated
results are separate from current public source status and do not establish whole-checkout approval.

## Data and invariants

The existing shared result has `schemaVersion: 1`, `tool`, `results`, file/language/mode, group states, summary and
parse status. Group states are `PASS`, `FIXABLE`, `SUGGEST`, `REFUSE`; `UNCERTAIN` appears in design intent but is not
an emitted state in this contract. Command-specific public envelopes add their own fields.

`FIXABLE` describes an alignment candidate, not human authorization. TypeScript declaration and named import rules
have specific two-row exceptions. Python line tables retain a three-row floor. Keep the minimum bound to the rule.
An empty result or zero detected groups is not a `PASS`: it may mean that no supported table was found, and it does
not establish row coverage. A `PASS` applies only to groups the current detector emitted; it is not a completeness
claim or a substitute for checking the minimum-width behavior of the relevant syntax boundaries. `syntax.status` establishes syntax acceptance only. Public language support is TypeScript, Python, JSON, YAML and CSS, while
the raw line-engine development wrappers are TypeScript and Python; documented unsupported syntax remains excluded
or refused rather than treated as an aligned table.

Python's AST/token pass additionally records an assignment-statement census. `assignmentCoverage.statements` equals
`grouped + single + unsupported`: grouped statements belong to detected groups, including pairs and refusals;
single statements have an eligible whole-line simple-name outer assignment but no comparison group; unsupported
statements have no selected group or supported outer projection. This is not a census of every syntax boundary.
Multiline assignments, unsupported targets and compressed statements retain source-line reasons in `unsupported`.

The `expression-value` projection admits AST-confirmed one-line simple-name assignments containing comparisons,
indexing, comprehensions and other opaque expressions. Its exact approval identity is separate from both `value`
and the older bounded `assignment-value`. Existing detailed tables retain priority. A new outer run carries its own
region through final grouping so comments, suite boundaries and paragraph breaks cannot be silently rejoined.
No new preset proof or two-row write exception is implied.

Python structural findings have `kind: structure`, `state: SUGGEST`, zero edits and a specific `reason`.
Same-suite semicolon siblings and bounded compact keyword calls are diagnosed without changing source or the
ordinary Check exit-code contract. The keyword-call heuristic requires two named keywords and either three total arguments
or a physical line longer than 120 characters. Splitting statements/calls is an agent Refactor responsibility;
the deterministic Align path continues to preserve physical lines, tokens, comments and order.

The same analysis also suggests compact suites (including try/except/else/finally), dictionary rows, long positional
calls, fluent chains, return tuples, homogeneous arithmetic and boolean expressions. Positional calls use a
120-character threshold with at least two arguments; chains of three calls, tuples of three elements, arithmetic
of three operands and boolean alternatives use 80 characters. Dictionary hints require at least three entries in
one owner and two direct fields sharing a physical row, including a multiline value ending where the next field
starts. Already multiline calls with at least two named keywords and three total arguments use the same direct
sibling collision check; already multiline lists require at least three elements. Nested owners contribute only
their own direct fields/elements. Packed findings cover the collision row, retaining comments, unpacking and final
comma presence without a rewrite.

Long-list hints use 80 characters of the single-line literal itself, or its direct one-line assignment/return plus
indentation. Three or more elements qualify; a pair qualifies only when both elements are calls or computation
expressions. Short coordinate/literal pairs, unrelated preceding statements, caller prefixes and trailing comments
do not trigger wrapping. This advisory complex-pair review creates no automatic two-row table/write exception.
One-line valued return guards remain exempt. Paragraph hints require at least six statements in a non-module/non-class
suite. Three or more AST roles retain their existing boundary review; two roles require at least two eligible adjacent
physical-row transitions. Immediately attached guards remain attached. Header/paragraph findings cover the header
row only. These heuristics diagnose syntax roles, not observation/calculation/mutation/recording phases or safe behavior.
The agent authoring checklist separately reviews names, repeated name/index/limit relations, redundant expressions,
read timing and budget/partial-result handling with appropriate behavior verification.

Python Check always exposes recomputed `authoringReadiness`; explicit `check --source --authoring` makes pending
findings, unsupported ranges, missing/unknown requested axes and no-group coverage exit 1. Syntax/parser errors
exit 2. `checked` applies only to detected source boundaries and never grants approval. Unsupported multiline
outer assignments remain explicit even when their interior table is healthy. Auto authoring Stop reminds once
per source/range fingerprint about touched structural/unsupported findings; it never writes or blocks the host.

There are three different meanings of grammar validation:

- **Source syntax:** language parser checks, with the limitations above.
- **BoxBox grammar:** role/pattern IDs and surface mappings. [grammar-ids.ts](../../product/engine/inspection/grouping/grammar-ids.ts)
  is checked against [grammar.md](../../product/rules/references/grammar.md) by `test/surface.test.ts`; current base
  mappings cover TypeScript and Python. Role ambiguity is not a full semantic analysis.
- **Stored data shape:** schema and approval validation, documented in [storage.md](storage.md).

## Common lifecycle and adapter boundaries

The implemented common lifecycle is **resolve → validate syntax → inspect through an adapter → evaluate effective
approval policy → verify a write candidate → commit or report**. `check --source` stops before candidate verification;
configured-formatter Check verifies the canonical candidate without committing it.
The format pipeline performs two complete working-copy cycles and commits once after fixed-point and provenance checks.

1. Exercise the five public languages through the shared result surface. Keep parser-specific rules in their
   adapters and track practical gaps in the [family review](pattern-management.md#reviewing-coverage).
2. Keep parser outcomes explicit: passed, syntax rejected, unavailable, execution failure, not run.
   Avoid interpreting the current generic availability error as proof that an executable is missing; its probe also
   has a five-second timeout. A versioned result change needs caller/hook compatibility tests.
3. Keep language-specific syntax and row policies behind existing adapters. Expand write approval one rule at a
   time only after approval, parser, preservation, fixed-point and installed-artifact coverage is present.

YAML candidates are limited to runs of at least three adjacent, same-parent and same-indent single-line scalar
mappings. Directives, document markers, complex keys, flow collections, sequence entries, anchors, aliases, tags,
block scalars and multiline or non-scalar values are unsupported rather than normalized.

## Verification and limits

Existing focused commands (run from the repository root):

```bash
bun test --isolate --timeout 60000 test/language-contract.test.ts test/python-format-reuse.test.ts test/transaction-safety.test.ts
bun test --timeout 60000 test/parse-check.test.ts test/parser-fault.test.ts test/line-write-safety.test.ts test/typescript-write-safety.test.ts test/format-pipeline.test.ts test/result-json.test.ts
bun test --timeout 60000 test/surface.test.ts test/recommended-preset.test.ts
```

Tool-dependent skips must be reported as such. The above commands test current behavior; they do not prove
exhaustive grammar coverage. Full CI installs the required toolchains and uses
`BOXBOX_REQUIRE_PARSERS=1` to prevent silent parser omissions.

### TypeScript declaration terminators

When a declaration group has only an optional type column, assignments and semicolons, a spread of at least
20 display columns from the equals sign to the initializer end keeps the equals column and attaches each
semicolon to its expression. Literal-only value tables, vertical rows, possible nested call subgroups, trailing comments and retained inner
columns keep their existing layout. The measurement command reports a separate target per row. The
`compact-semicolon` axis has its own approval identity. A rule for `equals>semicolon` cannot authorize it.
