# Report the result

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
