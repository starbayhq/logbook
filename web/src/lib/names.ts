// The names of notes to choose from while a [[link]] is being typed.
import type { Change } from './markdown.ts'
import { bytesOf, type Note } from './model.ts'
import { changeLinks, shortest } from './rename.ts'
import { bare, fileName, folder, frontMatter, isTimed, summary } from './text.ts'

export interface Name { id: string; title: string; /** What tells it from the others. */ more: string; /** What the link says. */ link: string }

export const ROWS = 7

/** What was typed of a name between [[ and the caret. Null: this is no link, or it is code. */
export function typedName(text: string, caret: number): string | null {
  const line = text.slice(text.lastIndexOf('\n', caret - 1) + 1, caret)
  const typed = /\[\[([^[\]|#\n]*)$/.exec(line)?.[1]
  if (typed === undefined || caret < frontMatter(text)) return null
  let link = false
  // The ` at the end close code that was only begun on this line.
  changeLinks(text.slice(0, caret) + '\0]] ' + (line.match(/`+/g) ?? []).join(' '), target => { link ||= target.endsWith('\0'); return target })
  return link ? typed : null
}

/** Puts the name in place of what was typed, and the caret behind the link.
 *  The end of a link that was there already stays. */
export function putName(text: string, from: number, caret: number, link: string): Change {
  const [, old, end] = /^([^[\]|#\n]*)((?:[|#][^[\]\n]*)?\]\])/.exec(text.slice(caret)) ?? [, '', '']
  const insert = link + (end ? '' : ']]')
  const to = from + insert.length + end!.length
  return { from, to: caret + old!.length, insert, select: [to, to] }
}

const titles = new WeakMap<Note, string>()

function titleOf(note: Note): string {
  let title = titles.get(note)
  if (title === undefined) titles.set(note, title = summary(bytesOf(note), note.path).title)
  return title
}

/** 0: the name starts with it. 1: a word in the name does. 2: it is somewhere in the name. 3: it is not. */
function rank(name: string, want: string): number {
  let at = name.indexOf(want)
  if (at <= 0) return at < 0 ? 3 : 0
  for (; at > 0; at = name.indexOf(want, at + 1)) if (!/[\p{L}\p{M}\p{N}]/u.test(name[at - 1])) return 1
  return 2
}

/** The names that fit best, for a link in the note at from. Entries only take
 *  the room that notes with a name of their own leave. */
export function names(notes: Note[], typed: string, from: string, logs: string): Name[] {
  const want = typed.trimStart().toLowerCase()
  const found: { note: Note; order: number; called: Note[] }[] = []
  for (const [name, called] of Map.groupBy(notes, note => bare(fileName(note.path)))) for (const note of called) {
    if (note.path === from) continue
    const order = !want ? 0 : want.includes('/') ? rank(bare(note.path), want) : Math.min(rank(name, want), rank(titleOf(note).toLowerCase(), want))
    if (order < 3) found.push({ note, order: folder(note.path) === logs && isTimed(note.path) ? order + 3 : order, called })
  }
  found.sort((a, b) => a.order - b.order || b.note.modified - a.note.modified)
  const out: (Name & { path: string })[] = []
  for (const { note, called } of found) {
    if (out.length === ROWS) break
    const { id, path } = note
    const link = shortest(path, from, called) // only a note that is called the same can be in its way
    if (link) out.push({ id, path, title: titleOf(note), more: '', link })
  }
  const same = (a: Name, b: Name) => a.title.toLowerCase() === b.title.toLowerCase()
  return out.map(({ path, ...one }) => ({ ...one, more: [
    out.filter(other => same(one, other)).length > 1 && folder(path),
    fileName(path) !== one.title && fileName(path),
  ].filter(Boolean).join('/') }))
}
