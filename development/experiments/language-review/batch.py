"""Compare the same six source checks as separate processes and one multi-file command."""

import json
from pathlib import Path
from statistics import median
import subprocess
import tempfile
import time

from cli_probe import CASES, ROOT


def compare(project):
    entry = ROOT / "dist/cli/dist/cli.js"
    files = [file for file in CASES if file != "tables.py"]
    for file in files:
        (project / file).write_text(CASES[file])

    def invoke(names):
        args = [part for name in names for part in ("--file", name)]
        start = time.perf_counter_ns()
        run = subprocess.run(["node", entry, "check", "--source", "--json", *args],
                             cwd=project, capture_output=True)
        ms = (time.perf_counter_ns() - start) / 1e6
        if run.returncode != 1:
            raise ValueError((run.returncode, run.stderr, run.stdout[:500]))
        return ms, json.loads(run.stdout)["results"]

    samples = {"separate": [], "batch": []}
    for turn in range(7):
        for mode in (["separate", "batch"] if turn % 2 else ["batch", "separate"]):
            if mode == "batch":
                wall, result = invoke(files)
                batch = {item["file"]: item["result"]["results"][0] for item in result}
            else:
                runs     = [invoke([file]) for file in files]
                wall     = sum(ms for ms, _ in runs)
                separate = {rows[0]["file"]: rows[0] for _, rows in runs}
            samples[mode].append(wall)
        if batch != separate or set(batch) != set(files):
            raise ValueError("Batch results differ from independent checks")
    if any((project / file).read_text() != CASES[file] for file in files):
        raise ValueError("Source changed")
    return {"wall_ms": samples, "median_ms": {k: median(v) for k, v in samples.items()}}


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        print(json.dumps(compare(Path(tmp)), indent=2))
