// The notes with a link to a note, and the line that it is in. Nothing of this is stored: with
// thousands of notes, to look through all of them once takes a moment, and after that only what changed.
import { named } from './files.ts'
import { textOf, titleOf, type Note } from './model.ts'
import { changeLinks, hasPins, last, limited, meant } from './rename.ts'
import { bare, NOTE_LINK, plain, wordAt, type Sight } from './text.ts'

interface Link { /** As it is written. */ target: string; name: string; line: string }

/** The last part of every name in a text, also of some that are no link, as this has to be quick. */
const maybe = new WeakMap<Note, string[]>()
/** The links to notes, only of notes where one of those was asked for. */
const links = new WeakMap<Note, Link[]>()

function linksOf(note: Note): Link[] {
  let all = links.get(note)
  if (!all) {
    const found: Link[] = all = []
    changeLinks(textOf(note), (target, plain, line) => {
      if (!plain || NOTE_LINK.test(target)) found.push({ target, name: meant(target, plain), line })
      return target
    })
    links.set(note, all)
  }
  return all
}

export interface From { note: Note; link: Link }

/** Looks for the notes that lead to this one, a few milliseconds at a time.
 *  Null means there is more to do. The next call goes on where this one stopped. */
export function linkedFrom(path: string, notes: Note[]) {
  const steps = look(path, notes)
  let next = steps.next()
  return (time: number): From[] | null => {
    const end = performance.now() + time
    while (!next.done) {
      next = steps.next()
      if (!next.done && performance.now() >= end) return null
    }
    return next.value
  }
}

/** Latest first, each with its first link there. A pin is none of them. Pause only before a note we have yet to read. */
function* look(path: string, notes: Note[]): Generator<void, From[]> {
  const name = last(path)
  const some: Note[] = []
  for (const note of notes) {
    let names = maybe.get(note)
    if (!names) {
      yield
      // As in changeLinks, skip notes without a link or a link definition.
      names = /\[\[|\][(:]/.test(note.draft ?? note.raw) ? [...new Set(named(textOf(note)).map(last))] : []
      maybe.set(note, names)
    }
    if (names.includes(name) && note.path !== path && !hasPins(note)) some.push(note)
  }
  if (!some.length) return []
  const called = notes.filter(note => bare(note.path).endsWith(name) && last(note.path) === name) // a link can mean only these
  const found: From[] = [], lead = limited()
  for (const note of some) {
    if (!links.has(note)) yield
    const link = linksOf(note).find(link => last(link.name) === name && lead(link.name, note.path, called)?.path === path)
    if (link) found.push({ note, link })
  }
  return found.sort((a, b) => b.note.modified - a.note.modified)
}

const MARK = '\0'
const WIKI = /!?\[\[([^[\]|\n]+?)\\?(?:\|((?:\[(?!\[)|[^[\]\n])+))?\]\]/g

/** A line as it reads, in three parts: before the link, what the link says, and after it. */
function parts(line: string, target = ''): [before: string, link: string, after: string] {
  const start = Math.max(0, line.indexOf(target) - 500) // a line can be as long as a note
  line = line.slice(start, start + 1000).replaceAll(MARK, '').replace(/\]\([ \t]+/g, '](')
  const to = target ? Math.max(line.indexOf('](' + target), line.indexOf('](<' + target)) : -1
  const from = line.lastIndexOf('[', to) + 1
  if (to > 0 && from) line = line.slice(0, from) + MARK + line.slice(from, to) + MARK + line.slice(to)
  const text = plain(line.replace(WIKI, (_, name: string, label?: string) => {
    const shown = label?.trim() ?? name.trim().replace(/^#/, '').replaceAll('#', ' > ')
    return target && name === target ? MARK + shown + MARK : shown
  }))
  const [before, link = '', ...after] = text.split(MARK)
  return [before, link, after.join('')]
}

/** What the list says about one of them. A note that is only this line has no line under its title. */
export function shown({ note, link }: From): { title: string; line: ReturnType<typeof parts> | null } {
  const title = parts(titleOf(note)).join('')
  const [before, said, after] = parts(link.line, link.target)
  if (before + said + after === title) return { title, line: null }
  return { title, line: [before.length > 80 ? '…' + before.slice(-80).replace(/^\S*\s/, '') : before, said, after.slice(0, 200)] }
}

/** Where the link is in its note, to show that at this height. */
export function sightOf({ note, link }: From, y: number): Sight | undefined {
  const text = textOf(note), at = text.indexOf(link.line)
  const found = wordAt(text, at + Math.max(0, link.line.lastIndexOf('[', link.line.indexOf(link.target))))
  return found ? { ...found, y } : undefined
}
