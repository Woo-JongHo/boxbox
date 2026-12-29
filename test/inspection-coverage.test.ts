import      { expect, test    } from "bun:test"                          ;
import      {
              mkdtempSync   ,
              readFileSync  ,
              realpathSync  ,
              rmSync        ,
              writeFileSync
                              } from "node:fs"                           ;
import      { tmpdir          } from "node:os"                           ;
import      { join            } from "node:path"                         ;
import      { fileURLToPath   } from "node:url"                          ;

import type { FileResult      } from "@/engine/contracts/file-result.ts" ;

interface CatalogCase {
	readonly id       : string                                    ;
	readonly language : "typescript" | "python" | "json" | "yaml" ;
	readonly source   : string                                    ;
}

type Coverage = "groups-detected" | "limited" | "no-groups-detected";
type Observation = [caseId: string, coverage: Coverage, unsupported: number, fixableKind: string | null];

const catalog = JSON.parse(readFileSync(new URL("../product/rules/patterns/catalog.json", import.meta.url), "utf8")) as {
	readonly families: readonly { readonly cases: readonly CatalogCase[] }[];
};
const cases     = new Map(catalog.families.flatMap(family => family.cases.map(example => [example.id, example] as const))) ;
const cli       = fileURLToPath(new URL("../product/packages/cli/entry.ts", import.meta.url))                              ;
const extension = { typescript: "ts", python: "py", json: "json", yaml: "yaml" } as const                                  ;

// Each outcome describes this exact sample. Other cases in the family retain their design-only catalog status.
const observations: Observation[] = [
	["imports-side-effect-role", "no-groups-detected", 0, null],
	["declarations-call-layer", "groups-detected", 0, "declaration-equals"],
	["signatures-python-def", "no-groups-detected", 0, null],
	["calls-ts-envelope", "groups-detected", 0, "declaration-call-envelope"],
	["branches-python-if", "limited", 1, null],
	["members-documentation-gap", "no-groups-detected", 0, null],
	["records-array-vs-scalar", "no-groups-detected", 0, null],
	["expressions-ternary", "groups-detected", 0, "declaration-equals"],
	["documents-yaml-block-scalar", "limited", 1, null],
];

function inspect(source: string, file: string) {
	const root = mkdtempSync(join(realpathSync(tmpdir()), "boxbox-coverage-"));
	try {
		const path = join(root, file);
		writeFileSync(path, source);
		const result = Bun.spawnSync([process.execPath, cli, "check", "--source", "--file", file, "--json"], {
			cwd: root,
			env: { ...process.env, XDG_CONFIG_HOME: root },
		});
		expect(result.stderr.toString()).toBe("");
		expect(readFileSync(path, "utf8")).toBe(source);

		const report = JSON.parse(result.stdout.toString()) as {
			readonly coverage : Coverage                    ;
			readonly syntax   : { readonly status: string } ;
			readonly results  : readonly FileResult[]       ;
		};
		expect(report.syntax.status).toBe("valid");
		const [inspected] = report.results;
		if (!inspected) throw new Error("Missing inspection result");

		return {
			coverage    : report.coverage                                              ,
			findings    : inspected.groups.map(({ kind, state }) => ({ kind, state })) ,
			unsupported : inspected.unsupported?.length ?? 0                           ,
			exit        : result.exitCode                                              ,
		};
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}

test.each(observations)("retains public coverage for %s", (caseId, coverage, unsupported, fixableKind) => {
	const example = cases.get(caseId);
	if (!example) throw new Error(`Missing catalog case ${caseId}`);

	const actual   = inspect(example.source + "\n", `${caseId}.${extension[example.language]}`)     ;
	const findings = fixableKind === null ? [] : [{ kind: fixableKind, state: "FIXABLE" as const }] ;
	expect(actual).toEqual({ coverage, findings, unsupported, exit: findings.length ? 1 : 0 });
});

test("reports supported CSS groups alongside unsupported declarations", () => {
	const source = readFileSync(new URL("fixtures/css/mixed.css", import.meta.url), "utf8") ;
	const actual = inspect     (source, "mixed.css"                                       ) ;

	expect(actual).toEqual({
		coverage    : "limited" ,
		findings    : [
			{ kind: "css-declaration", state: "FIXABLE" },
			{ kind: "css-declaration", state: "FIXABLE" },
		],
		unsupported : 2         ,
		exit        : 1         ,
	});
});
