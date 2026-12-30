import { previewStructure } from "@/engine/inspection/planning/structure-preview.ts";

const [file, ...extra] = process.argv.slice(2);
if (!file || extra.length) throw new Error("Expected one repository-relative TypeScript file");

console.log(JSON.stringify(await previewStructure(process.cwd(), file), null, 2));
