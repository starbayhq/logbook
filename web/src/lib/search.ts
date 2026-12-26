// Search over every note on this device. With thousands of notes a plain scan
// takes a few milliseconds, so there is no index to build or to get wrong.
import type { Note } from './model.ts'
import { bytesOf, textOf, titleOf } from './model.ts'
import { frontMatter, NO_TAG, plain, TAG } from './text.ts'

const folded = new WeakMap<Note, { title: string; name: string; text: string }>()

function fold(note: Note) {
  let one = folded.get(note)
  if (!one) {
    const raw = bytesOf(note)
    const title = titleOf(note).toLowerCase()
    one = { title, name: `${title}\n${note.path.toLowerCase()}`, text: raw.toLowerCase() }
    folded.set(note, one)
  }
  return one
}

const CODE = /^[ \t>]*(`{3,}|~{3,})[^]*?(?:\n[ \t>]*\1|(?![^]))|`[^`\n]+`/gm
const tagged = new WeakMap<Note, string[]>()

/** The tags of a note in small letters, each once: every #tag, and the list that Obsidian keeps at the top. */
function tagsOf(note: Note): string[] {
  let one = tagged.get(note)
  if (!one) {
    const text = textOf(note).toLowerCase(), top = frontMatter(text)
    const listed = /^tags?:(.*(?:\n[ \t]*-[ \t].*)*)/m.exec(text.slice(0, top))?.[1].match(/[\p{L}\p{M}\p{N}_][\p{L}\p{M}\p{N}_/-]*/gu) ?? []
    one = [...new Set([...listed, ...Array.from(text.slice(top).replace(CODE, '`').matchAll(TAG), found => found[1])])]
    tagged.set(note, one)
  }
  return one
}

/** The tag that a word in the search asks for. A # alone asks for any. */
const ASKED = new RegExp(`^#${NO_TAG}([\\p{L}\\p{M}\\p{N}_/-]*)$`, 'iu')
const asked = (word: string) => ASKED.exec(word)?.[1]

/** The tags that go on from the last word in the search, the most used first. */
export function tags(notes: Note[], query: string): { tag: string; count: number }[] {
  const start = asked(/\S*$/.exec(query.toLowerCase())![0])
  if (start === undefined) return []
  const counts = new Map<string, number>()
  for (const note of notes) for (const tag of tagsOf(note)) {
    if (tag.startsWith(start) && tag !== start) counts.set(tag, (counts.get(tag) ?? 0) + 1)
  }
  return [...counts].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
}

export const words = (query: string) => query.toLowerCase().split(/\s+/).filter(Boolean)

/** The notes with every word in them, in the order they came, but the ones that are called just
 *  that first, then those with the words in their title, and then in their folder. #sea also finds #sea/fish, and
 *  while no note has it, whatever begins like it. */
export function search(notes: Note[], query: string): Note[] {
  const all: string[] = []
  for (const word of words(query)) {
    const tag = asked(word)
    if (tag === undefined) all.push(word)
    else {
      const whole = !tag ? [] : notes.filter(note => tagsOf(note).some(one => one === tag || one.startsWith(tag + '/')))
      notes = whole.length ? whole : notes.filter(note => tagsOf(note).some(one => one.startsWith(tag)))
    }
  }
  const want = all.join(' ')
  const found: Note[][] = [[], [], [], [], []]
  for (const note of notes) {
    const { title, name, text } = fold(note)
    const within = (where: string) => all.every(word => where.includes(word))
    if (within(name)) found[title === want ? 0 : !within(title) ? 3 : title.startsWith(want) ? 1 : 2].push(note)
    else if (all.every(word => text.includes(word) || name.includes(word))) found[4].push(note)
  }
  return found.flat()
}

/** The first line with one of the words in it, cut around the word and without its Markdown.
 *  The line with the title says nothing new, so the next one is better. */
export function snippet(raw: string, query: string, title = ''): string {
  const lower = raw.toLowerCase()
  if (lower.length !== raw.length) return '' // a letter that grew: places would be off
  const all = words(query).filter(word => asked(word) === undefined) // the line with the tag says less than the first one
  const first = (text: string, from = 0) => Math.min(...all.map(word => text.indexOf(word, from)).filter(at => at >= 0))
  for (let at = first(lower), times = 0; at < Infinity && times < 9; times++) {
    const start = Math.max(raw.lastIndexOf('\n', at) + 1, at - 500), end = raw.indexOf('\n', at)
    const line = plain(raw.slice(start, Math.min(end < 0 ? raw.length : end, at + 500)).trim())
    const here = first(line.toLowerCase()) // Infinity: it was only in the address of a link
    if (here < Infinity && line !== title) return (here > 30 ? '…' : '') + line.slice(Math.max(0, here - 30), here + 120).trim()
    at = end < 0 ? Infinity : first(lower, end)
  }
  return ''
}

/** The line cut into parts, to mark the words that were found. */
export function parts(line: string, query: string): { text: string; hit: boolean }[] {
  const all = words(query).map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).sort((a, b) => b.length - a.length)
  if (!all.length || query.length > 1000) return [{ text: line, hit: false }] // a tag can be as long as a note, and no pattern can
  return line.split(new RegExp(`(${all.join('|')})`, 'gi')).map((text, i) => ({ text, hit: i % 2 === 1 })).filter(part => part.text)
}
