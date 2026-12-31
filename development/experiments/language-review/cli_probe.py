"""Measure unmodified Node CLI latency and trace planRun separately on a throwaway copy."""
import hashlib
import json
import random
import re
import shutil
import subprocess
import tempfile
import time
from pathlib import Path
from statistics import median

ROOT = Path(__file__).resolve().parents[3]
CASES = {
    "a.ts"      : "const a=1;\nconst longer=2;\nconst mid=3;\n"              ,
    "a.py"      : "a=1\nlonger=2\nmid=3\n"                                   ,
    "a.json"    : '{\n  "a":1,\n  "longer":2,\n  "mid":3\n}\n'               ,
    "a.yaml"    : "a: 1\nlonger: 2\nmid: 3\n"                                ,
    "a.css"     : ".a {\n  color:red;\n  background:blue;\n  margin:0;\n}\n" ,
    "A.java"    : "class A {\n  int a=1;\n  int longer=2;\n  int mid=3;\n}\n",
    "tables.py" : (ROOT / "test/fixtures/python/tables.py").read_text()      ,
}


def run(entry, project, file):
    start = time.perf_counter_ns()
    result = subprocess.run(["node", entry, "check", "--source", "--file", file, "--json"],
                            capture_output=True, cwd=project)
    wall = (time.perf_counter_ns() - start) / 1e6
    if result.returncode != 1 or (project / file).read_text() != CASES[file]:
        raise ValueError((file, result.returncode, result.stderr, result.stdout[:500]))
    report = json.loads(result.stdout)
    if report["syntax"]["status"] != "valid" or not report["results"][0]["summary"]["misaligned"]:
        raise ValueError(file)
    return wall, report["results"], result.stderr


def probe(tmp):
    cli = ROOT / "dist/cli/dist/cli.js"
    digest = hashlib.sha256(cli.read_bytes()).hexdigest()
    if digest != json.loads((cli.parents[1] / "provenance.json").read_text())["cliSha256"]:
        raise ValueError("Rebuild the CLI before profiling")
    copied = tmp / "cli"
    shutil.copytree(cli.parents[1], copied)
    (tmp / "node_modules").symlink_to(ROOT / "node_modules", target_is_directory=True)
    trace = copied / "dist/cli.js"
    code = trace.read_text()
    # Time the combined plan, including report widths and fallback rendering.
    signature = re.compile(r"function planRun\(([^)]*)\) \{")
    def trace_kernel(match):
        return (match.group(0) + "\nconst trialStart = performance.now();"
                "\ntry { return tracedPlanRun(...arguments); }"
                "\nfinally { console.error(performance.now() - trialStart); }"
                "\n}\nfunction tracedPlanRun(" + match.group(1) + ") {")
    traced, count = signature.subn(trace_kernel, code)
    if count != 1:
        raise ValueError("Review the planRun definition in the CLI bundle")
    trace.write_text(traced)
    project = tmp / "sample"
    project.mkdir()
    results = {}
    for file, source in CASES.items():
        (project / file).write_text(source)
        results[file] = {"wall_ms": [], "align_ms": [], "calls": []}
    rng = random.Random(37)
    files = list(CASES)
    for _ in range(7):
        rng.shuffle(files)
        for file in files:
            wall, reference, _ = run(cli, project, file)
            _, checked, stderr = run(trace, project, file)
            if checked != reference:
                raise ValueError("Tracing changed the reported findings for " + file)
            times = list(map(float, stderr.splitlines()))
            if bool(times) != file.endswith(".py"):
                raise ValueError("Unexpected planner coverage for " + file)
            results[file]["wall_ms"].append(wall)
            results[file]["align_ms"].append(sum(times))
            results[file]["calls"].append(len(times))
    return {k: {**v, "median_ms": median(v["wall_ms"]), "median_align_ms": median(v["align_ms"])}
            for k, v in results.items()}


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        print(json.dumps(probe(Path(tmp)), indent=2))
