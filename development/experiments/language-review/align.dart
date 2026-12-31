// Replay accepted rows. Parsing and source validation belong to the upstream engine.
import 'dart:convert';
import 'dart:io';
import 'dart:math';

typedef Slot = ({String axis, String text});
typedef Row = ({String indent, List<Slot> slots});
typedef Group = ({List<Row> rows, List<Row> measure});

List<Row> readRows(List<dynamic> input) => [
  for (final row in input)
    (
      indent: row['indent'] as String,
      slots: [
        for (final slot in row['slots'])
          (axis: slot['axis'] as String, text: slot['text'] as String),
      ],
    ),
];

Group readGroup(Map<String, dynamic> input) {
  final rows = readRows(input['rows']);
  return (
    rows: rows,
    measure: input['measure'] == null ? rows : readRows(input['measure']),
  );
}

class Planner {
  final Set<String> axes;
  final Set<String> terminals;
  final Map<String, String> gaps;
  final List<(int, int)> ranges;

  Planner(Map<String, dynamic> policy, List<dynamic> wide)
    : axes = Set<String>.from(policy['columnAxes']),
      terminals = Set<String>.from(policy['terminalAxes']),
      gaps = Map<String, String>.from(policy['canonicalGaps']),
      ranges = [for (final r in wide) (r[0] as int, r[1] as int)];

  bool wide(int cp) {
    var lo = 0, hi = ranges.length;
    while (lo < hi) {
      final mid = (lo + hi) ~/ 2;
      if (ranges[mid].$2 < cp) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return lo < ranges.length && ranges[lo].$1 <= cp;
  }

  // Use Unicode scalars instead of UTF-16 code units, with four-column tab stops.
  int advance(String text, int column) {
    for (final cp in text.runes) {
      column += cp == 9 ? 4 - column % 4 : (cp >= 128 && wide(cp) ? 2 : 1);
    }
    return column;
  }

  int cells(Row row, bool strip) =>
      row.slots.length -
      (strip && terminals.contains(row.slots.last.axis) ? 1 : 0);

  List<int> widths(List<Row> measure, bool strip) {
    final counts = [for (final row in measure) cells(row, strip)];
    final columns = [for (final row in measure) advance(row.indent, 0)];
    final sizes = List.filled(measure.length, 0);
    final result = List.filled(counts.reduce(max), 0);
    for (var p = 0; p < result.length; p++) {
      for (var i = 0; i < measure.length; i++) {
        if (p >= counts[i]) continue;
        final slot = measure[i].slots[p];
        if (p > 0) columns[i] = advance(gaps[slot.axis] ?? ' ', columns[i]);
        sizes[i] = advance(slot.text, columns[i]) - columns[i];
        // A shorter row's last slot never pushes later columns to the right.
        if (p + 1 == result.length || p + 1 < counts[i]) {
          result[p] = max(result[p], sizes[i]);
        }
      }
      for (var i = 0; i < measure.length; i++) {
        if (p + 1 >= counts[i]) continue;
        columns[i] += axes.contains(measure[i].slots[p].axis)
            ? max(result[p], sizes[i])
            : sizes[i];
      }
    }
    return result;
  }

  (String, int) rebuild(Row row, bool strip, List<int> widths) {
    final count = cells(row, strip);
    final code = StringBuffer(row.indent);
    var column = advance(row.indent, 0);
    for (var p = 0; p < count; p++) {
      final slot = row.slots[p];
      if (p > 0) {
        final gap = gaps[slot.axis] ?? ' ';
        code.write(gap);
        column = advance(gap, column);
      }
      final start = column;
      code.write(slot.text);
      column = advance(slot.text, column);
      if (p + 1 < count && axes.contains(slot.axis)) {
        final pad = max(0, widths[p] - (column - start));
        code.write(' ' * pad);
        column += pad;
      }
    }
    return (code.toString(), column);
  }

  List<String> align(Group group) {
    final first = group.rows.first.slots;
    final terminal = first.last.axis;
    final strip =
        terminals.contains(terminal) &&
        group.rows.any((row) => row.slots.length != first.length) &&
        group.rows.every((row) => row.slots.last.axis == terminal);
    final sizes = widths(group.measure, strip);
    var target = 0;
    if (strip) {
      for (final row in group.measure) {
        target = max(target, rebuild(row, true, sizes).$2);
      }
    }
    final output = <String>[];
    for (final row in group.rows) {
      final (code, end) = rebuild(row, strip, sizes);
      final last = row.slots.last;
      output.add(
        strip
            ? code + ' ' * (target - end) + (gaps[last.axis] ?? ' ') + last.text
            : code,
      );
    }
    return output;
  }
}

void main(List<String> args) {
  final input = jsonDecode(File(args[0]).readAsStringSync());
  final planner = Planner(input['policy'], input['wide']);
  final groups = [for (final group in input['groups']) readGroup(group)];
  List<List<String>> run() => [
    for (final group in groups) planner.align(group),
  ];
  final iterations = int.parse(args[1]);
  if (iterations == 0) {
    stdout.add(utf8.encode(jsonEncode(run())));
    return;
  }
  var consumed = 0;
  for (var i = 0; i < 10; i++) {
    consumed += run().last.last.length;
  }
  final clock = Stopwatch()..start();
  for (var i = 0; i < iterations; i++) {
    consumed += run().last.last.length;
  }
  clock.stop();
  if (consumed == 0) throw StateError('No output');
  print(clock.elapsedTicks * 1000 / clock.frequency / iterations);
}
