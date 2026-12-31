use std::{
    env, fs,
    hint::black_box,
    io::{self, Write},
    time::Instant,
};

const SPLIT: u32 = 1 << 31;

fn body_len(row: &[u32; 5]) -> usize {
    (row[1] & !SPLIT) as usize
}

fn padded(cell: &[u32; 8], width: u32, target: u32, continuing: bool) -> u32 {
    if continuing && cell[3] != 0 {
        target.max(width)
    } else {
        width
    }
}

struct Buffer<'a> {
    bytes: &'a mut [u8],
    pos: usize,
}

impl Buffer<'_> {
    fn spaces(&mut self, n: u32) {
        let end = self.pos + n as usize;
        self.bytes[self.pos..end].fill(b' ');
        self.pos = end;
    }

    fn copy(&mut self, pool: &[u8], offset: u32, len: u32) {
        let end = self.pos + len as usize;
        self.bytes[self.pos..end]
            .copy_from_slice(&pool[offset as usize..offset as usize + len as usize]);
        self.pos = end;
    }
}

struct Replay<'a> {
    words: Vec<u32>,
    pool: &'a [u8],
    columns: Vec<u32>,
    widths: Vec<u32>,
    targets: Vec<u32>,
    output: Vec<u8>,
}

impl<'a> Replay<'a> {
    fn new(data: &'a [u8]) -> Self {
        let pool_start = u32::from_le_bytes(data[16..20].try_into().unwrap()) as usize * 4;
        let (metadata, pool) = data.split_at(pool_start);
        let words: Vec<_> = metadata
            .as_chunks::<4>()
            .0
            .iter()
            .copied()
            .map(u32::from_le_bytes)
            .collect();
        assert_eq!(words[0], 0x31415842);
        Self {
            columns: vec![0; words[6] as usize],
            widths: vec![0; words[6] as usize],
            targets: vec![0; words[7] as usize],
            output: vec![0; words[5] as usize],
            words,
            pool,
        }
    }

    fn run(&mut self) -> &[u8] {
        let w = &self.words;
        let groups = w[8..8 + 4 * w[1] as usize].as_chunks::<4>().0;
        let rows = w[w[2] as usize..w[3] as usize].as_chunks::<5>().0;
        let cells = w[w[3] as usize..].as_chunks::<8>().0;
        let mut out = Buffer {
            bytes: &mut self.output,
            pos: 0,
        };
        for &[first, count, total, cols] in groups {
            let group = &rows[first as usize..][..total as usize];
            let positions = &mut self.columns[..group.len()];
            let widths = &mut self.widths[..group.len()];
            let targets = &mut self.targets[..cols as usize];
            for (pos, row) in positions.iter_mut().zip(group) {
                *pos = row[4];
            }
            for (j, target) in targets.iter_mut().enumerate() {
                *target = 0;
                for (i, row) in group.iter().enumerate() {
                    let n = body_len(row);
                    if j >= n {
                        continue;
                    }
                    let cell = &cells[row[0] as usize + j];
                    positions[i] += cell[2];
                    widths[i] = cell[4 + (positions[i] % 4) as usize];
                    if j + 1 < n {
                        *target = (*target).max(widths[i]);
                    }
                }
                for (i, row) in group.iter().enumerate() {
                    let n = body_len(row);
                    if j >= n {
                        continue;
                    }
                    let cell = &cells[row[0] as usize + j];
                    positions[i] += padded(cell, widths[i], *target, j + 1 < n);
                }
            }
            let split = group[0][1] & SPLIT != 0;
            let terminal = if split {
                *positions.iter().max().unwrap()
            } else {
                0
            };
            for row in &group[..count as usize] {
                out.copy(self.pool, row[2], row[3]);
                let mut pos = row[4];
                let n = body_len(row);
                let line = &cells[row[0] as usize..];
                for (j, cell) in line[..n].iter().enumerate() {
                    out.spaces(cell[2]);
                    pos += cell[2];
                    out.copy(self.pool, cell[0], cell[1]);
                    let width = cell[4 + (pos % 4) as usize];
                    let advance = padded(cell, width, targets[j], j + 1 < n);
                    out.spaces(advance - width);
                    pos += advance;
                }
                if split {
                    let cell = &line[n];
                    out.spaces(terminal - pos + cell[2]);
                    out.copy(self.pool, cell[0], cell[1]);
                }
                out.bytes[out.pos] = b'\n';
                out.pos += 1;
            }
        }
        assert_eq!(out.pos, out.bytes.len());
        &self.output
    }
}

fn main() {
    let mut args = env::args().skip(1);
    let data = fs::read(args.next().unwrap()).unwrap();
    let count: usize = args.next().unwrap().parse().unwrap();
    let mut replay = Replay::new(&data);
    if count == 0 {
        io::stdout().write_all(replay.run()).unwrap();
        return;
    }
    for _ in 0..10 {
        black_box(replay.run());
    }
    let start = Instant::now();
    for i in 0..count {
        let output = replay.run();
        black_box(output[i % output.len()]);
    }
    let ms = start.elapsed().as_secs_f64() * 1000.0 / count as f64;
    let hash = replay
        .output
        .iter()
        .fold(2166136261u32, |h, &b| (h ^ b as u32).wrapping_mul(16777619));
    println!("{ms:.9} {hash}");
}
