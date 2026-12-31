// The names of notes and files to choose from while a [[link]] is being typed.
import type { Asset } from './api.ts'
import { dayAndTime } from './dates.ts'
import { finder } from './files.ts'
import { after, type Change, type Inside } from './markdown.ts'
import { textOf, titleOf, type Note } from './model.ts'
import { changeLinks, shortest } from './rename.ts'
import { low } from './search.ts'
import { bare, ENDING, fileName, folder, frontMatter, isTimed, plain, TIME_NAME } from './text.ts'

export interface Name { id: string; title: string; /** What tells it from the others. */ more: string; /** What the link says. */ link: string; /** What it is shown as, if its name is only a moment. */ label?: string }

export const ROWS = 7

/** What was typed between [[ and the caret. Null: this is no link, or it is code. */
export function typedName(text: string, caret: number): string | null {
  const line = text.slice(text.lastIndexOf('\n', caret - 1) + 1, caret)
  const typed = /\[\[([^[\]|\n]*)$/.exec(line)?.[1]
  if (typed === undefined || caret < frontMatter(text)) return null
  // Only a fence, backticks on this line, indentation or a quote can put the link in code.
  const before = text.slice(0, caret)
  const part = /^[ \t>]|`/.test(line) || /\0|```|~~~/.test(before) ? before : line
  // The ` at the end close code that was only begun on this line.
  let link = false
  changeLinks(part + '\0]] ' + (line.match(/`+/g) ?? []).join(' '), target => { link ||= target.endsWith('\0'); return target })
  return link ? typed : null
}

/** Puts the name in place of what was typed, and the caret behind the link.
 *  The end of a link that was there already stays. */
export function putName(text: string, from: number, caret: number, { link, label }: Pick<Name, 'link' | 'label'>): Change {
  const [, old, end] = /^([^[\]|#\n]*)((?:[|#][^[\]\n]*)?\]\])/.exec(text.slice(caret)) ?? [, '', '']
  // A | alone would end the cell of a table.
  const bar = /^[ \t>]*\|/.test(text.slice(text.lastIndexOf('\n', from - 1) + 1, from)) ? '\\|' : '|'
  const insert = link + (label && (!end || end === ']]') ? bar + label : '') + (end ? '' : ']]')
  const to = from + insert.length + end!.length
  return { from, to: caret + old!.length, insert, select: [to, to] }
}

/** 0: the name starts with it. 1: a word in the name does. 2: it is somewhere in the name. 3: it is not. */
function rank(name: string, want: string): number {
  let at = name.indexOf(want)
  if (at <= 0) return at < 0 ? 3 : 0
  for (; at > 0; at = name.indexOf(want, at + 1)) if (!/[\p{L}\p{M}\p{N}]/u.test(name[at - 1])) return 1
  return 2
}

/** The files on the server, and what finds one by the name that a link says. */
export class Files {
  readonly all: Asset[]
  readonly find: ReturnType<typeof finder>
  constructor(all: Asset[]) {
    this.find = finder(all)
    this.all = all.filter(file => ENDING.test(file.path)).sort((a, b) => b.modified - a.modified) // no link can say the others
  }

  /** The shortest name that leads to a file from the note at from. */
  link(path: string, from: string): string | undefined {
    const way = path.split('/')
    return /[|[\]#]/.test(path) ? undefined : way.map((_, i) => way.slice(-1 - i).join('/')).find(name => this.find(name, from)?.path === path)
  }
}

/** What a link shows for a note whose name is only a moment. '' if its name says enough, or if it has no words. */
export function labelOf(note: Note): string {
  const label = isTimed(note.path) ? titleOf(note).replace(/[[\]|\s]+/g, ' ').trim() : ''
  return label === fileName(note.path) ? '' : label
}

type Known = { note: Note; name: string; title?: string; timed: boolean }
const known = new WeakMap<Note, Known>()

/** What the typed letters are compared with. Every letter asks this of all notes, so it is kept. */
function knownAs(note: Note) {
  let one = known.get(note)
  if (!one) {
    const file = fileName(note.path)
    known.set(note, one = { note, name: low(bare(file)), timed: TIME_NAME.test(file) })
  }
  return one
}

/** The names that fit best, for a link in the note at from. Entries only take
 *  the room that notes with a name of their own leave, and files what is left then.
 *  After ![[ the files come first. Keep the groups only until the list refreshes. */
export function names(notes: Note[], typed: string, from: string, logs: string, files?: Files, shown = false, list = notes): Name[] {
  if (shown && files) {
    const first = fileNames(files, typed, from, ROWS)
    return first.length === ROWS ? first : first.concat(noteNames(notes, typed, from, logs, ROWS - first.length, list))
  }
  const first = noteNames(notes, typed, from, logs, ROWS, list)
  return !files || first.length === ROWS ? first : first.concat(fileNames(files, typed, from, ROWS - first.length))
}

/** Headings are the same if their letters and numbers are. */
export const letters = (heading: string) => heading.toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim()

/** What a link says of a heading. Of [[Crew|the crew]] the page shows the label. */
export const inLink = (heading: string) => heading.replace(/\s*\[\[[^[\]|]+\||[[\]|#\s]+/g, ' ').trim()

/** Keep the levels that matched so far. A heading at the same level ends that part. */
export function isHeading(target: string, suggest = false) {
  const want = target.split('#').map(letters), levels: number[] = []
  return (level: number, name: string, raw?: string) => {
    while ((levels.at(-1) ?? 0) >= level) levels.pop()
    const at = levels.length, last = at === want.length - 1
    if (last && suggest) return true
    if (letters(name) !== want[at] && (raw === undefined || letters(raw) !== want[at])) return false
    if (!last) levels.push(level)
    return last
  }
}

// Each letter after the last # asks for the same headings until the note or the section changes.
const sections = new WeakMap<Note, { above: string; titles: string[] }>()

function titlesOf(note: Note, above: string): string[] {
  const kept = sections.get(note)
  if (kept?.above === above) return kept.titles
  const below = isHeading(above, true)
  const text = textOf(note), all = new Set<string>()
  let inside: Inside = frontMatter(text) ? 'top' : null
  for (const line of text.split('\n')) {
    const before = inside
    inside = after(line, inside)
    const mark = !before && !inside && /^ {0,3}(#{1,6})\s/.exec(line)
    if (mark) {
      const name = inLink(plain(line.slice(0, 500)))
      if (below(mark[1].length, name) && line.length <= mark[0].length + 200) all.add(name)
    }
  }
  const titles = [...all]
  sections.set(note, { above, titles })
  return titles
}

/** Prefixes come first. The caller can stop at the seventh one. */
function* ranked<T>(rows: T[], want: string, name: (one: T) => string) {
  const words: T[] = [], inside: T[] = []
  for (const one of rows) {
    const order = want ? rank(low(name(one)), want) : 0
    if (!order) yield one
    else if (order === 1) words.push(one)
    else if (order === 2) inside.push(one)
  }
  yield* words
  yield* inside
}

/** The headings of a note that fit what was typed after the # of a link to it.
 *  Of two that are the same, a link means the first. */
export function headings(note: Note, typed: string): Name[] {
  const start = typed.lastIndexOf('#') + 1, want = low(typed.slice(start).trimStart())
  const above = typed.slice(typed.indexOf('#') + 1, start) // South# in [[Watch#South#Ch
  const out: Name[] = []
  for (const title of ranked(titlesOf(note, above), want, String)) {
    if (title) out.push({ id: 'heading-' + out.length, title, more: '', link: typed.slice(0, start) + title })
    if (out.length === ROWS) break
  }
  return out
}

function fileNames(files: Files, typed: string, from: string, most: number): Name[] {
  const want = low(typed.trimStart()), whole = want.includes('/')
  const found = ranked(files.all, want, ({ path }) => whole ? path : fileName(path))
  const out: Name[] = []
  for (const { path } of found) {
    const link = files.link(path, from)
    if (link) out.push({ id: 'file-' + out.length, title: fileName(path), more: folder(path), link })
    if (out.length === most) break
  }
  return out
}

/** In each group the most recent notes come first. A prefix can be shown
 *  at once. Word starts and matches inside words wait, each in date order. */
function matching(notes: Known[]) {
  let previous = '', found: Known[]
  return function* (exact: string, want: string) {
    found ??= notes.sort((a, b) => b.note.modified - a.note.modified)
    if (!exact) return yield* notes
    const path = want.includes('/'), next: Known[] = []
    const candidates = want.startsWith(previous) && path === previous.includes('/') ? found : notes
    const later: Known[][] = [[], [], [], [], []]
    for (const one of candidates) {
      const { note } = one
      let order = path ? rank(low(bare(note.path)), want) : rank(one.name, want)
      if (!path && order) order = Math.min(order, rank(one.title ??= low(titleOf(note)), want))
      if (order === 3) continue
      next.push(one)
      const other = exact !== want && !(note.path + '\n' + titleOf(note)).toLowerCase().includes(exact) // José before Jose
      if (!order && !other) yield one
      else later[order * 2 + Number(other) - 1].push(one)
    }
    // Only narrow a complete result. The caller can stop at the seventh prefix.
    previous = want
    found = next
    for (const group of later) yield* group
  }
}

const lists = new WeakMap<Note[], ReturnType<typeof grouped>>()

function grouped(notes: Note[], from: string, logs: string) {
  const groups = Map.groupBy(notes, note => knownAs(note).name)
  const named: Known[] = [], entries: Known[] = []
  for (const called of groups.values()) for (const note of called) {
    if (note.path === from) continue
    const one = knownAs(note)
    if (one.timed && folder(note.path) === logs) entries.push(one)
    else named.push(one)
  }
  return { notes: notes.slice(), from, logs, groups, named: matching(named), entries: matching(entries) }
}

function noteNames(notes: Note[], typed: string, from: string, logs: string, most: number, list: Note[]): Name[] {
  const exact = typed.trimStart().toLowerCase(), want = low(exact)
  // Another note can change before the list refreshes. Of the open note only the path matters.
  const kept = lists.get(list)
  const same = kept && kept.from === from && kept.logs === logs && kept.notes.length === notes.length &&
    notes.every((note, i) => note === kept.notes[i] || note.path === from && kept.notes[i].path === from)
  const all = same ? kept : grouped(notes, from, logs)
  if (!same) lists.set(list, all)
  // Only read the titles of entries if the other notes leave room for them.
  const out: (Name & { path: string; at: number })[] = []
  for (const some of [all.named, all.entries]) {
    for (const { note, name } of some(exact, want)) {
      const { id, path, modified: at } = note
      const link = shortest(path, from, all.groups.get(name)!)
      if (!link) continue
      const label = labelOf(note)
      out.push({ id, path, at, title: titleOf(note), more: '', link, ...label && { label } })
      if (out.length === most) break
    }
    if (out.length === most) break
  }
  return out.map(({ path, at, ...one }) => {
    const time = dayAndTime(at), same = out.filter(other => other.title.toLowerCase() === one.title.toLowerCase())
    const more = one.label && same.filter(other => dayAndTime(other.at) === time).length < 2 ? [time]
      : [same.length > 1 && folder(path), fileName(path) !== one.title && fileName(path)]
    return { ...one, more: more.filter(Boolean).join('/') }
  })
}
