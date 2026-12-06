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

## Recorded execution observations

Observations here are reproducible coverage facts, not human `good` / `bad` verdicts or rule approvals.

### Requests batch input (2026-12-01)

Run the Python source checker over the complete pinned checkout with one variadic `--file` option:

```bash
find ~/.cache/boxbox/corpus/requests -name '*.py' -type f -print0 |
	xargs -0 bun product/engine/python/02_align-tables.ts --json --file
```

Check mode exits `1` when it finds alignment work. The corrected shared align CLI processes every path; before
the variadic-input fix, the same command silently returned only the first file result because `--file` consumed
one path. The pinned revision, group-state counts, batch-versus-individual comparison, refusals and bounded
`help.py:80-83` coverage gap are stored in the [Requests observation](observations/requests-611c6162.json). The
gap follows the [Python assignment-envelope contract](../../docs/development/proposals/2026-10-22-python-assignment-envelope.md)
and is not a fixture promotion, verdict or approval.

## Syntax inventory before layout rules

`syntax/` contains version-pinned TypeScript/Python parser inventories, synthetic syntax examples, measured node occurrence and unreviewed variation dimensions. These research IDs are not approved grammar patterns or shipped preset records. See [scope, evidence and remaining cases](../../docs/development/research/2026-10-12-syntax-case-inventory.md).
