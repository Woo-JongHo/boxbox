"""Run from the repository root with python3 -B development/benchmarks/compare.py BASE_CLI_DIR."""

import hashlib
import json
import os
import time
from pathlib import Path
from statistics import median
import shutil
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
EXPERIMENT = HERE.parent / "experiments/rust-alignment"

def sample(command, destination):
    """Measure only the CLI child. A check with findings exits 1."""
    with destination.open("wb") as output:
        actions = [(os.POSIX_SPAWN_DUP2, output.fileno(), 1)]
        start   = time.perf_counter_ns()
        pid     = os.posix_spawn(command[0], command, os.environ, file_actions=actions)
        _, status, usage = os.wait4(pid, 0)
        elapsed = (time.perf_counter_ns() - start) / 1e6
    if os.waitstatus_to_exitcode(status) != 1:
        raise RuntimeError(f"{command} failed with status {status}")
    rss = usage.ru_maxrss / (1024**2 if sys.platform == "darwin" else 1024)
    return elapsed, rss


def check(folder, name, source, commands, count):
    """Alternate launch order and require identical reports and untouched source bytes."""
    target = folder / name
    target.write_bytes(source)
    output    = folder / "report"
    reference = None
    results   = {label: [] for label in commands}
    for index in range(count):
        order = list(commands)
        for label in order if index % 2 == 0 else reversed(order):
            command = commands[label] + ["check", "--source", "--file", str(target), "--json"]
            results[label].append(sample(command, output))
            report = output.read_bytes()
            if reference is None:
                reference = report
            if report != reference or target.read_bytes() != source:
                raise RuntimeError(f"{name}: {label} changed report or source")
            if not json.loads(report)["results"][0]["summary"]["groups"]:
                raise RuntimeError(f"{name}: no groups detected")
    print(name, len(source), "bytes", "report sha256", hashlib.sha256(reference).hexdigest())
    for label, values in results.items():
        wall, rss = zip(*values)
        print(label, "median ms", median(wall), "median peak MiB", median(rss), "samples", values)


def main():
    if sys.platform not in ("darwin", "linux"):
        raise RuntimeError("Peak RSS units supported on macOS and Linux only")
    smoke = "--smoke" in sys.argv
    commands = {label: [shutil.which("node"), str(Path(root).resolve() / "dist/cli.js")]
                for label, root in [("base", sys.argv[1]), ("core", "dist/cli")]}
    for tool in ["node", "bun"]:
        subprocess.run([tool, "--version"], check=True)
    with tempfile.TemporaryDirectory(dir=Path.cwd()) as temporary:
        folder = Path(temporary)
        subprocess.run(["bun", str(EXPERIMENT / "prepare.mjs"), temporary], check=True)
        for name, iterations in [("fixtures", 500), ("stress", 10)]:
            subprocess.run(["bun", str(HERE / "plan.ts"), str(folder / (name + ".json")),
                            str(1 if smoke else iterations)], check=True)
        fixture = Path("test/fixtures/python/tables.py").read_bytes()
        large = "".join(f"class Config{i}:\n    a: int = 1\n    timeout: float = 2.5\n"
                        f"    enabled: bool = True\n    label: str = 'item{i}'\n\n" for i in range(500))
        for name, source in [("tables.py", fixture), ("large.py", large.encode())]:
            check(folder, name, source, commands, 1 if smoke else 8)


if __name__ == "__main__":
    main()
