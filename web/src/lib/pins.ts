// The notes at the top of the list. An ordinary note called Pinned has a link to each of them, so they are the
// same on every device, and other apps have them too.
import { isListLine } from './markdown.ts'
import { textOf, type Note } from './model.ts'
import { labelOf } from './names.ts'
import { changeLinks, last, lastOf, meant } from './rename.ts'
import { linked, NOTE_LINK, same } from './text.ts'

export const PINNED = 'Pinned.md'
export const START = '# Pinned\n\nThese notes are at the top of the list, in this order.'

/** Whether this is the note with the links. */
export const hasPins = ({ path }: Note) => path.length === PINNED.length && same(path) === same(PINNED)

/** The lines that pin a note, and which one. In each line, the first link counts. */
function pins(text: string, notes: Note[]): [line: string, note: Note][] {
  const names = new Map<string, string>()
  changeLinks(text, (target, plain, line) => {
    if (!names.has(line) && (!plain || NOTE_LINK.test(target))) names.set(line, meant(target, plain))
    return target
  })
  const called = new Set([...names.values()].map(last))
  const some = Map.groupBy(notes.filter(note => called.has(lastOf(note))), lastOf) // a link can mean only these
  return [...names].flatMap(([line, name]): [string, Note][] => {
    const note = linked(name, PINNED, some.get(last(name)) ?? [])
    return note ? [[line, note]] : []
  })
}

/** The pinned notes, in the order of their lines. */
export function pinned(notes: Note[]): Note[] {
  const list = notes.find(hasPins)
  return list ? [...new Set(pins(textOf(list), notes).map(([, note]) => note))] : []
}

/** The text with a line for this note, or without it if there was one. Undefined: no link can say its name.
 *  The link has the whole path, so that another note with the same name never takes its place. */
export function toggled(text: string, note: Note, notes: Note[]): { text: string; pinned: boolean } | undefined {
  const lines = pins(text, notes).flatMap(([line, one]) => one.id === note.id ? line : [])
  if (lines.length) return { text: text.split('\n').filter(line => !lines.includes(line)).join('\n'), pinned: false }
  const name = [note.path.replace(/\.md$/i, ''), note.path].find(name => !/[|[\]#]|\s$/.test(name) && linked(name, PINNED, notes)?.id === note.id)
  if (!name) return
  const label = labelOf(note), end = text.trimEnd()
  return { text: `${end}${isListLine(end, end.length) ? '\n' : '\n\n'}- [[${name}${label && '|' + label}]]`, pinned: true }
}
