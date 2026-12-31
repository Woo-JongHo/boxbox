# Issue, pull request, and candidate pipeline

The current pipeline builds a reviewable release candidate. It does not publish to npm, push a tag, or install
plugins into a contributor's active host. When a maintainer pushes a `v*` tag, it also creates a **draft** GitHub
pre-release (see [Draft release from a tag](#draft-release-from-a-tag)); it never publishes that draft.

```text
Issue with reproduction or acceptance criteria
  → implementation branch and linked pull request
  → verify / plugin-contract (Ubuntu and macOS)
  → maintainer review and merge
  → manual release-candidate run on the selected source ref
  → the same verification workflow
  → one installer archive + SHA256SUMS + candidate.json
  → Linux / macOS / Windows smoke of that exact archive
  → candidate evidence and remaining release decisions
```

## Issue and pull request entry points

The `.github/ISSUE_TEMPLATE/` forms collect bug reproduction, environment and host versions, preservation failures,
feature acceptance criteria, and candidate evidence. The pull request template links the originating issue, relevant
validation, generated artifact changes, compatibility, and release notes. These templates organize human work;
creating an issue does not execute its content, automatically authorize a formatting rule, or launch a coding agent.

Keep experimental work in an implementation branch. A branch in a visible repository has the repository's visibility;
private work needs a private repository or an unpushed local branch. Candidate artifacts contain the distribution package,
not the development tree. Repository visibility and artifact visibility still follow GitHub access settings.

## Pull request verification

`.github/workflows/verify.yml` runs for pull requests, pushes to `main`, and calls from the candidate workflow. It keeps
the existing Ubuntu/macOS parser/toolchain coverage, pins Node.js 22.22.3 and Bun 1.4.0, installs the frozen Bun lockfile,
primes the npm cache for real offline artifact installation tests, checks generated plugin drift, and runs `bun run check`
with `BOXBOX_REQUIRE_PARSERS=1`. Required parsers must be present; skipped local checks are not substituted for this CI gate.

Workflows use read-only repository permissions, checkout without persisted credentials, explicit timeouts, and
full commit pins for external actions. Superseded runs of the same PR/ref verification are canceled. Candidate runs
for the same ref keep the running job and at most the newest pending run; a newer dispatch replaces an older pending
run. No workflow runs with `pull_request_target` or publishing secrets.

### Changed-file readability gate

The required `plugin-contract` jobs also run `bun run lint:changed -- --ci`, independently of the functional checks.
The same development harness runs locally as `bun run lint:changed`. It builds the public `check --file … --json`
entry from the reviewed commit in `.github/boxbox-lint.json`. The package version, pin, source manifest and built
CLI version must agree, even with zero changed files. A disposable detached checkout keeps the build's Git metadata
independent of the calling repository. The public CLI and npm installation are unaffected.

Before a version bump reaches main, commit the release source and version on a topic branch. In a second commit,
set the checker version and full SHA to that reviewed source commit. The pin cannot refer to its own commit.
Review the baseline and workflow changes with a maintainer. Run the checks below on the combined branch before
merging, and retain the source commit in main history so a fresh checkout can build it. Avoid squash merges that
discard the pinned commit.

For local protection, install `development/hooks/pre-push` as the executable Git pre-push hook. In a default
checkout with no existing hook, use `cp -n development/hooks/pre-push "$(git rev-parse --git-path hooks/pre-push)"`.
If a hook exists, integrate both checks without overwriting it. The hook verifies proposed updates to an existing
`main` against the remote SHA supplied by Git. Fetch missing history first. Other branches remain available for
preparing a release. Local hooks are per checkout and can be bypassed. Required CI checks still apply.

```bash
bun run lint:changed
bun run lint:changed -- --base <commit>
bun run lint:changed -- --base <commit> --target <commit>
```

The local default base is the merge base of `origin/main` and `HEAD`. Local mode includes later commits, staged and
unstaged changes, and nonignored untracked files. `--base` replaces that base explicitly. `--target` selects an immutable
Git comparison and reads the target's blobs, ignoring local edits. CI fetches full history: pull requests compare the
event base SHA with GitHub's merge commit, and `main` pushes compare the event's before/after SHAs. Candidate calls
without a PR comparison use the highest earlier stable version tag reachable from the target. This keeps
changes made before a late checker pin in scope. Missing release tags, history or event metadata fail closed.

The harness checks **whole changed files**, including pre-existing violations: `.ts`, `.tsx`, `.mts`, `.cts`, `.py`,
`.json`, `.yaml` and `.yml`. Renames use the new path; deletions are recorded without inspection. Explicit exclusions in
the configuration cover generated plugin/distribution files, dependencies, intentional fixtures and retained original
evidence. Ordinary test code and development tools are checked. The report lists excluded and unsupported-language
files separately. Symlinks and other unsafe targets are errors.

Each file is copied byte-for-byte into an isolated inspection directory with no project configuration. The checker
uses an empty XDG configuration directory, its pinned defaults and no inherited runtime injection variables. Input
and source SHA-256 hashes are compared before and after inspection; the harness never invokes a write command.
Alignment violations exit `1`; syntax errors, safety refusals, preparation/process failures and invalid result JSON
exit `2`. Unsupported ranges produce warnings. Exit `0` means no violations were found **within detected groups**;
zero targets, zero recognized groups and unsupported ranges have distinct report counts and do not certify full coverage.

The ignored `.boxbox/cache/lint-changed/report.json` contains checker/build identity, configuration digest, base/target
commits, the local uncommitted-change digest, selected/excluded/deleted paths, hashes and file results. The latest report
replaces the previous one atomically; temporary build/input directories are removed. CI adds a job summary
and uploads the JSON even when lint fails. No per-run Markdown document is added to the repository. These checks do
not publish, merge, bump a version or replace required human review.

## Creating and inspecting a candidate

After these files are available on GitHub's default branch, use **Actions → release-candidate → Run workflow** and
select the source branch/ref. GitHub must have the workflow on its default branch before manual dispatch is available.
The candidate run calls the same verification workflow before packaging. It builds the installer once for delivery,
requires the source checkout to stay clean, and stages three files from that completed build:

- `boxbox-plugin-<version>.tgz`: the exact outer installer archive.
- `SHA256SUMS`: the archive SHA-256 and filename.
- `candidate.json`: package identity, version, archive bytes/digest, source commit/ref/repository, dirty status,
  build runtime, workflow run identity, and explicit limitations. The nested engine also ships `provenance.json`,
  which binds its installed `dist/cli.js` SHA-256 to the source commit/ref/repository and dirty state. The installer
  repeats that fingerprint in each host payload and verifies the installed CLI bytes before reporting success.

The staging tool checks the archive's actual package name/version against `product.json` and `package.json`.
It does not rebuild the package. Local reproduction after a completed build is:

```bash
bun run pack:installer
bun development/tools/release-candidate.ts
```

Source metadata explicitly describes the staging checkout. Local staging records a dirty worktree truthfully, but
cannot establish which checkout built an existing same-version archive; its build provenance remains unverified.
Run packaging immediately before staging for local experiments. Only the CI job's clean checkout, preceding build,
and same-job staging establish the source/build relationship in this pipeline.
The existing verification suite separately builds disposable packages for its integration tests. Those test packages
are not the delivery archive.

The workflow stores the candidate artifact for 14 days. Download it from that workflow run, retain the source commit,
version, and digest in the release issue, and link the three smoke reports. A successful package upload alone does not
mean candidate acceptance: the entire workflow, including every smoke matrix entry, must pass.

## Draft release from a tag

`.github/workflows/release.yml` runs when a `v*` tag is pushed. A maintainer decides to cut a release; the workflow
never creates the tag itself.

1. Update the root `package.json` version, run `bun run sync:plugin` and add a dated version section
   to `CHANGELOG.md` below `[Unreleased]`. Review the source commit and follow the
   [checker pin procedure](#changed-file-readability-gate) before merging to `main`.
2. Tag that `main` commit as `v<version>` and push the tag.
3. The `guard` job requires the tag to equal `v` plus the `package.json` version, requires the tagged commit to be
   reachable from `main`, and requires a non-empty matching `CHANGELOG.md` section
   (`bun development/tools/release-notes.ts <version>`).
4. The `candidate` job is the same `release-candidate` workflow, including verification and the three-OS archive smoke.
5. The `draft` job re-checks the archive against the independent build digest and runs
   `gh release create --draft --prerelease --verify-tag` with the archive, `SHA256SUMS`, `candidate.json` and the changelog section.
   Only this job has `contents: write`.

Review the draft and its assets before publishing. GitHub and npm publication are separate actions.
For a runner allocation failure, rerun the failed jobs against the same tag. Confirm the successful run
and attempt in `candidate.json` and each smoke report. If an upload or publication request times out,
check the existing draft and registry version before retrying. Preserve the tag and verified archive.

## Native archive smoke

Each smoke job downloads the uploaded candidate from the same run. The expected SHA-256 comes independently from the
package job output; the smoke script checks the metadata, byte count, checksum receipt, and actual archive digest
before extraction or execution. A mismatch fails before installation. A manual reproduction is:

```bash
CANDIDATE_SHA256=<digest-from-the-build-record> node development/tools/release-smoke.mjs dist/release-candidate
```

The Node-only smoke uses temporary XDG data/config, Windows local data, Codex home, and npm cache directories. It calls
the real installer with `--engine-only`, then the permanent installed launcher. It checks `init` and `doctor`, followed
by the approved TypeScript declaration and Python assignment examples with both LF and CRLF endings. Each example
must be detected, previewed without changing the original, formatted to the exact approved output, rechecked clean,
and formatted again without byte changes. Parser and approval checks must report that they ran. Temporary installation
and project directories are removed afterward; a per-platform JSON report remains in the candidate directory and
is uploaded as a separate smoke artifact.

This matrix measures the installed engine journey on Linux, macOS, and native Windows. It does not claim that the full
development test suite runs on Windows. `--engine-only` skips host registration and actual Codex/Claude hook events;
host discovery, native hook-event delivery, UI acceptance, and earlier-version marketplace-source migration require
separate real-host evidence. A green candidate is not a public release readiness decision.

## GitHub installation and later publication

The verification workflow exposes `plugin-contract (ubuntu-latest)` and `plugin-contract (macos-latest)`.
Check the current branch rules in the target repository. A push alone does not establish that either job
passed. The [original integration](https://github.com/Woo-JongHo/boxbox/pull/2) records the initial setup.

For an authorized npm release, compare the tag, source commit, clean checkout flag and SHA-256 of the
downloaded archive with the build metadata and all three smoke reports. Publish that exact archive.
The workflow does not require an npm token. After npm accepts the request, verify the public tag and
download the package using a fresh cache. Run this in an empty directory with `version` set to the release.

```bash
npm view boxbox-plugin dist-tags --json
npm pack "boxbox-plugin@$version" --ignore-scripts --cache "$PWD/npm-cache"
shasum -a 256 "boxbox-plugin-$version.tgz"
```

Compare the digest with the verified archive before recording delivery in the [release record](status.md).
Registry processing and cache propagation can delay the first successful download.

## Primary references

- [GitHub workflow syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax)
- [Reusable workflows](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows)
- [Artifact upload, download, and integrity](https://docs.github.com/en/actions/tutorials/store-and-share-data)
- [Issue form syntax](https://docs.github.com/en/communities/using-templates-to-encourage-useful-issues-and-pull-requests/syntax-for-issue-forms)

External action commit references were resolved through the official repositories' GitHub API on 2026-10-21.
Local validation and native smoke evidence are recorded separately from an actual GitHub Actions run.
