const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

const [major, minor, patch] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && (minor < 22 || (minor === 22 && patch < 3)))) {
	console.error("Please install Node.js 22.22.3 or newer, then reopen the installer.");
	process.exit(1);
}
const archive = join(__dirname, "boxbox-plugin-0.3.0-rc.8.tgz");
const expected = "831085dca99a18079be905fa780e6aa0938305ee1c1853ea0811671a3a93d351";
try {
	const hash = createHash("sha256").update(readFileSync(archive)).digest("hex");
	if (hash !== expected) throw new Error("Checksum mismatch");
} catch {
	console.error("BoxBox archive missing or damaged. Extract the original ZIP again.");
	process.exit(1);
}
console.log("BoxBox 0.3.0-rc.8 | Archive verified. Installing for detected Codex and Claude Code CLIs.");
