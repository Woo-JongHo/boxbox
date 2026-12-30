import      { lstatSync, readFileSync } from "node:fs"                       ;
import      { join                    } from "node:path"                     ;
import      { userDataRoot            } from "@/engine/operations/config.ts" ;

type Preferences = Record<"if-block" | "arrow-block", "off" | "suggest">;

function record(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

type ReviewRule = "compound-condition" | "repeated-reference" | "declaration-boundary";
type Rules = Preferences & Record<ReviewRule, "off" | "suggest">;

function readLayer(directory: string): { semantics: 1 | 2; rules: Partial<Rules> } | undefined {
	const parent = lstatSync(directory, { throwIfNoEntry: false });
	if (!parent) return;
	if (!parent.isDirectory()) throw new Error(`${directory}: expected a real directory`);

	const file   = join     (directory, "preferences.json"  ) ;
	const status = lstatSync(file, { throwIfNoEntry: false }) ;
	if (!status) return;
	if (!status.isFile()) throw new Error(`${file}: expected a regular file`);

	const raw = readFileSync(file, "utf8");
	let value: unknown;
	try {
		value = JSON.parse(raw);
	} catch {
		throw new Error(`${file}: malformed JSON`);
	}

	if (!record(value) || value.schema !== 1 || (value.semantics !== 1 && value.semantics !== 2) || !record(value.rules))
		throw new Error(`${file}: expected structure preferences schema 1 and semantics 1 or 2`);

	const rules: Partial<Rules> = {};
	for (const [key, mode] of Object.entries(value.rules)) {
		const review = key === "compound-condition" || key === "repeated-reference" || key === "declaration-boundary";
		if (key !== "if-block" && key !== "arrow-block" && !(review && value.semantics === 2))
			throw new Error(`${file}: unknown rule ${key}`);
		if (mode !== "off" && mode !== "suggest") throw new Error(`${file}: unsupported preference for ${key}`);
		rules[key] = mode;
	}

	const keyCount = raw.match(/"\s*:/gu)?.length;
	if (Object.keys(value).length !== 3 || keyCount !== 3 + Object.keys(rules).length)
		throw new Error(`${file}: unknown or duplicate preference keys`);

	return { semantics: value.semantics, rules };
}

export async function structurePreferences(root: string) {
	const user    = readLayer(userDataRoot()       ) ;
	const project = readLayer(join(root, ".boxbox")) ;
	if (user && project && user.semantics !== project.semantics)
		throw new Error("Structure preference versions differ between user and project");

	const semantics = project?.semantics ?? user?.semantics ?? 2 ;
	const review    = semantics === 2 ? "suggest" : "off"        ;
	const rules: Rules = {
		"if-block"             : "suggest" ,
		"arrow-block"          : "suggest" ,
		"compound-condition"   : review    ,
		"repeated-reference"   : review    ,
		"declaration-boundary" : review    ,
		...user?.rules,
		...project?.rules,
	};
	return { semantics, rules };
}
