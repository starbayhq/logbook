// Markdown while it is being written: the painted copy behind the text field,
// and the edits that keys and buttons make. The markers stay visible, and
// nothing here changes how wide a character is.
//
// Based on the notes editor in Starbay Pilot (packages/web/src/extensions/
// eclipse/notes/markdown.js), Copyright (c) 2026 Arpit Jalan, MIT License.
import { lineAnswer, resultAt } from '../vendor/calc.js'
import { frontMatter, TAG } from './text.ts'

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
export const esc = (text: string) => text.replace(/[&<>"']/g, c => ESCAPES[c])

const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/
const OPEN_FENCE = /^(?:\s|[-*+]\s|\d{1,9}[.)]\s)*(`{3,}(?!`)(?!.*`)|~{3,})/ // ```code``` in one line opens nothing
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(\s+)(?!\s)(\[[ xX]\](?=\s|$))?(.*)$/
const TASK = /^((?:\s*>)*\s*(?:[-*+]|\d{1,9}[.)])\s+\[)([ xX])\](?=\s|$)/
/** A longer line has no colors, because finding them takes the square of its length. */
const LONG = 10_000
// A letter outside these comes from another font, where bold can be wider.
const OTHER_FONT = /[^\u0000-\u024f\u2010-\u2026\u20ac]/

const span = (cls: string, text: string) => text ? `<span class="md-${cls}">${esc(text)}</span>` : ''

const LINK = /!?\[\[?[^[\]\n]*\]\([^)\s]*\)|!?\[\[(?:\[(?!\[)|[^[\]\n])+\]\]/.source
const WEB = /https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"*_~]/.source

// Inline marks, leftmost first: code, bold, italic, strikethrough, links, bare
// addresses and tags. Each keeps its markers, dimmed.
const INLINE = new RegExp(/(`[^`\n]+`)|(\*\*[^*\s](?:[^*\n]*[^*\s])?\*\*|__[^_\s](?:[^_\n]*[^_\s])?__)|(\*[^*\s][^*\n]*\*|_[^_\s][^_\n]*_)|(~~[^~\n]+~~)|/.source + `(${LINK})|(${WEB})|${TAG.source}`, 'giu')
const WORD = /[A-Za-z0-9]/

function inline(text: string): string {
  // Ordinary prose needs only escaping. A bare address has a colon.
  if (!/[`*_~[#:]/.test(text)) return esc(text)
  let out = ''
  let last = 0
  for (const m of text.matchAll(INLINE)) {
    const token = m[0]
    const at = m.index
    out += esc(text.slice(last, at))
    last = at + token.length
    const wrap = (cls: string, size: number) =>
      `<span class="md-${cls}${OTHER_FONT.test(token) ? ' md-wide' : ''}">${span('mark', token.slice(0, size))}${inline(token.slice(size, -size))}${span('mark', token.slice(-size))}</span>`
    if (m[1]) out += span('code', token)
    else if (m[2]) out += wrap('bold', 2)
    else if (m[3]) {
      // snake_case_names are not emphasis.
      const inWord = token[0] === '_' && (WORD.test(text[at - 1] ?? '') || WORD.test(text[last] ?? ''))
      out += inWord ? esc(token) : wrap('italic', 1)
    } else if (m[4]) out += wrap('strike', 2)
    else if (m[5]) {
      if (token.endsWith(']]')) {
        const at = token.indexOf('[[') + 2
        out += span('mark', token.slice(0, at)) + span('link', token.slice(at, -2)) + span('mark', ']]')
        continue
      }
      const open = token[0] === '!' ? 2 : 1
      const mid = token.indexOf('](')
      out += span('mark', token.slice(0, open)) + span('link', token.slice(open, mid)) + span('mark', '](') +
        span('url', token.slice(mid + 2, -1)) + span('mark', ')')
    } else out += span(m[6] ? 'url' : 'tag', token)
  }
  return out + esc(text.slice(last))
}

/** What a line is inside of: a fence by its own characters, the first line of
 *  front matter ('top'), its other lines ('---'), or nothing. */
export type Inside = string | null

/** What the next line is inside of. */
export function after(line: string, inside: Inside): Inside {
  if (inside === 'top') return '---'
  if (inside === '---') return /^(?:---|\.\.\.)[ \t]*$/.test(line) ? null : inside
  if (inside) {
    const close = /^\s*(`{3,}|~{3,})\s*$/.exec(line)
    return close && close[1][0] === inside[0] && close[1].length >= inside.length ? null : inside
  }
  return OPEN_FENCE.exec(line)?.[1] ?? null
}

function paintLine(line: string, inside: Inside, next: Inside): string {
  if (line.length > LONG) return esc(line)
  if (inside === 'top' || inside === '---') {
    const field = /^([\w-]+)(:)(.*)$/.exec(line)
    return field && next ? span('mark', field[1] + field[2]) + span('front', field[3]) : span('mark', line)
  }
  if (inside || next) return span(inside && next ? 'codeblock' : 'mark', line)
  let m = /^(\s{0,3})(#{1,6})(\s.*)?$/.exec(line)
  if (m) return `${esc(m[1])}<span class="md-heading${OTHER_FONT.test(line) ? ' md-wide' : ''}">${span('mark', m[2])}${inline(m[3] ?? '')}</span>`
  if (RULE.test(line)) return span('rule', line)
  m = /^(\s*)(>+)(.*)$/.exec(line)
  if (m) return `${esc(m[1])}${span('bullet', m[2])}${inline(m[3])}`

  const at = resultAt(line)
  const answer = at < 0 && /\d/.test(line) ? lineAnswer(line)?.answer : undefined
  const end = at < 0 ? '' : span('answer', line.slice(at))
  if (at >= 0) line = line.slice(0, at)
  // A result that is not in the text yet floats beside the line.
  const hint = answer && !line.includes(' = ' + answer) ? `<button type="button" tabindex="-1" class="hint">${esc(answer)}</button>` : ''
  m = ITEM.exec(line)
  if (m) {
    const [, indent, marker, space, box, rest] = m
    const done = Boolean(box) && box[1] !== ' '
    const gap = done ? /^\s*/.exec(rest)![0] : '' // the line through starts at the words
    return esc(indent) + span('bullet', marker) + esc(space) + span('box', box ?? '') +
      (done ? `${esc(gap)}<span class="md-done">${inline(rest.slice(gap.length))}</span>` : inline(rest)) + end + hint
  }
  return inline(line) + end + hint
}

export function paint(text: string, inside: Inside = null): string {
  return text.split('\n').map(line => {
    const before = inside
    inside = after(line, inside)
    return paintLine(line, before, inside)
  }).join('\n')
}

/** The link at this place with what follows it in the line, and only what follows. The preview knows where the link
 *  really ends, whether it is one, and where it leads. */
export function linkAt(text: string, at: number): [from: string, after: string] | undefined {
  const start = text.lastIndexOf('\n', at - 1) + 1
  const line = text.slice(start).split('\n', 1)[0]
  const found = [...line.matchAll(new RegExp(`${LINK}|${WEB}`, 'gi'))].find(one => one.index <= at - start && at - start < one.index + one[0].length)
  if (!found) return
  const cell = (rest: string) => /^\s*\|/.test(line) ? rest.replace(/(?<!\\)\|.*/, '').replaceAll('\\|', '|') : rest // of a table
  return [cell(line.slice(line[found.index - 1] === '<' ? found.index - 1 : found.index)), cell(line.slice(found.index + found[0].length))] // <https://…> ends at the >
}

export interface Block { text: string; inside: Inside }

/** Cuts the text into blocks of whole lines and keeps the old block wherever
 *  nothing changed, so that a keystroke paints one block and not the note. */
export function blocks(text: string, previous: Block[] = []): Block[] {
  const top: Inside = frontMatter(text) ? 'top' : null
  if (previous[0] && previous[0].inside !== top) previous = []
  let start = 0, end = text.length
  let first = 0, last = previous.length
  while (first + 1 < last && text.startsWith(previous[first].text, start)) start += previous[first++].text.length
  while (first + 1 < last) {
    const old = previous[last - 1].text
    const at = end - old.length
    if (at <= start || text[at - 1] !== '\n' || !text.endsWith(old, end)) break
    end = at
    last--
  }
  const out = previous.slice(0, first)
  let inside = previous[first]?.inside ?? top
  function append(part: string) {
    out.push({ text: part, inside })
    const lines = part.split('\n')
    if (part.endsWith('\n')) lines.pop()
    for (const line of lines) inside = after(line, inside)
  }
  const lines = text.slice(start, end).split('\n')
  if (end < text.length) lines.pop()
  // Leave room for a few more lines before splitting an edited block.
  for (let i = 0; i < lines.length;) {
    const next = i + 48 < lines.length ? i + 32 : lines.length
    append(lines.slice(i, next).join('\n') + (next < lines.length || end < text.length ? '\n' : ''))
    i = next
  }
  // A new fence can change the blocks below it, up to the next one that fits.
  while (last < previous.length && previous[last].inside !== inside) append(previous[last++].text)
  return out.concat(previous.slice(last))
}

/* --------------------------------------------------------------- editing */

export interface Change { from: number; to: number; insert: string; select: [number, number] }

const lineStart = (value: string, at: number) => at === 0 ? 0 : value.lastIndexOf('\n', at - 1) + 1
const lineEnd = (value: string, at: number) => {
  const end = value.indexOf('\n', at)
  return end < 0 ? value.length : end
}

/** Enter at the end of a list item or quote starts the next one. On an empty
 *  one it ends the list. Null: an ordinary Enter. */
export function continueList(value: string, caret: number): Change | null {
  const start = lineStart(value, caret)
  const before = value.slice(start, caret)
  if (value.slice(caret, lineEnd(value, caret)).trim()) return null
  const item = /^(\s*)(?:([-*+])|(\d{1,9})([.)]))(\s+)(\[[ xX]\](?:\s+|$))?(.*)$/.exec(before)
  const quote = item ? null : /^(\s*>+\s?)(.*)$/.exec(before)
  if (!item && !quote) return null
  if (!(item ? item[7] : quote![2]).trim()) return { from: start, to: caret, insert: '', select: [start, start] }
  const next = '\n' + (item ? `${item[1]}${item[2] ?? `${Number(item[3]) + 1}${item[4]}`}${item[5]}${item[6] ? '[ ] ' : ''}` : quote![1])
  return { from: caret, to: caret, insert: next, select: [caret + next.length, caret + next.length] }
}

export const isListLine = (value: string, at: number) => ITEM.test(value.slice(lineStart(value, at), lineEnd(value, at)))

/** Tab and Shift+Tab move every line the selection touches. */
export function shiftLines(value: string, start: number, end: number, out: boolean): Change {
  const from = lineStart(value, start)
  const to = lineEnd(value, Math.max(start, end - (end > start && value[end - 1] === '\n' ? 1 : 0)))
  let first = 0
  let total = 0
  const insert = value.slice(from, to).split('\n').map((line, i) => {
    const next = out ? line.replace(/^( {1,2}|\t)/, '') : `  ${line}`
    if (i === 0) first = next.length - line.length
    total += next.length - line.length
    return next
  }).join('\n')
  const at = Math.max(from, start + first)
  // If the selection ends inside the spaces we removed, it still includes the line break.
  const last = from + insert.lastIndexOf('\n') + 1
  return { from, to, insert, select: [at, Math.max(at, last, end + total)] }
}

/** Ticks or clears the task on this line, or makes the line a task. */
export function toggleTask(value: string, caret: number): Change {
  const start = lineStart(value, caret)
  const line = value.slice(start, lineEnd(value, start))
  const task = TASK.exec(line)
  if (task) {
    const at = start + task[1].length
    return { from: at, to: at + 1, insert: task[2] === ' ' ? 'x' : ' ', select: [caret, caret] }
  }
  const item = /^(?:\s*>)*\s*(?:[-*+]|\d{1,9}[.)])\s+/.exec(line)
  const at = start + (item ? item[0].length : /^\s*/.exec(line)![0].length)
  const insert = item ? '[ ] ' : '- [ ] '
  const to = Math.max(caret, at) + insert.length
  return { from: at, to: at, insert, select: [to, to] }
}

/** Where each line with a task starts. */
export function tasks(value: string): number[] {
  if (!/\[[ xX]\]/.test(value)) return []
  const found: number[] = []
  let inside: Inside = frontMatter(value) ? 'top' : null
  let at = 0
  for (const line of value.split('\n')) {
    if (!inside && TASK.test(line)) found.push(at)
    inside = after(line, inside)
    at += line.length + 1
  }
  return found
}

/** A space after [] at the start of a line makes the box of a task. */
export function typedBox(value: string, caret: number): Change | null {
  const start = lineStart(value, caret)
  const found = /^(\s*)(?:[-*+] )?\[\]$/.exec(value.slice(start, caret))
  if (!found) return null
  const from = start + found[1].length
  return { from, to: caret, insert: '- [ ] ', select: [from + 6, from + 6] }
}

/** Puts links below the caret, each on its own line, where a picture is shown. */
export function insertLinks(value: string, at: number, links: string[]): Change {
  const insert = (at > lineStart(value, at) ? '\n' : '') + links.join('\n') + '\n'
  return { from: at, to: at, insert, select: [at + insert.length, at + insert.length] }
}

/** Makes the line a list item, or an ordinary line again. */
export function toggleBullet(value: string, caret: number): Change {
  const start = lineStart(value, caret)
  const line = value.slice(start, lineEnd(value, start))
  const item = /^(\s*)([-*+]\s+(?:\[[ xX]\]\s+)?)/.exec(line)
  const at = start + (item ?? /^(\s*)/.exec(line)!)[1].length
  const old = item ? item[2].length : 0
  const insert = item ? '' : '- '
  const to = Math.max(at + insert.length, Math.max(caret, at + old) - old + insert.length)
  return { from: at, to: at + old, insert, select: [to, to] }
}

// Whether marker stands at this place by itself: one star of **bold** is not
// the marker for italic. From JotDown's NotesStore.js.
function hasMarker(value: string, at: number, marker: string): boolean {
  if (at < 0 || !value.startsWith(marker, at)) return false
  return marker.length > 1 || (value[at - 1] !== marker && value[at + 1] !== marker)
}

/** Ctrl+B and Ctrl+I put a marker on both sides of the selection, or take it
 *  away again. Spaces at the ends stay outside. */
export function toggleMarker(value: string, start: number, end: number, marker: string): Change {
  while (start < end && /\s/.test(value[start])) start++
  while (end > start && /\s/.test(value[end - 1])) end--
  const n = marker.length
  const inner = value.slice(start, end)
  if (hasMarker(value, start - n, marker) && hasMarker(value, end, marker)) {
    return { from: start - n, to: end + n, insert: inner, select: [start - n, end - n] }
  }
  if (end - start >= 2 * n && hasMarker(value, start, marker) && hasMarker(value, end - n, marker)) {
    const bare = inner.slice(n, -n)
    return { from: start, to: end, insert: bare, select: [start, start + bare.length] }
  }
  return { from: start, to: end, insert: marker + inner + marker, select: [start + n, end + n] }
}
