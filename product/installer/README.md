# BoxBox plugin installer for Codex and Claude Code

BoxBox lines up repeated code so you can compare settings at a glance. Try it in a chat with a preview
that leaves your file untouched.

With Node.js 22.22.3 or later, npm and the Codex or Claude Code CLI, run the following command to install
the plugin and its local engine for every detected host. Append `--codex` or `--claude` to choose one.

```sh
npx boxbox-plugin
```

Restart the host, review the hooks and open a new chat. Replace `settings.ts` with a file in your project.

> Use BoxBox to preview how my settings in `settings.ts` would line up. Leave the file unchanged.

You can also [try the three-timeout example](https://github.com/Woo-JongHo/boxbox/blob/main/docs/user/modes.md#first-check-and-alignment)
or [check an existing installation](#update-or-repair-an-existing-installation).

The [official npm installer](https://www.npmjs.com/package/boxbox-plugin) is `boxbox-plugin`.
Its executable and plugin ID are `boxbox`. The npm package named `boxbox` is unrelated.
The installer includes its MIT license.

## Windows PowerShell prerequisites

Install Node.js **22.22.3 or newer**, npm, and at least one host CLI with plugin support: Codex or Claude Code.
Check `node --version`, `npm.cmd --version`, and `codex.cmd plugin --help` or `claude plugin --help` in a new PowerShell
terminal. Use `codex` for a native Codex executable. Standard npm-installed Windows Claude Code is detected through its
native `claude.exe`; no Bash, WSL, or script execution-policy change is required by this installer.
The core CLI requires no global install, Bun, or source checkout. Python inspection and formatting additionally require a runnable `python3`.

If `CODEX_HOME` is set for a Codex installation, it must already be an existing directory. `CLAUDE_CONFIG_DIR` is passed to
Claude unchanged. Existing host configuration is preserved through normal plugin-management commands. The installer never
edits hook trust or grants it automatically.

## Install

Install the published release:

```powershell
npx.cmd boxbox-plugin
```

With no arguments, the installer detects installed Codex and Claude Code CLIs and installs for every detected host. It
fails with instructions if neither is found. Select a particular host explicitly when needed:

```powershell
npx.cmd boxbox-plugin --codex
npx.cmd boxbox-plugin --claude
npx.cmd boxbox-plugin --codex --claude
```

To test a local candidate before publication, use the absolute installer tarball path instead of the registry:

```powershell
npm.cmd exec --yes --package 'C:\path\to\boxbox-plugin-<version>.tgz' -- boxbox
```

Before changing host registration, the installer runs a real TypeScript preview using the permanent launcher
and a private temporary folder. It checks the parser, preset approval, three proposed edits, convergence and
unchanged input. A failed preview stops installation before registration of that host. The test does not grant
hook trust or exercise live host events. The diagnostic `--engine-only` path skips this host-installation check.

## If you added the marketplace first

Adding this repository as a Claude or Codex marketplace installs the plugin without an engine. The installer refuses to replace a same-named marketplace from another source, so remove that registration first, then rerun the installer. Removing a marketplace also removes its plugins, so only do this for a registration that points at this repository. Run the lines for your host:

```sh
claude plugin uninstall boxbox@boxbox-plugins --scope user
claude plugin marketplace remove boxbox-plugins
codex plugin marketplace remove boxbox-plugins
```

## Removing an earlier HUD

The opt-in terminal HUD (`--hud`) was removed after 0.2.4. If an earlier installation enabled it, disable it with
that installation's permanent plugin directory, which the new installer leaves in place:

```sh
node '/absolute/old/installed/plugin/scripts/hud/setup.mjs' claude '/absolute/old/installed/plugin' --disable
node '/absolute/old/installed/plugin/scripts/hud/setup.mjs' codex '/absolute/old/installed/plugin' --disable
```

Disable removes only a still-owned status-line key or launcher. Unrelated settings and later user changes are preserved.

## Update or repair an existing installation

If the old installation enabled the Codex HUD, disable it first (see above). Run `npx.cmd boxbox-plugin@latest`
to update all detected hosts or append `--codex` or `--claude` for one host. On macOS/Linux use `npx`.
Restart each updated host and review any changed hooks. To use a local archive for Codex instead, run

```powershell
npm.cmd exec --yes --package 'C:\path\to\boxbox-plugin-<version>.tgz' -- boxbox --codex
```

Use your installed OpenAI Codex CLI (`codex.cmd` is the standard Windows npm entry). For an installer-owned older
BoxBox marketplace, the installer verifies the previous bundle, removes its plugin and marketplace registration, and
registers the new versioned source. A failed transition attempts to restore the previous registration. A same-named
foreign marketplace is refused without removal.

The payload is copied out of npm's temporary cache into permanent, separate host directories before registration:

- Windows: `%LOCALAPPDATA%\BoxBox\Codex\<version>` and `%LOCALAPPDATA%\BoxBox\Claude\<version>`
- macOS/Linux: `$XDG_DATA_HOME/boxbox/<host>/<version>`, or `~/.local/share/boxbox/<host>/<version>` when unset

Each selected host installs the included private `boxbox` engine tarball with `--ignore-scripts --no-audit --no-fund`.
Before engine installation or host registration, each copied host payload verifies that tarball against the SHA-256 in its bundle metadata.
Missing, malformed or mismatched integrity metadata stops installation with instructions to reinstall the installer
package. This detects mixed archive bytes inside a payload; it is not a publisher signature. The installed CLI version
is checked separately. The nested engine never comes from the npm registry. Pinned `typescript@7.0.2` and its native platform dependencies still
need internet access or a primed npm cache. Installed plugins survive npm cache cleanup or deletion of the original
installer tarball. Rerunning the same version repairs shipped files and runtime while preserving other data in that folder.
If repair fails before host registration starts, the previous directory is restored. Once registration may have
changed, a failure retains the new directory, its `.boxbox-install-state.json` phase receipt and any previous backup;
the error prints their exact paths. This prevents a host registration from pointing at a deleted directory. Inspect
the host plugin and marketplace lists before recovery. Rerunning the exact installer deliberately retries a valid
receipt belonging to that same root/version/host; its replacement backup is removed only after verified success. Foreign,
malformed or symlink receipts are refused without replacement. Do not delete retained directories while a host still
references them; after removing the exact registration, restore the printed backup or reinstall. This is partial-state
retention, not an automatic rollback of host settings. Successful retries do not delete backups retained by earlier runs.

For an installer-owned local Claude marketplace, installation checks the exact user-scope plugin identity and
refreshes stale recorded versions with `claude plugin update boxbox@boxbox-plugins --scope user`. Completion requires
the intended marketplace root, version, cached manifest and engine paths to agree. A foreign/shared marketplace or
ambiguous plugin scope is refused. Older installer archives do not gain these checks: use the documented exact plugin
and marketplace removal commands below before reinstalling an older archive for rollback. Restart Claude after a change.

Restart each selected host and review the hooks below. In a fresh session, request an ordinary code change.
No skill selection or mode command is needed for default automatic inspection. The optional
[first check and alignment](https://github.com/Woo-JongHo/boxbox/blob/main/docs/user/modes.md#first-check-and-alignment)
walkthrough uses one TypeScript sample from inspection through preview and verification.

For automatic checks, review the current hook definitions in your host. In Codex, use `/hooks` to review and explicitly
trust the definitions you want to enable. Claude Code uses its own hook/settings review workflow.
Start a fresh session after enabling hooks. A successful CLI check does not establish hook delivery.

BoxBox queries only the BoxBox marketplace and checks the installed version and source.
It leaves disabled registrations untouched and refuses to replace foreign or shared registrations.
For troubleshooting, run the installed launcher with `doctor --codex --json` from the target project.
This reads hook registration and trust. Confirm delivery separately using a fresh session and actual edit receipts.

### Choose progress messages

Set `BOXBOX_COMMUNICATION` in the host environment before starting a session. Choose `silent`, `brief`,
`normal` (default), `detailed` or `learning`. The installed launcher reports this preference in
`mode --json` under `communication`. It does not change file permissions or enable hooks.
See [conversation examples](https://github.com/Woo-JongHo/boxbox/blob/main/docs/user/modes.md#conversation-preferences).

### Codex hook approval recovery

Codex binds every plugin hook approval to a fingerprint of the whole installed plugin. A BoxBox update or a Codex
plugin-cache refresh can therefore require another review even when the hook command is unchanged. BoxBox declares
`SessionStart`, `PreToolUse`, `PostToolUse`, `UserPromptSubmit` and `Stop`, so one stale plugin approval can produce the
same warning at each event. Codex currently may repeat the warning and may keep a running session's old approval state
after the cache changes. These host behaviors are tracked in
[stablyai/orca#54688](https://github.com/stablyai/orca/issues/54688),
[openai/codex#66711](https://github.com/openai/codex/issues/66711) and
[openai/codex#67571](https://github.com/openai/codex/issues/67571).

Use this recovery sequence without weakening hook approval checks:

1. Fully close Codex, then start Codex in the same project and open `/hooks`.
2. Review the BoxBox command and current plugin contents, then explicitly trust the BoxBox entries.
3. Start another fresh session. Do not reinstall or refresh the plugin while that session is open.
4. Make a direct edit and check for a new `PostToolUse` receipt in the current session. If the diagnostic reports
   `partial`, BoxBox observed activity but could not confirm registration. Check `/hooks` without changing sandbox settings.

`plugin contents changed; hook approval required` is a Codex pre-dispatch rejection. BoxBox cannot create a receipt for
that rejected event. `[boxbox] hook error: Missing SessionStart baseline` comes from BoxBox after dispatch and means a
later hook ran without a matching successful `SessionStart`. Recover both by completing the approval sequence above.
If the approval warning returns with unchanged installed contents after the fresh session, keep the plugin and data
directories intact and record the Codex version, BoxBox version, affected event names and `/hooks` trust state for the
upstream report. Reinstallation changes the plugin fingerprint again, so it is a later repair step rather than the
first response.

Codex hooks use the documented Windows PowerShell override. Claude hooks use direct `command` plus `args` execution,
including variable expansion of `${CLAUDE_PLUGIN_ROOT}`, avoiding Windows shell parsing. Both adapters store receipts in host plugin data and refuse a hook when the host omits its data directory.
In Auto mode, direct edits can align changed, approved groups and trigger reinspection. Competing formatters,
uncertain scope and unmatched events do not authorize automatic writes.
An explicit `boxbox mode align` enables only approved horizontal alignment after matched PostToolUse calls, followed
by reinspection; `check` and `refactor` keep hooks read-only, `off` skips inspection, and Stop never writes source.
SessionStart registers the session without scanning the launch directory. PreToolUse resolves target project scopes
and captures the available before-state, then PostToolUse inspects changed files in those scopes. Unknown shell
write scopes are reported as incomplete coverage; explicitly check other affected files. Codex exposes
`exec_command` and a completed `write_stdin` through the hook name `Bash`. File-edit and shell hook findings are
advisory and preserve the tool's output and exit status. Stop inspects recorded scopes without writing. Explicit
CLI Check and Align retain their failure exits.
Other tool paths may not match.
A receipt with `NO_GROUPS` means
the file was inspected but no supported table groups were found, rather than whole-file alignment coverage.
Claude's generated Windows engine commands use a Node bridge that works from Bash or PowerShell and preserves paths and
arguments literally, so no shell switch is needed.
The Claude plugin also includes the canonical read-only inspector; the Codex plugin does not include an agent.
Native Windows execution must still be verified on the destination computer.

The recommended preset includes approved TypeScript top-level variable declarations of calls and simple values (2+ rows) and Python
simple name assignments (3+ rows at one indentation). No custom formatter or approval DB is required for those exact
patterns. Other patterns remain read-only until approved. Use `check --source` first and `align --dry-run` to preview
approved whitespace changes. Use `format --dry-run` when you intend to run the formatter pipeline, which requires
complete file-level approval.
Use `boxbox mode` to read the current project mode, or `boxbox mode check --global` to set the global default. A valid
`BOXBOX_MODE` overrides project and global state for the current process.

Formatters such as Prettier, Black and Ruff revert BoxBox alignment in the files they rewrite. `doctor`, `init`, `align`
and `format` warn when a project-root configuration shows one, distinguishing `runs` from `possible`. Configure the
formatter for its language and invoke BoxBox from editor, pre-commit and CI commands. `check` and `format` accept
repeated `--file` or bounded recursive `--directory`; Align remains single-file. Configured-formatter Check and
`format --dry-run` execute the configured program on working copies, keep original source bytes intact, and require
the same approval/parser/fixed-point gates as Format. Check compares the final formatter-then-BoxBox bytes with the
original, keeping source findings separate from `canonical` verification. Batch formats are atomic per file and
retain earlier completed writes when another file fails; per-group selective alignment remains deferred.

`boxbox update --check` requests an update check and reports a non-success result when the release query fails.
After registry publication, rerun `npx boxbox-plugin` to update detected hosts to the published installer. The
`boxbox update --source <checkout>` path is a development-only override that requires an absolute BoxBox checkout
and its build prerequisites; an installed launcher infers its host, while a standalone call must pass `--host`.
Success requires the selected host's installed engine to report the intended version, followed by a host restart.
Session notices never install updates themselves. `boxbox statusline --install-shim` prints an optional
version-independent Claude status-line command; `NO_COLOR` or `BOXBOX_COLOR=0` disables color.

For Codex CLI builds with custom status-line providers, start a new conversation after installation, open
`/statusline`, choose **Choose a status line provider**, and select **BoxBox**. This is optional and does not replace the
host's existing footer until selected. The segment reads local mode and cached update state without a display-time
network request. Select **Default status line** to restore the built-in footer. Codex surfaces without that picker can
run `boxbox statusline --no-color` in an external shell or status bar instead.

Run `monitor --project --host auto --json` through the host's installed launcher/environment for an on-demand report.
The command requires absolute `CLAUDE_PLUGIN_DATA` or `PLUGIN_DATA` and always writes a host HTML page there, including in JSON
mode. `--html <absolute-path>` replaces the default destination inside that folder; project or outside-folder destinations are refused.
Missing plugin data produces setup guidance. `--no-paths` hides source filenames, while the returned output path stays
visible. No transcript text, commands, source content, model call or dollar cost belongs to this report. Legacy
footprints and exact Codex step attribution may be unavailable and remain labeled.

External formatters are optional. On Windows use a native executable or a Node JS entry point (`node.exe` plus script
and `{file}` arguments). Arbitrary `.cmd`/`.bat` formatters are refused with configuration guidance; BoxBox never
interpolates formatter arguments into a shell. A configured formatter failure never falls back silently to standalone mode.
`boxbox --help` prints usage without installing. `boxbox --engine-only` is for diagnosis: it prepares only the Codex
permanent local engine and skips all host checks and registration. It cannot be combined with host selection flags.

## Remove

Use the same host configuration environment as installation. Run only the lines for the host you want to remove.
Before removing a marketplace, verify that it belongs to BoxBox and no other plugins use it.

```powershell
codex.cmd plugin remove boxbox@boxbox-plugins
codex.cmd plugin marketplace remove boxbox-plugins
claude plugin uninstall boxbox@boxbox-plugins --scope user
claude plugin marketplace remove boxbox-plugins
```

Use `codex` for a native executable. Restart the host and check its plugin list. Uninstalling can leave versioned
runtimes, host caches and local receipts. Delete a BoxBox version directory only after confirming no host or profile
still references it. Keep shared caches, project `.boxbox/` approvals and personal settings. On macOS/Linux use
`npx`, `npm exec`, `codex`, `claude`, and the corresponding data directory.

Official contracts: [Codex packaging](https://developers.openai.com/plugins/build/plugins),
[Codex hooks](https://learn.chatgpt.com/docs/hooks), [Claude marketplaces](https://code.claude.com/docs/en/plugin-marketplaces),
and [Claude hooks](https://code.claude.com/docs/en/hooks).
