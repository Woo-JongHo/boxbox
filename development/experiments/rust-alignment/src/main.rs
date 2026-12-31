//! Replay prepared BoxBox rows. The binary has no source-file write path.
mod core;

use serde::Deserialize;
use std::{collections::HashMap, env, fs, hint::black_box, io, sync::OnceLock, time::Instant};

#[derive(Deserialize)]
struct Slot {
    axis: String,
    text: String,
}

#[derive(Deserialize)]
struct Row {
    indent: String,
    slots: Vec<Slot>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Policy {
    column_axes: Vec<String>,
    canonical_gaps: HashMap<String, String>,
    terminal_axes: Vec<String>,
}

#[derive(Deserialize)]
struct Group {
    rows: Vec<Row>,
    measure: Option<Vec<Row>>,
}

#[derive(Deserialize)]
struct Input {
    policy: Policy,
    groups: Vec<Group>,
    wide: Vec<[u32; 2]>,
}

static WIDE: OnceLock<Vec<[u32; 2]>> = OnceLock::new();

/// Use the same Unicode script ranges as the TypeScript engine that prepared the corpus.
fn wide(c: char) -> bool {
    if c.is_ascii() {
        return false;
    }
    let ranges = WIDE.get().expect("width table not loaded");
    let cp = c as u32;
    let i = ranges.partition_point(|&[_, end]| end < cp);
    ranges.get(i).is_some_and(|&[start, _]| start <= cp)
}

fn main() {
    let mut args = env::args().skip(1);
    let input: Input = serde_json::from_slice(&fs::read(args.next().unwrap()).unwrap()).unwrap();
    WIDE.set(input.wide).unwrap();
    let run = || {
        input
            .groups
            .iter()
            .map(|g| {
                core::align(
                    &g.rows,
                    g.measure.as_deref().unwrap_or(&g.rows),
                    &input.policy,
                )
            })
            .collect::<Vec<_>>()
    };

    let iterations: usize = args.next().unwrap().parse().unwrap();
    if iterations == 0 {
        serde_json::to_writer(io::stdout().lock(), &run()).unwrap();
        return;
    }
    for _ in 0..10 {
        black_box(run());
    }
    let start = Instant::now();
    for _ in 0..iterations {
        black_box(run());
    }
    println!(
        "{}",
        start.elapsed().as_secs_f64() * 1000.0 / iterations as f64
    );
}
