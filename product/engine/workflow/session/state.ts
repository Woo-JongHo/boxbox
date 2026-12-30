import      { createHash, randomUUID          } from "node:crypto"                        ;
import      {
              existsSync           ,
              lstatSync            ,
              mkdirSync            ,
              readFileSync         ,
              readdirSync          ,
              renameSync           ,
              realpathSync         ,
              statSync             ,
              unlinkSync           ,
              writeFileSync
                                     } from "node:fs"                            ;
import      {
              dirname              ,
              isAbsolute           ,
              join                 ,
              relative             ,
              resolve              ,
              sep
                                     } from "node:path"                          ;
import      { projectScope                    } from "@/engine/workflow/session/scope.ts" ;
import      { communicationLevel, resolveMode } from "@/engine/operations/mode.ts"        ;

const plan   = "Before editing, state the goal and next step once. In Check, describe inspection only for BoxBox. Mention specific rules only after verifying them." ;
const result = "Finish once with verified results, distinguishing agent edits from engine changes."                                                                  ;
const detail = "Include one verified example if available and explain the relevant finding."                                                                         ;

const progress = {
	silent   : "Skip optional BoxBox updates. Surface only blocking errors, material verification gaps and required decisions." ,
	brief    : "Give one short opening sentence about the intended action. " + result                                           ,
	normal   : [plan, result].join(" ")                                                                                         ,
	detailed : [plan, result, detail].join(" ")                                                                                 ,
	learning : [plan, result, detail, "Explain why the rule helps and when it applies."].join(" ")                              ,
};

export const sessionInstruction = [
	"Handle routine BoxBox steps yourself without asking the user to invoke a skill, choose a mode or confirm a preview.",
	"For code changes, use the BoxBox skill launcher in the target project: mode --json.",
	"In auto or refactor, run guide --file <target> --authoring --brief --json before composing code, including new files.",
	"Compose the requested edits with the approved columns from the start.",
	"Reuse approved rules until the file or approvals change.",
	"Respect off and Align.",
	"In Check mode, carry out requested edits normally.",
	"BoxBox checks changes without rewriting source or directing authoring.",
	"Skip guidance for read-only tasks.",
	"In normal conversational progress, use the user's language.",
].join(" ");

export const authoringInstruction = [
	sessionInstruction,
	"For active BoxBox work only, merge updates into the task response.",
	"Skip background narration for off, quiet or read-only work.",
	"Keep routine checks quiet.",
	"Never repeat a plan on continuation or per file.",
	"Report new blockers or required decisions once.",
	"Always answer explicit requests.",
	progress[communicationLevel()],
].join(" ");

export type Workflow = "author" | "align" | "quiet";

export interface SessionInput {
	readonly id?        : unknown ;
	readonly event?     : unknown ;
	readonly prompt?    : unknown ;
	readonly cwd?       : unknown ;
	readonly project?   : unknown ;
	readonly tool?      : string  ;
	readonly toolInput? : unknown ;
	readonly toolId?    : unknown ;
	readonly remote?    : boolean ;
}

/** Use host plugin data when provided; direct CLI hooks fall back to project-local receipts. */
export function projectReceiptNamespace(root: string): string {
	const data = process.env.CLAUDE_PLUGIN_DATA || process.env.PLUGIN_DATA;
	if (!data) return join(root, ".boxbox/hooks");
	if (!isAbsolute(data)) throw new Error("Plugin data must be an absolute path");
	return resolve(data, "hooks", createHash("sha256").update(root).digest("hex").slice(0, 16));
}

export function missingPath(error: unknown): boolean {
	return   typeof error === "object"
		  && error        !== null
		  && "code" in error
		  && error.code   === "ENOENT";
}

export function existingPath(error: unknown): boolean {
	return   typeof error === "object"
		  && error        !== null
		  && "code" in error
		  && error.code   === "EEXIST";
}

function ensureRealDirectory(path: string, create: boolean): void {
	try {
		const status = lstatSync(path);
		if (!status.isDirectory() || status.isSymbolicLink()) throw new Error(`Unsafe receipt namespace: ${path}`);
		return;
	} catch (error) {
		if (!missingPath(error)) throw error;
	}
	if (!create) throw new Error(`Missing receipt namespace: ${path}`);
	try { mkdirSync(path, { mode: 0o700 }); }
	catch (error) { if (!existingPath(error)) throw error; }
	const status = lstatSync(path);
	if (!status.isDirectory() || status.isSymbolicLink()) throw new Error(`Unsafe receipt namespace: ${path}`);
}

function ensurePluginDataRoot(path: string): void {
	const missing: string[] = []   ;
	let current             = path ;
	for (;;) {
		try {
			const status = lstatSync(current);
			if (current === path) {
				if (!status.isDirectory() || status.isSymbolicLink()) throw new Error(`Unsafe receipt namespace: ${path}`);

				return;
			}
			if (!statSync(current).isDirectory()) throw new Error(`Plugin data ancestor must be a directory: ${current}`);
			break;
		} catch (error) {
			if (!missingPath(error)) throw error;
			missing.unshift(current);
			const parent = dirname(current);
			if (parent === current) throw new Error(`Missing plugin data ancestor: ${current}`);
			current = parent;
		}
	}
	for (const component of missing) ensureRealDirectory(component, true);
}

/** Where `stateDirectory` keeps a session baseline, computed without creating directories. */
export function baselinePath(root: string, id: string, data = pluginData()): string {
	return data && isAbsolute(data)
		? join(resolve(data), "hooks", createHash("sha256").update(root).digest("hex").slice(0, 16), id, "baseline.json")
		: join(root, ".boxbox", "hooks", id, "baseline.json");
}

/**
 * The host may move the hook cwd below the folder where the session started (for example into a nested repository).
 * Keep using that session's baseline from the nearest ancestor instead of reporting it missing; a session that never
 * started still has no baseline anywhere and fails as before.
 */
export function sessionRoot(root: string, id: string, data = pluginData()): string {
	for (let current = root; ; current = dirname(current)) {
		if (existsSync(baselinePath(current, id, data))) return current;
		if (dirname(current) === current) return root;
	}
}

export function stateDirectory(root: string, id: string, data = pluginData()): string {
	if (!statSync(root).isDirectory()) throw new Error(`Project root must be a directory: ${root}`);
	if (data && !isAbsolute(data)) throw new Error("Plugin data must be an absolute path");
	const base = data ? resolve(data) : join(root, ".boxbox")              ;
	if (data) ensurePluginDataRoot(base);
	else ensureRealDirectory(base, true);
	const hooks = join(base, "hooks");
	ensureRealDirectory(hooks, true);
	if (data) {
		const project = join(hooks, createHash("sha256").update(root).digest("hex").slice(0, 16));
		ensureRealDirectory(project, true);
		const directory = join(project, id);
		ensureRealDirectory(directory, true);

		return directory;
	}
	const directory = join(hooks, id);
	ensureRealDirectory(directory, true);

	return directory;
}

export const pluginData = (): string => process.env.CLAUDE_PLUGIN_DATA || process.env.PLUGIN_DATA || ""        ;

export function sessionKey(id: string): string {
	const data = pluginData();
	return data ? `${id}.${Buffer.from(resolve(data)).toString("base64url")}` : id;
}

/** Both callers pass a canonical workspace root. Resolve host data before testing containment. */
export function isExternalApprovalData(root: string, data: string): boolean {
	if (!data || !isAbsolute(data)) return false;
	const outside = relative(root, realpathSync(data));
	return outside === ".." || outside.startsWith(`..${sep}`) || isAbsolute(outside);
}

/** Look up an existing host session. Never put pending consent in project-controlled state. */
export function activeApprovalSession(start: string, key: string): { root: string; directory: string } {
	const parts = /^([a-f0-9]{64})\.([a-zA-Z0-9_-]+)$/u.exec(key);
	if (!parts) throw new Error("Approval requires a SessionStart key with host plugin data");
	const data = Buffer.from(parts[2]!, "base64url").toString("utf8");
	if (!isAbsolute(data)) throw new Error("Invalid approval session directory");

	const canonical = realpathSync(start);
	const dynamic   = registeredSessionRoots(canonical, parts[1]!, data).length > 0;
	const root      = dynamic ? projectScope(canonical) ?? canonical : sessionRoot(canonical, parts[1]!, data);
	if (resolveMode(root) === "off") throw new Error("Approval session is disabled in mode off");
	if (!isExternalApprovalData(root, data)) throw new Error("Approval data must be outside the workspace");
	if (dynamic) return { root, directory: registerSessionScope(root, parts[1]!, data) };
	const baseline = baselinePath(root, parts[1]!, data);
	if (!existsSync(baseline)) throw new Error("No matching active BoxBox session");
	const directory = stateDirectory(root, parts[1]!, data) ;
	const status    = lstatSync     (baseline             ) ;
	if (!status.isFile() || status.isSymbolicLink()) throw new Error("Unsafe approval session baseline");

	return { root, directory };
}

/** Scope markers are host-owned and bind an existing session to its canonical project path. */
export function registeredSessionRoots(root: string, id: string, data = pluginData()): string[] {
	if (!data) return lstatSync(join(dirname(baselinePath(root, id, data)), "registration.json"), { throwIfNoEntry: false })?.isFile() ? [root] : [];
	if (!isAbsolute(data)) throw new Error("Plugin data must be an absolute path");
	const hooks = join(data, "hooks");
	if (!existsSync(hooks)) return [];
	const roots: string[] = [];
	for (const entry of readdirSync(hooks, { withFileTypes: true })) {
		if (!entry.isDirectory() || !/^[a-f0-9]{16}$/u.test(entry.name)) continue;
		const directory = join(hooks, entry.name, id);
		if (!lstatSync(directory, { throwIfNoEntry: false })?.isDirectory()) continue;
		const marker = join     (directory, "registration.json"   ) ;
		const status = lstatSync(marker, { throwIfNoEntry: false }) ;
		if (!status?.isFile() || status.size > 65_536) continue;
		const candidate = JSON.parse(readFileSync(marker, "utf8")).root;
		if (typeof candidate !== "string" || !isAbsolute(candidate) || !existsSync(candidate)) continue;
		if (realpathSync(candidate) !== candidate || createHash("sha256").update(candidate).digest("hex").slice(0, 16) !== entry.name) continue;
		roots.push(candidate);
	}
	return roots;
}

export function registerSessionScope(root: string, id: string, data = pluginData()): string {
	const directory = stateDirectory(root, id, data);
	writePrivateFile(join(directory, "registration.json"), JSON.stringify({ root }));
	return directory;
}

export function readWorkflow(directory: string, fallback: Workflow = "quiet"): Workflow {
	const path   = join     (directory, "workflow"          ) ;
	const status = lstatSync(path, { throwIfNoEntry: false }) ;
	if (!status) return fallback;
	if (!status.isFile() || status.isSymbolicLink() || status.size > 6) return "quiet";
	const value = readFileSync(path, "utf8");
	return value === "author" || value === "align" ? value : "quiet";
}

export function writePrivateFile(path: string, content: string): void {
	const temporary = `${path}.${randomUUID()}.tmp`;
	writeFileSync(temporary, content, { flag: "wx", mode: 0o600 });
	try { renameSync(temporary, path); }
	finally { if (existsSync(temporary)) unlinkSync(temporary); }
}

export function sessionIdentity(given: string | undefined, input: SessionInput): { root: string; id: string } {
	if (!input.id) throw new Error("Missing session_id");

	// Claude keeps its session project fixed while payload cwd follows cd and worktree changes.
	const suppliedRoot = given ?? input.project;
	if (typeof suppliedRoot !== "string" || !isAbsolute(suppliedRoot)) throw new Error("Missing absolute cwd");

	const root = realpathSync(resolve(suppliedRoot));
	const id   = createHash("sha256").update(String(input.id)).digest("hex");
	return { root, id };
}
