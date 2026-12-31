# Agent Portability Map

Use the [installer guide](../../product/installer/README.md) to install BoxBox 0.3.1.
This document maps host events to the evidence needed to verify an adapter.

## Current distributable plugin boundary

The npm installer targets **Codex and Claude Code only**; the [installer guide](../../product/installer/README.md)
owns current installation, runtime, trust and removal commands. The development discovery map below is historical
evidence, not an additional supported-host matrix. Studying Pi, OMP or another framework does not add a shipped adapter.
Claude's payload includes the read-only inspector; Codex's shipped payload has no agent. The development Codex TOML
definition is a separate local installation surface.

Both adapters use the same five lifecycle events. The default `auto` mode can align approved groups touched
by a direct edit and then recheck them. A detected formatter limits Auto to checks. Explicit `align` covers
approved groups throughout the edited file. In `check` and `refactor` the hooks only inspect. `off` disables
automatic inspection. See the [mode guide](../user/modes.md#session-modes-and-updates).

| Event | Purpose | What to verify |
| --- | --- | --- |
| SessionStart | Register the session and deliver startup guidance | The host receives the mode and session context without scanning the launch tree. |
| UserPromptSubmit | Provide task guidance or validate a pending approval reply | The host receives the selected [conversation level](../user/modes.md#conversation-preferences). Approval requires a matching request and digest. |
| PreToolUse | Identify affected projects and capture the available before-state | A direct edit records its target in the correct project. A read-only probe leaves sources untouched. |
| PostToolUse | Inspect changes from a matched tool and recheck approved alignment | Compare source bytes and receipts. Tool results are preserved. Repeated checks can be quiet. |
| Stop | Inspect recorded session scopes without writing source | Check final receipts separately from what the host displayed. |

Codex maps `exec_command` and completed `write_stdin` calls to `Bash`. Specialized or unmatched tools may
fall outside coverage. A receipt confirms local execution. To verify delivery, check what the host actually
received. See [Codex tool coverage](https://learn.chatgpt.com/docs/hooks#tool-coverage) and the
[Claude event contract](https://code.claude.com/docs/en/hooks#posttooluse).

Untrusted Codex hooks are a required negative control, not a healthy activated state. Tests may authorize only their
reviewed temporary hook definitions for one invocation; installation never grants trust. Read-only native probes let
the test driver change a fixture after SessionStart, then let the host execute a read-only shell call. This measures
event delivery and feedback without granting the review model source-writing tools. It does not prove that every edit
tool, operating system or hosted UI has been tested. Current source/canonical Check separation and explicit align-mode
writes still require their own frozen-candidate installed/native verification; the historical probes do not establish it.

## Install matrix

Historical discovery paths from 2026-09-26 follow. Marketplace-only installation lacks the bundled engine.

| Agent | Skill discovery location | Inspector agent | Install method | Verification status |
|---|---|---|---|---|
| ZCode | `~/.agents/skills/`, workspace `.agents/skills/`, plugin root | Plugin `agents/` (subagent) | `./development/install.sh zcode` or add as marketplace | Measured on a machine — discovery confirmed from `~/.agents/skills/` |
| Claude Code | `~/.claude/skills/`, plugin `skills/` | Plugin `agents/` (subagent) | `/plugin marketplace add <owner>/<repo>` → `/plugin install boxbox@boxbox-plugins`, or `./development/install.sh claude` | Based on path documentation |
| Codex | `~/.codex/skills/` (global), workspace | `~/.codex/agents/*.toml` | `./development/install.sh codex`; recent Codex also supports `codex plugin marketplace add` | Measured on a machine — existing skills in `~/.codex/skills/` use the same SKILL.md format |
| Pi / Oh My Pi | Project `.pi/skills/` (auto-discovered), OMP ecosystem packages (pi.dev) | None — the main agent runs the SKILL.md inspection procedure itself | `./development/install.sh pi` (per-project copy), or `pi install git:github.com/<owner>/<repo>` | Based on README documentation |
| Rules-file agents (Cursor, ...) | Copy into `AGENTS.md` / `.cursor/rules` | None | Excerpt the SKILL.md body into that rules file | Based on prior art (caveman, ponytail) |

Machine measurements are as of 2026-09-26. Entries based on path documentation are confirmed by invoking the skill in each agent after installation.

## `<SKILL>` placeholder convention

Command examples in SKILL.md and the inspector definitions use the form `<SKILL>/engine/...`. Replace `<SKILL>` with the folder where that SKILL.md is installed. Run scripts from the root of the repository being inspected (target file paths are relative to that root).

## Dependencies

- AST checkers (`00`–`08`, `grid-kinds.ts`, `grid-tokens.ts`, `load-source-file.ts`): the `bun` runtime + `typescript@7` from this repository's `node_modules` (uses the `typescript/unstable/*` subpaths).
- Hover checker (`06_inspect-hover.mjs`): `node` + the **target project's** `node_modules/.bin/tsc --lsp` — the inspected project must have TypeScript installed.
- `measure-layout.ts`: bun + `node:fs` only (no external dependencies).

## Prior art for multi-agent plugins

- **caveman** — "a skill/plugin for Claude Code, Codex, Gemini, Cursor, Windsurf, Cline, Copilot, and 30+ other agents". Claude Code uses `claude plugin marketplace add`, others use `npx skills add <repo> -a <agent>`, and rules-file agents copy the body.
- **ponytail** — Claude Code `/plugin marketplace add`, Codex `codex plugin marketplace add` + `codex plugin add`, Pi `pi install git:...`, with per-tool install sections for OpenCode, Gemini, Copilot CLI and others, plus a `docs/agent-portability.md`.

This repository follows the same structure: one agent-agnostic skill source + per-tool adapters (agent definitions, install script) + this portability map.

## Project overlays

Project-specific governance is not stored in this repository; the project owns it.

- **Governance rules** (for example, requiring an evidence receipt whenever the skill itself changes) belong in the project's own `AGENTS.md` or workspace overlay.
- **Architecture boundaries**: per-repository boundary documents such as a `LAYERS.md` are covered generically by the SKILL.md entry rule "read the target repository's architecture boundary document".
