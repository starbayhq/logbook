// What differs between two versions of a note, for the owner to see before choosing.
import { after, isListLine, type Inside } from './markdown.ts'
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
  let [top, end] = ends(a, b)
  while (end && isBlank(a[a.length - end])) end-- // what is new begins with words, and not with the blank line above them
  const old = a.slice(top, a.length - end), fresh = b.slice(top, b.length - end)
  const out = a.slice(0, top).map((text): [Kind, string] => [' ', text])
  const wide = fresh.length, pairs = old.length * wide
  const few = pairs <= left.pairs
  if (few) left.pairs -= pairs
  // Only one row of scores is needed. Remember where adding wins over removing.
  const add = new Uint8Array(few ? pairs : 0)
  if (few && old.length === 1) {
    const at = fresh.indexOf(old[0])
    if (at > 0) add.fill(1, 0, at)
  } else if (few && pairs && wide > 1) {
    // Link each word or line to its previous occurrence. Start at the last match
    // and skip rows without one. Limit the index to the shorter side.
    const narrow = old.length < wide, last = new Map<string, number>()
    if (narrow) for (const line of old) last.set(line, -1)
    const prior = new Int32Array(wide)
    for (let j = 0; j < wide; j++) {
      const at = last.get(fresh[j])
      if (narrow && at === undefined) continue
      prior[j] = at ?? -1
      last.set(fresh[j], j)
    }
    const score = new Uint32Array(wide + 1)
    for (let i = old.length - 1; i >= 0; i--) {
      const text = old[i]
      let match = last.get(text)
      if (match === undefined || match < 0) continue
      const weight = isBlank(text) ? 1 : isListLine(text, 0) ? 98 : 99 // a name counts more than the list below it
      let corner = score[match + 1]
      for (let j = match; j >= 0; j--) {
        const below = score[j]
        if (j === match) { score[j] = corner + weight; match = prior[j] }
        else if (score[j + 1] > below) {
          score[j] = score[j + 1]
          add[i * wide + j] = 1
        }
        corner = below
      }
    }
  }
  for (let i = 0, j = 0; i < old.length || j < wide;) {
    if (few && i < old.length && old[i] === fresh[j]) { out.push([' ', old[i++]]); j++ }
    else if (i < old.length && (!few || j === wide || !add[i * wide + j])) out.push(['-', old[i++]])
    else out.push(['+', fresh[j++]])
  }
  return out.concat(a.slice(a.length - end).map(text => [' ', text]))
}

/** For each line the number of the one that it is below, or 0. Number gives each line its own, false if it has none, but ends what is above it,
 *  and undefined if all is as without this line. */
function above(deep: number[], number: (i: number, below: number) => number | false | undefined): number[] {
  const over: [depth: number, number: number][] = []
  return deep.map((own, i) => {
    let at = over.length
    while (at && over[at - 1][0] >= own) at--
    const below = over[at - 1]?.[1] ?? 0, mine = number(i, below)
    if (mine !== undefined) over.length = at
    if (mine) over.push([own, mine])
    return below
  })
}

/** As way, for the lines of two texts. If some moved, the same words below another heading or task are something else: if
 *  "# Tu, - Shop" goes above "# Mo" and that gets a "- Shop" too, this one is new, though lines alone say it is the other one.
 *  Only those above count that both texts have, ticked or not, or a new name for a heading would change all below it.
 *  Of some that say the same, all that is below each tells which one it is. */
function ways(a: string[], b: string[], left: { pairs: number }): [kind: Kind, line: string, below?: string][] {
  const { pairs } = left, plain = way(a, b, left), only = (kind: Kind) => plain.flatMap(([one, line]) => one === kind ? [line] : [])
  if (left.pairs === pairs || !share(only('-'), only('+'))) return plain
  const numbers = new Map<string, number>(), number = (key: string) => numbers.get(key) ?? numbers.set(key, numbers.size + 1).size
  const said = [a, b].map(lines => lines.map(called)), texts = [a, b].map((lines, n) => {
    const deep = depths(lines), heads: number[] = [], both = new Set(said[1 - n])
    const names = said[n].map((words, i) => {
      if (deep[i] % 1) return words
      if (deep[i] < 8) heads.length = deep[i]
      const name = `${heads.flat()}\n${words}` // each day of a week can have the same headings below it
      if (deep[i] < 8 && both.has(words)) heads[deep[i]] = number(name)
      return name
    })
    return { lines, deep, names }
  })
  const twins = new Set(texts.flatMap(({ names }) => [...places(names)].flatMap(([name, at]) => at < 0 ? name : [])))
  const [old, next] = texts.map(({ lines, deep, names }, n) => {
    const trees: number[] = [], right: number[] = [] // a number for each line with all that is below it, and the lines that are below none yet
    for (let i = lines.length - 1; i >= 0; i--) if (!isBlank(lines[i])) {
      let key = names[i]
      while (right.length && deep[right.at(-1)!] > deep[i]) key += '\n' + trees[right.pop()!]
      trees[i] = number(key)
      right.push(i)
    }
    const both = new Set(texts[1 - n].names), own = (i: number, below: number) => number(below + (twins.has(names[i]) ? '\n' + trees[i] : ' ' + names[i]))
    const heads = above(deep, (i, below) => !isBlank(lines[i]) && both.has(names[i]) && own(i, below))
    return lines.map((line, i) => isBlank(line) ? line + '\n' : // the same everywhere
      `${line}\n${twins.has(names[i]) ? own(i, heads[i]) : deep[i] % 1 ? '' : heads[i]}`)
  })
  return way(old, next, { pairs }).map(([kind, said]) => [kind, ...said.split('\n') as [string, string]])
}

/** Where a place in the old text is in the next one: in its line, also if that says something else now, or where that was.
 *  Along: somebody can have moved the line, if there is only one that could be it. */
export function placeIn(next: string, old: string, at: number, along = false): number {
  if (next === old) return at
  const [was, now] = [old, next].map(text => text.split('\n').map(unticked)), known = places(was)
  const row = old.slice(0, at).split('\n').length - 1, own = was[row], off = at - (at && old.lastIndexOf('\n', at - 1) + 1)
  const begin = (i: number) => now.slice(0, i).reduce((sum, line) => sum + line.length + 1, 0)
  const word = [/[\p{L}\p{M}\p{N}]*$/u.exec(own.slice(Math.max(0, off - 60), off))![0].length, /^[\p{L}\p{M}\p{N}]*/u.exec(own.slice(off, off + 60))![0].length]
  /** Where the place is in this text, if it has so many letters before and after the place, and so has the old line, both only once. */
  const spot = (text: string, ...around: number[][]) => {
    const [line, said] = [own, text].map(one => one.toLowerCase())
    for (const [before, after] of around) {
      const part = line.slice(Math.max(0, off - before), off + after), found = said.indexOf(part)
      if (part && part.length === before + after && found >= 0 && found === said.lastIndexOf(part) && line.indexOf(part) === line.lastIndexOf(part)) return found + before
    }
  }
  /** The same place in this line. */
  const inside = (i: number) => {
    const [head, tail] = ends(own, now[i], off)
    return begin(i) + (head === off ? off : off < own.length - tail ? spot(now[i], word) ?? head : off + now[i].length - own.length)
  }
  const only = (is: (line: string, i: number) => boolean) => { const i = now.findIndex(is); return i >= 0 && now.findLastIndex(is) === i ? i : -1 }
  along &&= !isBlank(own)
  const once = known.get(own)! >= 0
  let to = along && once ? only(line => line === own) : -1
  if (to === row && next.startsWith(old.slice(0, at))) return at // same unique line and everything above it
  if (to >= 0) return inside(reworded(was, now, [[row, to]])(row, to).sort((a, b) => Math.abs(a - row) - Math.abs(b - row))[0] ?? to)
  // The lines around it that changed in a row begin at from, and at first now.
  const steps = ways(was, now, { pairs: MOST }), after = steps.filter(([kind]) => kind !== '-')
  let i = 0, j = 0, from = 0, first = 0, under: string | undefined
  for (const [kind, , below] of steps) {
    if (kind === ' ' && i === row) return inside(j)
    if (kind === ' ' && i > row) break
    if (kind === '-' && i === row) under = below
    if (kind !== '+') i++
    if (kind !== '-') j++
    if (kind === ' ') [from, first] = [i, j]
  }
  // With too many lines to compare, way counts everything between the changes as new.
  // Even a blank line can have the same neighbors just once in both texts.
  if ((i - from) * (j - first) > MOST) {
    const same = (lines: string[], n: number) => lines[n] === own && lines[n - 1] === was[row - 1] && lines[n + 1] === was[row + 1]
    const found = only((_, n) => same(now, n))
    if (found >= 0 && !was.some((_, n) => n !== row && same(was, n))) return inside(found)
  }
  const fresh = now.slice(first, j).flatMap((line, n) => known.has(line) || isBlank(line) ? [] : first + n)
  if (along && !once) to = only((line, i) => line === own && after[i][0] === '+' && after[i][2] === under) // moved with what it is below
  else if (along && letters(own)) to = only(line => !known.has(line) && (fresh.length ? line.startsWith(own) && !goesOn(line, own.length) : keeps(own, line)))
  if (to >= 0) return inside(to)
  // A line can be several now, or a list. The letters before or after the place lead there, or its word if there are no other words than before.
  const all = now.slice(first, j).join(' '), part = spot(all, [60, 0], [0, 60], [15, 0], [0, 15], ...bare(own) === bare(all) ? [word] : [])
  if (part !== undefined) return begin(first) + part
  // The new line with the most of it. If it is two lines now, the one with this place.
  let best = Math.min(first + row - from, j - 1), most = 0
  for (const n of fresh) {
    const [head, tail] = ends(own, now[n]), much = letters(own.slice(0, head) + own.slice(own.length - tail))
    const score = much && much + (much === letters(now[n]) && (off <= head || tail && off >= own.length - tail) ? own.length : 0) - (goesOn(now[n], head) ? 0.5 : 0)
    if (score > most) [best, most] = [n, score]
  }
  return Math.min(next.length, best < first ? begin(first) : inside(best))
}
/** The same for the caret, which goes along with its line. It never stands inside an emoji, or between a letter and its sign. */
export function caretIn(next: string, old: string, at: number, stay = false): number {
  // A file stays before the next words even if Enter moved its line down.
  const place = stay && next.startsWith(old.slice(0, at)) ? at : placeIn(next, old, at, true)
  const letter = place && new Intl.Segmenter().segment(next).containing(place - 1)
  return letter ? letter.index + letter.segment.length : place
}

/** What was chosen in the old text, in the next one. It stays chosen while its lines say the same, ticked or not, or the next letter
 *  would replace what somebody else has put there. With more or fewer such lines than before, nobody knows which ones were chosen. */
export function chosenIn(next: string, old: string, start: number, end: number): [number, number] {
  if (next === old) return [start, end]
  const from = caretIn(next, old, start)
  if (start === end) return [from, from]
  const [now, was] = [next, old].map(text => `\n${text}\n`.replace(/\[[xX]\]/g, '[ ]')), to = from + end - start
  const lines = (text: string, from: number, to: number) => text.slice(text.lastIndexOf('\n', from), text.indexOf('\n', to) + 1)
  const own = lines(was, start, end), times = (text: string) => { let n = 0; for (let at = -1; (at = text.indexOf(own, at + 1)) >= 0;) if (++n > 99) return NaN; return n }
  if (lines(now, from, to) === own && times(now) === times(was)) return [from, to]
  const at = caretIn(next, old, old[end - 1] === '\n' ? end - 1 : end)
  return [at, at]
}

/** Where a text changed: from which of its lines to which, and what is there now. If lines came or went, equal
 *  ones beside them could be meant as well. Low and high are how far that goes. */
interface Part {
  from: number; to: number; low: number; high: number; lines: string[]
  /** How deep these are, and which lines of both texts together. */ deep: number[]; numbers: number[]
  /** Those that came or went, each with what it is below. */ said: Set<string>
}

function changes(old: string[], next: string[]) {
  const all: Part[] = [], was: string[] = [], now = depths(next)
  let at = 0, to = 0, last: Kind = ' '
  for (const [kind, line, below] of ways(old, next, { pairs: MOST })) {
    const said = `${line}\n${below}`
    if (kind !== ' ' && last === ' ') all.push({ from: at, to: at, low: at, high: at, lines: [], deep: [], numbers: [], said: new Set() })
    const one = all.at(-1)!
    if (kind !== ' ') one.said.add(said)
    if (kind === '+') { one.lines.push(line); one.deep.push(now[to]) }
    else was[at++] = said
    if (kind === '-') one.to = one.high = at
    else to++
    last = kind
  }
  all.forEach((one, n) => {
    if (one.to - one.from === 1 && one.lines.length === 1) return // this line changed where it is
    const same = (i: number) => isBlank(old[i]) || one.said.has(was[i])
    for (let i = one.from - 1; i >= (all[n - 1]?.to ?? 0) && same(i); i--) if (!isBlank(old[i])) one.low = i
    for (let i = one.to; i < (all[n + 1]?.from ?? old.length) && same(i); i++) if (!isBlank(old[i])) one.high = i + 1
  })
  return { parts: all, deep: now }
}

const unticked = (line: string) => !line.includes('[') ? line : line.replace(/\[[xX]\]/, '[ ]')
/** What tells a line from others. Of an item it is all that it says, ticked or not. Of the rest only the words, so ## Ada, **ada** and Ada: are the same. */
const called = (line: string) => isListLine(unquoted(line), 0) ? unticked(line) : line.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu)?.join(' ') ?? line
/** Whether two names can be the same one, as Ada and 2. Ada (3 May). */
const alike = (a: string, b: string) => ` ${a} `.includes(` ${b} `) || ` ${b} `.includes(` ${a} `)
/** Where each line is, ticked or not. -1: more than one says this. */
function places(lines: string[]) {
  const all = new Map<string, number>()
  for (let i = 0; i < lines.length; i++) {
    const name = unticked(lines[i])
    all.set(name, all.has(name) ? -1 : i)
  }
  return all
}
/** Whether a line with words is in both, ticked or not. */
const share = (some: string[], others: string[]) => { const said = new Set(others.map(called)); return some.some(line => !isBlank(line) && said.has(called(line))) }

/** How deep each line is: a heading by its #, or if it is all bold, and all others deeper, the more the further they begin to the right. An
 *  item is below the words above its list, and what goes on with it is below it, also without spaces. The marks of a quote do not count,
 *  and in code a # begins no section. */
function depths(lines: string[]): number[] {
  let code: Inside = null, item = 0
  return lines.map(line => {
    code = after(line, code)
    const bare = unquoted(line), heading = code ? null : /^ {0,3}(?:(#{1,6})\s|\*\*[^*]+\*\*:?\s*$)/.exec(line)
    const own = heading ? heading[1]?.length ?? 7 : 8 + (bare.includes('\t') ? bare.replaceAll('\t', '    ') : bare).search(/\S|$/)
    if (code || heading || isBlank(bare)) item = 0
    else if (isListLine(bare, 0)) return (item = own) + 0.25
    else if (item) return Math.max(own, item + 0.5)
    return isBlank(line) ? Infinity : own
  })
}
/** A text right below a list is often about something else than its last item. */
const apart = (deep: number) => deep % 1 === 0.5 ? deep - 0.5 : deep
const unquoted = (line: string) => !line.includes('>') ? line : line.replace(/^(?:[ \t]*>)+ ?/, '')
/** The words, without numbers and marks. */
const bare = (text: string) => text.toLowerCase().match(/\p{L}[\p{L}\p{M}]*/gu)?.join(' ')
const letters = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, '').length
/** Whether a word does not end here, as Jo in John. */
const goesOn = (line: string, at: number) => /^[\p{L}\p{M}\p{N}]/u.test(line.slice(at, at + 2))
/** How much two texts or lists have in common from the start, up to a place, and from the end. */
export function ends(a: string | string[], b: string | string[], at = a.length): [head: number, tail: number] {
  let head = 0, tail = 0
  while (head < Math.min(at, b.length) && a[head] === b[head]) head++
  while (tail < Math.min(a.length, b.length) - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  return [head, tail]
}
/** Whether a line only says more now, or only less, and begins as far to the right. With other words, it could be another one. */
function keeps(line: string, now: string) {
  const [short, long] = [line, now].sort((a, b) => a.length - b.length)
  if (short.search(/[^\s>#*]/) !== long.search(/[^\s>#*]/)) return false
  if (long.startsWith(short) || short.length * 4 < long.length) return long.startsWith(short) // or a very long line takes seconds
  const [few, many] = [short, long].map(text => text.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu) ?? [])
  let found = 0
  for (const word of many) if (word === few[found]) found++ // from London to Paris is not the way back
  return found > 0 && found === few.length
}
/** How deep the first line with words is. */
const begins = (deep: number[]) => deep.find(one => one < Infinity) ?? 0
/** Whether new lines still belong to what they were written for if these come above them: a detail to its task, and the rest to its section. */
const fits = (deep: number[], above: number[]) => !above.some(one => one < (begins(deep) || 8))

/** A line that is below another heading, item or name than before was moved there. Or it says something else now and another one got its words, as
 *  when two prices went up. This finds what it could be then: the lines that are new where it was and are like it. If a line like it had to make
 *  room for it, each new one could be it, or if there is none, nobody knows and it finds the line itself.
 *  With check, only those pairs of lines will be asked about. */
function reworded(old: string[], next: string[], check?: [number, number][]): (at: number, to: number) => number[] {
  const under = [0], numbers = new Map<string, number>()
  const number = (words: string, below: number) => { const name = `${below}\n${words}`; return numbers.get(name) ?? numbers.set(name, under.push(below) - 1).get(name)! }
  const levels = [old, next].map(lines => depths(lines).map(apart))
  // If each pair has the very same lines above it, matching names cannot change that.
  // Only a line followed by a deeper one can be above another.
  if (check) {
    const [was, now] = [old, next].map((lines, n) => above(levels[n], (i, below) => levels[n][i + 1] > levels[n][i] && number(lines[i], below)))
    if (check.every(([at, to]) => was[at] === now[to])) return () => []
  }
  const all = [old, next].map(lines => lines.map(called)), times = new Map<string, number>(), is = new Map<string, string>()
  all.forEach((lines, n) => lines.forEach(line => times.set(line, (times.get(line) ?? 0) + (n ? 1 : -1))))
  // Ada is 1. Ada now, if no other name like it went. In the month before, she can still be Ada.
  const [went, came] = [-1, 1].map(sign => [...times].flatMap(([line, n]) => { const name = n * sign > 0 && bare(line); return name ? [{ line, name }] : [] }))
  if (went.length * came.length < 1e5) for (const { line, name } of came) {
    const like = went.filter(one => alike(one.name, name)), same = like.filter(one => one.name === name), [one, more] = same.length ? same : like
    if (one && !more) is.set(line, one.line)
  }
  const said = all.map(lines => lines.map(line => is.get(line) ?? line)), names = said.map(lines => new Set(lines))
  const paths = [old, next].map((lines, n) => above(levels[n], (i, below) => !isBlank(lines[i]) && names[1 - n].has(said[n][i]) && number(said[n][i], below)))
  const there = paths.map((path, n) => new Set(path.map((below, i) => number(said[n][i], below))))
  /** This one if both texts have it there, or else what it is below. A label that only comes or goes above a list moves nothing. */
  const near = (one: number): number => one && !there.every(all => all.has(one)) ? near(under[one]) : one
  const [had, has] = paths.map(path => path.map(near))
  const left = new Map<number, number>(), count = (one: number, by: number) => { const n = left.get(one) ?? 0; left.set(one, n + by); return n }
  const own = said[0].map((line, i) => number(line, had[i]))
  for (const one of own) count(one, 1)
  const come = Map.groupBy(next.keys(), i => count(number(said[1][i], has[i]), -1) > 0 || isBlank(next[i]) ? -1 : has[i]) // also a second one that says the same
  const gone = Map.groupBy(old.keys(), i => left.get(own[i])! > 0 && !isBlank(old[i]) ? had[i] : -1)
  const words = (line: string) => bare(unticked(line))?.split(' ') ?? []
  return (at, to) => {
    if (had[at] === has[to]) return []
    const line = words(old[at]), [fresh, lost] = [come.get(had[at]), gone.get(has[to])].map(some => (some ?? []).slice(0, 100))
    /** Half of its words are in there. If something had to make room for it, the first, the last or a longer one is enough, or that both are one word, as days. */
    const like = (text: string) => {
      const now = words(text), known = new Set(now)
      return line.filter(word => known.has(word)).length >= line.length / 2 || lost.length > 0 && (line[0] === now[0] || line.at(-1) === now.at(-1) || line.some(word => word.length > 3 && known.has(word)) || line.length < 2 && now.length < 2)
    }
    // What only went on to the next day did not make room.
    return lost.some(i => times.get(said[0][i])! < 0 && like(old[i])) ? fresh.length ? fresh : [to] : fresh.filter(i => like(next[i]))
  }
}

/** Only skip checking a retry if the two edits are on separate lines.
 *  A repeated line might have changed at either end of the run. */
export function overlap(old: string, one: string, two: string): boolean {
  if (one === old || two === old) return false
  if (one === two) return true
  const lines = old.split('\n')
  function range(text: string) {
    const next = text.split('\n'), [head, tail] = ends(lines, next)
    const [, back] = ends(lines, next, 0) // allow the matching ends to overlap
    const from = Math.min(head, lines.length - back, next.length - back)
    const added = next.slice(head, next.length - tail), removed = lines.slice(head, lines.length - tail)
    // A single task that was just ticked or extended is still there.
    const kept = added.length === 1 && removed.length === 1 && keeps(unticked(removed[0]), unticked(added[0]))
    return { from, to: lines.length - tail, longer: next.length > lines.length, added, removed, kept }
  }
  const a = range(one), b = range(two)
  const gap = Math.max(a.from, b.from) - Math.min(a.to, b.to)
  if (gap < 0 || gap === 0 && a.longer && b.longer || share(a.added, b.added)) return true
  // The same task can have moved, changed indentation and gained words.
  const repeated = share(a.removed, b.removed)
  if (repeated && !a.kept && !b.kept) return true
  if (!repeated && !a.longer && !b.longer) return false
  const label = (line: string) => unticked(line).trim().toLowerCase().replace(/^(?:[-*+]|\d+[.)])\s+\[ \]\s+/, '')
  const was = repeated ? label((a.kept ? a : b).removed[0]) : undefined
  const [here, there] = [a, b].map(part => part.added.filter(line => !isBlank(line)))
  if (here.length * there.length > 10_000) return true // ask before comparing whole lists word by word
  let left = MOST
  for (const x of here) for (const y of there) {
    if ((left -= x.length + y.length) < 0) return true
    const p = label(x), q = label(y)
    // Undoing a tick has nothing to undo if the task is already back as it was.
    if ((p === was || q === was) && (x === unticked(x)) !== (y === unticked(y))) continue
    if (alike(p, q) || keeps(p, q)) return true
  }
  return false
}

/** Both changes of a text in one. Null: they are about the same lines, or could be. */
export function merged(old: string, mine: string, theirs: string): string | null {
  if (mine === old) return theirs
  const [lines, one, two] = [old, mine, theirs].map(text => text.split('\n'))
  // A tick, and words that came or went, go along with their line, wherever the other side moved it.
  const differences = () => [one, two].map(side => changes(lines, side)), initial = differences()
  const known = places(lines), [here, there] = [one, two].map((side, n) => {
    const all = places(side), rows = initial[n].parts.flatMap(({ from, to, lines: come }) => Array.from({ length: Math.max(to - from, come.length) }, (_, i) => {
      const was = unticked(from + i < to ? lines[from + i] : ''), is = unticked(come[i] ?? ''), stays = keeps(was, is)
      return { was, is, stays, sure: stays && come.length <= to - from }
    }))
    // Call Jo can be Call John or, further down, Call Jo tomorrow. But unless lines came, one that stays where it is can be no other.
    for (const [i, { was, is, stays }] of rows.entries()) if (stays && !known.has(is) && !(all.has(was) && letters(was)) &&
      !rows.slice(Math.max(0, i - 25), i + 26).some((one, n) => Math.max(0, i - 25) + n !== i && !one.sure && (keeps(was, one.is) || keeps(one.was, is)))) all.set(was, all.get(is)!)
    return all
  })
  const edits: [at: number, i: number, j: number][] = []
  for (const [line, at] of known) {
    const i = here.get(line) ?? -1, j = there.get(line) ?? -1
    if (at < 0 || i < 0 || j < 0 || one[i] === lines[at] && two[j] === lines[at]) continue
    edits.push([at, i, j])
  }
  // Compare the original headings before carrying any edits across.
  const others = edits.length ? [one, two].map((side, n) => reworded(lines, side, edits.map(edit => [edit[0], edit[n + 1]]))) : []
  for (const [at, i, j] of edits) {
    if (others[0](at, i).length || others[1](at, j).length) return null
    if (two[j] === lines[at] || two[j] === one[i]) lines[at] = two[j] = one[i]
    else if (one[i] === lines[at]) lines[at] = one[i] = two[j]
  }
  // If all edits on one side went along with their lines, only the other side is left.
  const same = (side: string[]) => side.length === lines.length && side.every((line, i) => line === lines[i])
  // If an edit can also be a new line, check its neighbors below.
  const shared = (name: string) => here.has(name) && there.has(name)
  const addedName = (name: string) => !known.has(name) && shared(name)
  if (!edits.some(([at]) => addedName(unticked(lines[at])))) {
    if (same(one)) return two.join('\n')
    if (same(two)) return one.join('\n')
  }
  const sides = edits.length ? differences() : initial
  const [first, b] = sides.map(({ parts }) => new Map(parts.map(one => [JSON.stringify([one.from, one.to, one.lines]), one])))
  // What both did counts once, and is in nobody's way. But a line that both took away can have come to another place.
  const a = new Map([...first].map(([key, one]) => [key, b.get(key) ?? one])), all: Part[] = []
  const [own, more] = [[a, b], [b, a]].map(([some, others]) => [...some].flatMap(([key, one]) => others.has(key) ? [] : [one]))
  const gone = [...a].flatMap(([key, one]) => b.has(key) ? lines.slice(one.from, one.to) : [])
  if (share([...own, ...more].flatMap(one => one.lines), gone)) return null
  // One side adds a whole day and the other writes in the day before it. Even equal tasks are
  // different if the name of that day, and each name above it, occurs only once in its section.
  for (const [added, edits, text] of [[a, b, one], [b, a, two]] as const) {
    if (added.size !== 1) continue
    const [part] = added.values(), { from, to, low } = part
    if (from !== to || low === from) continue
    const deep = depths(text).map(apart), level = apart(begins(part.deep))
    const day = deep.findLastIndex((d, i) => i < from && d <= level)
    if (deep[day] !== level || begins(deep.slice(from + part.lines.length)) > level ||
      [...edits.values()].some(edit => edit.from <= day || edit.to > from || edit.deep.some(d => apart(d) <= level))) continue
    const heads = above(deep, i => i + 1), names = text.map((line, i) => heads[i] + '\n' + called(line)), at = places(names)
    let i = day
    while (i >= 0 && at.get(names[i]) === i) i = heads[i] - 1
    if (i < 0) part.low = from
  }
  if (own.some(one => more.some(other => one.low < other.high && other.low < one.high))) return null
  for (const one of [...new Set([...a.values(), ...b.values()])].sort((one, other) => one.from - other.from || one.to - other.to)) {
    const last = all.at(-1)
    if (one.from === last?.from && one.to === last.to) {
      if (share(one.lines, last.lines)) return null
      const ways = [[last, one], [one, last]]
      if (isBlank(last.lines[0]) && !isBlank(one.lines[0])) ways.reverse() // a new paragraph comes after what goes on with the old one
      const way = ways.find(([above, below]) => fits(below.deep, above.deep))
      if (!way) return null
      all.splice(-1, 1, ...way)
    } else all.push(one)
  }
  // Each line gets a number, a new one its own. A heading or other words in the same place are still the same line if they are called alike.
  // With another name they are if it is the only new one and nobody is called like the old one. If not, or if another one is called alike too, they can
  // have changed places as well.
  const deep = depths(lines), olds = [...new Set([...a.values(), ...b.values()].flatMap(one => lines.slice(one.from, one.to)).map(called))], times = new Map<string, number>()
  /** How many of the lines that went or say something else now could be this one. */
  const was = (name: string) => times.get(name) ?? times.set(name, olds.length > 1000 ? 2 : olds.filter(one => alike(one, name)).length).get(name)!
  let number = lines.length
  for (const parts of [a, b]) {
    let names = 0, other: [Part, i: number, at: number] | undefined
    for (const one of parts.values()) {
      const [had, has] = [lines.slice(one.from, one.to), one.lines].map(some => some.flatMap((line, i) => isBlank(line) ? [] : i))
      const same = new Map(had.map(i => [called(lines[one.from + i]), i])), place = new Map(has.map((i, n) => [i, had[n]]))
      one.numbers = one.lines.map((line, i) => {
        const name = called(line), at = one.from + (same.get(name) ?? place.get(i) ?? NaN), isName = at >= 0 && deep[at] % 1 !== 0.25
        if (isName && (same.has(name) || alike(called(lines[at]), name) && was(name) < 2)) return at
        if (isName) other = [one, i, at]
        if (isName || one.deep[i] < 8 || line.trimEnd().endsWith(':')) names++
        return number++
      })
    }
    if (!other || names !== 1) continue
    const [one, i, at] = other, split = (line: string) => (bare(line) ?? called(line)).split(' '), old = new Set(split(lines[at]))
    if (!was(called(one.lines[i])) && ![...parts.values()].some(({ lines }) => lines.some(line => split(line).every(word => old.has(word))))) one.numbers[i] = at
  }
  const names = lines.map(called)
  /** The text with these changes, what its lines are called, and where each one is: below which one, right after which one, and at which place. */
  const write = (parts: Iterable<Part>, depth?: number[]) => {
    const text: string[] = [], own: number[] = [], where: [head: number, last: number, place: number, old: number][] = []
    let at = 0, last = -1
    const same = (to: number) => { for (; at < to; at++) { text.push(lines[at]); own.push(at) } }
    for (const one of parts) {
      same(one.from)
      for (const [i, line] of one.lines.entries()) { text.push(line); own.push(one.numbers[i]) }
      at = one.to
    }
    same(lines.length)
    const deep = depth ?? depths(text), is = (i: number) => !isBlank(text[i]) && (apart(deep[i]) === deep[i] || text[i].trimEnd().endsWith(':')) && i + 1
    const levels = deep.map(apart), heads = above(levels, is)
    const olds = above(levels, i => own[i] < lines.length ? is(i) : undefined)
    for (const [i, number] of own.entries()) if (!isBlank(text[i])) {
      where[number] = [own[heads[i] - 1] ?? -1, last, i, own[olds[i] - 1] ?? -1]
      last = number
    }
    const labels = text.map((line, i) => lines[own[i]] === line ? names[own[i]] : called(line))
    let index: Map<string, number>
    return { text, names: labels, where, repeated: (name: string) => (index ??= places(labels)).get(name) === -1 }
  }
  const both = write(all), before = write([], deep), left = write(a.values(), sides[0].deep), right = write(b.values(), sides[1].deep)
  // A change to a neighbor can hide a shared addition. Compare whole lines in
  // the same group, including a neighbor already reworded above.
  const added = new Map<string, Part>()
  for (const part of all) for (const [i, line] of part.lines.entries()) {
    const name = unticked(line)
    if (isBlank(line) || !shared(name)) continue
    const [head, , at] = both.where[part.numbers[i]]
    if (part.from + i < part.to && before.names[part.from + i] === both.names[at]) continue
    const key = `${head}\n${name}`, last = added.get(key)
    if (last !== part && last?.to === part.from) return null
    added.set(key, part)
    if (!known.has(name)) for (const n of [part.from - 1, part.to]) {
      if (lines[n] && unticked(lines[n]) === name && both.where[n]?.[0] === head) return null
    }
  }
  /** Ignore a new group above the line, unless it was elsewhere before or stands beside a name like Ada: and starts another list. */
  const below = ({ names, where }: typeof both, at: number) => {
    const [head, , , old] = where[at]
    for (let up = head; up >= lines.length; up = where[up][0]) if (lines[old]?.trimEnd().endsWith(':') && where[up][0] === where[old]?.[0] || was(names[where[up][2]])) return up
    return old
  }
  for (const [side, parts, other, others] of [[left, a, right, more], [right, b, left, own]] as const) {
    let could: ReturnType<typeof reworded> | undefined
    /** An equal line beside what came or went could be meant as well. */
    const unsure = (at: number) => others.some(({ from, to, low, high }) => low <= at && at < from || to <= at && at < high)
    /** Whether an old line could be another one now: others say the same or almost the same, and it is below something else, at any height. If it is gone,
     *  what it was below has to be there still. */
    const strays = (at: number) => {
      if (at < 0 || at >= lines.length) return false
      const moved = other.where[at]
      let up = before.where[at][0], to = moved ? below(other, at) : other.where[up] ? up : -1
      while (up >= 0 && up === to) [up, to] = [before.where[up][0], below(other, to)]
      return up !== to && (before.repeated(before.names[at]) || other.repeated(before.names[at]) || !!moved && (could ??= reworded(lines, other.text))(at, moved[2]).length > 0)
    }
    for (const one of parts.values()) {
      for (let at = one.from; at < one.to; at++) if (!isBlank(lines[at]) && strays(at)) return null
      for (const [i, number] of one.numbers.entries()) {
        if (isBlank(one.lines[i]) || one.from + i < one.to && deep[one.from + i] === one.deep[i]) continue // in the place of an old one
        // It has to be below the heading, words or item that it was written for. A new heading above does no harm if the line right above it is
        // still the same.
        const [head, last] = side.where[number], [now, above] = both.where[number]
        if (now !== head && (above !== last || unsure(last) || below(side, number) !== below(both, number))) return null
        // And no other line could be the one that it was written for.
        if (unsure(head) || strays(head)) return null
      }
    }
  }
  return both.text.join('\n')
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
