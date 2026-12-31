// Replay accepted BoxBox profiles. The trial never reads or edits project source.
#include <json-c/json.h>
#include <algorithm>
#include <chrono>
#include <iostream>
#include <memory>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <unordered_map>
#include <utility>
#include <vector>

using namespace std;
using Json = unique_ptr<json_object, decltype(&json_object_put)>;
struct Slot { string axis, text; };
struct Row { string indent; vector<Slot> slots; };
struct Group { vector<Row> rows, measure; };
using Output = vector<vector<string>>;

struct Policy {
    vector<string> columns, terminals;
    unordered_map<string, string> gaps;
    vector<pair<unsigned, unsigned>> wide;

    bool aligned(const string& axis) const { return ranges::find(columns, axis) != columns.end(); }
    bool terminal(const string& axis) const { return ranges::find(terminals, axis) != terminals.end(); }
    string_view gap(const string& axis) const {
        auto it = gaps.find(axis);
        return it == gaps.end() ? string_view{" "} : string_view{it->second};
    }

    // The source engine measures Unicode code points, with tab stops relative to the row.
    size_t advance(string_view text, size_t column) const {
        for (size_t i = 0; i < text.size();) {
            unsigned cp = static_cast<unsigned char>(text[i++]);
            if (cp == '\t') { column += 4 - column % 4; continue; }
            if (cp < 128) { ++column; continue; }
            unsigned bytes = cp < 224 ? 1 : cp < 240 ? 2 : 3;
            cp &= 0x3f >> bytes;
            while (bytes--) cp = (cp << 6) | (text.at(i++) & 63);
            auto it = ranges::partition_point(wide, [cp](auto range) { return range.second < cp; });
            column += it != wide.end() && it->first <= cp ? 2 : 1;
        }
        return column;
    }
};

vector<string> align_group(const Group& group, const Policy& policy) {
    const auto& rows = group.rows;
    const auto& measure = group.measure.empty() ? rows : group.measure;
    const auto& first = rows.front().slots;
    const auto& last = first.back().axis;
    bool strip = policy.terminal(last)
        && ranges::any_of(rows, [&](auto& row) { return row.slots.size() != first.size(); })
        && ranges::all_of(rows, [&](auto& row) { return row.slots.back().axis == last; });
    auto cells = [&](const Row& row) {
        bool remove = strip && policy.terminal(row.slots.back().axis);
        return span(row.slots).first(row.slots.size() - remove);
    };

    // Only cells followed by another cell can widen an internal column.
    struct Cursor { span<const Slot> slots; size_t column, width; };
    vector<Cursor> cursors;
    cursors.reserve(measure.size());
    size_t count = 0;
    for (const auto& row : measure) {
        auto slots = cells(row);
        count = max(count, slots.size());
        cursors.push_back({slots, policy.advance(row.indent, 0), 0});
    }
    vector<size_t> widths(count);
    for (size_t i = 0; i < count; ++i) {
        for (auto& [slots, column, width] : cursors) {
            if (i >= slots.size()) continue;
            if (i) column = policy.advance(policy.gap(slots[i].axis), column);
            width = policy.advance(slots[i].text, column) - column;
            if (i + 1 == count || i + 1 < slots.size()) widths[i] = max(widths[i], width);
        }
        for (auto& [slots, column, width] : cursors) {
            if (i + 1 < slots.size()) column += policy.aligned(slots[i].axis) ? max(width, widths[i]) : width;
        }
    }

    auto rebuild = [&](const Row& row) {
        auto slots = cells(row);
        string code = row.indent;
        size_t end = policy.advance(code, 0);
        for (size_t i = 0; i < slots.size(); ++i) {
            const auto& slot = slots[i];
            if (i) {
                auto gap = policy.gap(slot.axis);
                code += gap;
                end = policy.advance(gap, end);
            }
            code += slot.text;
            size_t start = end;
            end = policy.advance(slot.text, start);
            if (i + 1 < slots.size() && policy.aligned(slot.axis) && start + widths[i] > end) {
                code.append(start + widths[i] - end, ' ');
                end = start + widths[i];
            }
        }
        return pair{std::move(code), end};
    };

    size_t target = 0;
    if (strip) for (const auto& row : measure) target = max(target, rebuild(row).second);
    vector<string> output;
    output.reserve(rows.size());
    for (const auto& row : rows) {
        auto [code, end] = rebuild(row);
        if (strip) {
            code.append(target - end, ' ');
            code += policy.gap(last);
            code += row.slots.back().text;
        }
        output.push_back(std::move(code));
    }
    return output;
}

string value(json_object* item) {
    if (!json_object_is_type(item, json_type_string)) throw runtime_error("expected a JSON string");
    return {json_object_get_string(item), static_cast<size_t>(json_object_get_string_len(item))};
}

template<class F>
auto read_array(json_object* obj, const char* key, F parse) {
    auto array = json_object_object_get(obj, key);
    if (!json_object_is_type(array, json_type_array)) throw runtime_error(key);
    vector<decltype(parse(array))> result;
    size_t n = json_object_array_length(array);
    result.reserve(n);
    for (size_t i = 0; i < n; ++i) result.push_back(parse(json_object_array_get_idx(array, i)));
    return result;
}

Row read_row(json_object* obj) {
    Row row{value(json_object_object_get(obj, "indent")), read_array(obj, "slots", [](auto slot) {
        return Slot{value(json_object_object_get(slot, "axis")), value(json_object_object_get(slot, "text"))};
    })};
    if (row.slots.empty()) throw runtime_error("empty profile");
    return row;
}

int main(int argc, char** argv) try {
    if (argc != 3) throw runtime_error("expected input.json iterations");
    Json input(json_object_from_file(argv[1]), json_object_put);
    if (!input) throw runtime_error("cannot load input");
    auto settings = json_object_object_get(input.get(), "policy");
    Policy policy;
    policy.columns = read_array(settings, "columnAxes", value);
    policy.terminals = read_array(settings, "terminalAxes", value);
    json_object_object_foreach(json_object_object_get(settings, "canonicalGaps"), key, val) {
        policy.gaps.emplace(key, value(val));
    }
    policy.wide = read_array(input.get(), "wide", [](auto range) {
        return pair<unsigned, unsigned>{json_object_get_int64(json_object_array_get_idx(range, 0)),
                                        json_object_get_int64(json_object_array_get_idx(range, 1))};
    });
    auto groups = read_array(input.get(), "groups", [](auto obj) {
        Group group{read_array(obj, "rows", read_row), {}};
        if (group.rows.empty()) throw runtime_error("empty group");
        if (json_object_object_get(obj, "measure")) group.measure = read_array(obj, "measure", read_row);
        return group;
    });
    input.reset();
    auto run = [&]() {
        Output result;
        result.reserve(groups.size());
        for (const auto& group : groups) result.push_back(align_group(group, policy));
        return result;
    };

    int iterations = stoi(argv[2]);
    if (iterations < 0) throw runtime_error("negative iteration count");
    if (!iterations) {
        Json output(json_object_new_array(), json_object_put);
        for (const auto& lines : run()) {
            auto array = json_object_new_array();
            for (const auto& line : lines)
                json_object_array_add(array, json_object_new_string_len(line.data(), line.size()));
            json_object_array_add(output.get(), array);
        }
        cout << json_object_to_json_string_ext(output.get(), JSON_C_TO_STRING_PLAIN | JSON_C_TO_STRING_NOSLASHESCAPE);
        return 0;
    }

    // Make each full batch observable without charging JSON serialization to the warm loop.
    auto consume = [&]() {
        auto result = run();
        asm volatile("" : : "g"(&result) : "memory");
    };
    for (int i = 0; i < 10; ++i) consume();
    auto start = chrono::steady_clock::now();
    for (int i = 0; i < iterations; ++i) consume();
    cout << chrono::duration<double, milli>(chrono::steady_clock::now() - start).count() / iterations << '\n';
} catch (const exception& e) {
    cerr << e.what() << '\n';
    return 1;
}
