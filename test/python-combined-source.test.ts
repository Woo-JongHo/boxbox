import { expect, test  } from "bun:test"  ;
import {
         mkdtempSync ,
         readFileSync,
         rmSync      ,
         writeFileSync
                       } from "node:fs"   ;
import { tmpdir        } from "node:os"   ;
import { join          } from "node:path" ;

const entry = join(import.meta.dir, "../product/packages/cli/entry.ts");

const source = `def infer(data, frames, policy):
    for index in range(len(frames)):
        offsets = index - np.array([9, 6, 3, 0])
        mask = offsets >= 0
        offsets = np.where(mask, offsets, index)
        observation = {key: data[key][offsets] for key in keys}
        policy.act(observation)

def scan(index):
    data = load(index); frames = fog(data, index, 1.)
    clear = infer(data, data['rgb'], 2); hazy = infer(data, frames, 2)
    save(path, teacher=data['action'], clear=clear, fog=hazy)

rows.append(dict(
    step=k, time=k*.5, state=state.tolist(),
    action=action.tolist(), score=float(score)
))
source={
    'script':script_hash, 'contract':contract_hash,
    'result':result_hash, 'checkpoint':checkpoint_hash
}
`;

function suggestion(semanticKind: string, line: number) {
	return expect.objectContaining({ semanticKind, startLine: line, endLine: line, state: "SUGGEST", edits: 0 });
}

test("public source checks retain assignment coverage alongside packed call and mapping rows", () => {
	const root = mkdtempSync(join(tmpdir(), "boxbox-combined-")) ;
	const file = join       (root, "sample.py"                 ) ;

	const args = ["check", "--source", "--file", "sample.py", "--json"];

	try {
		writeFileSync(file, source);

		for (const flags of [[], ["--authoring"]]) {
			const run = Bun.spawnSync([process.execPath, entry, ...args, ...flags], {
				cwd: root,
				env: { ...process.env, XDG_CONFIG_HOME: join(root, "user") },
			});

			expect(run.exitCode, run.stderr.toString()).toBe(1);
			expect(readFileSync(file, "utf8")).toBe(source);

			const report = JSON.parse(run.stdout.toString()) ;
			const result = report.results[0]                 ;

			expect(report.formatReadiness.approvalEligible        ).toBe                  (false            ) ;
			expect(report.authoringReadiness.status               ).toBe                  ("review-required") ;
			expect(report.authoringReadiness.unresolved.structural).toBeGreaterThanOrEqual(7                ) ;

			const { statements, grouped, single, unsupported } = result.assignmentCoverage;

			expect(statements).toBe(9);
			expect(grouped + single + unsupported).toBe(statements);
			expect(result.groups).toEqual(expect.arrayContaining([
				expect.objectContaining({ semanticKind: "assignments", startLine: 3, endLine: 6, axes: ["name", "equal", "expression-value"] }),
				suggestion("semicolon-statements", 10),
				suggestion("semicolon-statements", 11),
				suggestion("compact-keyword-call", 12),
				suggestion("compact-keyword-call", 15),
				suggestion("compact-keyword-call", 16),
				suggestion("compact-dictionary"  , 19),
				suggestion("compact-dictionary"  , 20),
			]));
		}
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
}, 60_000);
