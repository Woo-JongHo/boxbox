# TypeScript structure preview

From the repository root, run the following command on one local file.

```sh
bun development/tools/preview-structure.ts test/result-json.test.ts
```

The development command returns JSON with the relative file name, effective preferences and suggestions. Each suggestion includes a rule ID, one-based line, half-open UTF-16 offsets and the original and proposed block text. Version 2 also reports the semantics version and a separate list of reviews with a rule, line and reason. Reviews contain no replacement text. The command has no write option. It does not register rules or change Check, Align, Format or host approvals.

## Candidate boundaries

The preview considers single-line TypeScript blocks with multiple statements in an if branch without an else or in an arrow function body. It skips candidate rows with comment markers, internal padding or competing proposals. It infers indentation from statement prefixes. A file without any indented content defaults to tabs. Unrecognized or ambiguous indentation can suppress suggestions.

Version 2 keeps two adjacent single-line patterns together when they share a statement list.

- An expression followed by an unlabeled continue in an if block immediately precedes a bare conditional continue.
- Two calls to the same callee each have one block arrow in the same argument position. Both callbacks start with the same call statement and end with an expression statement or return.

A nested if statement in either of those two-statement bodies prevents that exemption. The detector does not attempt to infer that similar-looking calls have the same runtime behavior.

## Preferences

The optional user file lives at `$XDG_CONFIG_HOME/boxbox/preferences.json` when the environment variable is absolute, otherwise at `~/.config/boxbox/preferences.json`. A project's `.boxbox/preferences.json` overrides only the rules it specifies. Both layers use this shape.

```json
{
  "schema": 1,
  "semantics": 2,
  "rules": {
    "if-block": "suggest",
    "arrow-block": "off",
    "compound-condition": "suggest",
    "repeated-reference": "suggest",
    "declaration-boundary": "suggest"
  }
}
```

With no files, version 2 applies. Each supported rule defaults to `suggest` and accepts `off`. A version 1 file retains the original two-rule behavior and response shape, with no paired exemptions or additional review signals. To adopt version 2 explicitly, change the semantics version in both existing layers together. Mixed versions, unknown keys, invalid modes, duplicate keys and unsupported versions stop preview. Neither layer is rewritten. Keep both files outside the plugin installation. Compatibility depends on maintainers versioning rule changes and does not pin the binary.

## Review signals

- Compound conditions have at least three logical operators with mixed AND/OR or a negated logical group.
- Repeated references occur at least three times in a return expression or individual variable initializer. Check getter effects, mutation and evaluation order before considering a local binding.
- Declaration boundaries flag a variable statement followed by an expression statement or return on the same line. They do not imply that declarations can be moved across guards.

## Verification

```sh
bun test --isolate --timeout 60000 test/structure-preferences.test.ts test/structure-preview.test.ts test/structure-review.test.ts
```

Review structural suggestions in context. Parser preservation alone cannot establish user preference or rule approval. Any future write path requires an independently reviewed contract for structural changes and evidence on both positive and negative examples.
