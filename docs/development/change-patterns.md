# Change patterns

## Purpose and scope

Use this sequence to make BoxBox easier to extend without copying lifecycle logic into every language. The recipes
map to today's modules. Parser/detector expansion, new rule approval and runtime storage remain separate changes.

## Interface

Every change description should identify: affected command, input case, expected result/refusal, side effects,
source owner, regression evidence and current support scope. A design proposal must identify its compatibility
impact before changing JSON versions, exit codes or hook decisions.

## Process

### Maintain source comments

Use one policy across a managed module. The first scope covers the TypeScript implementation of the Java
adapter and the checker itself. The list in [check-comments.ts](../../development/tools/check-comments.ts)
selects the default files for `bun run check:comments` and CI through `bun run check`. Directories include new
TypeScript files recursively. Supplying paths replaces the default selection for that invocation.

```sh
bun run check:comments
bun run check:comments --json product/engine/languages/java/03_detect
```

- Begin each file with a separate `/** @file ... */` describing its responsibility.
- Place a JSDoc summary immediately above every top-level function, type alias, interface, class, enum
  and variable statement, including private helpers. Keep each binding in its own statement for individual
  hover documentation. Document a default export expression directly unless it references a named declaration.
- Explain what omission means on optional interface properties. Describe the caller's constraints,
  the meaning of a result or the reason a candidate can be refused. Avoid repeating the identifier.
- Keep local comments for non-obvious constraints, such as a parser ambiguity or an ordering requirement.
  A nested helper needs no routine description. Keep comments in English and preserve existing directives.

The checker reads TypeScript syntax trees. A line comment, a detached block, a tag alone or a placeholder
cannot supply a summary. Findings name the file, line, symbol and rule. Exit codes are 0 for a clean scan,
1 for findings and 2 for a failed scan. It never edits files. Reviewers check accuracy, usefulness, and
whether local explanations still match the implementation. Verify editor-facing contracts with
`product/engine/tools/typescript/06_inspect-hover.mjs`.

To extend coverage, run the command with the proposed path, review the missing descriptions, then register
the path in the default list. Keep the scope explicit so a new requirement does not silently affect every
existing language. This development check has no authority to change user code or grant alignment approval.

### Diagnose and retain an issue

Search the [issue library](issue-library/README.md) by symptom, syntax boundary or affected module before proposing
a fix. Use its schema and template to record a new reproduction, cause, decision, work and verification evidence.
Append new events to an existing issue when the cause is the same; link related records when the cause differs.
Preserve failed approaches and distinguish an observed defect, a proposed fix and a verified resolution. Dated
reviews hold detailed evidence; the library is the searchable entry point, not a replacement for those artifacts.

### Register an approved language

1. Add the ID to `PUBLIC_LANGUAGES` and declare its extensions in `contracts/language-metadata.ts`.
   Project discovery and session language validation consume these records. Automatic hooks and
   developer tools keep explicit coverage subsets.
2. Register the adapter and stage writer in `pipeline/languages.ts`. The adapter supplies `parse`,
   `detect` and `verify`. Detection returns findings and a `plan()` bound to that input version.
   Keep unsupported and suggestion data even when there are no writable edits.
3. Add positive, aligned and invalid inputs to `test/language-contract.test.ts`. Cover denied
   and approved rules independently, including source preservation on failure. Run `bun run check:layout`
   and `bun test --isolate test/language-metadata.test.ts test/language-contract.test.ts`.
4. Update discovery text and packaging tests for the approved scope. Keep the generated plugin in sync.
   Verify source execution and both bundled Node entry points with fixtures outside the checkout.

### Add or change a language pattern

1. Capture a small synthetic positive fixture and a counterexample where alignment must not happen. Keep strings,
   comments, indentation, evaluation order and the existing row floor intact.
2. For Python, edit `product/engine/languages/python/04_plan/profile.ts` and the relevant `03_detect` module. Run `product/engine/tools/python/00_group-regions.ts` and `product/engine/tools/python/02_align-tables.ts` to inspect the shared table planner. For TypeScript, edit the AST detector/kind implementation and `typescript/03_detect/grid-kinds.ts` as needed.
3. Update `test/fixtures/<language>/` and the language alignment suite. Check preservation, exact golden output,
   idempotence, parser behavior, traps and minimum rows. TypeScript has its own AST suite.
4. If role classification changes, update the applicable base surface mapping and grammar consistency tests.
   New grammar IDs or approved taste require the existing human decision procedure; detection alone is not approval.
5. For a newly added language, include it in the common JSON contract test and toolchain setup, then update discovery
   text/manifests together. Public CLI admission additionally requires configuration, approval, format-pipeline,
   installed-artifact and supported-platform coverage.

### Change an inspection or write stage

1. State whether the change affects read-only inspection, provisional readiness, candidate verification or commit.
2. Edit the owning common module; keep syntax-specific operations in adapters. Do not duplicate approval, fixed-point
   or commit logic in each language wrapper.
3. Test success and a meaningful refusal: invalid syntax with zero tables, missing/faulting parser, unapproved table,
   formatter failure, provenance change or external edit as applicable.
4. Verify output states and exit behavior in the public CLI. For a shared result change, check hook consumers.
   Missing verification must remain visible rather than becoming a green status.

### Change data storage

1. Fill the store-contract table in [storage.md](storage.md) for the affected store.
2. Separate record validation, approval proof and release policy. Define required fields and version compatibility
   before editing persistence code.
3. Select a commit/locking strategy matching the actual writer model. Reproduce malformed data and failure recovery
   before claiming resilience; add multi-process tests if concurrency is a requirement.
4. Preserve a deterministic export or rebuild path. A derived cache must not become the only copy of human decisions.

## Data and invariants

Canonical source ownership:

| Change | Edit | Derived output / verification |
| --- | --- | --- |
| Product behavior | [Role map](architecture.md#process) | Engine/CLI safety tests |
| Rule vocabulary and approved data | `product/rules/` | Surface, proof and public-preset validation |
| Host plugin | `product/plugin/` | `bun run sync:plugin`; generated `plugin/`; strict host validation |
| Installer | `product/installer/` | Isolated installed-artifact journey |
| Corpus or development tools | `development/` | Development-only tests; artifact exclusion |
| Explanation of current behavior | Owning development document | Source links, commands and dated evidence |

Product module imports use the product-root `@/` alias. Keep runtime asset lookups valid in both source and
bundled code. Use `bun run check:layout` to verify module paths after a move.

See [layout.md](layout.md) for generation rules. Avoid editing generated files as their source. Keep machine evidence
as recorded; add an interpretation when a raw summary overstates what was measured.

## Change points — current completion and next work

| Priority | Bounded change | Acceptance evidence |
| --- | --- | --- |
| Closed in READINESS1 | Read-only syntax inspection, separate from alignment | Four-language valid/invalid/error results; invalid no-table cases stop before inspection |
| Closed in READINESS1 | Runtime convention/example/decision validation | Unknown runtime values are shape-checked; approval and publication policy remain separate |
| Next | Complete all-code-language shared result coverage; consolidate duplicated inspection dispatch where useful | Ten adapter result shapes and explicit capabilities; existing behavior preserved |
| 4 | Harden mutable data writers according to their stated writer model | Actual interruption/concurrency reproduction and recovery tests |
| Implemented development slice | Rebuildable SQLite pattern index | Nine families and 45 advisory cases; integrity, ownership and canonical-source checks |
| Later decision | Evaluate any runtime SQLite use | Measured need, migration and installed-platform evidence |

Closed rows record work implemented after the dated documentation audit; the remaining rows are not completion claims.
Use [plan.md](plan.md) for the single active execution task.

The pattern catalog and `.boxbox/cache/patterns.sqlite` are development-only advisory data. Canonical JSON rebuilds
the index, and neither the catalog nor the index grants approval. The default public preset still contains only the
existing TypeScript and Python rules.

## Verification and limits

Start with the affected suites named in [inspection-process.md](inspection-process.md) or [storage.md](storage.md).
For implementation changes, finish with `bun run check` and relevant artifact/host checks. Do not install new
language toolchains silently merely to hide skipped tests; record the environment and required CI verification.
For documentation-only changes, check source fidelity, relative links, English prose and an independent review.
