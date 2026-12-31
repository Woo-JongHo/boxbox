#include <algorithm>
#include <charconv>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <vector>

using Word = std::uint32_t;
constexpr Word terminal = 0x80000000u;

struct Replay {
    const Word* data;
    std::vector<Word> columns, widths, targets;
    std::vector<unsigned char> output;

    explicit Replay(const Word* words)
        : data(words), columns(data[6]), widths(data[6]), targets(data[7]), output(data[5]) {}

    bool render() {
        const auto* cells = data + data[3];
        const auto* pool = reinterpret_cast<const unsigned char*>(data + data[4]);
        auto* cursor = output.data();
        auto copy = [&](Word offset, Word size) {
            std::memcpy(cursor, pool + offset, size);
            cursor += size;
        };
        auto spaces = [&](Word size) {
            std::memset(cursor, ' ', size);
            cursor += size;
        };

        for (Word g = 0; g < data[1]; ++g) {
            const auto* group = data + 8 + 4 * g;
            const auto* rows = data + data[2] + 5 * group[0];
            const Word count = group[2];
            for (Word i = 0; i < count; ++i) columns[i] = rows[5 * i + 4];

            for (Word j = 0; j < group[3]; ++j) {
                Word target = 0;
                for (Word i = 0; i < count; ++i) {
                    const auto* row = rows + 5 * i;
                    const Word body = row[1] & ~terminal;
                    if (j >= body) continue;
                    const auto* cell = cells + 8 * (row[0] + j);
                    columns[i] += cell[2];
                    widths[i] = cell[4 + columns[i] % 4];
                    if (j + 1 < body) target = std::max(target, widths[i]);
                }
                targets[j] = target;
                for (Word i = 0; i < count; ++i) {
                    const auto* row = rows + 5 * i;
                    const Word body = row[1] & ~terminal;
                    if (j >= body) continue;
                    const auto* cell = cells + 8 * (row[0] + j);
                    columns[i] += j + 1 < body && cell[3] ? target : widths[i];
                }
            }

            Word end = 0;
            if (count && (rows[1] & terminal))
                end = *std::max_element(columns.begin(), columns.begin() + count);
            for (Word i = 0; i < group[1]; ++i) {
                const auto* row = rows + 5 * i;
                const Word body = row[1] & ~terminal;
                copy(row[2], row[3]);
                Word col = row[4];
                const auto* cell = cells + 8 * row[0];
                for (Word j = 0; j < body; ++j, cell += 8) {
                    spaces(cell[2]);
                    col += cell[2];
                    copy(cell[0], cell[1]);
                    const Word width = cell[4 + col % 4];
                    const Word pad = j + 1 < body && cell[3] ? targets[j] - width : 0;
                    spaces(pad);
                    col += width + pad;
                }
                if (row[1] & terminal) {
                    spaces(end - col + cell[2]);
                    copy(cell[0], cell[1]);
                }
                *cursor++ = '\n';
            }
        }
        return cursor == output.data() + output.size();
    }
};

int main(int argc, char** argv) {
    if (argc != 3) return 1;
    Word count;
    const auto* end = argv[2] + std::strlen(argv[2]);
    const auto parsed = std::from_chars(argv[2], end, count);
    if (parsed.ec != std::errc{} || parsed.ptr != end) return 1;

    std::ifstream file(argv[1], std::ios::binary | std::ios::ate);
    const std::streamoff bytes = file.tellg();
    if (bytes < 32) return 1;
    std::vector<Word> words((bytes + 3) / 4);
    file.seekg(0);
    if (!file.read(reinterpret_cast<char*>(words.data()), bytes) || words[0] != 0x31415842) return 1;
    Replay replay(words.data());
    const auto& output = replay.output;
    if (!count) {
        if (!replay.render()) return 1;
        return std::fwrite(output.data(), 1, output.size(), stdout) != output.size();
    }

    auto run = [&]() {
        if (!replay.render()) return false;
        // Keep the entire rendered batch observable even under inlining.
        asm volatile("" : : "r"(output.data()) : "memory");
        return true;
    };
    for (int i = 0; i < 10; ++i) if (!run()) return 1;
    using Clock = std::chrono::steady_clock;
    const auto start = Clock::now();
    for (Word i = 0; i < count; ++i) if (!run()) return 1;
    const std::chrono::duration<double, std::milli> elapsed = Clock::now() - start;
    Word hash = 2166136261u;
    for (auto byte : output) hash = (hash ^ byte) * 16777619u;
    std::printf("%.9f %u\n", elapsed.count() / count, hash);
}
