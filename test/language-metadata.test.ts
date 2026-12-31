import      { afterEach, expect, test } from "bun:test"                                          ;
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import      { tmpdir                  } from "node:os"                                           ;
import      { join                    } from "node:path"                                         ;
import      { PUBLIC_LANGUAGES        } from "@/engine/contracts/language.ts"                    ;
import { LANGUAGE_METADATA, buildLanguageExtensions, isPublicLanguage } from "@/engine/contracts/language-metadata.ts";
import      { adapters                } from "@/engine/pipeline/languages.ts"                    ;
import      { sessionExtensions       } from "@/engine/inspection/context/session-extensions.ts" ;
import      { selectProjectTargets    } from "@/engine/workflow/project-files.ts"                ;
import      { authoringGuideScope     } from "@/engine/workflow/session/scope.ts"                ;

const roots: string[] = [];
function workspace(): string {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "boxbox-language-metadata-")));
	roots.push(root);
	return root;
}
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

test("public language metadata and adapter registrations have exactly the public IDs", () => {
	expect(Object.keys(LANGUAGE_METADATA).sort()).toEqual([...PUBLIC_LANGUAGES].sort());
	expect(Object.keys(adapters).sort()).toEqual([...PUBLIC_LANGUAGES].sort());
});

test("the metadata builder rejects duplicate extensions across and within languages", () => {
	expect(() => buildLanguageExtensions({ ...LANGUAGE_METADATA, python: { extensions: [".ts"] } })).toThrow("duplicate language extension: .ts");
	expect(() => buildLanguageExtensions({ ...LANGUAGE_METADATA, python: { extensions: [".py", ".py"] } })).toThrow("duplicate language extension: .py");
});

test("project discovery resolves every metadata extension including uppercase names", () => {
	const root     = workspace();
	const expected = [...buildLanguageExtensions(LANGUAGE_METADATA)].map(([extension, language], index) => ({ file: `${index}${extension.toUpperCase()}`, language }));
	for (const target of expected) writeFileSync(join(root, target.file), "");
	writeFileSync(join(root, "ignored.js"), "");
	expect(selectProjectTargets(root, ["."])).toEqual(expected.sort((left, right) => left.file.localeCompare(right.file)));
	expect(() => selectProjectTargets(root, ["ignored.js"])).toThrow("unsupported project target");
});

test("session authoring accepts public IDs and retains the automatic-check subset", () => {
	const root = workspace();
	mkdirSync(join(root, ".boxbox"));
	mkdirSync(join(root, "scripts"));
	const launcher = join(root, "scripts/boxbox");
	writeFileSync(launcher, "");
	const previousRoot = process.env.PLUGIN_ROOT;
	process.env.PLUGIN_ROOT = root;
	try {
		for (const language of PUBLIC_LANGUAGES) {
			expect(isPublicLanguage(language)).toBe(true);
			expect(authoringGuideScope(root, "Bash", { command: `"${launcher}" guide --file future.ts --language ${language} --authoring` })).toBe(root);
		}
		for (const language of ["javascript", "TypeScript", "", "toString"]) {
			expect(isPublicLanguage(language)).toBe(false);
			expect(authoringGuideScope(root, "Bash", { command: `"${launcher}" guide --file future.ts --language ${language} --authoring` })).toBeUndefined();
		}
	} finally {
		if (previousRoot === undefined) delete process.env.PLUGIN_ROOT;
		else process.env.PLUGIN_ROOT = previousRoot;
	}
	expect([...sessionExtensions]).toEqual([".ts", ".tsx", ".mts", ".cts", ".py", ".json", ".yaml", ".yml", ".java"]);
});
