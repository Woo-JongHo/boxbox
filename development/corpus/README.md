# Corpus

Real-world sources the plugin is measured and judged against (design §6, plan M1.5). The manifest pins every
source by repository, commit SHA, license and paths, so a run is reproducible: the same tables are detected and
the same verdicts apply, regardless of when the source is fetched.

- `manifest.json` — the committed pin list. Only permissively licensed public repositories (MIT, Apache-2.0,
  BSD-3-Clause) belong here.
- `local.json` — **optional, gitignored, never committed.** The same schema as `manifest.json`; use it for
  private repositories you want in the corpus on this machine only. The fetcher merges both files and refuses
  duplicate ids. Example:

  ```json
  {
  	"schemaVersion": 1,
  	"sources": [
  		{
  			"id": "my-project",
  			"language": "typescript",
  			"repository": "mycompany/my-project",
  			"commit": "<40-hex commit>",
  			"license": "UNLICENSED",
  			"paths": ["src"]
  		}
  	]
  }
  ```

## Fetch

```bash
bun development/tools/corpus-fetch.ts
```

Materializes every source as a shallow working tree at the pinned commit under `~/.cache/boxbox/corpus/<id>`.
Re-running is idempotent — a clone already at the pinned commit is left untouched. Cloned source lives only in
the cache and is never committed to this repository; derived fixtures must be minimized and use synthetic
identifiers (design §5.2).

## Syntax inventory before layout rules

`syntax/` contains version-pinned TypeScript/Python parser inventories, synthetic syntax examples, measured node occurrence and unreviewed variation dimensions. These research IDs are not approved grammar patterns or shipped preset records. See [scope, evidence and remaining cases](../../docs/development/research/2026-10-12-syntax-case-inventory.md).

## Requests Python coverage

The [Requests observation](observations/requests-611c6162.json) compares the reports for every tracked Python file at the manifest revision. It includes the mixed local initializations in `src/requests/help.py` and records the result of checking the candidate against separate single-file runs.

After fetching the corpus, run this from the BoxBox root with Bash. The read-only checker exits with status 1 when it finds alignment changes.

```bash
requests="$HOME/.cache/boxbox/corpus/requests"
engine="$PWD/product/engine/languages/python/tools/02_align-tables.ts"
files=()
while IFS= read -r -d '' path; do
    files+=("$path")
done < <(git -C "$requests" ls-files -z -- '*.py')
(cd "$requests" && bun "$engine" --json --file "${files[@]}")
```

## pytest annotated class fields

The [pytest observation](observations/pytest-f0b067d1.json) covers `ParamArgKey` in the pinned `src/_pytest/fixtures.py`. Its four annotated fields have attached `#:` documentation, including a two-line block. Run this source check from the BoxBox root after fetching the corpus.

```bash
entry="$PWD/product/packages/cli/entry.ts"
(cd "$HOME/.cache/boxbox/corpus/pytest" && bun "$entry" check --source --file src/_pytest/fixtures.py --json)
```

The upstream fixture-ordering tests `test_module_parametrized_ordering` and `test_class_scope_parametrization_ordering` passed on the pinned source and on a copy with the internal aligner's edits applied.
