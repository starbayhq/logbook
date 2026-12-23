// The names of notes and files to choose from while a [[link]] is being typed.
import type { Asset } from './api.ts'
import { finder } from './files.ts'
import type { Change } from './markdown.ts'
import { bytesOf, type Note } from './model.ts'
import { changeLinks, shortest } from './rename.ts'
import { bare, ENDING, fileName, folder, frontMatter, isTimed, summary } from './text.ts'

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

/** The names that fit best, for a link in the note at from. Entries only take
 *  the room that notes with a name of their own leave, and files what is left then.
 *  After ![[ the files come first. */
export function names(notes: Note[], typed: string, from: string, logs: string, files?: Files, shown = false): Name[] {
  const of = files ? fileNames(files, typed, from) : []
  const rest = shown ? ROWS - of.length : ROWS
  const some = noteNames(notes, typed, from, logs, rest)
  return shown ? [...of, ...some] : [...some, ...of.slice(0, ROWS - some.length)]
}

function fileNames(files: Files, typed: string, from: string): Name[] {
  const want = typed.trimStart().toLowerCase()
  const found = files.all.map(({ path }) => ({ path, order: want ? rank((want.includes('/') ? path : fileName(path)).toLowerCase(), want) : 0 }))
    .filter(one => one.order < 3).sort((a, b) => a.order - b.order)
  const out: Name[] = []
  for (const { path } of found) {
    if (out.length === ROWS) break
    const link = files.link(path, from)
    if (link) out.push({ id: 'file-' + out.length, title: fileName(path), more: folder(path), link })
  }
  return out
}

function noteNames(notes: Note[], typed: string, from: string, logs: string, most: number): Name[] {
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
    if (out.length >= most) break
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
