"""Run from this directory with Python 3 on Apple Silicon. Keep generated files outside the checkout."""
from pathlib import Path
import hashlib
import json
import os
import platform
import runpy
import shutil
import subprocess as sp
import sys
from statistics import median

here   = Path(__file__).resolve().parent
sample = runpy.run_path(str(here.parent / "rust-alignment/bench.py"))["sample"]
dest   = Path(sys.argv[1]).resolve()
dest.mkdir(exist_ok=True)
zig  = os.getenv("ZIG", "zig")
node = shutil.which("node")
bun  = shutil.which("bun")
sp.run([bun, "development/experiments/rust-alignment/prepare.mjs", dest], cwd=here.parents[2], check=True)
sp.run([bun, "pack.mjs", dest], check=True)
with (dest/"align.mjs").open("wb") as output:
    sp.run([node, "-e", 'process.stdout.write(require("node:module").stripTypeScriptTypes(require("fs").readFileSync("align.ts","utf8")))'], stdout=output, check=True)

builds = {
    "C"    : ["clang","-std=c17","-O3","align.c","-o"]                    ,
    "C++"  : ["clang++","-std=c++20","-O3","align.cpp","-o"]              ,
    "Go"   : ["go","build","-o"]                                          ,
    "Rust" : ["rustc","--edition=2024","-C","opt-level=3","align.rs","-o"],
}
commands = {}
for name, args in builds.items():
    path = str(dest / ("run-"+name))
    sp.run(args+[path]+(["align.go"] if name == "Go" else []),check=True)
    commands[name] = [path]
for mode in ["ReleaseFast","ReleaseSafe"]:
    path = str(dest / ("run-"+mode))
    sp.run([zig,"build-exe","align.zig","-target","aarch64-macos.14.0","-O",mode,"-femit-bin="+path],check=True)
    commands["Zig "+mode] = [path]
commands.update(Node=[node,str(dest/"align.mjs")],Bun=[bun,str(dest/"align.mjs")])
versions = {Path(tool).name:sp.check_output([tool,option],text=True).splitlines()[0]
            for tool,option in [(node,"-v"),(bun,"-v"),("clang","--version"),("go","version"),
                                ("rustc","--version"),(zig,"version")]}
report = dict(host=platform.platform(),cpu=sp.check_output(["sysctl","-n","machdep.cpu.brand_string"],text=True).strip(),
              versions=versions)
for name,count,reps in [("fixtures",5000,120),("stress",80,3)]:
    src      = dest/(name+".bin")
    expected = (dest/(name+".out")).read_bytes()
    digest   = 2166136261
    for byte in expected:
        digest = ((digest ^ byte)*16777619) & 0xffffffff
    data   = {key:dict(warm_ms=[],wall_ms=[],rss_mib=[]) for key in commands}
    target = dest/"sample.txt"
    order  = list(commands)
    for trial in range(len(order)):
        for key in order:
            command = commands[key]+[str(src)]
            wall,rss = sample(command+["0"],target)
            if target.read_bytes() != expected:
                raise ValueError((name,key,"bytes"))
            sample(command+[str(count)],target)
            elapsed,checksum = target.read_text().split()
            if int(checksum) != digest or not float(elapsed)>0:
                raise ValueError((name,key,"timed"))
            for field,value in zip(("warm_ms","wall_ms","rss_mib"),(float(elapsed),wall,rss)):
                data[key][field].append(value)
        order.append(order.pop(0))
    for key,record in data.items():
        print(name,key,*[round(median(v),5) for v in record.values()],flush=True)
    pipeline = {}
    for runtime in [node,bun,bun,node]:
        cmd = [runtime]+(["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON"] if runtime==node else [])
        samples = json.loads(sp.check_output(cmd+["pipeline.mjs",dest,name,str(reps)]))
        pipeline.setdefault(Path(runtime).name,[]).append(samples)
        print(name,runtime,{k:round(median(v),5) for k,v in samples["results"].items()},flush=True)
    report[name] = dict(iterations=count,pipeline_reps=reps,packed_bytes=src.stat().st_size,
                        packed_sha256=hashlib.sha256(src.read_bytes()).hexdigest(),output_bytes=len(expected),
                        output_sha256=hashlib.sha256(expected).hexdigest(),fnv=digest,samples=data,pipeline=pipeline)
(dest/"results.json").write_text(json.dumps(report,indent=2)+"\n")
