import      { afterEach, beforeEach, expect, test } from "bun:test"                                              ;
import      {
              existsSync,
              mkdirSync,
              mkdtempSync,
              readFileSync,
              rmSync,
              symlinkSync,
              writeFileSync,
                                                  } from "node:fs"                                               ;
import      { tmpdir                              } from "node:os"                                               ;
import      { join                                } from "node:path"                                             ;
import      { structurePreferences                } from "@/engine/inspection/planning/structure-preferences.ts" ;

const previous = process.env.XDG_CONFIG_HOME ;
let root    : string                         ;
let project : string                         ;
let user    : string                         ;

beforeEach(() => {
	root                        = mkdtempSync(join(tmpdir(), "boxbox-preferences-"))              ;
	process.env.XDG_CONFIG_HOME = join(root, "user")                                              ;
	user                        = join(process.env.XDG_CONFIG_HOME, "boxbox", "preferences.json") ;
	project                     = join(root, ".boxbox", "preferences.json")                       ;
});

afterEach(() => {
	if (previous === undefined) delete process.env.XDG_CONFIG_HOME;
	else process.env.XDG_CONFIG_HOME = previous;

	rmSync(root, { recursive: true, force: true });
});

function write(file: string, rules: Record<string, string>) {
	mkdirSync(join(file, ".."), { recursive: true });
	writeFileSync(file, JSON.stringify({ schema: 1, semantics: 1, rules }));
}

test("structure defaults are read only and project overrides are per rule", async () => {
	const defaults = await structurePreferences(root);
	expect(defaults.semantics               ).toBe         (2                                                  ) ;
	expect(defaults.rules                   ).toMatchObject({ "if-block": "suggest", "arrow-block": "suggest" }) ;
	expect(existsSync(join(root, ".boxbox"))).toBe         (false                                              ) ;
	expect(existsSync(join(root, "user"))   ).toBe         (false                                              ) ;

	write(user, { "if-block": "off", "arrow-block": "off" });
	write(project, { "if-block": "suggest" });

	const legacy = await structurePreferences(root);
	expect(legacy.semantics).toBe(1);
	expect(legacy.rules).toMatchObject({ "if-block": "suggest", "arrow-block": "off", "compound-condition": "off" });
});

test("an incompatible user layer cannot be hidden or rewritten by the project", async () => {
	write(project, { "if-block": "suggest" });
	write(user, {});

	for (const raw of [
		"{",
		'{"schema":2,"semantics":1,"rules":{}}',
		'{"schema":1,"semantics":3,"rules":{}}',
		'{"schema":1,"semantics":1,"rules":[]}',
		'{"schema":1,"semantics":1,"rules":{},"write":true}',
		'{"schema":1,"semantics":1,"rules":{"unknown":"off"}}',
		'{"schema":1,"semantics":1,"rules":{"if-block":"auto"}}',
		'{"schema":1,"semantics":1,"rules":{"if-block":"off","if-block":"suggest"}}',
	]) {
		writeFileSync(user, raw);

		await expect(structurePreferences(root)).rejects.toThrow(user);
		expect(readFileSync(user, "utf8")).toBe(raw);
	}
});

test("project symlinks cannot redirect preference reads", async () => {
	write(user, {});
	mkdirSync(join(root, ".boxbox"));
	symlinkSync(user, project);

	await expect(structurePreferences(root)).rejects.toThrow("regular file");

	rmSync(join(root, ".boxbox"), { recursive: true });
	symlinkSync(join(user, ".."), join(root, ".boxbox"));

	await expect(structurePreferences(root)).rejects.toThrow("real directory");
});

test("mixed semantics stop preview without rewriting either layer", async () => {
	write(user, {});
	write(project, {});
	const upgraded = JSON.stringify({ schema: 1, semantics: 2, rules: { "compound-condition": "off" } });
	writeFileSync(project, upgraded);
	await expect(structurePreferences(root)).rejects.toThrow("versions differ");
	expect(readFileSync(project, "utf8")).toBe(upgraded);
	writeFileSync(user, upgraded);
	expect((await structurePreferences(root)).rules["compound-condition"]).toBe("off");
});
