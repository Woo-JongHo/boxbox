import { existsSync, readFileSync, realpathSync } from "node:fs"   ;
import { dirname, isAbsolute, resolve           } from "node:path" ;

export function codexRegistration(root, metadata, invoke) {
	const selector    = `${metadata.name}@${metadata.marketplace}` ;
	const destination = resolve(root)                             ;

	function inspect() {
		// A global list can fail on an unrelated, stale marketplace. Include available
		// plugins so a registered but uninstalled BoxBox is still ownership-checked.
		const args    = ["plugin", "list", "--marketplace", metadata.marketplace, "--available", "--json"] ;
		const options = { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }                            ;
		const listing = JSON.parse(invoke(args, options).stdout)                                            ;
		if (!Array.isArray(listing?.installed) || !Array.isArray(listing?.available)) throw new Error("Unexpected Codex plugin list schema.");
		const entries = [...listing.installed, ...listing.available];
		if (!entries.length) return { previous: undefined, installed: false };
		const entry = entries[0];
		if (entries.length !== 1 || entry?.pluginId !== selector || entry.marketplaceName !== metadata.marketplace) {
			throw new Error("Codex BoxBox marketplace contains other plugins or ambiguous entries. Refusing to replace it.");
		}
		const installed = listing.installed.length === 1;
		if (entry.installed !== installed || typeof entry.enabled !== "boolean") throw new Error("Unexpected Codex plugin status.");
		if (installed && !entry.enabled) throw new Error("BoxBox is disabled in Codex. Its registration was left unchanged. Enable it before updating.");
		const source = entry.marketplaceSource;
		if (source?.sourceType !== "local" || typeof source.source !== "string" || !isAbsolute(source.source)) throw new Error("Existing Codex BoxBox marketplace has no local source path.");
		const previous = resolve(source.source);
		if (previous !== destination) {
			if (!existsSync(previous) || dirname(realpathSync(previous)) !== realpathSync(dirname(root))) throw new Error("Existing Codex BoxBox marketplace is not owned by this installer; remove it manually before installation.");
			const bundle = JSON.parse(readFileSync(resolve(previous, "bundle.json"), "utf8"));
			if (bundle.host !== "codex" || bundle.name !== metadata.name || bundle.marketplace !== metadata.marketplace) throw new Error("Existing Codex BoxBox marketplace ownership metadata does not match this installer.");
		}
		if (entry.source?.source !== "local" || typeof entry.source.path !== "string" || !isAbsolute(entry.source.path) || resolve(entry.source.path) !== resolve(previous, "plugin")) {
			throw new Error("Unexpected Codex BoxBox plugin source. Refusing to replace it.");
		}
		return { previous, installed, version: entry.version };
	}

	function verify() {
		const current = inspect();
		if (!current.installed || current.previous !== destination || current.version !== metadata.version) {
			throw new Error("Codex did not confirm the requested BoxBox version and installation directory. Inspect the BoxBox registration before retrying.");
		}
	}

	let state;
	return {
		preflight() { state = inspect(); },
		transition() {
			state ??= inspect();
			if (state.previous === destination) {
				if (!state.installed) invoke(["plugin", "add", selector]);
				verify();
				return;
			}
			if (state.previous) {
				if (state.installed) invoke(["plugin", "remove", selector]);
				invoke(["plugin", "marketplace", "remove", metadata.marketplace]);
			}
			try {
				invoke(["plugin", "marketplace", "add", root]);
				invoke(["plugin", "add", selector]);
			} catch (error) {
				if (state.previous) {
					try {
						invoke(["plugin", "marketplace", "add", state.previous]);
						if (state.installed) invoke(["plugin", "add", selector]);
					} catch { /* Preserve the original transition error; the installer receipt names manual recovery. */ }
				}
				throw error;
			}
			verify();
		},
	};
}
