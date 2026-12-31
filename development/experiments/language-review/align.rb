# frozen_string_literal: true

# Replay prepared BoxBox alignment groups without parsing or editing source files.
require 'json'

class Aligner
  def initialize(data)
    policy = data.fetch('policy')
    @columns = policy.fetch('columnAxes').to_h { |axis| [axis, true] }
    @terminals = policy.fetch('terminalAxes')
    @gaps = policy.fetch('canonicalGaps')
    @wide = data.fetch('wide')
  end

  def align(group)
    rows = group.fetch('rows')
    measure = group['measure'] || rows
    first = rows.first.fetch('slots')
    terminal = first.last.fetch('axis')
    strip = @terminals.include?(terminal) &&
            rows.any? { |row| row['slots'].length != first.length } &&
            rows.all? { |row| row['slots'].last['axis'] == terminal }
    widths = column_widths(measure, strip)
    return rows.map { |row| rebuild(row, false, widths).first } unless strip

    target = measure.map { |row| rebuild(row, true, widths).last }.max
    rows.map do |row|
      code, column = rebuild(row, true, widths)
      code << ' ' * (target - column) << @gaps.fetch(terminal, ' ') << row['slots'].last['text']
    end
  end

  private

  # Tab stops include the indent and the widths of all preceding columns.
  def advance(text, column)
    return column + text.bytesize if text.ascii_only? && !text.include?("\t")

    text.each_codepoint do |cp|
      if cp == 9
        column += 4 - column % 4
      else
        range = @wide.bsearch { |_, last| last >= cp } if cp >= 128
        column += cp >= 128 && range && range.first <= cp ? 2 : 1
      end
    end
    column
  end

  def cells(row, strip)
    slots = row['slots']
    strip && @terminals.include?(slots.last['axis']) ? slots[0...-1] : slots
  end

  # A row's final cell cannot widen a column that other rows continue past.
  def column_widths(measure, strip)
    columns = measure.map { |row| advance(row['indent'], 0) }
    profiles = measure.map { |row| cells(row, strip) }
    Array.new(profiles.map(&:length).max) do |i|
      width = 0
      continuing = []
      profiles.each_with_index do |slots, j|
        next if i + 1 >= slots.length

        axis = slots[i]['axis']
        start = columns[j]
        start = advance(@gaps.fetch(axis, ' '), start) if i.positive?
        columns[j] = advance(slots[i]['text'], start)
        width = [width, columns[j] - start].max
        continuing << [j, start] if @columns[axis]
      end
      continuing.each { |j, start| columns[j] = start + width }
      width
    end
  end

  def rebuild(row, strip, widths)
    code = row['indent'].dup
    column = advance(code, 0)
    slots = cells(row, strip)
    slots.each_with_index do |slot, i|
      axis = slot['axis']
      if i.positive?
        gap = @gaps.fetch(axis, ' ')
        code << gap
        column = advance(gap, column)
      end
      code << slot['text']
      start = column
      column = advance(slot['text'], start)
      if i + 1 < slots.length && @columns[axis]
        pad = [0, widths[i] - (column - start)].max
        code << ' ' * pad
        column += pad
      end
    end
    [code, column]
  end
end

data = JSON.parse(File.read(ARGV.fetch(0), encoding: 'UTF-8'))
count = Integer(ARGV.fetch(1))
aligner = Aligner.new(data)
run = -> { data.fetch('groups').map { |group| aligner.align(group) } }
if count.zero?
  STDOUT.binmode.write(JSON.generate(run.call))
else
  10.times { run.call }
  result = nil
  start = Process.clock_gettime(Process::CLOCK_MONOTONIC)
  count.times { result = run.call }
  elapsed = Process.clock_gettime(Process::CLOCK_MONOTONIC) - start
  raise 'Missing output' unless result.length == data.fetch('groups').length

  puts elapsed * 1000 / count
end
