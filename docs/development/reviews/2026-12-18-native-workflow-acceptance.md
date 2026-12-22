# Native workflow acceptance, 2026-12-18

Candidate 0.2.13-rc.1 was built locally from 4e0e4cc5756cbbffa62a334e35b2ef6926347c53 plus the changes in this branch. No publication. Installer SHA-256 `a9c8f119fc6a3f5ed4daea7ae15816293e56fef16af56080d0a9738ff6806076`. Both installed Windows engines matched CLI SHA-256 `d9f85443ac00caa6a47b33c586b9c02fd7ba793444f73ce426c89d30387cb2a2`. The installer records a dirty source tree. Version alone cannot establish equivalence.

## Method and limits

Install the packed plugin in isolated host profiles. Use the native Claude Code stream with hook events enabled. Serve a fixed two-turn Messages response over loopback. The prompt asks for a Python file with three constants and never mentions the plugin. Return one Write tool call for three unaligned simple assignments, followed by a short final message. Capture hook outcomes, the context present on the next model request, file bytes and per-event inspection records. Repeat with aligned, invalid and unsupported input, and a repeated JSON write. No live model, inference cost, autonomous guide choice or quality of human-facing model prose was measured. The stub does not invoke hooks.

| Environment | Direct observation |
| --- | --- |
| Windows Claude Code 2.1.280 and WSL Ubuntu 24.04 Claude Code 2.1.218 | SessionStart, UserPromptSubmit, PreToolUse, PostToolUse and Stop succeeded in both auto and align sessions. Auto preserved bytes and supplied L1?3 to the next request. Align changed two lines, rechecked and reached PASS. |
| Windows and WSL Codex CLI 0.179.0 | Native installation succeeded. The app-server hooks/list response marked all five enabled hooks untrusted in clean profiles. WSL warned that Codex helper aliases were unavailable under the temporary profile. No approved Codex write session was observed. |
| Windows existing installations | Codex 0.2.11 and Claude 0.2.7 upgraded to this candidate. Codex reported modified trust for all five hooks before and after upgrade. Host review and a new session remain required. No trust records were edited by the installer. |
| macOS and desktop UI | Not exercised. |

## Behavior and cost

- Before the auto fallback, the host recorded FAIL for the new Python file but returned empty context without a prior guide. The candidate supplied the file, L1?3 and a review hint once. Explicit quiet remains silent. A valid aligned file produced empty context. A syntax error pointed to line 1. A JavaScript file recorded UNSUPPORTED on post and Stop with exit 0 and zero inspections.
- A repeated identical JSON Write went from one inspection to zero, with one cache hit and no second note. Stop independently inspected once. The Windows inspection intervals were 908, 750 and 9 ms respectively in this single run. This exposes substantial cache validation overhead, even for a hit. The runtime and approval fingerprints are rechecked. These are not end-to-end latencies or estimates of model cost.
- The 30,000-group receipt fixture needed 8,813,434 bytes with indentation and 3,473,135 compact bytes. Decoded groups matched. Compact payloads above 8 MiB still fail closed as evidence and do not block the host. No original failing project receipt was available. One vanished source during inspection triggered a bounded read retry. Concurrent content changes still reject stale findings. No alignment is retried.
- Installed Windows CLI samples for TypeScript and Python went from one misaligned group each to zero. A second Align wrote neither file. JSON, YAML and CSS each detected one group and refused automatic preview without project proof. The examples check horizontal preservation and fixed points, not arbitrary program equivalence.

## Comparisons

- [OMC 5.13.0 hooks](https://github.com/Yeachan-Heo/oh-my-claudecode/blob/822059296be71bc76bf8d59cafc09ab30938913e/hooks/hooks.json) and [runner](https://github.com/Yeachan-Heo/oh-my-claudecode/blob/822059296be71bc76bf8d59cafc09ab30938913e/scripts/run.cjs) use event selection, bounded child processes and asynchronous work. Installed the local marketplace and plugin in another isolated Claude profile. The same Write scenario produced 12 hook responses including a PostToolUse response after the result. BoxBox had five. The OMC CLI also surfaced a missing tmux limitation on Windows. BoxBox keeps writes synchronous so the next edit sees confirmed bytes.
- [Prettier CLI](https://github.com/prettier/prettier/blob/main/src/cli/format.js) 3.10.3 reported the file and a correction command on check exit 1, wrote it and returned a clean check on exit 0. BoxBox now gives one short location hint on ordinary correctable findings and retains more detail for refusals.
- [ESLint cache](https://github.com/eslint/eslint/blob/main/lib/cli-engine/lint-result-cache.js) 10.17.0 replayed the same unused-variable diagnostic on a second run and logged a cache skip under debug. BoxBox retains the finding in its receipt while suppressing repeated conversation notes.
- The [Codex hook trust boundary](https://developers.openai.com/codex/hooks/) is enforced before plugin execution. A successful CLI doctor cannot establish event delivery. Repeated host-level rejections remain open under #107. Session baseline acceptance remains open under #106.

A separate Windows session loaded the actual installed Claude plugin directory with --plugin-dir, an isolated host profile and no mode override. All five hook responses succeeded. The second request included the L1?3 note. This independently exercises the installed payload without assuming that a running desktop process has reloaded it.

## Acceptance decision

Keep the candidate under evaluation. A clean install still has a host trust step. An agent can now receive changed-row findings after an ordinary write without a guide. The observed conversation input does not guarantee what a live agent will say or whether it will use the guide before composing code. The cost of runtime identity checks and the TypeScript test runner stalls need further work. Do not close the host issues on replay or registration alone.

## Verification record

Product changes are recorded in 5762f2f46bea1973e9b65ca1f838eb221edc5ff9. The final missing-host test isolation change was made after packaging and affects tests only. Host probes and the WSL checks used the same product files. Windows source Check found valid syntax in the 18 TypeScript and Python files inspected before that final test edit. It still reported 16 misaligned groups and one refusal. There were no approved fixable groups in that batch.

The WSL integration run on Bun 1.4.4 completed 110 test files in 719.25 seconds with 1,469 passes, seven failures and two unhandled errors. The full command exited 1. The 1,000 Python and five TypeScript mutation cases passed. Distinct failures and follow-up checks:

- Three TypeScript tests exceeded 60 seconds with a native async API process waiting. One stalled child was terminated manually. The other two timeouts were followed by an additional failure each and unhandled errors. The TSX case passed alone, the inspection-reuse file passed all ten cases, and the public layout file passed all five cases on the CI-pinned Bun 1.4.0. The long-process cause remains unresolved.
- The missing-host fixture found a real Claude executable beside Node despite the reduced PATH. The test now uses a copied Node executable and an isolated PATH. The targeted case passed with 20 assertions.
- The WSL archive initially lacked the pinned checker commit. Fetching the original Git history restored all 12 lint-changed tests. This setup failure prevented the full run from enumerating those cases.
- The Python issue-loop suite passed 15 cases after handling the literal argument boundary. Type checking, shell syntax, generated plugin drift and whitespace checks passed separately. Windows POSIX mode assertions and unprivileged symbolic link creation remain host-specific limitations. No green combined run is claimed.
