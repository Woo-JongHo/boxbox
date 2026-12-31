//! Column planning for accepted row profiles. Ownership and source validation stay upstream.

use crate::{Policy, Row, Slot, wide};

/// Tab stops are relative to the display column, including the indent and earlier padding.
fn advance(text: &str, mut column: usize) -> usize {
    for ch in text.chars() {
        column += match ch {
            '\t' => 4 - column % 4,
            _ if wide(ch) => 2,
            _ => 1,
        };
    }
    column
}

/// An explicit empty gap attaches punctuation to the preceding cell.
fn gap<'a>(policy: &'a Policy, axis: &str) -> &'a str {
    policy.canonical_gaps.get(axis).map_or(" ", String::as_str)
}

/// Only mixed-length runs with a common terminal move that cell into a separate column.
fn cells<'a>(row: &'a Row, policy: &Policy, strip: bool) -> &'a [Slot] {
    if strip
        && let Some((last, rest)) = row.slots.split_last()
        && policy.terminal_axes.contains(&last.axis)
    {
        return rest;
    }
    &row.slots
}

/// A final cell never widens a column that other rows continue beyond.
fn column_widths(measure: &[Row], policy: &Policy, strip: bool) -> Vec<usize> {
    let mut rows: Vec<_> = measure
        .iter()
        .map(|row| (cells(row, policy, strip), advance(&row.indent, 0), 0))
        .collect();
    let count = rows
        .iter()
        .map(|(slots, _, _)| slots.len())
        .max()
        .unwrap_or(0);
    let mut widths = Vec::with_capacity(count);

    for position in 0..count {
        let mut width = 0;
        for (slots, column, size) in &mut rows {
            let Some(slot) = slots.get(position) else {
                continue;
            };
            if position > 0 {
                *column = advance(gap(policy, &slot.axis), *column);
            }
            *size = advance(&slot.text, *column) - *column;
            if position + 1 == count || position + 1 < slots.len() {
                width = width.max(*size);
            }
        }
        for (slots, column, size) in &mut rows {
            if position + 1 < slots.len() {
                *column += if policy.column_axes.contains(&slots[position].axis) {
                    width.max(*size)
                } else {
                    *size
                };
            }
        }
        widths.push(width);
    }
    widths
}

/// Return the end column with the rendered line so a shared terminal can reuse it.
fn rebuild(row: &Row, policy: &Policy, strip: bool, widths: &[usize]) -> (String, usize) {
    let slots = cells(row, policy, strip);
    let mut code = row.indent.clone();
    let mut column = advance(&row.indent, 0);
    for (position, slot) in slots.iter().enumerate() {
        if position > 0 {
            let separator = gap(policy, &slot.axis);
            code.push_str(separator);
            column = advance(separator, column);
        }
        code.push_str(&slot.text);
        let start = column;
        column = advance(&slot.text, start);
        if position + 1 < slots.len() && policy.column_axes.contains(&slot.axis) {
            let pad = widths[position].saturating_sub(column - start);
            code.extend(std::iter::repeat_n(' ', pad));
            column += pad;
        }
    }
    (code, column)
}

/// Align one nonempty run against its measurement region, which may include unedited peers.
/// Callers supply already accepted, compatible profiles with at least one slot in each row.
pub fn align(run: &[Row], measure: &[Row], policy: &Policy) -> Vec<String> {
    let first = &run[0].slots;
    let terminal = &first.last().unwrap().axis;
    let strip = policy.terminal_axes.contains(terminal)
        && run.iter().any(|row| row.slots.len() != first.len())
        && run
            .iter()
            .all(|row| &row.slots.last().unwrap().axis == terminal);
    let widths = column_widths(measure, policy, strip);
    let target = strip.then(|| {
        measure
            .iter()
            .map(|row| rebuild(row, policy, true, &widths).1)
            .max()
            .unwrap()
    });

    run.iter()
        .map(|row| {
            let (mut code, end) = rebuild(row, policy, strip, &widths);
            if let Some(column) = target {
                let last = row.slots.last().unwrap();
                code.extend(std::iter::repeat_n(' ', column - end));
                code.push_str(gap(policy, &last.axis));
                code.push_str(&last.text);
            }
            code
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn policy() -> Policy {
        Policy {
            column_axes: vec!["name".into(), "value".into()],
            canonical_gaps: [("comma".into(), String::new())].into(),
            terminal_axes: vec!["comma".into()],
        }
    }

    fn row(cells: &[(&str, &str)]) -> Row {
        Row {
            indent: String::new(),
            slots: cells
                .iter()
                .map(|&(axis, text)| Slot {
                    axis: axis.into(),
                    text: text.into(),
                })
                .collect(),
        }
    }

    #[test]
    fn tab_stops_and_wide_text_follow_the_start_column() {
        assert_eq!(advance("\t", 4), 8);
        assert_eq!(advance("a\t", 2), 4);
        crate::WIDE.get_or_init(|| vec![[0xac00, 0xd7a3]]);
        assert_eq!(advance("\u{ac00}a", 1), 4);
    }

    #[test]
    fn measure_peers_and_ignore_final_cells_that_have_no_successor() {
        let rows = [
            row(&[("name", "a"), ("equal", "="), ("value", "1")]),
            row(&[("name", "long_name")]),
            row(&[("name", "ab"), ("equal", "="), ("value", "2")]),
            row(&[("name", "wide"), ("equal", "="), ("value", "3")]),
        ];
        assert_eq!(
            align(&rows[..3], &rows, &policy()),
            ["a    = 1", "long_name", "ab   = 2"]
        );
    }

    #[test]
    fn attach_shared_commas_after_the_longest_prefix() {
        let rows = [
            row(&[("name", "x"), ("comma", ",")]),
            row(&[
                ("name", "name"),
                ("equal", "="),
                ("value", "4"),
                ("comma", ","),
            ]),
            row(&[("name", "end"), ("comma", ",")]),
        ];
        assert_eq!(
            align(&rows, &rows, &policy()),
            ["x       ,", "name = 4,", "end     ,"]
        );
    }
}
