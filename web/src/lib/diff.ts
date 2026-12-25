// What differs between two versions of a note, for the owner to see before choosing.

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

/** The shortest way from one list to the other. It takes what it compares off the pairs that are left. */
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
  const rest = new Uint32Array(few ? (old.length + 1) * wide : 0)
  if (few) for (let i = old.length - 1; i >= 0; i--) for (let j = fresh.length - 1; j >= 0; j--) {
    rest[i * wide + j] = old[i] === fresh[j] ? rest[(i + 1) * wide + j + 1] + 1 : Math.max(rest[(i + 1) * wide + j], rest[i * wide + j + 1])
  }
  for (let i = 0, j = 0; i < old.length || j < fresh.length;) {
    if (few && i < old.length && old[i] === fresh[j]) { out.push([' ', old[i++]]); j++ }
    else if (i < old.length && (!few || j === fresh.length || rest[(i + 1) * wide + j] >= rest[i * wide + j + 1])) out.push(['-', old[i++]])
    else out.push(['+', fresh[j++]])
  }
  return out.concat(a.slice(a.length - end).map(text => [' ', text]))
}

export const words = (text: string) => text.match(/[\p{L}\p{M}\p{N}]+|\s+|[^]/gu) ?? []

/** Which parts of a text were in the one before it. Both come as lines, cut into parts. Only lines
 *  that differ are compared part by part, as all of them would take too long. */
export function kept(before: string[][], now: string[][]): boolean[][] {
  const left = { pairs: MOST }
  const out: boolean[][] = []
  let old: string[] = [], fresh: string[][] = []
  const flush = () => {
    const same = way(old, fresh.flat(), left).filter(([kind]) => kind !== '-').map(([kind]) => kind === ' ')
    for (const line of fresh) out.push(same.splice(0, line.length))
    old = []
    fresh = []
  }
  let i = 0, j = 0
  for (const [kind] of way(before.map(line => line.join('')), now.map(line => line.join('')), left)) {
    if (kind === '-') old.push(...before[i++])
    else if (kind === '+') fresh.push(now[j++])
    else {
      flush()
      out.push(now[j++].map(() => true))
      i++
    }
  }
  flush()
  return out
}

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
  const steps = way(mine.split('\n'), other.split('\n'), left)
  const out: Line[] = []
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
    const pairs = gone.length === come.length ? gone.slice(0, SHOWN).map((text, n) => beside(text, come[n], left)) : []
    for (const [side, lines, kind] of [[0, gone, '-'], [1, come, '+']] as const) {
      out.push(...lines.slice(0, SHOWN).map((text, n) => pairs[n]?.[side] ?? plain(kind)(text)))
      if (lines.length > SHOWN) out.push(some(lines.length - SHOWN, ' more lines are not shown'))
    }
  }
  return out
}
