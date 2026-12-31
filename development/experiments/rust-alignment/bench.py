"""Run a local macOS/Linux comparison. Invoke with python3 from the repository root."""

import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
from statistics import median
import subprocess
import sys
import tempfile
import time

HERE = Path(__file__).resolve().parent
SAMPLES = 7


def sample(command, destination):
    """Collect a single child's elapsed time and peak RSS without counting the Python driver."""
    with destination.open("wb") as output:
        actions = [(os.POSIX_SPAWN_DUP2, output.fileno(), 1)]
        start   = time.perf_counter_ns()
        pid     = os.posix_spawn(command[0], command, os.environ, file_actions=actions)
        _, status, usage = os.wait4(pid, 0)
        elapsed = (time.perf_counter_ns() - start) / 1e6
    if status:
        raise RuntimeError(f"{command} failed with status {status}")
    rss = usage.ru_maxrss / (1024**2 if sys.platform == "darwin" else 1024)
    return elapsed, rss


def measure(folder, dataset, iterations, commands):
    """Rotate launch order and compare every one-shot output before summarizing measurements."""
    source    = folder / (dataset + ".json")
    output    = folder / "output"
    reference = (folder / "original.json").read_bytes() if dataset == "fixtures" else None
    results   = {name: [] for name in commands}
    names     = list(commands)
    for index in range(SAMPLES):
        for name in names:
            command = commands[name] + [str(source)]
            elapsed, rss = sample(command + ["0"], output)
            actual = output.read_bytes()
            if reference is None:
                reference = actual
            if actual != reference:
                raise RuntimeError(f"{dataset}: {name} output mismatch")
            sample(command + [str(iterations)], output)
            results[name].append((elapsed, rss, float(output.read_text())))
        names = names[1:] + names[:1]

    groups = json.loads(source.read_bytes())["groups"]
    print(dataset, len(groups), "groups", sum(len(g["rows"]) for g in groups), "rows",
          "sha256", hashlib.sha256(reference).hexdigest())
    for name, samples in results.items():
        wall, rss, kernel = zip(*samples)
        print(f"{name:5} wall {median(wall):8.3f} ms   RSS {median(rss):6.2f} MiB   "
              f"kernel {median(kernel):8.4f} ms [{min(kernel):.4f}, {max(kernel):.4f}]")


def main():
    if sys.platform not in ("darwin", "linux"):
        raise RuntimeError("Peak RSS units supported on macOS and Linux only")
    print(platform.system(), platform.machine(), platform.release(), flush=True)
    for tool in ["node", "bun", "rustc"]:
        subprocess.run([tool, "--version"], check=True)
    with tempfile.TemporaryDirectory() as temporary:
        folder = Path(temporary)
        target = folder / "target"
        cargo = ["--locked", "--release", "--manifest-path", str(HERE / "Cargo.toml"),
                 "--target-dir", str(target)]
        subprocess.run(["cargo", "test", *cargo], check=True)
        subprocess.run(["cargo", "build", *cargo], check=True)
        subprocess.run(["bun", str(HERE / "prepare.mjs"), temporary], check=True)
        commands = {name: [shutil.which(name), str(HERE / "baseline.mjs")] for name in ("node", "bun")}
        commands["rust"] = [str(target / "release/boxbox-alignment-trial")]
        measure(folder, "fixtures", 1500, commands)
        measure(folder, "stress", 20, commands)


if __name__ == "__main__":
    main()
