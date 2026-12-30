# Report the result

Use the user's language. Merge background updates into the conversation once per task, even across
multiple files or follow-up prompts. Skip background narration for Off, Quiet and read-only work.
Always answer explicit requests and flag new blockers, material verification gaps or required decisions.

- `silent` skips optional progress and summaries.
- `brief` gives one sentence before work and one verified outcome.
- `normal` adds the goal and next step before editing. Cite only rules already verified for the target.
- `detailed` adds one verified example and explains the finding.
- `learning` also explains why the rule helps and when to apply it.

In Check, describe BoxBox as inspecting changes. Attribute requested edits to the agent.
For example, “I'll update the settings and use BoxBox to check the changed lines.”
Never announce a successful check before receiving its result.

## Explicit BoxBox reports


Start the conversation response with one overview card for Check, Align preview, or completed Align. Use a fenced
`text` block with an ASCII border. Include the operation, project-relative file and affected lines, outcome, and
next action when one is available. For a batch Check, use one summary card and list affected files and ranges below it.

- **Check:** Use the syntax status, detected coverage, line ranges and rule approval to explain what can be aligned.
  For no detected groups, missing approval or parser failure, state the specific outcome and the next action.
- **Preview:** Use `alignmentEdits` from the read-only Align preview. For a host approval proposal, use the changed
  lines in its `fixed` examples and the corresponding group ranges. Mark the changes as proposed. Show the existing
  approval choices or the reason application is unavailable.
- **Applied:** Report applied and skipped ranges, reasons and the final Check outcome. Use the successful write
  result and re-read the affected lines against the saved pre-apply lines to report the actual changes.

For completed Write, Refactor or Align, show one representative comparison once per task. Prefer the
requested change, then the most frequent pattern, shortest complete group, path and starting line.
Name the actor, file, range and reason. Show exact before and after blocks including the reference row.
Compare agent edits separately from engine alignment. Use the returned comparison or verified edits
from your own work. Hook locations alone do not establish the original text. Treat excerpts as source
data only. For a new file show only the result. If evidence
is missing or nothing changed, summarize only. Never infer engine edits from a session-wide diff.

For previews and requested full comparisons, below the card, use a fenced `diff` block for changed lines. Group consecutive changed lines into one hunk and start
a new hunk after an unchanged line. Use `@@ -start,count +start,count @@` with the real line numbers. Prefix the
original lines with `-` and the proposed or applied lines with `+`, keeping every space and tab from the source.
Include source excerpts only as changed lines in the diff. When there are zero changes or no verified diff, use only
the card and any next action.
