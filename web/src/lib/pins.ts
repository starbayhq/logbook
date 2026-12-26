// The notes at the top of the list. An ordinary note called Pinned has a link to each of them, so they are the
// same on every device, and other apps have them too.
import { isListLine } from './markdown.ts'
import { textOf, type Note } from './model.ts'
import { labelOf } from './names.ts'
import { changeLinks, hasPins, last, lastOf, meant, PINNED, shortest } from './rename.ts'
import { isBlank, linked, NOTE_LINK } from './text.ts'

export const START = '# Pinned\n\nThese notes are at the top of the list, in this order.'

/** A line that begins with a link to a note pins it. What comes after that is a remark of the owner. */
const PIN = /^\s*(?:(?:[-*+]|\d{1,9}[.)])\s+)?(?:\[\[[^[\]]+\]\]|\[[^[\]]*\]\(<?[^:()#]+\.(?:md|markdown)(?:#[^()]*)?>?\))\s*(.*)/i

/** The lines that pin a note, and which one. */
function pins(text: string, notes: Note[]): [line: string, note: Note][] {
  const names = new Map<string, string>()
  let seen = '' // only the first link in a line can pin a note
  changeLinks(text, (target, plain, line) => {
    if (line !== seen && PIN.test(line) && (!plain || NOTE_LINK.test(target))) names.set(line, meant(target, plain))
    seen = line
    return target
  })
  const called = new Set([...names.values()].map(last))
  const some = Map.groupBy(notes.filter(note => called.has(lastOf(note))), lastOf) // a link can mean only these
  let room = 500_000 // an agent could write thousands of pins with a name that thousands of notes have
  return [...names].flatMap(([line, name]): [string, Note][] => {
    const all = some.get(last(name)) ?? []
    const note = (room -= all.length) < 0 ? undefined : linked(name, PINNED, all)
    return note ? [[line, note]] : []
  })
}

/** The pinned notes, in the order of their lines. */
export function pinned(notes: Note[]): Note[] {
  const list = notes.find(hasPins)
  return list ? [...new Set(pins(textOf(list), notes).map(([, note]) => note))] : []
}

/** The text with a line for this note, or without it if there was one. Or why it has to stay as it is. */
export function toggled(text: string, note: Note, notes: Note[]): { text: string; pinned: boolean } | string {
  const lines = new Set(pins(text, notes).flatMap(([line, one]) => one.id === note.id ? line : []))
  if (lines.size) {
    if ([...lines].some(line => PIN.exec(line)![1])) return 'There is more in the line of this pin. Take it out of the note Pinned yourself.'
    const without = changeLinks(text, (target, _plain, line) => lines.has(line) ? '' : target).split('\n') // code can have the same line, and stays
    const rest = text.split('\n').filter((line, i) => line === without[i]).join('\n')
    return { text: isBlank(rest) ? START : rest, pinned: false }
  }
  const name = shortest(note.path, PINNED, notes)
  if (!name) return 'A note with # | [ or ] in its name cannot be pinned. Rename it first.'
  const label = labelOf(note), end = text.trimEnd()
  const next = `${end}${isListLine(end, end.length) ? '\n' : '\n\n'}- [[${name}${label && '|' + label}]]`
  return pins(next, notes).some(([, one]) => one.id === note.id) ? { text: next, pinned: true } : 'The note Pinned ends in the middle of code. Close that first.'
}
