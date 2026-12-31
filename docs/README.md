# BoxBox documentation

[English](../README.md) · [한국어](../README.ko.md) · [简体中文](../README.zh-CN.md)

## See where each import comes from

The [four imports from the BoxBox updater](../README.md) show how lining up `from` puts the module names in one column.

## See what changes before you edit

Pick a file with a few similar settings. In Codex or Claude Code, try asking this with your own filename.

> Use BoxBox to show me which values in `settings.ts` would be easier to compare side by side. Preview the spacing and leave the file unchanged.

New here? [Install BoxBox](../product/installer/README.md) and [try the three-timeout example](user/modes.md#first-check-and-alignment).
You can check the preview against a known result before trying it in your project.

BoxBox 0.3.1 checks TypeScript, Python, strict JSON, YAML 1.2 and CSS. Java is in development.

| I want to… | Read |
| --- | --- |
| Inspect without editing, preview a change or apply it | [Choose a workflow](user/modes.md#choose-a-workflow) |
| Control automatic writes | [Session modes](user/modes.md#session-modes-and-updates) |
| Control how much the agent explains | [Conversation preferences](user/modes.md#conversation-preferences) |
| Find out why a check stayed quiet | [Hook activity](user/modes.md#check-hook-activity) |
| Understand what a successful check proves | [Verification limits](user/modes.md#understand-verification) |

## Maintain BoxBox

- [Maintainer guide](development/README.md) for architecture, rules and contributor workflows.
- [Release notes](../CHANGELOG.md) for user-visible changes and [release evidence](development/status.md#published-031) for the verified installer.
- [Release contract](development/release-contract.md) for packaging and [CI/CD](development/cicd.md) for checks and publication.
