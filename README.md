# BoxBox

[English](README.md) | [한국어](README.ko.md) | [简体中文](README.zh-CN.md)

**Which module exports `readFileSync`?**

BoxBox lines up code in Codex and Claude Code. Try finding the module in these four imports from the [BoxBox updater](https://github.com/Woo-JongHo/boxbox/blob/v0.3.1/product/engine/operations/update.ts#L1-L5).

**Before · The longer the list of names, the farther you scan for `from`.**

```typescript
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { pathToFileURL } from "node:url";
```

**After · The module names line up in one column.**

```typescript
import      { spawnSync                } from "node:child_process" ;
import      { existsSync, readFileSync } from "node:fs"            ;
import      { homedir                  } from "node:os"            ;
import      { pathToFileURL            } from "node:url"           ;
```

The second row shows that `readFileSync` comes from `node:fs`. We ran BoxBox 0.3.1 on these four lines in isolation. Only spacing changed.

**Try it on your code.** Select a file in Codex or Claude Code and ask for a preview.

> Use BoxBox to preview how the imports in this file would line up. Leave the file unchanged.

[Install or update](#install-the-plugin) · [Try a first check](docs/user/modes.md#first-check-and-alignment) · [Choose progress messages](docs/user/modes.md#conversation-preferences) · [Release notes](CHANGELOG.md) · [All guides](docs/README.md)

## Install the plugin

With Node.js 22.22.3 or later, npm and the Codex or Claude Code CLI installed, run this in your terminal.

```sh
npx boxbox-plugin
```

The installer adds the plugin and a local engine to each host it finds. Append `--codex` or `--claude` to choose just one. In Windows PowerShell, use `npx.cmd`.

Restart the host. Review BoxBox commands in `/hooks` for Codex or the hook settings in Claude Code. Allow only commands you trust.

## Try it yourself · Can spacing alone reveal a difference?

One request gets ten times as long as the others. The `After` block shows actual BoxBox output.

```typescript
// Before
const loginTimeoutMs = 3000;
const imageUploadTimeoutMs = 30000;
const searchTimeoutMs = 3000;

// After
const loginTimeoutMs       = 3000  ;
const imageUploadTimeoutMs = 30000 ;
const searchTimeoutMs      = 3000  ;
```

Create `sample.ts` in an empty folder and save just the three declarations under `Before`. **Open that folder in Codex or Claude Code** and paste this into a new chat.

> Use BoxBox to check `sample.ts` and show me how the three timeouts would look lined up. Leave the file unchanged.

Look for the column of numbers in `After`. If you like the preview, follow up with this request.

> Apply that alignment and check the file again. Confirm that the numbers stayed the same.

For this example, expect zero groups left to align. To preview your own code first, swap the filename in the first request. [Walk through the first check](docs/user/modes.md#first-check-and-alignment)

## Put it to work

| When you want to… | Ask your agent |
| --- | --- |
| Review a change | “Find settings in this file that are hard to compare. Leave the file untouched.” |
| Add a feature | “Give payment requests a five-second timeout. Line it up with the other settings.” |
| Understand an edit | “Which lines did you align together, and why did you leave the others out?” |

You can keep asking for code changes as usual. Default Auto mode aligns only approved groups touched by the direct edit, then checks the file again. When it detects a project formatter, Auto only checks. To turn off automatic alignment, ask “Switch BoxBox to Check mode for this project.”

**BoxBox 0.3.1 checks** TypeScript, Python, JSON, YAML and CSS. The ten default alignment rules cover TypeScript and Python. JSON, YAML and CSS need project approval for alignment. Java is available only in the development checkout.

<details>
<summary>Updates and troubleshooting</summary>

The [official npm package](https://www.npmjs.com/package/boxbox-plugin) is `boxbox-plugin`. Update with `npx boxbox-plugin@latest`, restart the host and review changed hooks. Python checks require `python3`.

- No feedback after an edit? [Check hook activity](docs/user/modes.md#check-hook-activity)
- Installed only the marketplace plugin? [Add the engine](product/installer/README.md#if-you-added-the-marketplace-first)
- Alignment disappears on save? [Work with a formatter](docs/user/modes.md#formatter-projects-and-multiple-files)
- [Windows installation and host options](product/installer/README.md)

</details>

## Simplify. Align. Verify.

### 1. Simplify the structure

The skill guides an agent to inspect repeated rows and the code that uses them. The agent proposes ways to remove unnecessary wrappers, duplicated expressions or implementation details that widen a table. Structural changes remain an agent-and-human decision.

### 2. Align comparable rows

The deterministic engine groups supported consecutive constructs and aligns their syntax boundaries. Blank lines, indentation and incompatible row shapes form boundaries. Each group gets its own minimum column widths.

Supported patterns include declarations, assignments, imports, object rows and selected calls. Coverage depends on the language and pattern; the engine does not classify every possible construct.

### 3. Verify a change before writing

The alignment stage changes whitespace only. It checks preservation and compares parser diagnostics before replacing a file. Uncertain decomposition, unavailable parsers and unsafe file conditions can cause it to refuse a write.

The public `format` command requires complete human-approval evidence. It runs a project formatter first when one is configured, then verifies parsing, checks rule approvals and applies alignment. Without a configured formatter, it aligns approved patterns directly. The entire cycle runs twice to verify a fixed point, then replaces the target once. Changes made by the external formatter are separate from the alignment stage's whitespace-only guarantee.

## Write, Refactor, Align and Check

BoxBox separates agent workflows from engine changes.

- **Write:** the agent implements requested behavior using approved authoring guidance.
- **Refactor:** the agent improves existing structure and separately verifies behavior and relevant performance.
- **Align:** the engine adjusts approved horizontal layout whitespace without wrapping lines, changing indentation or running an external formatter.
- **Check:** inspect existing code without changing it. Missing groups do not establish whole-file style coverage.

`guide --file <file> --authoring --json` supplies approved guidance for an existing, empty or not-yet-created file;
examples are guidance, not write approval. `align --file <file> --dry-run --json` previews alignment and
`align --file <file> --json` applies it. Write and Refactor use the host agent, not a CLI generation command.
Preview leaves the target unchanged; the existing `format` pipeline remains a separate operation.
Check and Format also accept repeated `--file` or bounded recursive `--directory` selections. With a configured
formatter, Check verifies the final formatter-then-BoxBox bytes on working copies and keeps original-source findings
separate from `canonical` verification. Batch formats are atomic per file and report completed writes if another file
fails. Explicit Align applies approved independent groups and reports skipped ranges. Session hooks default to
`auto`. In 0.3.1, Auto aligns approved groups touched by the current direct edit and rechecks the file.
Quiet records silently. Use `boxbox mode check` for inspection only, `boxbox mode off` to disable it or `boxbox mode align` for file-wide approved alignment.
See [workflow selection and verification limits](docs/user/modes.md).

The checkout CLI checks TypeScript, Python, Java, strict JSON, YAML 1.2 and CSS, reporting syntax as valid, invalid or parser error.
JSON and YAML alignment is deliberately narrow:
three or more adjacent, same-level, single-line scalar mapping entries. It reports unsupported rows separately and
leaves them unchanged. YAML block scalars, anchors, aliases, tags, complex keys, flow collections, sequences,
directives and document markers are outside this alignment slice. The engine path exists for structured Align, but
the recommended preset still authorizes writes for only the TypeScript and Python rules below; JSON/YAML writes need
their own complete local or future preset approval proof.

In the development checkout, Java Check uses `java-parser` to group at least three consecutive rows of the
same kind in one scope. Examples include method parameters, record components, enum constants with arguments
and switch rules. Java Align changes only spacing before the [selected token](docs/user/modes.md#java-declarations).
Each context needs project approval. The default preset has no Java rule.

CSS Check detects at least three adjacent, single-line declarations in one block at the
same indentation. Comments, blank lines, mixed indentation, multiline declarations and nested nodes break candidate
groups. Custom properties are reported and unchanged; CSS-in-JS and
preprocessor files are outside `.css` discovery. CSS Align changes only whitespace before declaration colons and
requires a complete applicable project approval proof; there is no default CSS write approval.

## How much should BoxBox say?

Set `BOXBOX_COMMUNICATION` before starting Codex or Claude Code. The default `normal` asks the agent to explain its next step and summarize verified results in your language. Use `silent` for essential interruptions, `brief` for a short start and finish, `detailed` for a verified example, or `learning` for the reasoning behind it. These preferences leave write permissions unchanged.

## Is BoxBox heavy?

The 0.3.1 [npm archive](https://www.npmjs.com/package/boxbox-plugin/v/0.3.1) is 670,783 bytes.
npm reports 48 files and 939,972 bytes unpacked. Each host also installs a local runtime with TypeScript.
On one macOS arm64 machine the regular files under each versioned install totaled **30.31 MiB per host**.
This excludes symlinks, host caches and npm caches. Other platforms can differ.

## How many AI tokens does it use?

Engine checks and hooks make no model calls. Context sent to the host can still consume tokens.
Write and Refactor use the host model, and the optional Claude inspector runs a separate read-only agent.
The cost depends on the task, opened references and prompt caching. The [inspector pilot](docs/development/reviews/2026-10-22-inspector-model-pilot/RESULTS.md)
did not establish a general cost saving. See [usage reports](docs/user/modes.md#inspect-session-usage)
to check your own sessions.

SessionStart checks GitHub release tags at most once per 24 hours and sends no source content; set
`BOXBOX_UPDATE_CHECK=0` to disable that probe. Monitor reports stay local and contain no transcript text, commands or
source content.

## Where does it run?

The npm installer officially supports **Codex and Claude Code**. The development installer can expose the
agent-agnostic skill to ZCode and Pi / Oh My Pi, and another harness can call the Node CLI directly. Those paths do
not yet have the same lifecycle-hook, trust and native acceptance matrix as the two official hosts. A wrapper around
Codex or Claude works when it preserves that host's plugin environment and events; a direct Gajae Code, Pi or other
orchestrator integration still needs a thin adapter for discovery, plugin data, edit-event mapping and Stop behavior.
See the [portability contract](docs/development/agent-portability.md).

## Develop BoxBox

Product sources live in `product/`; development tools, research and evidence live in `development/`.
`plugin/` is generated from product templates, and `dist/` contains generated packages.
`docs/` contains public user and contributor documentation. Tests, build tools and these documents belong in the
source repository even when they are excluded from installed packages; personal task records are kept separately.
See [the development guide](development/README.md) and [the layout contract](docs/development/layout.md).

```sh
bun install
bun run check
./development/install.sh codex
bun product/packages/cli/entry.ts check --file path/to/file.ts --json
```

The development skill supports Claude Code, Codex, ZCode and pi. Its default link installation follows live product
sources; `--copy` creates a managed copy. Development authoring hooks require separate host registration.

## Language coverage

| Surface | Coverage |
| --- | --- |
| Implemented checkout CLI Check/Align engines | TypeScript, Python, Java (`.java`), strict JSON, YAML 1.2 (`.yaml`/`.yml`) and CSS (`.css`) |
| Default preset write authorization | Nine TypeScript rules and one Python assignment rule |
| Development alignment engines | The same six languages; other line-engine languages were removed on 2026-10-22 |
| TypeScript detection | TypeScript 7 AST tools and a table-kind registry |
| JSON/YAML detection | Adjacent same-level runs of 3+ single-line scalar mapping entries |
| Python detection | Document-local CPython AST/token analysis feeding the shared line engine and bounded row profiles |
| Java detection | `java-parser` checks supported declarations, annotation arguments, assignments, calls and switch rules on a single `name`, `equals`, `open-paren` or `arrow` axis per group |
| CSS detection | PostCSS 8.5.34; adjacent runs of 3+ single-line declarations with a `colon` axis |

Only TypeScript and Python have default write approvals. Java, JSON, YAML and CSS writes require complete applicable approval proof. Write checks require the relevant parser tools. See the [implementation map](docs/development/implementation.md) for language-specific boundaries.

## Project settings and rules

Project configuration lives in `.boxbox/`. Configuration is resolved through Base → Preset → User → Project layers; safety invariants remain mandatory.

The recommended preset contains 10 approved rules, 20 synthetic examples and 10 decisions. In `.ts` files, it covers selected top-level declarations (same-function calls, other calls, empty calls and simple values), simple declarations and selected calls inside blocks, and single-line named imports with semicolons (2+ compatible rows). It also covers function declarations with one parameter per line (3+ rows), with or without defaults. Python simple assignments require 3+ rows. Research candidates are kept separately and are not automatically approved. See the [readability contract](product/rules/references/readability-contract.md) for the current rules and the [plugin skill](product/plugin/skills/boxbox/SKILL.md) for the agent workflow.

## Development status

The [0.3.1 release checks](https://github.com/Woo-JongHo/boxbox/actions/runs/52705939132) exercised the same installer archive on Linux x64, Windows x64 and macOS arm64. These checks cover the bundled engine and launcher. Review hook trust and delivery in your own host after updating.

For verified behavior and remaining work, read [release readiness](docs/development/status.md), the [release contract](docs/development/release-contract.md) and the [plan](docs/development/plan.md). Historical naming and migration details are in the [naming record](docs/development/reviews/2026-10-16-boxbox-rename.md).

## Contributing

Start with the [maintainer documentation](docs/development/README.md) for architecture, inspection stages, storage contracts and repeatable change patterns.

```bash
bun install
bun run check
```

`check` runs identity and dependency checks, test suites, TypeScript type checking and development installer shell syntax checks. Follow [AGENTS.md](AGENTS.md) for contribution and authoring rules. BoxBox is released under the [MIT License](LICENSE); the installer and engine packages declare `MIT` and ship the license file. The twenty synthetic preset examples are separately marked CC0-1.0.

Product naming is managed from [`product.json`](product.json); see the [rename procedure and code-length boundaries](docs/development/product-identity.md).
