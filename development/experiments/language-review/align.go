// Replay prepared BoxBox profiles without parsing or editing source files.
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"runtime"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"
)

type slot struct{ Axis, Text string }
type row struct {
	Indent string
	Slots  []slot
}
type group struct{ Rows, Measure []row }
type input struct {
	Policy struct {
		ColumnAxes, TerminalAxes []string
		CanonicalGaps            map[string]string
	}
	Wide   [][2]rune
	Groups []group
}

// Width ranges come from the reference engine. Tabs use the current display column.
func (in *input) advance(text string, column int) int {
	for _, ch := range text {
		switch {
		case ch == '\t':
			column += 4 - column%4
		case ch < 128:
			column++
		default:
			column++
			i := sort.Search(len(in.Wide), func(i int) bool { return in.Wide[i][1] >= ch })
			if i < len(in.Wide) && in.Wide[i][0] <= ch {
				column++
			}
		}
	}
	return column
}

func (in *input) gap(axis string) string {
	if gap, ok := in.Policy.CanonicalGaps[axis]; ok {
		return gap
	}
	return " "
}

func (in *input) cells(r row, strip bool) []slot {
	last := len(r.Slots) - 1
	if strip && last >= 0 && slices.Contains(in.Policy.TerminalAxes, r.Slots[last].Axis) {
		return r.Slots[:last]
	}
	return r.Slots
}

// Only rows with a successor can widen a non-final column.
func (in *input) widths(measure []row, strip bool) []int {
	type cursor struct {
		slots         []slot
		column, width int
	}
	state := make([]cursor, len(measure))
	count := 0
	for i, r := range measure {
		state[i] = cursor{slots: in.cells(r, strip), column: in.advance(r.Indent, 0)}
		count = max(count, len(state[i].slots))
	}
	widths := make([]int, count)
	for j := range widths {
		for i := range state {
			c := &state[i]
			if j >= len(c.slots) {
				continue
			}
			s := c.slots[j]
			if j > 0 {
				c.column = in.advance(in.gap(s.Axis), c.column)
			}
			c.width = in.advance(s.Text, c.column) - c.column
			if j+1 == count || j+1 < len(c.slots) {
				widths[j] = max(widths[j], c.width)
			}
		}
		for i := range state {
			c := &state[i]
			if j+1 < len(c.slots) {
				if slices.Contains(in.Policy.ColumnAxes, c.slots[j].Axis) {
					c.width = max(c.width, widths[j])
				}
				c.column += c.width
			}
		}
	}
	return widths
}

func (in *input) rebuild(r row, strip bool, widths []int) (string, int) {
	var code strings.Builder
	code.WriteString(r.Indent)
	column := in.advance(r.Indent, 0)
	cells := in.cells(r, strip)
	for i, s := range cells {
		if i > 0 {
			gap := in.gap(s.Axis)
			code.WriteString(gap)
			column = in.advance(gap, column)
		}
		code.WriteString(s.Text)
		start := column
		column = in.advance(s.Text, start)
		if i+1 < len(cells) && slices.Contains(in.Policy.ColumnAxes, s.Axis) {
			pad := max(0, widths[i]-(column-start))
			code.WriteString(strings.Repeat(" ", pad))
			column += pad
		}
	}
	return code.String(), column
}

// Inputs contain nonempty profiles. The measurement region may include unedited peers.
func (in *input) align(g group) []string {
	if g.Measure == nil {
		g.Measure = g.Rows
	}
	first := g.Rows[0].Slots
	terminal := first[len(first)-1].Axis
	shared := slices.Contains(in.Policy.TerminalAxes, terminal)
	mixed := false
	for _, r := range g.Rows {
		mixed = mixed || len(r.Slots) != len(first)
		shared = shared && r.Slots[len(r.Slots)-1].Axis == terminal
	}
	strip := mixed && shared
	widths := in.widths(g.Measure, strip)
	target := 0
	if strip {
		for _, r := range g.Measure {
			_, end := in.rebuild(r, true, widths)
			target = max(target, end)
		}
	}
	lines := make([]string, len(g.Rows))
	for i, r := range g.Rows {
		code, end := in.rebuild(r, strip, widths)
		if strip {
			code += strings.Repeat(" ", target-end) + in.gap(terminal) + r.Slots[len(r.Slots)-1].Text
		}
		lines[i] = code
	}
	return lines
}

func (in *input) run() [][]string {
	result := make([][]string, len(in.Groups))
	for i, g := range in.Groups {
		result[i] = in.align(g)
	}
	return result
}

func main() {
	if len(os.Args) != 3 {
		fmt.Fprintln(os.Stderr, "usage: align input.json iterations")
		os.Exit(2)
	}
	n, err := strconv.Atoi(os.Args[2])
	if err != nil || n < 0 {
		fmt.Fprintln(os.Stderr, "iterations must be a nonnegative integer")
		os.Exit(2)
	}
	data, err := os.ReadFile(os.Args[1])
	if err != nil {
		panic(err)
	}
	var in input
	if err := json.Unmarshal(data, &in); err != nil {
		panic(err)
	}
	if n == 0 {
		var buf bytes.Buffer
		encoder := json.NewEncoder(&buf)
		encoder.SetEscapeHTML(false)
		if err := encoder.Encode(in.run()); err != nil {
			panic(err)
		}
		if _, err := os.Stdout.Write(bytes.TrimSuffix(buf.Bytes(), []byte("\n"))); err != nil {
			panic(err)
		}
		return
	}
	for range 10 {
		runtime.KeepAlive(in.run())
	}
	start := time.Now()
	for range n {
		runtime.KeepAlive(in.run())
	}
	fmt.Println(float64(time.Since(start)) / 1e6 / float64(n))
}
