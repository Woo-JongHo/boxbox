import      {
              existsSync           ,
              mkdirSync            ,
              readFileSync         ,
              writeFileSync
                                     } from "node:fs"                                           ;
import      { isAbsolute, join       } from "node:path"                                         ;

import      { prepareConnection      } from "@/engine/workflow/connection/ready.ts"             ;
import      { runDynamicSessionEvent } from "@/engine/workflow/session/dynamic.ts"              ;
import      { runSessionEvent        } from "@/engine/workflow/session/events.ts"               ;
import type { Inspection             } from "@/engine/inspection/context/session-inspection.ts" ;
import type { LifecycleHookOptions   } from "@/engine/workflow/session/events.ts"               ;

import type { SessionInput           } from "@/engine/workflow/session/state.ts"                ;

function readSessionInput(): SessionInput {
	const input = JSON.parse(readFileSync(0, "utf8"));
	return {
		id        : input.session_id                            ,
		event     : input.hook_event_name                       ,
		prompt    : input.prompt                                ,
		cwd       : input.cwd                                   ,
		project   : process.env.CLAUDE_PROJECT_DIR || input.cwd ,
		tool      : input.tool_name                             ,
		toolInput : input.tool_input                            ,
		toolId    : input.tool_use_id                           ,
		remote    : input.tool_target_is_remote === true        ,
	};
}

/** The host event each hook mode answers; one table so the dispatcher and the installer cannot disagree. */
const HOOK_EVENTS = [
	["SessionStart", "session"],
	["PreToolUse"  , "pre"    ],
	["PostToolUse" , "post"   ],
	["Stop"        , "stop"   ],
	["UserPromptSubmit", "approval"],
] as const;

function rootOf(args: readonly string[]): string {
	if (args.length !== 2 || args[0] !== "--root" || !isAbsolute(args[1] ?? "")) throw new Error("Expected --root <absolute-path>");
	return args[1]!;
}

export async function lifecycleHook(args: readonly string[], inspect: Inspection, options: LifecycleHookOptions & { readonly version?: string } = {}): Promise<number> {
	const registration = HOOK_EVENTS.find(([, name]) => name === args[0]);
	if (!registration) throw new Error("Expected session|pre|post|stop|approval");

	const [event, mode] = registration;

	const dynamic = args.length === 2 && args[1] === "--dynamic"                    ;
	const root    = !dynamic && args.length > 1 ? rootOf(args.slice(1)) : undefined ;
	const response = mode === "session"
		? prepareConnection(root, readSessionInput, options.version, dynamic)
		: dynamic || mode === "pre"
			? await runDynamicSessionEvent(mode, event, readSessionInput(), inspect, options)
			: await runSessionEvent(mode, event, root, readSessionInput, inspect, options);
	console.log(JSON.stringify({
		...(response.systemMessage === undefined ? {} : { systemMessage: response.systemMessage }),
		...(response.context === undefined ? {} : { hookSpecificOutput: { hookEventName: event, additionalContext: response.context } })
	}));
	return 0;
}

export function installHooks(args: readonly string[]): number {
	if (args[0] !== "install" || !["codex", "claude"].includes(args[1] ?? "")) throw new Error("Expected hooks install codex|claude --root <absolute-path>");
	const root = rootOf(args.slice(2)) ;
	const host = args[1]               ;

	const folder = join(root  , host === "codex" ? ".codex"     : ".claude"      ) ;
	const path   = join(folder, host === "codex" ? "hooks.json" : "settings.json") ;

	const document = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};

	const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";

	const entry = process.argv[1]!;

	const prefix = `${quote(process.execPath)} ${quote(entry)}`;
	document.hooks ??= {};
	for (const [event, mode] of HOOK_EVENTS) {
		if (mode === "pre") continue; // Explicit-root legacy registration retains its established baseline contract.
		const list    = document.hooks[event] ?? []                    ;
		const command = `${prefix} hook ${mode} --root ${quote(root)}` ;

		if (!list.some((item: any) =>
			item.hooks?.some((hook: any) => hook.command === command)
		)) list.push({
			...(event === "PostToolUse" ? { matcher: "^(Write|Edit|MultiEdit|apply_patch|Bash)$" } : {}),
			hooks: [{
				type    : "command" ,
				command             ,
				timeout : 120
			}]
		});

		document.hooks[event] = list;
	}
	mkdirSync(folder, { recursive: true });
	writeFileSync(path, JSON.stringify(document, null, 2) + "\n");
	console.log(JSON.stringify({ path, host, registered: true, trusted: false, nativeVerified: false, restartRequired: true }));
	return 0;
}
