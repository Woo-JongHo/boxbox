# BoxBox release contract

The public npm package is [boxbox-plugin](https://www.npmjs.com/package/boxbox-plugin).
It contains the host adapters and a private Node engine. The version in
[package.json](../../package.json) identifies the build. A development checkout can contain
unreleased features even when that version still matches npm. Use the tag, commit and installer digest
in the [release record](status.md#published-031) to reproduce the published build.

## Scope and support evidence

| Area | Published 0.3.1 | Limits |
| --- | --- | --- |
| Hosts | Codex and Claude Code | The [installer](../../product/installer/README.md) registers the plugin. Hook trust and delivery must be checked in each host. |
| Runtime | Node.js 22.22.3 or newer and npm | Python checks and writes also require a working `python3`. Bun is used for development. |
| Inspection | TypeScript, Python, strict JSON, YAML 1.2 and CSS | Java is development-only. Recognition of a pattern grants no write permission. |
| Preset | Nine TypeScript rules and one Python rule | JSON, YAML and CSS need separate applicable approval. See the [language boundaries](../user/modes.md#structured-json-and-yaml). |
| Conversation | `BOXBOX_COMMUNICATION` defaults to `normal` | The host agent chooses the wording. [Progress preferences](../user/modes.md#conversation-preferences) do not grant permissions. |
| Verification | One installer tested on Linux x64, Windows x64 and macOS arm64 | These tests exercise the engine and launcher. They do not measure authenticated model replies or every host version. |

Older [host lifecycle measurements](proposals/2026-10-22-artifact-lifecycle.md) apply to their recorded builds.

## Public command boundary

- `check --source` reads the original source. With a configured formatter, plain `check` compares the
  canonical result on a working copy and needs staging permission. Neither replaces the target.
  A `parse` value of `not-run` supplies no write verification.
- `guide` reports applicable conventions. Advice and detected groups do not create approvals.
- `align` applies approved horizontal whitespace to independent groups. It preserves physical lines,
  indentation and skipped ranges. It never invokes a formatter.
- `format` runs an optional formatter before alignment and checks approval for the whole file.
  Both write commands support `--dry-run`. A preview leaves the target unchanged.
- `mode --json` reports the current mode and conversation level. `doctor` reports runtime and
  configuration checks. See [hook diagnostics](../user/modes.md#check-hook-activity) for delivery checks.

The [inspection process](inspection-process.md) covers approval, preservation and rechecking.
Changes to the result or configuration schemas require a version change and migration policy.

## Prepare the next registry delivery

Follow [the tag workflow](cicd.md#draft-release-from-a-tag) and the [release notes template](release-notes-template.md).
Pin the checker to the reviewed release source in a subsequent commit before tagging. Local preparation
checks the versioned changelog and package contents. Run these commands at the repository root.

```bash
version=$(node -p "require('./package.json').version")
bun development/tools/release-notes.ts "$version"
bun run pack:installer
npm publish "./dist/installer/boxbox-plugin-$version.tgz" --dry-run
```

The release-candidate workflow packages and tests one archive across macOS, Linux and Windows. A tag on main runs
the GitHub draft workflow. Use the verified tag archive for registry publication. A rebuild from another ref can change the embedded provenance and the archive digest. Registry publication and publishing the GitHub draft are separate maintainer actions.
Each platform smoke report binds the source commit, installer archive SHA-256 and installed launcher SHA-256. It also
replays SessionStart, read-only PreToolUse/PostToolUse and Stop through the installed launcher from an isolated
non-Git parent workspace. The replay must leave that workspace unchanged and report neither a missing baseline nor
a hook error.

The replay exercises the native process and installed launcher on Windows, but it does not establish that Codex
delivered or trusted the hooks. Destination acceptance therefore requires installing the same recorded archive,
fully restarting Codex, opening a new conversation from the intended parent workspace and observing the first
SessionStart plus one read-only tool cycle without a BoxBox hook error. Retain that host evidence separately and
compare both the source commit and archive SHA-256 with the smoke report. A matching public version alone is
insufficient because development candidates can retain the same version.

## Write surface inventory

The [shared pipeline](../../product/engine/pipeline/run.ts) coordinates Align and Format. The
[change layer](../../product/engine/changes/) stages and verifies replacements. Raw language tools live
under `product/engine/tools/` for development. They are separate from the plugin's public commands.

| Surface | Release boundary |
| --- | --- |
| TypeScript and Python alignment | The engine checks scope, applicable approval, parser results and preservation before replacement. |
| JSON, YAML and CSS alignment | Only supported shapes with complete approval can be written. No default write rule covers these languages. |
| Import normalization, member expansion, condition wrapping and scaffolding | These development commands are excluded from the public automatic fixes. |
| Shape observation, corpus tools and model evaluation | Evidence for maintainers. Results never grant write permission. |

The CLI builder rejects references to excluded writers. The [artifact tests](../../test/public-artifact.test.ts)
verify package contents and installed behavior. Passing them does not approve additional rules.

## Human decisions and freeze points

The repository, installer and engine use the MIT license. The installer and engine include the license file.
Observations and model suggestions cannot authorize new rules. Only a recorded human decision can do that.
Each source review and test report applies to the revision and archive it identifies.

## Product naming decision — 2026-10-16

The display name is BoxBox. The private engine, CLI, plugin and skill use `boxbox`.
The npm installer uses `boxbox-plugin`. The separate npm package named `boxbox` is unrelated.
The [identity guide](product-identity.md) describes how these names are generated.
