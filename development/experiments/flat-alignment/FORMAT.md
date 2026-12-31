# Controlled replay format

This is an experiment on trusted generated data, not a public file format. Each standalone program takes
`FILE COUNT`. Read the whole binary once, little-endian on this host, no JSON. Use flat unsigned 32-bit
words and a trailing UTF-8 byte pool. Word indices below are absolute from the first word, byte offsets
are relative to the pool. All offsets and sizes fit u32. No pointers per row, dictionaries or object graphs.

- Header (8 words): magic 0x31415842, number of groups, first row word index, first cell word index,
  pool start word index, exact output byte count, maximum rows per group (including extra), maximum cells per row.
- Groups start at word 8. Each has 4 words: first row **ordinal**, output row count, total row count
  (including extra measurement peers after output rows), number of body columns (maximum body count).
- Row (5 words): first cell **ordinal**, number of body cells, indentation byte offset, indent byte length,
  indent display width. If the group splits off a shared terminal comma, the high bit (0x80000000)
  of the body count is set on every row. In that case the cell after the body is the terminal.
- Cell (8 words): text byte offset, text byte length, canonical ASCII spaces BEFORE this cell (zero for first),
  column axis flag (1 = pad if followed by another body cell), then 4 display widths indexed by
  starting column modulo 4. Each width is a delta, not the ending column. The producer resolves tabs,
  wide characters and policy just once. The terminal cell has its own gap and text.

Algorithm per group, all implementations:
1. Use preallocated u32 scratch arrays for current columns, current cell widths and target widths, capacity
   from header. Initialize columns from indent widths. Loop over body columns. For each column, visit all
   rows that have that cell, advance by its gap and look up width using column % 4. Compute max width
   over rows with another body cell. Second pass over rows: advance by cell width, padded to max only
   if axis flag and continuing. For split terminal groups, max final column over all rows is terminal target.
2. Render only output rows in order into one preallocated byte buffer, copying indent and cell text,
   inserting canonical gaps and padding. Recompute display positions from widths while rendering.
   Never pad last body cell except to align a split terminal at target, then emit its own gap and text.
   Append one LF byte after EVERY rendered row, including last. No other delimiters. Check output length.
3. No explicit allocation inside the kernel. COUNT=0 writes exact rendered buffer to stdout once.
   COUNT>0: warm up 10 times, then time COUNT full kernel calls using a monotonic clock; keep each call
   observable (consume output[i % length] in a checksum or black box), no timed stdout. After timing compute
   FNV-1a 32 over the last full rendered byte buffer (seed 2166136261, XOR byte then wrapping multiply
   by 16777619). Print two space-separated decimal numbers: mean milliseconds per batch and unsigned
   FNV value. The harness checks every final digest and compares every single-shot output with original.
