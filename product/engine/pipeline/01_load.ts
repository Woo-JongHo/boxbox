import      { readFileSync, realpathSync } from "node:fs"                             ;
import      { relative, resolve          } from "node:path"                           ;
import      { escapesRoot                } from "@/engine/rules/registry/registry.ts" ;
import      { PipelineSafetyError        } from "@/engine/results/recovery.ts"        ;

export function targetOf(root: string, file: string): { readonly absolute: string; readonly display: string } {
	const absoluteRoot = realpathSync(resolve(root));
	const absolute     = resolve(absoluteRoot, file);
	const display      = relative(absoluteRoot, absolute).replaceAll("\\", "/");
	if (display === "" || escapesRoot(display)) throw new PipelineSafetyError(`file escapes project root: ${file}`);
	const physical = relative(absoluteRoot, realpathSync(absolute)).replaceAll("\\", "/");
	if (escapesRoot(physical)) throw new PipelineSafetyError(`file resolves outside project root: ${file}`);
	return { absolute, display };
}

export function readUtf8(file: string): string {
	return decodeUtf8(readFileSync(file));
}

export function decodeUtf8(raw: Buffer, message = "input is not valid UTF-8"): string {
	const text = raw.toString("utf8") ;
	if (!Buffer.from(text, "utf8").equals(raw)) throw new PipelineSafetyError(message);
	return text;
}
