const std = @import("std");

const terminal_bit: u32 = 0x80000000;

const Replay = struct {
    words: []const u32,
    pool: []const u8,
    columns: []u32,
    widths: []u32,
    targets: []u32,
    output: []u8,

    fn copy(self: Replay, pos: usize, offset: usize, length: usize) usize {
        @memcpy(self.output[pos..][0..length], self.pool[offset..][0..length]);
        return pos + length;
    }

    fn spaces(self: Replay, pos: usize, length: usize) usize {
        @memset(self.output[pos..][0..length], ' ');
        return pos + length;
    }

    fn render(self: Replay) !void {
        const w = self.words;
        const cells = w[w[3]..];
        var pos: usize = 0;
        for (0..w[1]) |g| {
            const group = w[8 + g * 4 ..][0..4];
            const rows = w[w[2] + group[0] * 5 ..];
            const columns = self.columns[0..group[2]];
            for (columns, 0..) |*col, i| col.* = rows[i * 5 + 4];

            for (self.targets[0..group[3]], 0..) |*target, j| {
                target.* = 0;
                for (columns, 0..) |*col, i| {
                    const row = rows[i * 5 ..][0..5];
                    const body = row[1] & ~terminal_bit;
                    if (j >= body) continue;
                    const cell = cells[(row[0] + j) * 8 ..][0..8];
                    col.* += cell[2];
                    const width = cell[4 + col.* % 4];
                    self.widths[i] = width;
                    if (j + 1 < body) target.* = @max(target.*, width);
                }
                for (columns, 0..) |*col, i| {
                    const row = rows[i * 5 ..][0..5];
                    const body = row[1] & ~terminal_bit;
                    if (j >= body) continue;
                    const pad = j + 1 < body and cells[(row[0] + j) * 8 + 3] != 0;
                    col.* += if (pad) target.* else self.widths[i];
                }
            }

            const split = rows[1] & terminal_bit != 0;
            const terminal = if (split) std.mem.max(u32, columns) else 0;
            for (0..group[1]) |i| {
                const row = rows[i * 5 ..][0..5];
                const body = row[1] & ~terminal_bit;
                pos = self.copy(pos, row[2], row[3]);
                var col = row[4];
                for (0..body) |j| {
                    const cell = cells[(row[0] + j) * 8 ..][0..8];
                    pos = self.spaces(pos, cell[2]);
                    col += cell[2];
                    pos = self.copy(pos, cell[0], cell[1]);
                    const width = cell[4 + col % 4];
                    col += width;
                    if (j + 1 < body and cell[3] != 0) {
                        const padding = self.targets[j] - width;
                        pos = self.spaces(pos, padding);
                        col += padding;
                    }
                }
                if (split) {
                    const cell = cells[(row[0] + body) * 8 ..][0..8];
                    pos = self.spaces(pos, terminal - col + cell[2]);
                    pos = self.copy(pos, cell[0], cell[1]);
                }
                self.output[pos] = '\n';
                pos += 1;
            }
        }
        if (pos != self.output.len) return error.OutputLengthMismatch;
    }
};

pub fn main() !void {
    var arena = std.heap.ArenaAllocator.init(std.heap.page_allocator);
    defer arena.deinit();
    const alloc = arena.allocator();
    const args = try std.process.argsAlloc(alloc);
    if (args.len != 3) return error.ExpectedFileAndCount;
    const count = try std.fmt.parseUnsigned(usize, args[2], 10);
    const data = try std.fs.cwd().readFileAlloc(alloc, args[1], std.math.maxInt(usize));
    if (data.len < 32 or std.mem.readInt(u32, data[0..4], .little) != 0x31415842)
        return error.InvalidHeader;
    const pool_start = std.mem.readInt(u32, data[16..20], .little);
    const words = try alloc.alloc(u32, pool_start);
    @memcpy(std.mem.sliceAsBytes(words), data[0 .. pool_start * 4]);
    const replay = Replay{
        .words = words,
        .pool = data[pool_start * 4 ..],
        .columns = try alloc.alloc(u32, words[6]),
        .widths = try alloc.alloc(u32, words[6]),
        .targets = try alloc.alloc(u32, words[7]),
        .output = try alloc.alloc(u8, words[5]),
    };
    const stdout = std.io.getStdOut().writer();
    if (count == 0) {
        try replay.render();
        return stdout.writeAll(replay.output);
    }

    for (0..10) |i| {
        try replay.render();
        std.mem.doNotOptimizeAway(replay.output[i % replay.output.len]);
    }
    var timer = try std.time.Timer.start();
    for (0..count) |i| {
        try replay.render();
        std.mem.doNotOptimizeAway(replay.output[i % replay.output.len]);
    }
    const elapsed: f64 = @floatFromInt(timer.read());
    var hash: u32 = 2166136261;
    for (replay.output) |byte| hash = (hash ^ byte) *% 16777619;
    try stdout.print("{d:.8} {d}\n", .{ elapsed / std.time.ns_per_ms / @as(f64, @floatFromInt(count)), hash });
}
