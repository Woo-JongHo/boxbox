// Replay prepared BoxBox groups without reading or modifying project source files.
import Foundation

struct Slot: Decodable {
    let axis, text: String
}

struct Row: Decodable {
    let indent: String
    let slots: [Slot]
}

struct Group: Decodable {
    let rows: [Row]
    let measure: [Row]?
}

struct Policy: Decodable {
    let columnAxes, terminalAxes: [String]
    let canonicalGaps: [String: String]
}

struct Trial: Decodable {
    let policy: Policy
    let groups: [Group]
    let wide: [[UInt32]]

    /// The prepared ranges use Unicode scalars, not Swift grapheme clusters.
    func isWide(_ scalar: UInt32) -> Bool {
        if scalar < 128 { return false }
        var lo = 0, hi = wide.count
        while lo < hi {
            let mid = lo + (hi - lo) / 2
            if wide[mid][1] < scalar { lo = mid + 1 } else { hi = mid }
        }
        return lo < wide.count && wide[lo][0] <= scalar
    }

    /// Tabs advance from the actual column after indentation and preceding gaps.
    func advance(_ text: String, from start: Int) -> Int {
        var column = start
        for scalar in text.unicodeScalars {
            column += scalar.value == 9 ? 4 - column % 4 : (isWide(scalar.value) ? 2 : 1)
        }
        return column
    }

    func cells(_ row: Row, strip: Bool) -> ArraySlice<Slot> {
        if strip, let last = row.slots.last, policy.terminalAxes.contains(last.axis) {
            return row.slots.dropLast()
        }
        return row.slots[...]
    }

    /// A final cell cannot widen a column followed by more cells in other rows.
    func widths(_ measure: [Row], strip: Bool) -> [Int] {
        let slots = measure.map { cells($0, strip: strip) }
        var columns = measure.map { advance($0.indent, from: 0) }
        var sizes = Array(repeating: 0, count: measure.count)
        var widths = Array(repeating: 0, count: slots.map(\.count).max() ?? 0)
        for position in widths.indices {
            var width = 0
            for i in slots.indices where position < slots[i].count {
                let slot = slots[i][position]
                if position > 0 {
                    columns[i] = advance(policy.canonicalGaps[slot.axis] ?? " ", from: columns[i])
                }
                sizes[i] = advance(slot.text, from: columns[i]) - columns[i]
                if position + 1 == widths.count || position + 1 < slots[i].count {
                    width = max(width, sizes[i])
                }
            }
            for i in slots.indices where position + 1 < slots[i].count {
                let padded = policy.columnAxes.contains(slots[i][position].axis)
                columns[i] += padded ? max(width, sizes[i]) : sizes[i]
            }
            widths[position] = width
        }
        return widths
    }

    func render(_ row: Row, strip: Bool, widths: [Int]) -> (text: String, end: Int) {
        let slots = cells(row, strip: strip)
        var code = row.indent
        var column = advance(code, from: 0)
        for (position, slot) in slots.enumerated() {
            if position > 0 {
                let gap = policy.canonicalGaps[slot.axis] ?? " "
                code += gap
                column = advance(gap, from: column)
            }
            code += slot.text
            let start = column
            column = advance(slot.text, from: start)
            if position + 1 < slots.count && policy.columnAxes.contains(slot.axis) {
                let pad = max(0, widths[position] - (column - start))
                code += String(repeating: " ", count: pad)
                column += pad
            }
        }
        return (code, column)
    }

    /// Mixed-length peers may share a terminal column beyond the longest rendered prefix.
    func align(_ group: Group) -> [String] {
        let rows = group.rows, measure = group.measure ?? rows
        let first = rows[0].slots
        let terminal = first.last!.axis
        let strip = policy.terminalAxes.contains(terminal)
            && rows.contains { $0.slots.count != first.count }
            && rows.allSatisfy { $0.slots.last?.axis == terminal }
        let columns = widths(measure, strip: strip)
        let target = strip ? measure.map { render($0, strip: true, widths: columns).end }.max() : nil
        return rows.map { row in
            let (text, end) = render(row, strip: strip, widths: columns)
            guard let target, let last = row.slots.last else { return text }
            return text + String(repeating: " ", count: target - end)
                + (policy.canonicalGaps[last.axis] ?? " ") + last.text
        }
    }

    @inline(never) func run() -> [[String]] { groups.map(align) }
}

let input = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
let trial = try JSONDecoder().decode(Trial.self, from: input)
let count = Int(CommandLine.arguments[2])!
if count == 0 {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.withoutEscapingSlashes]
    FileHandle.standardOutput.write(try encoder.encode(trial.run()))
} else {
    var checksum = 0
    @inline(never) func consume(_ result: [[String]]) {
        checksum &+= result.last!.last!.utf8.count
    }
    for _ in 0..<10 { consume(trial.run()) }
    let start = DispatchTime.now().uptimeNanoseconds
    for _ in 0..<count { consume(trial.run()) }
    let elapsed = DispatchTime.now().uptimeNanoseconds - start
    precondition(checksum > 0)
    print(Double(elapsed) / 1_000_000 / Double(count))
}
