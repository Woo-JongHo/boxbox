import { afterEach, expect, test                       } from "bun:test"  ;
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"   ;
import { tmpdir                                        } from "node:os"   ;
import { join, resolve                                 } from "node:path" ;

const roots: string[] = [];
const { codexRegistration, registrationPath } = await import(resolve(import.meta.dir, "../product/installer/codex-registration.mjs"));
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

const metadata = { host: "codex", name: "boxbox", marketplace: "boxbox-plugins", version: "0.2.7" };

function fixture() {
	const base     = mkdtempSync(join(tmpdir(), "boxbox-codex-registration-")) ;
	const previous = join       (base, "0.2.3"                               ) ;
	const current  = join       (base, "0.2.7"                               ) ;
	roots.push(base);
	for (const root of [previous, current]) {
		mkdirSync(root);
		writeFileSync(join(root, "bundle.json"), JSON.stringify(metadata));
	}
	return { base, previous, current };
}

function harness(previous: string | undefined, installed = true, failNew = false) {
	const calls: string[][] = []        ;
	let source              = previous  ;
	let plugin              = installed ;
	const invoke = (args: string[]) => {
		calls.push(args);
		const command = args.join(" ");
		if (command === "plugin list --marketplace boxbox-plugins --available --json") {
			const entries = source ? [{
				pluginId          : "boxbox@boxbox-plugins"                           ,
				marketplaceName   : metadata.marketplace                              ,
				version           : metadata.version                                  ,
				installed         : plugin                                            ,
				enabled           : plugin                                            ,
				source            : { source: "local", path: join(source, "plugin") } ,
				marketplaceSource : { sourceType: "local", source }                   ,
			}] : [];
			return { stdout: JSON.stringify({ installed: plugin ? entries : [], available: plugin ? [] : entries }) };
		}
		if (command === `plugin remove boxbox@boxbox-plugins`                        ) { plugin = false; return { stdout: "" }; }
		if (command === `plugin marketplace remove ${metadata.marketplace}`          ) { source = undefined; return { stdout: "" }; }
		if (args.slice(0, 3).join(" ") === "plugin marketplace add"                  ) {
			if (failNew && args[3]?.endsWith("0.2.7")) throw new Error("new registration failed");
			source = args[3];
			return { stdout: "" };
		}
		if (command === "plugin add boxbox@boxbox-plugins"                           ) { plugin = true; return { stdout: "" }; }
		throw new Error(`unexpected call: ${command}`);
	};
	return { calls, invoke, state: () => ({ source, plugin }) };
}

test("owned versioned Codex registration transitions to the new installer root", () => {
	const value        = fixture          ()                                     ;
	const host         = harness          (value.previous                      ) ;
	const registration = codexRegistration(value.current, metadata, host.invoke) ;
	registration.preflight();
	registration.transition();
	expect(host.state()).toEqual({ source: value.current, plugin: true });
	expect(host.calls).toContainEqual(["plugin", "marketplace", "remove", "boxbox-plugins"]);
});

test("failed Codex transition restores the owned previous registration", () => {
	const value        = fixture          ()                                     ;
	const host         = harness          (value.previous, true, true          ) ;
	const registration = codexRegistration(value.current, metadata, host.invoke) ;
	registration.preflight();
	expect(() => registration.transition()).toThrow("new registration failed");
	expect(host.state()).toEqual({ source: value.previous, plugin: true });
});

test("foreign Codex marketplace sources are refused before mutation", () => {
	const value   = fixture()                                 ;
	const foreign = join   (value.base, "outside", "foreign") ;
	mkdirSync(foreign, { recursive: true });
	writeFileSync(join(foreign, "bundle.json"), JSON.stringify(metadata));
	const host         = harness          (foreign                             ) ;
	const registration = codexRegistration(value.current, metadata, host.invoke) ;
	expect(() => registration.preflight()).toThrow("not owned");
	expect(host.calls).toHaveLength(1);
});

test("a scoped Codex list discovers the registered plugin even without an installation", () => {
	const value = fixture();
	for (const previous of [undefined, value.current, value.previous]) {
		const host         = harness          (previous, false                     ) ;
		const registration = codexRegistration(value.current, metadata, host.invoke) ;
		registration.preflight();
		registration.transition();
		expect(host.state()).toEqual({ source: value.current, plugin: true });
		expect(host.calls.at(-1)).toEqual(["plugin", "list", "--marketplace", metadata.marketplace, "--available", "--json"]);
	}
});

test("disabled, shared, remote or inconsistent Codex registrations stop before mutation", () => {
	const value = fixture()                                                                                                                       ;
	const host  = harness(value.previous)                                                                                                         ;
	const entry = JSON.parse(host.invoke(["plugin", "list", "--marketplace", metadata.marketplace, "--available", "--json"]).stdout).installed[0] ;
	for (const listing of [
		{ installed : [{ ...entry, enabled: false }]                                                   , available : []                                     },
		{ installed : [entry]                                                                          , available : [{ pluginId: "other@boxbox-plugins" }] },
		{ installed : [{ ...entry, marketplaceSource: { sourceType: "git", source: value.previous } }] , available : []                                     },
		{ installed : [{ ...entry, source: { source: "local", path: value.base } }]                    , available : []                                     },
		{ installed : [entry]                                                                                                                               },
	]) {
		const calls: string[][] = [];
		const registration = codexRegistration(value.current, metadata, (args: string[]) => {
			calls.push(args);
			return { stdout: JSON.stringify(listing) };
		});
		expect(() => registration.preflight()).toThrow();
		expect(calls).toEqual([["plugin", "list", "--marketplace", metadata.marketplace, "--available", "--json"]]);
	}
});

test("Codex must report the requested version after the add command succeeds", () => {
	const value        = fixture          ()                                                              ;
	const host         = harness          (undefined, false                                             ) ;
	const registration = codexRegistration(value.current, { ...metadata, version: "0.3.0" }, host.invoke) ;
	registration.preflight();
	expect(() => registration.transition()).toThrow("did not confirm");
});

test("Windows catalog paths resolve full drive roots and short aliases before comparison", () => {
	const canonical      = String.raw`C:\Users\runneradmin\AppData\Local\BoxBox\Codex\0.3.0-rc.8`     ;
	const short          = String.raw`C:\Users\RUNNER~1\AppData\Local\BoxBox\Codex\0.3.0-rc.8`        ;
	const extended       = String.raw`\\?\C:\Users\runneradmin\AppData\Local\BoxBox\Codex\0.3.0-rc.8` ;
	const seen: string[] = []                                                                         ;
	const resolveExisting = (path: string) => {
		seen.push(path);
		return canonical;
	};
	expect(registrationPath(short, true, resolveExisting)     ).toBe   (canonical        ) ;
	expect(registrationPath(extended, true, resolveExisting)  ).toBe   (canonical        ) ;
	expect(seen                                               ).toEqual([short, extended]) ;
	expect(() => registrationPath("C:", true, resolveExisting)).toThrow("absolute"       ) ;
});
