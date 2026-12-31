"""Replay the BoxBox alignment kernel on local toolchains, preserving all seven samples."""

import hashlib
import json
import os
import platform
import random
import runpy
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from statistics import median

HERE   = Path(__file__).resolve().parent
PRIOR  = HERE.parent / "rust-alignment"
sample = runpy.run_path(str(PRIOR / "bench.py"))["sample"]
PREFIX = Path(os.environ.get("HOMEBREW_PREFIX", "/opt/homebrew"))
LIB    = Path(os.environ.get("GRADLE_LIB", PREFIX / "opt/gradle/libexec/lib"))
GSON   = LIB / "gson-2.13.1.jar"
STDLIB = LIB / "kotlin-stdlib-2.3.20.jar"


def build(tmp):
    """Compile in an isolated directory. No executable or new dependency enters the product."""
    def run(*args):
        subprocess.run(args, check=True, stdout=sys.stderr)

    run("bun", PRIOR / "prepare.mjs", tmp)
    run("cargo", "build", "--locked", "--release", "--manifest-path", PRIOR / "Cargo.toml",
        "--target-dir", tmp / "rust")
    run("go", "build", "-o", tmp / "go", HERE / "align.go")
    run("swiftc", "-O", HERE / "align.swift", "-o", tmp / "swift")
    run("dart", "compile", "exe", HERE / "align.dart", "-o", tmp / "dart")
    for ext, compiler, standard in [("cpp", "clang++", "c++20"), ("c", "clang", "c17")]:
        run(compiler, "-O3", "-std=" + standard, "-isystem", PREFIX / "include", "-L" + str(PREFIX / "lib"),
            HERE / ("align." + ext), "-ljson-c", "-o", tmp / ext)
    run("javac", "-cp", GSON, "-d", tmp, HERE / "Align.java")
    run("java", "-cp", LIB / "*", "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler", "-no-stdlib", "-no-reflect",
        "-cp", f"{STDLIB}:{GSON}", "-d", tmp / "kt", HERE / "Align.kt")
    cmds = {
        "Node"   : ["node", PRIOR / "baseline.mjs"]                       ,
        "Bun"    : ["bun", PRIOR / "baseline.mjs"]                        ,
        "Rust"   : [tmp / "rust/release/boxbox-alignment-trial"]          ,
        "Go"     : [tmp / "go"]                                           ,
        "Swift"  : [tmp / "swift"]                                        ,
        "Dart"   : [tmp / "dart"]                                         ,
        "C++"    : [tmp / "cpp"]                                          ,
        "C"      : [tmp / "c"]                                            ,
        "Java"   : ["java", "-cp", f"{tmp}:{GSON}", "Align"]              ,
        "Kotlin" : ["java", "-cp", f"{tmp}/kt:{STDLIB}:{GSON}", "AlignKt"],
        "Python" : [sys.executable, HERE / "align.py"]                    ,
        "Ruby"   : ["ruby", HERE / "align.rb"]                            ,
    }
    return {key: [shutil.which(str(args[0])), *map(str, args[1:])] for key, args in cmds.items()}


def compare(tmp, commands, name, count):
    """Gate timing on byte equality, then shuffle process order for each round."""
    path      = tmp / (name + ".json")
    output    = tmp / "result"
    reference = subprocess.check_output(commands["Node"] + [str(path), "0"])
    if name == "fixtures" and reference != (tmp / "original.json").read_bytes():
        raise ValueError("Node differs from original fixture output")
    samples = {key: [] for key in commands}
    order   = list(commands)
    rng     = random.Random(37)
    for turn in range(7):
        rng.shuffle(order)
        for key in order:
            cmd = commands[key] + [str(path)]
            wall, rss = sample(cmd + ["0"], output)
            if output.read_bytes() != reference:
                raise ValueError(f"{name} output mismatch: {key}")
            sample(cmd + [str(count)], output)
            kernel = float(output.read_text())
            samples[key].append([wall, rss, kernel])
        print(name, turn + 1, "of 7", file=sys.stderr, flush=True)
    stats = {key: list(map(median, zip(*values))) for key, values in samples.items()}
    groups = json.loads(path.read_bytes())["groups"]
    return {"sha256": hashlib.sha256(reference).hexdigest(), "groups": len(groups),
            "input_sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
            "rows": sum(len(g["rows"]) for g in groups), "iterations": count,
            "median": stats, "samples": samples}


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder:
        work = Path(folder)
        commands = build(work)
        report = {"system": [platform.system(), platform.machine(), platform.release()],
                  "columns": ["wall_ms", "peak_rss_mib", "kernel_ms"]}
        for dataset, repeats in [("fixtures", 400), ("stress", 10)]:
            report[dataset] = compare(work, commands, dataset, repeats)
        print(json.dumps(report, indent=2, allow_nan=False))
