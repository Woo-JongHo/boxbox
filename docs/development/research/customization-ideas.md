# Customization ideas

**Status — Deferred ideation, 2026-12-30.** Stabilize the engine and the shared language processing steps first. These ideas are open for review. The current configuration schema and approval rules remain authoritative.

## User experience

Imagine a team that wants TypeScript declarations aligned on the equals sign, Python assignments aligned only in groups of four or more, and generated files excluded. A developer could preview the affected groups and ask which setting determined the result for a given line.

## Ideas to revisit

- Resolve defaults, a versioned preset, personal preferences and project settings in that order. Show the winning layer and file scope for each option.
- Let users select supported patterns, alignment anchors, minimum group size, maximum width and padding. Define how unsupported options and conflicting scopes are reported.
- Let teams share presets and review output differences before upgrading.
- Turn an observed pattern or a natural-language request into a proposal with a before/after example and a counterexample. Keep unsupported syntax visible for language implementation and testing.

## Safety questions for a future design

Enabling a pattern expresses a preference. Writes still require an applicable approval. Which changes to anchors, thresholds or scope require a fresh approval? How should a preview become invalid when a setting changes?

Preserve syntax and content checks, repeatability, and original-file protection across all presets. Reuse the same resolved settings for guidance, inspection and change planning. Keep the engine responsible for committing verified changes.

## Existing references

- [Original customization sketch](../design.md#8-customization)
- [Current configuration schema and layer resolution](../../../product/engine/operations/config.ts)
- [Scoped convention lookup](../../../product/engine/rules/conventions/conventions.ts)
- [Approval evaluation](../../../product/engine/rules/registry/registry.ts)
