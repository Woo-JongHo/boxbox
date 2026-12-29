# Product, development and distribution layout

The product source of truth is `product/`. Development consumes it; product code does not import development code.
`bun run check:layout` enforces this direction for static imports, re-exports, dynamic imports and require calls.

## Public repository and installed packages

The public checkout contains everything a contributor needs to understand, build, test and package BoxBox.
An installed package contains only the files selected by its builder and package contract. Being excluded from
the installer does not make a source file, test or development tool unnecessary in the repository.

| Area | Owner | Included in the public installer |
|---|---|---|
| `product/engine/workflow/connection/` | SessionStart readiness and startup feedback | Bundled from the public CLI entry |
| `product/engine/workflow/` | Requests, approvals, session baseline, event policy, target selection and file commands | Public CLI dependencies |
| `product/engine/pipeline/` | Numbered processing steps shared by file commands | Public CLI and development tools |
| `product/engine/contracts/` | Shared file results, edits, mapping rows and adapter interfaces | Independent of runtime implementations |
| `product/engine/languages/` | Five language adapters | Public CLI dependencies except development tools |
| `product/engine/inspection/` | Context, grouping, measurement and planning | Public CLI dependencies |
| `product/engine/results/` | Inspection summaries, feedback, recovery and receipts | Public CLI dependencies |
| `product/engine/changes/` | Preview, guarded apply, preservation and file replacement | Public CLI dependencies |
| `product/engine/operations/` | Configuration, diagnostic and administrative commands | Public CLI dependencies |
| `product/engine/rules/` | Rule selection, approval proof and authoring guide | Public CLI dependencies |
| `product/engine/` numbered scripts | Development tool entry points | Development use |
| `product/rules/` | Shared rules, surface data and public preset | Four reference documents and validated public preset records |
| `product/plugin/` | Hand-authored host templates | Projected into each supported host payload |
| `product/installer/` | Installer and permanent local launcher | Explicit installer file list |
| `product/packages/` | CLI commands, host hook transport and package metadata | Selected package metadata and bundled code |
| `development/` | Tools, corpus, experiments, host definitions and evidence | Excluded |
| `test/` | Tests and synthetic fixtures | Excluded |
| `product/installer/README.md` | Canonical installation guide | Shipped in the installer package |
| `docs/user/` | User workflows and support guidance | Only explicitly selected package README files are shipped |
| `docs/development/` | Plans, implementation, research and reviews | Excluded |
| `plugin/` | Generated marketplace payload | Input to the host-specific installer projection |
| `dist/` | Generated packages | Only the selected installer tarball is a publication candidate |

Root `package.json`, `bun.lock`, `product.json` and `tsconfig.json` define the build inputs and configuration.
The root READMEs, `CONTRIBUTING.md`, `LICENSE`, `CHANGELOG.md` and repository agent instructions are public entry points.
`.github/` owns CI and collaboration templates; `.agents/plugins/` and `.claude-plugin/` own marketplace discovery.
Keep these alongside the product and development sources so a fresh checkout can use the documented commands.

## Documentation and local material

Physical placement is summarized here: `product/installer/README.md` owns installation; `docs/user/` owns user workflows
and support guidance; `docs/development/` owns contributor architecture, procedures and build/release contracts. Public
documentation lifecycle, canonical ownership, evidence retention and archive requirements are defined in the
[maintainer documentation guide](README.md#documentation-and-evidence-lifecycle).

`plan.md` and `status.md` contain historical release records. In particular, `development/harness/report.ts` and
`test/harness.test.ts` consume the REL table in `plan.md`; it cannot be moved as a personal note without first
separating that public input. Review evidence also has live citations. Classify and migrate these records individually
under the lifecycle policy rather than moving `docs/development/` wholesale.

The product, CI and builders must work without a maintainer's personal management directory. Public documentation
links to public contracts and evidence, never to a required private path or locally installed management skill.
Generated `TEST_COMPLETED/` reports and disposable evaluation workspaces are local outputs, not published source.

## Generation contract

Edit plugin templates in `product/plugin/` and shared references in `product/rules/references/`.
Run `bun run sync:plugin` to recreate every file in `plugin/`, including a missing output folder.
The generator checks all generated files, executable launchers and unexpected additions. It refuses unknown files and
symbolic output paths rather than deleting content or writing through links. `--check` reports drift without writing.
`package.json` owns the version; `product.json` owns the product identity and npm installer name.
Product manifest templates use `@BOXBOX_VERSION@`; generation stamps output manifests and leaves all product sources unchanged.

Both marketplace manifests intentionally keep `./plugin`. That directory is tracked as a generated projection because
marketplace installations need files in the repository. The npm builder synchronizes it before building its payload.
`dist/` stays gitignored and is recreated by the build scripts.

```text
product/plugin + product/rules/references -> sync:plugin -> plugin/
public CLI entry + product/engine modules + product/rules/presets
                                         -> pack:cli    -> dist/boxbox-<version>.tgz
product/installer + plugin/ + engine     -> pack:installer -> dist/installer/boxbox-plugin-<version>.tgz
```

Installed engines keep preset records in `rules/presets/recommended/`. `product/engine/rules/data-paths.ts` resolves this location consistently
from source and from bundled Node code. The public CLI still excludes raw write runners, research tools and fixtures.
The internal Node artifact remains a separate development artifact.

## Development installation

Development link installs use product sources from the checkout. Copy installs resolve the same product-root
`@/` imports from an isolated copy with pinned dependencies. Development tools run with Bun and public installs
use the Node CLI. Keep both paths working when moving a module or changing an asset lookup.

Every adapter under `product/engine/languages/` exposes `03_detect.ts` and `06_plan.ts` at its root. JSON and YAML keep separate parsers in `02_parse.ts` and share the scalar layout planner in `inspection/planning/structured.ts`.
Language-specific steps use the same step number as the shared pipeline. Other implementation files sit one folder below it, in categories such as `control-flow/`, `declarations/`, or `expressions/`.
TypeScript and Python put development commands in `tools/` and shared adapter modules in `core/`, retaining
their numeric IDs. Forwarders in `engine/typescript/` and `engine/python/` keep established development commands available.
Source uses `@/engine/inspection/…`, `@/engine/workflow/…` and the other product-relative imports.
The package builder resolves these aliases when it produces the Node bundle.

SessionStart enters Connection, which opens the session baseline and returns startup feedback. Subsequent host
events enter the session workflow. CLI file commands and session events share inspection and change modules.
Results owns feedback and receipts. The CLI package translates these outcomes into terminal text or host JSON.

## Verification

`bun run check` runs identity drift, the product dependency check, tests, TypeScript checks and development shell syntax.
The layout regression tests rebuild the marketplace plugin from an empty output, detect output edits, propagate source
edits and refuse unexpected files. Existing installed-artifact tests pin the exact outer and nested package file lists,
exercise isolated installation and repair, remove cache/origin paths, and run the permanent engine and read-only hooks.

Historical review commands and recorded evidence retain their original paths. Current instructions use this layout.
This directory separation controls package contents. Tracked development material remains part of the public source
repository even when no installer includes it; review its purpose and contents before committing it.

Host contracts checked on 2026-10-20: the existing `.codex-plugin/plugin.json` remains a supported compatibility format
under the [current OpenAI packaging contract](https://developers.openai.com/plugins/build/plugins), and
[Codex hook compatibility variables](https://learn.chatgpt.com/docs/hooks) remain documented. This migration retains
that host format and the existing Claude default component discovery. Isolated acceptance was measured with Codex
0.163.0 and Claude Code 2.1.286; native Windows and interactive session behavior are separate checks.
