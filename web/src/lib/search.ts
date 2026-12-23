// Search over every note on this device. With thousands of notes a plain scan
// takes a few milliseconds, so there is no index to build or to get wrong.
import type { Note } from './model.ts'
import { bytesOf, textOf } from './model.ts'
import { frontMatter, NO_TAG, summary, TAG } from './text.ts'

const folded = new WeakMap<Note, { name: string; text: string }>()

function fold(note: Note) {
  let one = folded.get(note)
  if (!one) {
    const raw = bytesOf(note)
    one = { name: `${summary(raw, note.path).title}\n${note.path}`.toLowerCase(), text: raw.toLowerCase() }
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

/** The notes with every word in them, in the order they came, but with those
 *  that have the words in their name first. #sea also finds #sea/fish, and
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
  const named: Note[] = []
  const rest: Note[] = []
  for (const note of notes) {
    const { name, text } = fold(note)
    if (all.every(word => name.includes(word))) named.push(note)
    else if (all.every(word => text.includes(word) || name.includes(word))) rest.push(note)
  }
  return named.concat(rest)
}

/** The first line with one of the words in it, cut around the word. */
export function snippet(raw: string, query: string): string {
  const lower = raw.toLowerCase()
  if (lower.length !== raw.length) return '' // a letter that grew: places would be off
  let at = -1
  for (const word of words(query)) {
    if (asked(word) !== undefined) continue // the line with the tag says less than the first one
    const next = lower.indexOf(word)
    if (next >= 0 && (at < 0 || next < at)) at = next
  }
  if (at < 0) return ''
  const start = Math.max(raw.lastIndexOf('\n', at) + 1, at - 30)
  const line = raw.slice(start, at + 120).split(/\r?\n/)[0].trim()
  return (start > 0 && raw[start - 1] !== '\n' ? '…' : '') + line
}

/** The line cut into parts, to mark the words that were found. */
export function parts(line: string, query: string): { text: string; hit: boolean }[] {
  const all = words(query).map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).sort((a, b) => b.length - a.length)
  if (!all.length || query.length > 1000) return [{ text: line, hit: false }] // a tag can be as long as a note, and no pattern can
  return line.split(new RegExp(`(${all.join('|')})`, 'gi')).map((text, i) => ({ text, hit: i % 2 === 1 })).filter(part => part.text)
}
