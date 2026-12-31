import      { spawnSync                            } from "node:child_process" ;
import      { createHash                           } from "node:crypto"        ;
import      { chmodSync, cpSync, mkdirSync, rmSync } from "node:fs"            ;
import      { resolve                              } from "node:path"          ;

import      { preparePublicPreset                  } from "./public-preset.ts" ;

const root         = resolve            (import.meta.dir, ".."                              , "..") ;
const template     = resolve            (root           , "product/packages/cli"                  ) ;
const output       = resolve            (root           , "dist/cli"                              ) ;
const preset       = resolve            (root           , "product/rules/presets/recommended"     ) ;
const publicPreset = preparePublicPreset(preset                                                   ) ;

function git(args: readonly string[]): string {
	const child = spawnSync("git", args, { cwd: root, encoding: "utf8", timeout: 30_000 });
	if (child.error) throw child.error;
	if (child.status !== 0) throw new Error(`git failed: ${child.stderr}`);

	return child.stdout.trim();
}

rmSync(output, { recursive: true, force: true });
mkdirSync(resolve(output, "dist"), { recursive: true });

cpSync(resolve(template, "README.md"), resolve(output, "README.md"));
cpSync(resolve(root, "LICENSE"), resolve(output, "LICENSE"));
const bundledPackages = [
	{ name : "ws"            , version : "8.23.4" , license : "MIT"          },
	{ name : "yaml"          , version : "2.9.1"  , license : "ISC"          },
	{ name : "postcss"       , version : "8.5.34" , license : "MIT"          },
	{ name : "nanoid"        , version : "3.3.20" , license : "MIT"          },
	{ name : "picocolors"    , version : "1.1.1"  , license : "ISC"          },
	{ name : "source-map-js" , version : "1.3.0"  , license : "BSD-3-Clause" },

	{ name : "java-parser"               , version : "3.0.1"   , license : "Apache-2.0"                                 },
	{ name : "chevrotain"                , version : "11.0.3"  , license : "Apache-2.0"                                 },
	{ name : "@chevrotain/cst-dts-gen"   , version : "11.0.3"  , license : "Apache-2.0"                                 },
	{ name : "@chevrotain/gast"          , version : "11.0.3"  , license : "Apache-2.0"                                 },
	{ name : "@chevrotain/regexp-to-ast" , version : "11.0.3"  , license : "Apache-2.0"                                 },
	{ name : "@chevrotain/types"         , version : "11.0.3"  , license : "Apache-2.0"                                 },
	{ name : "@chevrotain/utils"         , version : "11.0.3"  , license : "Apache-2.0"                                 },
	{ name : "chevrotain-allstar"        , version : "0.3.1"   , license : "MIT"                                        },
	{ name : "lodash"                    , version : "4.17.21" , license : "MIT"                                        },
	{ name : "lodash-es"                 , version : "4.17.21" , license : "MIT"                                        },
	{ name : "lodash-es"                 , version : "4.18.1"  , license : "MIT"         , parent: "chevrotain-allstar" },
] as const;
const notices: string[] = [];
for (const bundled of bundledPackages) {
	const modules   = "parent" in bundled ? resolve(root, "node_modules", bundled.parent, "node_modules") : resolve(root, "node_modules");
	const directory = resolve(modules, bundled.name);
	const manifest  = await Bun.file(resolve(directory, "package.json")).json() as { readonly version: string; readonly license: string };
	if (manifest.version !== bundled.version || manifest.license !== bundled.license) throw new Error(`unexpected bundled ${bundled.name} license identity: ${manifest.version} ${manifest.license}`);
	const plain   = Bun.file(resolve(directory, "LICENSE"));
	const license = await (await plain.exists() ? plain : Bun.file(resolve(directory, "LICENSE.txt"))).text();
	notices.push(`${bundled.name} ${manifest.version} (${manifest.license})\n\n${license.trimEnd()}`);
}
await Bun.write(resolve(output, "THIRD_PARTY_NOTICES"), `${notices.join("\n\n---\n\n")}\n`);
const manifest = await Bun.file(resolve(template, "package.json")).json() as Record<string, unknown>;
manifest.version = (await Bun.file(resolve(root, "package.json")).json() as { version: string }).version;
await Bun.write(resolve(output, "package.json"), JSON.stringify(manifest, null, "\t") + "\n");
const packagedPreset = resolve(output, "rules/presets/recommended");
mkdirSync(packagedPreset, { recursive: true });
for (const file of publicPreset) {
	const destination = resolve(packagedPreset, file.path);
	mkdirSync(resolve(destination, ".."), { recursive: true });
	await Bun.write(destination, file.text);
}

const analyzer = await Bun.file(resolve(root, "product/engine/languages/python/02_parse/analyze.py")).text();
const build = await Bun.build({
	define      : { BOXBOX_EMBEDDED_PYTHON_ANALYZER: JSON.stringify(analyzer) } ,
	entrypoints : [resolve(template, "entry.ts")]                               ,
	outdir      : resolve(output, "dist")                                       ,
	target      : "node"                                                        ,
	format      : "esm"                                                         ,
	external    : ["typescript", "typescript/*"]                                ,
	minify      : false                                                         ,
	sourcemap   : "none"                                                        ,
	naming      : "cli.js"                                                      ,
});
if (!build.success) throw new Error(build.logs.map(log => log.message).join("\n"));

const bundlePath = resolve(output, "dist/cli.js")    ;
const bundle     = await Bun.file(bundlePath).text() ;
if (!bundle.startsWith("#!/usr/bin/env node")) throw new Error("public CLI bundle is missing its Node shebang");
for (const forbidden of ["Bun.", "bun:", "@/", root, "internal-runner", "00_normalize-imports", "01_expand-interface-members", "08_wrap-conditions", "09_function-map", "10_observe-shapes"]) {
	if (bundle.includes(forbidden)) throw new Error(`public CLI artifact contains forbidden runtime reference: ${forbidden}`);
}
if (!bundle.includes("yaml@2.9.1")) throw new Error("public CLI bundle is missing the statically bundled yaml parser identity");
if (!bundle.includes("postcss@8.5.34")) throw new Error("public CLI bundle is missing the statically bundled postcss parser identity");
if (!bundle.includes("java-parser@3.0.1")) throw new Error("public CLI bundle is missing the bundled Java parser identity");
chmodSync(bundlePath, 0o755);
const provenance = {
	schemaVersion : 1                                                                                                ,
	cliSha256     : createHash("sha256").update(Buffer.from(await Bun.file(bundlePath).arrayBuffer())).digest("hex") ,
	source        : {
		commit     : git(["rev-parse", "HEAD"])                                           ,
		ref        : process.env.GITHUB_REF ?? git(["rev-parse", "--abbrev-ref", "HEAD"]) ,
		repository : process.env.GITHUB_REPOSITORY ?? null                                ,
		dirty      : git(["status", "--porcelain"]).length > 0                            ,
	},
};
await Bun.write(resolve(output, "provenance.json"), JSON.stringify(provenance, null, "\t") + "\n");

console.log(output);
