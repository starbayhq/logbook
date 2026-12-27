// What differs between two versions of a note, for the owner to see before choosing.
import { after, type Inside } from './markdown.ts'
import { isBlank } from './text.ts'

type Kind = ' ' | '-' | '+'

/** One line to show. A dash is only in the first version, a plus only in the second, and
 *  … stands for lines that are the same. Of a part it says whether it is new or gone. */
export interface Line { kind: Kind | '…'; parts: [text: string, differs: boolean][] }

/** With more pairs than this to compare in all, the owner would wait for each letter that is typed. */
const MOST = 2_000_000
/** Of more changed lines in a row, only these are shown. */
const SHOWN = 1000
/** Lines that are the same around one that is not. */
const AROUND = 2

/** A short way from one list to the other. Lines with words stay rather than empty ones.
 *  It takes what it compares off the pairs that are left. */
function way(a: string[], b: string[], left: { pairs: number }): [Kind, string][] {
  let top = 0, end = 0
  while (top < a.length && top < b.length && a[top] === b[top]) top++
  while (end < Math.min(a.length, b.length) - top && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  const old = a.slice(top, a.length - end), fresh = b.slice(top, b.length - end)
  const out = a.slice(0, top).map((text): [Kind, string] => [' ', text])
  const wide = fresh.length + 1
  const few = old.length * fresh.length <= left.pairs
  if (few) left.pairs -= old.length * fresh.length
  // How much of the rest is the same, from each place on.
  const worth = old.map(text => isBlank(text) ? 1 : 99)
  const rest = new Uint32Array(few ? (old.length + 1) * wide : 0)
  if (few) for (let i = old.length - 1; i >= 0; i--) for (let j = fresh.length - 1; j >= 0; j--) {
    rest[i * wide + j] = old[i] === fresh[j] ? rest[(i + 1) * wide + j + 1] + worth[i] : Math.max(rest[(i + 1) * wide + j], rest[i * wide + j + 1])
  }
  for (let i = 0, j = 0; i < old.length || j < fresh.length;) {
    if (few && i < old.length && old[i] === fresh[j]) { out.push([' ', old[i++]]); j++ }
    else if (i < old.length && (!few || j === fresh.length || rest[(i + 1) * wide + j] >= rest[i * wide + j + 1])) out.push(['-', old[i++]])
    else out.push(['+', fresh[j++]])
  }
  return out.concat(a.slice(a.length - end).map(text => [' ', text]))
}

/** As way, for the lines of two texts. If some moved, the same words below another heading or task are something else. For
 *  that, only those above count that both texts have, ticked or not, or a new name for a heading would change all below it.
 *  Of some that say the same, what is below each tells which one it is. */
function ways(a: string[], b: string[], left: { pairs: number }): [kind: Kind, line: string, below?: string][] {
  const { pairs } = left, plain = way(a, b, left), only = (kind: Kind) => plain.flatMap(([one, line]) => one === kind ? [line] : [])
  if (left.pairs === pairs || !share(only('-'), only('+'))) return plain
  const numbers = new Map<string, number>(), twins = new Set([a, b].flatMap(lines => [...places(lines)].flatMap(([name, at]) => at < 0 ? name : [])))
  const placed = (lines: string[], others: string[]) => {
    const both = new Set(others.map(unticked)), above: [depth: number, number: number][] = []
    let code: Inside = null // a # begins no section there
    return lines.map((line, i) => {
      if (isBlank(line)) return `${line}\n${above.findLast(([level]) => level < 7)?.[1] ?? 0}` // only by its section
      code = after(line, code)
      const level = code ? 7 + indent(line) : depth(line), name = unticked(line), twin = twins.has(name)
      while (above.length && above.at(-1)![0] >= level) above.pop()
      const next = twin ? lines.slice(i + 1, i + 20) : [], end = next.findIndex(line => !isBlank(line) && depth(line) <= level)
      const below = above.at(-1)?.[1] ?? 0, key = `${below} ${name} ${next.slice(0, end < 0 ? 20 : end).join('\n').trimEnd()}`
      const number = numbers.get(key) ?? numbers.set(key, numbers.size + 1).size
      if (both.has(name)) above.push([level, number])
      return `${line}\n${twin ? number : below}`
    })
  }
  return way(placed(a, b), placed(b, a), { pairs }).map(([kind, said]) => [kind, ...said.split('\n') as [string, string]])
}

/** Where a place in the old text is in the next one: at the same words, or where they were. */
export function placeIn(next: string, old: string, at: number): number {
  if (next === old) return at
  let start = 0, to = 0, gone = '', come = '', moved = false // where the lines begin that changed in a row, what they said and say, and whether some moved
  for (const [kind, line, below] of ways(old.split('\n'), next.split('\n'), { pairs: MOST })) {
    moved = below !== undefined
    if (kind === '-') gone += line + '\n'
    else if (kind === '+') come += line + '\n'
    else {
      if (at < start + gone.length) break
      start += gone.length
      to += come.length
      gone = come = ''
      if (at <= start + line.length) return to + at - start
      start += line.length + 1
      to += line.length + 1
    }
  }
  at -= start
  let head = 0, tail = 0
  while (!moved && head < at && gone[head] === come[head]) head++
  while (!moved && tail < Math.min(gone.length, come.length) - head && gone.at(-1 - tail) === come.at(-1 - tail)) tail++
  return Math.min(next.length, to + (head === at || at < gone.length - tail ? head : at + come.length - gone.length))
}

/** Where a text changed: from which of its lines to which, and what is there now. If lines came or went, equal
 *  ones beside them could be meant as well. Low and high are how far that goes. */
interface Part { from: number; to: number; low: number; high: number; lines: string[]; /** Those that came or went, each with what it is below. */ said: Set<string>; /** One that was here is at another place now. */ moved?: boolean }

function changes(old: string[], next: string[]): Part[] {
  const all: Part[] = [], was: string[] = []
  let at = 0, last: Kind = ' '
  for (const [kind, line, below] of ways(old, next, { pairs: MOST })) {
    const said = `${line}\n${below}`
    if (kind !== ' ' && last === ' ') all.push({ from: at, to: at, low: at, high: at, lines: [], said: new Set() })
    if (kind !== ' ') all.at(-1)!.said.add(said)
    if (kind === '+') all.at(-1)!.lines.push(line)
    else was[at++] = said
    if (kind === '-') all.at(-1)!.to = all.at(-1)!.high = at
    last = kind
  }
  const came = new Map(all.flatMap(one => one.lines.map(line => [unticked(line), one] as const)))
  all.forEach((one, n) => {
    one.moved = old.slice(one.from, one.to).some(line => !isBlank(line) && (came.get(unticked(line)) ?? one) !== one)
    if (one.to - one.from === 1 && one.lines.length === 1) return // this line changed where it is
    const same = (i: number) => isBlank(old[i]) || one.said.has(was[i])
    for (let i = one.from - 1; i >= (all[n - 1]?.to ?? 0) && same(i); i--) if (!isBlank(old[i])) one.low = i
    for (let i = one.to; i < (all[n + 1]?.from ?? old.length) && same(i); i++) if (!isBlank(old[i])) one.high = i + 1
  })
  return all
}

const unticked = (line: string) => line.replace(/\[[xX]\]/, '[ ]')
/** Where each line is, ticked or not. -1: more than one says this. */
const places = (lines: string[]) => { const all = new Map<string, number>(); for (const [i, name] of lines.map(unticked).entries()) all.set(name, all.has(name) ? -1 : i); return all }
/** Whether a line with words is in both, ticked or not. */
const share = (some: string[], others: string[]) => { const said = new Set(others.map(unticked)); return some.some(line => !isBlank(line) && said.has(unticked(line))) }

/** How far to the right a line begins. */
const indent = (line: string) => line.replaceAll('\t', '    ').search(/\S|$/)
/** How deep a heading is. All other lines are deeper, the more the further they begin to the right. */
const depth = (line = '') => /^ {0,3}(#{1,6})\s/.exec(line)?.[1].length ?? 7 + indent(line)
const begins = (lines: string[]) => lines.find(line => !isBlank(line))
const shape = (lines: string[]) => lines.filter(line => !isBlank(line)).map(indent).join()
const isDetail = (line = '') => /^\s+\S/.test(line)
/** Whether new lines still belong to what they were written for if these come above them: a detail to its task, and the rest to its section. */
const fits = (lines: string[], above: string[], own = depth(begins(lines))) => !above.some(line => !isBlank(line) && depth(line) < own)

/** Whether something new would come below other words than it was written for, as the line above went, moved or got company. */
const adrift = (one: Part, other: Part, lines: string[]) => other.to === one.from && other.from < one.to && (other.moved || shape(other.lines) !== shape(lines.slice(other.from, other.to))) &&
  (isDetail(begins(one.lines)) || one.lines.length > one.to - one.from && !fits(one.lines, [...lines.slice(other.from, other.to), ...other.lines]))

/** Both changes of a text in one. Null: they are about the same lines, or could be. */
export function merged(old: string, mine: string, theirs: string): string | null {
  const [lines, one, two] = [old, mine, theirs].map(text => text.split('\n')), out: string[][] = []
  // A tick goes along with its task, wherever the other side moved it.
  const [here, there] = [one, two].map(places)
  for (const [task, at] of places(lines)) {
    const i = here.get(task) ?? -1, j = there.get(task) ?? -1
    if (at < 0 || i < 0 || j < 0) continue
    if (two[j] === lines[at]) lines[at] = two[j] = one[i]
    else if (one[i] === lines[at]) lines[at] = one[i] = two[j]
  }
  const [a, b] = [one, two].map(side => new Map(changes(lines, side).map(one => [JSON.stringify([one.from, one.to, one.lines]), one])))
  // What both did counts once, and is in nobody's way. But a line that both took away can have come to another place.
  const own = [...a].filter(([key]) => !b.has(key)), more = [...b].filter(([key]) => !a.has(key))
  const gone = [...a].flatMap(([key, one]) => b.has(key) ? lines.slice(one.from, one.to) : [])
  if (share([...own, ...more].flatMap(([, one]) => one.lines), gone)) return null
  if (own.some(([, one]) => more.some(([, other]) => one.low < other.high && other.low < one.high || adrift(one, other, lines) || adrift(other, one, lines)))) return null
  let at = 0, last: Part | undefined
  for (const one of [...new Map([...a, ...b]).values()].sort((one, other) => one.from - other.from || one.to - other.to)) {
    if (one.from === last?.from && one.to === last.to) {
      if (share(one.lines, last.lines)) return null
      const ways = [[last.lines, one.lines], [one.lines, last.lines]]
      if (isBlank(last.lines[0]) && !isBlank(one.lines[0])) ways.reverse() // a new paragraph comes after what goes on with the old one
      const way = ways.find(([above, below]) => fits(below, above))
      if (!way) return null
      out.splice(-1, 1, ...way)
    } else out.push(lines.slice(at, one.from), one.lines)
    at = one.to
    last = one
  }
  return [...out, lines.slice(at)].flat().join('\n')
}

const words = (text: string) => text.match(/[\p{L}\p{M}\p{N}]+|\s+|[^]/gu) ?? []

/** Two lines with the words that differ, or null if they have little in common. */
function beside(a: string, b: string, left: { pairs: number }): [Line, Line] | null {
  if (a.length + b.length > 6000) return null
  const steps = way(words(a), words(b), left)
  const same = steps.reduce((sum, [kind, text]) => sum + (kind === ' ' ? text.trim().length : 0), 0)
  if (same * 3 < Math.max(a.length, b.length)) return null
  const line = (kind: Kind): Line => {
    const parts: Line['parts'] = []
    for (const [step, text] of steps) {
      if (step !== ' ' && step !== kind) continue
      const last = parts.at(-1)
      if (last?.[1] === (step === kind)) last[0] += text
      else parts.push([text, step === kind])
    }
    return { kind, parts }
  }
  return [line('-'), line('+')]
}

/** The lines to show of two versions. */
export function compare(mine: string, other: string): Line[] {
  const left = { pairs: MOST }
  const steps = ways(mine.split('\n'), other.split('\n'), left)
  const out: Line[] = []
  let extra = SHOWN // bound the work even if none of the lines go together
  for (let i = 0; i < steps.length;) {
    const run = (kind: Kind) => {
      const from = i
      while (i < steps.length && steps[i][0] === kind) i++
      return steps.slice(from, i).map(([, text]) => text)
    }
    const first = i === 0
    const same = run(' '), gone = run('-'), come = run('+')
    const plain = (kind: Kind) => (text: string): Line => ({ kind, parts: [[text, false]] })
    const before = first ? 0 : AROUND, after = i === steps.length && !gone.length && !come.length ? 0 : AROUND
    const some = (count: number, what: string): Line => ({ kind: '…', parts: [[count.toLocaleString() + what, false]] })
    const hidden = same.length - before - after
    if (hidden > 1) {
      out.push(...same.slice(0, before).map(plain(' ')), some(hidden, ' lines are the same'), ...same.slice(same.length - after).map(plain(' ')))
    } else out.push(...same.map(plain(' ')))
    const pairs: [Line[], Line[]] = [[], []]
    // An added line need not hide the words that changed beside it. Walk the shorter
    // side, skipping only as many lines on the other as there are extra.
    const more = gone.length > come.length
    const [few, many] = more ? [come, gone] : [gone, come]
    for (let a = 0, b = 0; a < Math.min(few.length, SHOWN); a++, b++) {
      const end = Math.min(a + many.length - few.length, SHOWN - 1)
      for (let at = b; at <= end && (at === b || extra-- > 0); at++) {
        const [i, j] = more ? [at, a] : [a, at]
        const pair = beside(gone[i], come[j], left)
        if (!pair) continue
        pairs[0][i] = pair[0]
        pairs[1][j] = pair[1]
        b = at
        break
      }
    }
    for (const [side, lines, kind] of [[0, gone, '-'], [1, come, '+']] as const) {
      out.push(...lines.slice(0, SHOWN).map((text, n) => pairs[side][n] ?? plain(kind)(text)))
      if (lines.length > SHOWN) out.push(some(lines.length - SHOWN, ' more lines are not shown'))
    }
  }
  return out
}
