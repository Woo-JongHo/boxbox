"""Build a disposable macOS Node addon with matching local Node headers."""
from pathlib import Path
import subprocess as sp
import sys

out = Path(sys.argv[1]).resolve()
out.mkdir(exist_ok=True)
node = Path(sp.check_output(["node", "-p", "process.execPath"], text=True).strip())
src  = Path("../flat-alignment/align.rs").read_text().split("fn main()")[0]
src  = src[src.index("const SPLIT:"):]
end  = "assert_eq!(out.pos, out.bytes.len());\n        &self.output"
if src.count(end) != 1:
    raise ValueError("Review changes in the replay renderer")
(out/"lib.rs").write_text(src.replace(end, "let used = out.pos;\n        &self.output[..used]") +
                          Path("bridge.rs").read_text())
# The second variant returns the column widths for all non-split groups before the text.
base = (out/"lib.rs").read_text()
def patch(source, old, new):
    if source.count(old) != 1:
        raise ValueError(old)
    return source.replace(old, new)

variant = patch(base, "pos: 0,", "pos: groups.iter().map(|g| g[3] as usize * 4).sum(),")
variant = patch(variant, "for &[first, count, total, cols]", "let mut cursor = 0; for &[first, count, total, cols]")
variant = patch(variant, "let split = group", """
            if let Some(last) = targets.last_mut() {
                *last = *widths.iter().zip(group).filter(|(_,r)| body_len(r) == cols as usize)
                    .map(|(w,_)| w).max().unwrap();
            }
            for target in targets.iter() {
                out.bytes[cursor..cursor+4].copy_from_slice(&target.to_le_bytes());
                cursor += 4;
            }
            let split = group""")
(out/"widths.rs").write_text(variant)
for stem, module in [("lib","plan"), ("widths","widths")]:
    sp.run(["rustc", "--edition=2024", "-O", "-Dwarnings", "--crate-type=staticlib",
        out/(stem+".rs"), "-o", out/"librender.a"], check=True)
    sp.run(["clang", "-O3", "-Wall", "-Werror", "-bundle", "-undefined", "dynamic_lookup",
        "-I", node.parents[1]/"include/node", "bridge.c", out/"librender.a", "-o", out/(module+".node")], check=True)
