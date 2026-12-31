// The notes in their folders, as the flat list of rows that can be seen now.
import { isWaiting, titleOf, type Note } from './model.ts'
import { fileName, folder, isTimed } from './text.ts'

/** A note that is named after a moment is shown by its first line, and any other one by its name. */
export const shownAs = (note: Note) => isTimed(note.path) ? titleOf(note) : fileName(note.path)

/** What is beside its name: the agent that wrote it last. For one of the pins it is the folder if there is no agent. If
 *  another pin has the same name, it is as much of the way there as tells them apart, from the end. */
export function near(note: Note, pins?: Map<string, Note[]>): string {
  const group = pins?.get(shownAs(note))
  if (note.agent && !isWaiting(note) && (!group || group.length === 1)) return `by ${note.agent}`
  if (!group) return ''
  const twins = group.filter(one => one.id !== note.id).map(one => '/' + folder(one.path))
  const way = folder(note.path).split('/'), ends = way.map((_, i) => way.slice(-1 - i).join('/'))
  return ends.find(end => !twins.some(one => one.endsWith('/' + end))) ?? folder(note.path)
}

/** A note, or a folder if there is none. */
export interface Row {
  path: string
  depth: number
  note?: Note
  /** A pinned note has this row at the top, and another one in its place. */
  pin?: boolean
  /** Only for a folder. */
  open?: boolean
  /** A folder with a note in it, however deep, that needs review. */
  review?: boolean
  /** A folder with nothing in it. */
  empty?: boolean
}

/** What the row of a note is called on the page. A pinned note has two. */
export const rowId = (id: string | null, pin = false) => (pin ? 'pin-' : 'note-') + id

/** Numbers by their value. Capitals only decide between names that are otherwise the same. */
let compare: Intl.Collator['compare']

/** The folders a note is in, from the top: a and a/b for a/b/c.md. */
export function above(path: string): string[] {
  const out: string[] = []
  for (let at = path.indexOf('/'); at > 0; at = path.indexOf('/', at + 1)) out.push(path.slice(0, at))
  return out
}

/** How the names in each open folder were sorted, without keeping the old notes. */
export type NameOrder = Map<string, { index: number; path: string; name: string }[]>

/** Folders first, then notes, by name. Only what is in open folders is sorted.
 *  More are folders that may have no notes. */
export function rows(notes: Note[], open: Set<string>, logs: string, more: string[] = [], order?: NameOrder): Row[] {
  compare ??= new Intl.Collator(undefined, { numeric: true }).compare
  const last = order && new Map(order)
  order?.clear()
  const inside = new Map([['', { folders: [] as string[], notes: [] as Note[] }]])
  const review = new Set<string>()
  const at = (path: string) => {
    let one = inside.get(path)
    if (!one) {
      inside.set(path, one = { folders: [], notes: [] })
      at(folder(path)).folders.push(path)
    }
    return one
  }
  for (const note of notes) {
    at(folder(note.path)).notes.push(note)
    if (note.conflict) for (const one of above(note.path)) review.add(one)
  }

  more.forEach(at)

  const out: Row[] = []
  const add = (path: string, depth: number) => {
    const { folders, notes } = at(path)
    for (const one of folders.sort(compare)) {
      const { folders, notes } = at(one)
      out.push({ path: one, depth, open: open.has(one), review: review.has(one), empty: !folders.length && !notes.length })
      if (open.has(one)) add(one, depth + 1)
    }
    // Entries come after the notes with a name, which nobody would find below them.
    const entries = path === logs ? notes.filter(note => isTimed(note.path)).sort((a, b) => b.modified - a.modified) : []
    const named = entries.length ? notes.filter(note => !isTimed(note.path)) : notes
    // Saving a note rarely changes the order. Outside the log, a note named
    // after a moment can move when its first line changes.
    let sorted = last?.get(path)
    if (sorted?.length !== named.length || sorted.some(({ index, path, name }) =>
      named[index].path !== path || isTimed(path) && shownAs(named[index]) !== name)) {
      sorted = named.map((note, index) => ({ index, path: note.path, name: shownAs(note) }))
        .sort((a, b) => compare(a.name, b.name) || compare(a.path, b.path))
    }
    if (sorted.length > 1) order?.set(path, sorted)
    for (const { index, path } of sorted) out.push({ path, depth, note: named[index] })
    for (const note of entries) out.push({ path: note.path, depth, note })
  }
  add('', 0)
  return out
}
