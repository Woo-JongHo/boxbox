/* Replay trusted, nonempty prepared profiles with the width table from BoxBox. */
#include <json-c/json.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

typedef struct { const char *axis, *text; } Slot;
typedef struct { const char *indent; Slot *slots; size_t count; } Row;
typedef struct { Row *rows; size_t count; } Rows;
typedef struct { Rows run, measure; } Group;
typedef struct { uint32_t first, last; } Range;
typedef struct { char *data; size_t length, capacity; } Line;

static Range *ranges;
static size_t range_count;
static json_object *columns, *terminals, *gaps;

static void *allocate(size_t count, size_t size) {
    void *p = calloc(count ? count : 1, size);
    if (!p) abort();
    return p;
}

static Rows read_rows(json_object *array) {
    size_t n = json_object_array_length(array);
    Row *rows = allocate(n, sizeof *rows);
    for (size_t i = 0; i < n; i++) {
        json_object *row = json_object_array_get_idx(array, i);
        json_object *slots = json_object_object_get(row, "slots");
        rows[i].indent = json_object_get_string(json_object_object_get(row, "indent"));
        rows[i].count = json_object_array_length(slots);
        rows[i].slots = allocate(rows[i].count, sizeof(Slot));
        for (size_t j = 0; j < rows[i].count; j++) {
            json_object *slot = json_object_array_get_idx(slots, j);
            rows[i].slots[j] = (Slot){
                json_object_get_string(json_object_object_get(slot, "axis")),
                json_object_get_string(json_object_object_get(slot, "text"))
            };
        }
    }
    return (Rows){rows, n};
}

static void free_rows(Rows rows) {
    for (size_t i = 0; i < rows.count; i++) free(rows.rows[i].slots);
    free(rows.rows);
}

static bool contains(json_object *list, const char *axis) {
    size_t n = json_object_array_length(list);
    for (size_t i = 0; i < n; i++)
        if (!strcmp(axis, json_object_get_string(json_object_array_get_idx(list, i)))) return true;
    return false;
}

static const char *gap(const char *axis) {
    json_object *value = json_object_object_get(gaps, axis);
    return value ? json_object_get_string(value) : " ";
}

static bool wide(uint32_t cp) {
    size_t lo = 0, hi = range_count;
    while (lo < hi) {
        size_t mid = lo + (hi - lo) / 2;
        if (ranges[mid].last < cp) lo = mid + 1;
        else hi = mid;
    }
    return lo < range_count && ranges[lo].first <= cp;
}

/* Advance by Unicode scalar, including tab stops relative to the preceding cells. */
static size_t advance(const char *text, size_t col) {
    const unsigned char *p = (const unsigned char *)text;
    while (*p) {
        uint32_t cp = *p++;
        if (cp < 128) {
            col += cp == '\t' ? 4 - col % 4 : 1;
            continue;
        }
        int extra = cp < 224 ? 1 : cp < 240 ? 2 : 3;
        cp &= 63u >> extra;
        while (extra--) {
            if ((*p & 192u) != 128u) abort();
            cp = (cp << 6) | (*p++ & 63u);
        }
        col += wide(cp) ? 2 : 1;
    }
    return col;
}

static size_t cells(Row row, bool strip) {
    return row.count - (strip && contains(terminals, row.slots[row.count - 1].axis));
}

/* A row's last cell cannot widen a column that other rows continue beyond. */
static size_t *widths(Rows measure, bool strip) {
    typedef struct { size_t count, col, width; } Cursor;
    Cursor *state = allocate(measure.count, sizeof *state);
    size_t count = 0;
    for (size_t i = 0; i < measure.count; i++) {
        Row row = measure.rows[i];
        state[i] = (Cursor){cells(row, strip), advance(row.indent, 0), 0};
        if (state[i].count > count) count = state[i].count;
    }
    size_t *width = allocate(count, sizeof *width);
    for (size_t j = 0; j < count; j++) {
        for (size_t i = 0; i < measure.count; i++) {
            Cursor *s = &state[i];
            if (j >= s->count) continue;
            Slot slot = measure.rows[i].slots[j];
            if (j) s->col = advance(gap(slot.axis), s->col);
            s->width = advance(slot.text, s->col) - s->col;
            if ((j + 1 == count || j + 1 < s->count) && s->width > width[j]) width[j] = s->width;
        }
        for (size_t i = 0; i < measure.count; i++) {
            Cursor *s = &state[i];
            if (j + 1 < s->count)
                s->col += contains(columns, measure.rows[i].slots[j].axis) ? width[j] : s->width;
        }
    }
    free(state);
    return width;
}

static void append(Line *line, const char *text, size_t pad) {
    size_t size = strlen(text), needed = line->length + size + pad + 1;
    if (needed > line->capacity) {
        line->capacity = needed * 2 + 32;
        line->data = realloc(line->data, line->capacity);
        if (!line->data) abort();
    }
    memcpy(line->data + line->length, text, size);
    memset(line->data + line->length + size, ' ', pad);
    line->length = needed - 1;
    line->data[line->length] = 0;
}

/* A null destination measures the terminal's column without keeping a second output. */
static size_t rebuild(Row row, bool strip, const size_t *width, Line *line) {
    size_t count = cells(row, strip), col = advance(row.indent, 0);
    if (line) append(line, row.indent, 0);
    for (size_t j = 0; j < count; j++) {
        Slot slot = row.slots[j];
        if (j) {
            const char *separator = gap(slot.axis);
            if (line) append(line, separator, 0);
            col = advance(separator, col);
        }
        size_t end = advance(slot.text, col), pad = 0;
        if (j + 1 < count && contains(columns, slot.axis) && width[j] > end - col)
            pad = width[j] - (end - col);
        if (line) append(line, slot.text, pad);
        col = end + pad;
    }
    return col;
}

static char **align(Group group) {
    Rows run = group.run;
    Rows measure = group.measure.count ? group.measure : run;
    Row first = run.rows[0];
    const char *last = first.slots[first.count - 1].axis;
    bool shared = contains(terminals, last), mixed = false;
    for (size_t i = 1; i < run.count; i++) {
        Row row = run.rows[i];
        mixed |= row.count != first.count;
        shared &= !strcmp(last, row.slots[row.count - 1].axis);
    }
    bool strip = shared && mixed;
    size_t *width = widths(measure, strip), target = 0;
    if (strip) for (size_t i = 0; i < measure.count; i++) {
        size_t end = rebuild(measure.rows[i], true, width, NULL);
        if (end > target) target = end;
    }
    char **output = allocate(run.count, sizeof *output);
    for (size_t i = 0; i < run.count; i++) {
        Line line = {0};
        Row row = run.rows[i];
        size_t end = rebuild(row, strip, width, &line);
        if (strip) {
            append(&line, "", target - end);
            append(&line, gap(last), 0);
            append(&line, row.slots[row.count - 1].text, 0);
        }
        output[i] = line.data;
    }
    free(width);
    return output;
}

static size_t volatile sink;

static void batch(const Group *groups, size_t count, bool emit) {
    char ***output = allocate(count, sizeof *output);
    for (size_t i = 0; i < count; i++) output[i] = align(groups[i]);
    json_object *result = emit ? json_object_new_array() : NULL;
    size_t length = 0;
    for (size_t i = 0; i < count; i++) {
        json_object *lines = emit ? json_object_new_array() : NULL;
        for (size_t j = 0; j < groups[i].run.count; j++) {
            char *line = output[i][j];
            if (emit) json_object_array_add(lines, json_object_new_string(line));
            length += strlen(line);
            free(line);
        }
        if (emit) json_object_array_add(result, lines);
        free(output[i]);
    }
    sink = length;
    free(output);
    if (emit) {
        fputs(json_object_to_json_string_ext(result, JSON_C_TO_STRING_PLAIN | JSON_C_TO_STRING_NOSLASHESCAPE), stdout);
        json_object_put(result);
    }
}

static double now_ms(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return ts.tv_sec * 1000.0 + ts.tv_nsec / 1e6;
}

int main(int argc, char **argv) {
    if (argc != 3) return 2;
    int iterations = atoi(argv[2]);
    json_object *input = json_object_from_file(argv[1]);
    if (!input || iterations < 0) return 2;
    json_object *policy = json_object_object_get(input, "policy");
    columns = json_object_object_get(policy, "columnAxes");
    terminals = json_object_object_get(policy, "terminalAxes");
    gaps = json_object_object_get(policy, "canonicalGaps");
    json_object *wide_ranges = json_object_object_get(input, "wide");
    range_count = json_object_array_length(wide_ranges);
    ranges = allocate(range_count, sizeof *ranges);
    for (size_t i = 0; i < range_count; i++) {
        json_object *pair = json_object_array_get_idx(wide_ranges, i);
        ranges[i].first = json_object_get_int(json_object_array_get_idx(pair, 0));
        ranges[i].last = json_object_get_int(json_object_array_get_idx(pair, 1));
    }
    json_object *items = json_object_object_get(input, "groups");
    size_t count = json_object_array_length(items);
    Group *groups = allocate(count, sizeof *groups);
    for (size_t i = 0; i < count; i++) {
        json_object *group = json_object_array_get_idx(items, i);
        groups[i].run = read_rows(json_object_object_get(group, "rows"));
        json_object *measure = json_object_object_get(group, "measure");
        if (measure) groups[i].measure = read_rows(measure);
    }
    if (!iterations) batch(groups, count, true);
    else {
        for (int i = 0; i < 10; i++) batch(groups, count, false);
        double start = now_ms();
        for (int i = 0; i < iterations; i++) batch(groups, count, false);
        printf("%.8f\n", (now_ms() - start) / iterations);
    }
    for (size_t i = 0; i < count; i++) {
        free_rows(groups[i].run);
        free_rows(groups[i].measure);
    }
    free(groups);
    free(ranges);
    json_object_put(input);
    return 0;
}
