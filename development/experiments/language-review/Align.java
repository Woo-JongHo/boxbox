import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Set;

/** Replay prepared row groups using the width table exported by BoxBox. */
public final class Align {
    private record Slot(String axis, String text) {}
    private record Row(String indent, Slot[] slots) {
        Slot last() { return slots[slots.length - 1]; }
    }
    private record Group(Row[] rows, Row[] measure) {}
    private record Policy(Set<String> columnAxes, HashMap<String, String> canonicalGaps,
                          Set<String> terminalAxes) {}
    private record Input(Policy policy, Group[] groups, int[][] wide) {}

    private static volatile String[][] sink;
    private final Input input;

    private Align(Input input) { this.input = input; }

    private boolean wide(int cp) {
        int lo = 0, hi = input.wide.length;
        while (lo < hi) {
            int mid = (lo + hi) >>> 1;
            if (input.wide[mid][1] < cp) lo = mid + 1;
            else hi = mid;
        }
        return lo < input.wide.length && input.wide[lo][0] <= cp;
    }

    /** Tabs advance from the actual display column, including padding from earlier slots. */
    private int advance(String text, int column) {
        for (int i = 0; i < text.length();) {
            int cp = text.codePointAt(i);
            column += cp == '\t' ? 4 - column % 4 : cp >= 128 && wide(cp) ? 2 : 1;
            i += Character.charCount(cp);
        }
        return column;
    }

    private String gap(Slot slot) {
        return input.policy.canonicalGaps.getOrDefault(slot.axis, " ");
    }

    private boolean sharedTerminal(Row[] rows) {
        String axis = rows[0].last().axis;
        if (!input.policy.terminalAxes.contains(axis)) return false;
        boolean mixed = false;
        for (Row row : rows) {
            if (!axis.equals(row.last().axis)) return false;
            mixed |= row.slots.length != rows[0].slots.length;
        }
        return mixed;
    }

    private int length(Row row, boolean strip) {
        return row.slots.length - (strip && input.policy.terminalAxes.contains(row.last().axis) ? 1 : 0);
    }

    /** Only continuing rows determine the position of the next column. */
    private int[] widths(Row[] rows, boolean strip) {
        int[] columns = new int[rows.length], lengths = new int[rows.length], sizes = new int[rows.length];
        int count = 0;
        for (int i = 0; i < rows.length; i++) {
            columns[i] = advance(rows[i].indent, 0);
            lengths[i] = length(rows[i], strip);
            count = Math.max(count, lengths[i]);
        }
        int[] widths = new int[count];
        for (int p = 0; p < count; p++) {
            for (int i = 0; i < rows.length; i++) {
                if (p >= lengths[i]) continue;
                Slot slot = rows[i].slots[p];
                if (p > 0) columns[i] = advance(gap(slot), columns[i]);
                sizes[i] = advance(slot.text, columns[i]) - columns[i];
                if (p + 1 == count || p + 1 < lengths[i]) widths[p] = Math.max(widths[p], sizes[i]);
            }
            for (int i = 0; i < rows.length; i++) {
                if (p + 1 >= lengths[i]) continue;
                columns[i] += input.policy.columnAxes.contains(rows[i].slots[p].axis)
                    ? Math.max(widths[p], sizes[i]) : sizes[i];
            }
        }
        return widths;
    }

    /** Render the nonterminal cells and return their end column for shared punctuation. */
    private int rebuild(Row row, boolean strip, int[] widths, StringBuilder code) {
        int column = advance(row.indent, 0);
        int n = length(row, strip);
        for (int p = 0; p < n; p++) {
            Slot slot = row.slots[p];
            if (p > 0) {
                String gap = gap(slot);
                code.append(gap);
                column = advance(gap, column);
            }
            int start = column;
            code.append(slot.text);
            column = advance(slot.text, column);
            if (p + 1 < n && input.policy.columnAxes.contains(slot.axis)) {
                int pad = Math.max(0, widths[p] - (column - start));
                code.append(" ".repeat(pad));
                column += pad;
            }
        }
        return column;
    }

    private String[] align(Group group) {
        Row[] measure = group.measure == null ? group.rows : group.measure;
        boolean strip = sharedTerminal(group.rows);
        int[] widths = widths(measure, strip);
        int target = 0;
        if (strip) {
            for (Row row : measure) {
                target = Math.max(target, rebuild(row, true, widths, new StringBuilder(row.indent)));
            }
        }
        String[] lines = new String[group.rows.length];
        for (int i = 0; i < group.rows.length; i++) {
            Row row = group.rows[i];
            StringBuilder code = new StringBuilder(row.indent);
            int end = rebuild(row, strip, widths, code);
            if (strip) code.append(" ".repeat(target - end)).append(gap(row.last())).append(row.last().text);
            lines[i] = code.toString();
        }
        return lines;
    }

    private String[][] run() {
        String[][] output = new String[input.groups.length][];
        for (int i = 0; i < output.length; i++) output[i] = align(input.groups[i]);
        return output;
    }

    public static void main(String[] args) throws IOException {
        Gson gson = new GsonBuilder().disableHtmlEscaping().create();
        Align engine = new Align(gson.fromJson(Files.readString(Path.of(args[0])), Input.class));
        int iterations = Integer.parseInt(args[1]);
        if (iterations == 0) {
            System.out.write(gson.toJson(engine.run()).getBytes(StandardCharsets.UTF_8));
            System.out.flush();
            return;
        }
        for (int i = 0; i < 10; i++) sink = engine.run();
        long start = System.nanoTime();
        for (int i = 0; i < iterations; i++) sink = engine.run();
        System.out.println((System.nanoTime() - start) / 1e6 / iterations);
    }
}
