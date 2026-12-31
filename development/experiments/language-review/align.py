"""Replay prepared BoxBox alignment groups without parsing or editing source files."""

from bisect import bisect_right
import json
import sys
from time import perf_counter


class Aligner:
    def __init__(self, data):
        policy = data["policy"]
        self.columns = set(policy["columnAxes"])
        self.terminals = set(policy["terminalAxes"])
        self.gaps = policy["canonicalGaps"]
        self.bounds = [n for start, end in data["wide"] for n in (start, end + 1)]

    def advance(self, text, column):
        """Use code points and tab stops, including the indentation and prior cells."""
        if text.isascii() and "\t" not in text:
            return column + len(text)
        for char in text:
            if char == "\t":
                column += 4 - column % 4
            else:
                column += 1 + (bisect_right(self.bounds, ord(char)) % 2)
        return column

    def widths(self, measure, strip):
        """A row's final cell cannot widen a column that other rows continue past."""
        columns = [self.advance(row["indent"], 0) for row in measure]
        cells   = [self.cells(row, strip) for row in measure]
        widths  = []
        for i in range(max(map(len, cells))):
            width = 0
            continuing = []
            for j, slots in enumerate(cells):
                if i + 1 >= len(slots):
                    continue
                axis = slots[i]["axis"]
                start = columns[j]
                if i:
                    start = self.advance(self.gaps.get(axis, " "), start)
                columns[j] = self.advance(slots[i]["text"], start)
                width = max(width, columns[j] - start)
                if axis in self.columns:
                    continuing.append((j, start))
            for j, start in continuing:
                columns[j] = start + width
            widths.append(width)
        return widths

    def cells(self, row, strip):
        slots = row["slots"]
        return slots[:-1] if strip and slots[-1]["axis"] in self.terminals else slots

    def rebuild(self, row, strip, widths):
        parts  = [row["indent"]]
        column = self.advance(parts[0], 0)
        slots  = self.cells(row, strip)
        for i, slot in enumerate(slots):
            axis = slot["axis"]
            if i:
                gap = self.gaps.get(axis, " ")
                parts.append(gap)
                column = self.advance(gap, column)
            parts.append(slot["text"])
            start = column
            column = self.advance(slot["text"], start)
            if i + 1 < len(slots) and axis in self.columns:
                pad = max(0, widths[i] - (column - start))
                parts.append(" " * pad)
                column += pad
        return "".join(parts), column

    def align(self, group):
        rows     = group["rows"]
        measure  = group.get("measure") or rows
        first    = rows[0]["slots"]
        terminal = first[-1]["axis"]
        strip = (terminal in self.terminals
                 and any(len(row["slots"]) != len(first) for row in rows)
                 and all(row["slots"][-1]["axis"] == terminal for row in rows))
        widths = self.widths(measure, strip)
        if not strip:
            return [self.rebuild(row, False, widths)[0] for row in rows]

        target = max(self.rebuild(row, True, widths)[1] for row in measure)
        result = []
        for row in rows:
            code, end = self.rebuild(row, True, widths)
            result.append(code + " " * (target - end) + self.gaps.get(terminal, " ") + row["slots"][-1]["text"])
        return result


def main(path, count):
    with open(path, encoding="utf-8") as source:
        data = json.load(source)
    aligner = Aligner(data)

    def run():
        return [aligner.align(group) for group in data["groups"]]

    if count == 0:
        sys.stdout.buffer.write(json.dumps(run(), ensure_ascii=False, separators=(",", ":")).encode())
        return

    for _ in range(10):
        run()
    start = perf_counter()
    for _ in range(count):
        result = run()
    elapsed = perf_counter() - start
    if len(result) != len(data["groups"]):
        raise RuntimeError("Missing output")
    print(elapsed * 1000 / count)


if __name__ == "__main__":
    main(sys.argv[1], int(sys.argv[2]))
