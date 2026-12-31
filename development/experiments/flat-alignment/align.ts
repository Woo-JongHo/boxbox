import { readFileSync, writeFileSync } from "node:fs";

/** Allocate once so every replay measures the same column planning and byte rendering work. */
export function createKernel(input: Buffer, exact = true) {
	const words = new Uint32Array(input.buffer, input.byteOffset, Math.floor(input.length / 4));
	if (words[0] !== 0x31415842) throw new Error("Invalid replay header");

	const groups  = words[1];
	const rows    = words[2];
	const cells   = words[3];
	const pool    = input.subarray(words[4] * 4);
	const output  = new Uint8Array(words[5]);
	const columns = new Uint32Array(words[6]);
	const widths  = new Uint32Array(words[6]);
	const targets = new Uint32Array(words[7]);

	function run(): number {
		let pos = 0;

		for (let g = 8; g < 8 + groups * 4; g += 4) {
			const first    = rows + words[g] * 5;
			const rendered = words[g + 1];
			const total    = words[g + 2];
			const body     = words[g + 3];
			const split    = (words[first + 1] & 0x80000000) !== 0;

			for (let i = 0; i < total; i++) columns[i] = words[first + i * 5 + 4];

			for (let j = 0; j < body; j++) {
				let max = 0;

				for (let i = 0; i < total; i++) {
					const row   = first + i * 5               ;
					const count = words[row + 1] & 0x7fffffff ;
					if (j >= count) continue;

					const cell  = cells + (words[row] + j) * 8  ;
					const start = columns[i] + words[cell + 2]  ;
					const width = words[cell + 4 + (start & 3)] ;

					columns[i] = start;
					widths[i] = width;
					if (j + 1 < count && width > max) max = width;
				}

				targets[j] = max;
				for (let i = 0; i < total; i++) {
					const row   = first + i * 5               ;
					const count = words[row + 1] & 0x7fffffff ;
					if (j >= count) continue;

					const cell = cells + (words[row] + j) * 8;

					columns[i] += j + 1 < count && words[cell + 3] ? max : widths[i];
				}
			}

			let terminal = 0;
			if (split) {
				for (let i = 0; i < total; i++) terminal = Math.max(terminal, columns[i]);
			}

			for (let i = 0; i < rendered; i++) {
				const row    = first + i * 5               ;
				const count  = words[row + 1] & 0x7fffffff ;
				const indent = words[row + 2]              ;
				let column   = words[row + 4]              ;
				let cell     = cells + words[row] * 8      ;

				for (let k = 0; k < words[row + 3]; k++) output[pos++] = pool[indent + k];
				for (let j = 0; j < count; j++, cell += 8) {
					const offset = words[cell    ] ;
					const length = words[cell + 1] ;
					const gap    = words[cell + 2] ;

					column += gap;
					for (let k = 0; k < gap; k++) output[pos++] = 32;
					for (let k = 0; k < length; k++) output[pos++] = pool[offset + k];

					const width = words[cell + 4 + (column & 3)];
					const span  = j + 1 < count && words[cell + 3] ? targets[j] : width;

					for (let k = width; k < span; k++) output[pos++] = 32;
					column += span;
				}

				if (split) {
					const offset = words[cell];
					const length = words[cell + 1];
					const gap    = terminal - column + words[cell + 2];

					for (let k = 0; k < gap; k++) output[pos++] = 32;
					for (let k = 0; k < length; k++) output[pos++] = pool[offset + k];
				}

				output[pos++] = 10;
			}
		}

		if (pos > output.length || (exact && pos !== output.length)) throw new Error(`Expected ${output.length} bytes, wrote ${pos}`);

		return pos;
	}

	return { run, output };
}

if (import.meta.main) {
	const count = Number(process.argv[3]);
	if (!Number.isSafeInteger(count) || count < 0) throw new Error("Expected FILE COUNT");

	const { run, output } = createKernel(readFileSync(process.argv[2]));

	if (count === 0) {
		run();
		writeFileSync(1, output);
	} else {
		for (let i = 0; i < 10; i++) run();

		let checksum = 0                 ;
		const start  = performance.now() ;

		for (let i = 0; i < count; i++) {
			run();
			checksum ^= output[i % output.length];
		}

		const mean = (performance.now() - start) / count;
		let digest = 2166136261;

		for (const byte of output) digest = Math.imul(digest ^ byte, 16777619);

		Object.assign(globalThis, { replayChecksum: checksum });
		console.log(mean, digest >>> 0);
	}
}
