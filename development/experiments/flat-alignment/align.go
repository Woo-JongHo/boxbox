package main

import (
	"encoding/binary"
	"fmt"
	"log"
	"os"
	"strconv"
	"time"
)

const terminal uint32 = 1 << 31

type replay struct {
	words, rows, cells       []uint32
	pool, output             []byte
	columns, widths, targets []uint32
}

func decode(data []byte) replay {
	if len(data) < 32 || binary.LittleEndian.Uint32(data) != 0x31415842 {
		log.Fatal("invalid replay header")
	}
	words := make([]uint32, binary.LittleEndian.Uint32(data[16:]))
	for i := range words {
		words[i] = binary.LittleEndian.Uint32(data[i*4:])
	}
	return replay{
		words:   words,
		rows:    words[words[2]:words[3]],
		cells:   words[words[3]:],
		pool:    data[len(words)*4:],
		output:  make([]byte, words[5]),
		columns: make([]uint32, words[6]),
		widths:  make([]uint32, words[6]),
		targets: make([]uint32, words[7]),
	}
}

func (b *replay) cell(first, j uint32) []uint32 {
	start := (first + j) * 8
	return b.cells[start : start+8]
}

func (b *replay) measure(rows []uint32, n, count uint32) uint32 {
	for i := range n {
		b.columns[i] = rows[5*i+4]
	}
	for j := range count {
		var target uint32
		for i := range n {
			body := rows[5*i+1] &^ terminal
			if j >= body {
				continue
			}
			cell := b.cell(rows[5*i], j)
			b.columns[i] += cell[2]
			width := cell[4+b.columns[i]%4]
			b.widths[i] = width
			if j+1 < body {
				target = max(target, width)
			}
		}
		b.targets[j] = target
		for i := range n {
			body := rows[5*i+1] &^ terminal
			if j >= body {
				continue
			}
			width := b.widths[i]
			if j+1 < body && b.cell(rows[5*i], j)[3] != 0 {
				width = target
			}
			b.columns[i] += width
		}
	}
	var end uint32
	if n > 0 && rows[1]&terminal != 0 {
		for _, col := range b.columns[:n] {
			end = max(end, col)
		}
	}
	return end
}

func spaces(out []byte, n uint32) []byte {
	start := len(out)
	out = out[:start+int(n)]
	for i := range out[start:] {
		out[start+i] = ' '
	}
	return out
}

func (b *replay) emit(out []byte, offset, size uint32) []byte {
	end := len(out) + int(size)
	copy(out[len(out):end], b.pool[offset:offset+size])
	return out[:end]
}

func (b *replay) run() {
	out := b.output[:0]
	for g := range b.words[1] {
		group := b.words[8+4*g : 12+4*g]
		rows := b.rows[5*group[0]:]
		end := b.measure(rows, group[2], group[3])
		for i := range group[1] {
			row := rows[5*i : 5*i+5]
			out = b.emit(out, row[2], row[3])
			col := row[4]
			body := row[1] &^ terminal
			for j := range body {
				cell := b.cell(row[0], j)
				out = spaces(out, cell[2])
				col += cell[2]
				out = b.emit(out, cell[0], cell[1])
				width := cell[4+col%4]
				if j+1 < body && cell[3] != 0 {
					out = spaces(out, b.targets[j]-width)
					width = b.targets[j]
				}
				col += width
			}
			if row[1]&terminal != 0 {
				cell := b.cell(row[0], body)
				out = spaces(out, end-col+cell[2])
				out = b.emit(out, cell[0], cell[1])
			}
			out = out[:len(out)+1]
			out[len(out)-1] = '\n'
		}
	}
	if len(out) != len(b.output) {
		panic("incorrect output length")
	}
}

var checksum byte

func main() {
	if len(os.Args) != 3 {
		log.Fatal("usage: align FILE COUNT")
	}
	count, err := strconv.Atoi(os.Args[2])
	if err != nil || count < 0 {
		log.Fatal("invalid count")
	}
	data, err := os.ReadFile(os.Args[1])
	if err != nil {
		log.Fatal(err)
	}
	b := decode(data)
	if count == 0 {
		b.run()
		if _, err := os.Stdout.Write(b.output); err != nil {
			log.Fatal(err)
		}
		return
	}
	for range 10 {
		b.run()
	}
	start := time.Now()
	for i := range count {
		b.run()
		checksum ^= b.output[i%len(b.output)]
	}
	elapsed := time.Since(start)
	hash := uint32(2166136261)
	for _, v := range b.output {
		hash = (hash ^ uint32(v)) * 16777619
	}
	fmt.Printf("%.9f %d\n", float64(elapsed)/float64(time.Millisecond)/float64(count), hash)
}
