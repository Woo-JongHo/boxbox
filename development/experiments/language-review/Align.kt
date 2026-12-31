/** Replay prepared BoxBox rows with Kotlin/JVM and the supplied display width policy. */
import com.google.gson.GsonBuilder
import java.io.File

private class Slot(val axis: String, val text: String)
private class Row(val indent: String, val slots: List<Slot>)
private class Group(val rows: List<Row>, val measure: List<Row>?)
private class Policy(val columnAxes: List<String>, val canonicalGaps: Map<String, String>, val terminalAxes: List<String>)
private class Input(val groups: List<Group>, val policy: Policy, val wide: List<IntArray>)

private class Planner(private val policy: Policy, private val wide: List<IntArray>) {
    private fun gap(axis: String) = policy.canonicalGaps[axis] ?: " "

    /** Count Unicode scalar values and four-column tab stops from the current display column. */
    private fun advance(text: String, start: Int): Int {
        var column = start
        var index = 0
        while (index < text.length) {
            val cp = text.codePointAt(index)
            index += Character.charCount(cp)
            column += when {
                cp == 9 -> 4 - column % 4
                cp < 128 -> 1
                wide.binarySearch { range ->
                    when {
                        cp < range[0] -> 1
                        cp > range[1] -> -1
                        else -> 0
                    }
                } >= 0 -> 2
                else -> 1
            }
        }
        return column
    }

    private fun size(row: Row, strip: Boolean): Int =
        if (strip && row.slots.last().axis in policy.terminalAxes) row.slots.size - 1 else row.slots.size

    /** Exclude final cells from columns that have a successor on another row. */
    private fun widths(rows: List<Row>, strip: Boolean): IntArray {
        val lengths = IntArray(rows.size) { size(rows[it], strip) }
        val columns = IntArray(rows.size) { advance(rows[it].indent, 0) }
        val spans = IntArray(rows.size)
        val result = IntArray(lengths.max())
        for (pos in result.indices) {
            for (i in rows.indices) {
                if (pos >= lengths[i]) continue
                val cell = rows[i].slots[pos]
                if (pos > 0) columns[i] = advance(gap(cell.axis), columns[i])
                spans[i] = advance(cell.text, columns[i]) - columns[i]
                if (pos == result.lastIndex || pos + 1 < lengths[i]) result[pos] = maxOf(result[pos], spans[i])
            }
            for (i in rows.indices) {
                if (pos + 1 >= lengths[i]) continue
                columns[i] += if (rows[i].slots[pos].axis in policy.columnAxes) maxOf(result[pos], spans[i]) else spans[i]
            }
        }
        return result
    }

    private fun render(row: Row, widths: IntArray, strip: Boolean, terminal: Int? = null): String {
        val count = size(row, strip)
        val line = StringBuilder(row.indent)
        var column = advance(row.indent, 0)
        for (pos in 0 until count) {
            val cell = row.slots[pos]
            if (pos > 0) {
                val separator = gap(cell.axis)
                line.append(separator)
                column = advance(separator, column)
            }
            val start = column
            line.append(cell.text)
            column = advance(cell.text, column)
            if (pos + 1 < count && cell.axis in policy.columnAxes) {
                val pad = (widths[pos] - (column - start)).coerceAtLeast(0)
                repeat(pad) { line.append(' ') }
                column += pad
            }
        }
        if (terminal != null) {
            val last = row.slots.last()
            repeat(terminal - column) { line.append(' ') }
            line.append(gap(last.axis)).append(last.text)
        }
        return line.toString()
    }

    /** Only mixed-length rows sharing a terminal receive a separate terminal column. */
    fun align(group: Group): List<String> {
        val rows = group.rows
        val measure = group.measure ?: rows
        val first = rows.first().slots
        val axis = first.last().axis
        val strip = axis in policy.terminalAxes && rows.any { it.slots.size != first.size } &&
            rows.all { it.slots.last().axis == axis }
        val widths = widths(measure, strip)
        val terminal = if (strip) measure.maxOf { advance(render(it, widths, true), 0) } else null
        return rows.map { render(it, widths, strip, terminal) }
    }
}

@Volatile private var sink: List<List<String>>? = null

fun main(args: Array<String>) {
    val gson = GsonBuilder().disableHtmlEscaping().create()
    val input = File(args[0]).bufferedReader().use { gson.fromJson(it, Input::class.java) }
    val planner = Planner(input.policy, input.wide)
    fun batch() = input.groups.map(planner::align)

    val iterations = args[1].toInt()
    if (iterations == 0) {
        System.out.write(gson.toJson(batch()).toByteArray(Charsets.UTF_8))
        System.out.flush()
        return
    }
    repeat(10) { sink = batch() }
    val start = System.nanoTime()
    repeat(iterations) { sink = batch() }
    println((System.nanoTime() - start) / 1e6 / iterations)
}
