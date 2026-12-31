// Search over every note on this device. With thousands of notes a plain scan
// takes a few milliseconds, so there is no index to build or to get wrong.
import type { Note } from './model.ts'
import { bytesOf, textOf, titleOf } from './model.ts'
import { frontMatter, NO_TAG, plain, TAG } from './text.ts'

const letters: Record<string, string> = {}

/** Without accents, so that jose finds José. One letter stays one letter, so each place in the text is still the same. */
export const flat = (text: string) => text.replace(/[\u00C0-\u024F\u1E00-\u1EFF]/g, letter => letters[letter] ??= letter.normalize('NFD')[0])
/** What typed words are looked for in. Some texts have an accent as a letter of its own. */
export const low = (text: string) => flat(text).toLowerCase().replace(/[\u0300-\u036F]/g, '')

type Folded = { note: Note; title: string; name: string; text?: string }
const folded = new WeakMap<Note, Folded>()

function fold(note: Note) {
  let one = folded.get(note)
  if (!one) {
    const title = low(titleOf(note))
    one = { note, title, name: `${title}\n${low(note.path)}`, text: undefined }
    folded.set(note, one)
  }
  return one
}

/** A name match comes first, so only fold the body when the name misses a word. */
const body = (one: Folded) => one.text ??= low(bytesOf(one.note))

/** Where a # begins no tag: in code, and in a link. */
const APART = /^[ \t>]*(`{3,}|~{3,})[^]*?(?:\n[ \t>]*\1|(?![^]))|`[^`\n]+`|\[\[[^[\]\n]*\]\]/gm
const tagged = new WeakMap<Note, string[]>()

/** The tags that Obsidian keeps in a list at the top, and each one of them. */
export const LISTED = /(?<=^tags?:)(.*(?:\n[ \t]*-[ \t].*)*)/im, EACH = /([\p{L}\p{M}\p{N}_][\p{L}\p{M}\p{N}_/-]*)/gu

/** The tags of a note in small letters, each once: every #tag, and that list. */
function tagsOf(note: Note): string[] {
  let one = tagged.get(note)
  if (!one) {
    // Most notes have headings but no tags. Look for properties or
    // the start of a tag before going through all the code and links.
    const raw = note.draft ?? note.raw
    if (!/^\uFEFF?---/.test(raw) && !/#[^#\s]/.test(raw)) {
      tagged.set(note, one = [])
      return one
    }
    const text = textOf(note).toLowerCase(), top = frontMatter(text)
    const listed = LISTED.exec(text.slice(0, top))?.[0].match(EACH) ?? []
    const body = text.slice(top)
    const prose = body.includes('`') || body.includes('~~~') || body.includes('[[') ? body.replace(APART, '`') : body
    const found = new Set(listed)
    for (const match of prose.matchAll(TAG)) found.add(match[1])
    one = [...found]
    tagged.set(note, one)
  }
  return one
}

/** The tag that a word in the search asks for. A # alone asks for any. */
const ASKED = new RegExp(`^#${NO_TAG}([\\p{L}\\p{M}\\p{N}_/-]*)$`, 'iu')

/** A quote starts a phrase only at the start of a word. While typing, its end can still be missing. */
const terms = (query: string) => Array.from(query.toLowerCase().matchAll(/["“]([^"”]+)["”]?|\S+/g),
  ([word, phrase]) => ({ word: low(phrase ?? word), tag: phrase ? undefined : ASKED.exec(word)?.[1] }))

export const words = (query: string) => terms(query).map(one => one.word)

/** The tags that go on from the last word in the search, the most used first. */
export function tags(notes: Note[], query: string): { tag: string; count: number }[] {
  const start = /\s$/.test(query) ? undefined : terms(query).at(-1)?.tag
  if (start === undefined) return []
  const counts = new Map<string, number>()
  for (const note of notes) for (const tag of tagsOf(note)) {
    if (tag.startsWith(start) && tag !== start) counts.set(tag, (counts.get(tag) ?? 0) + 1)
  }
  return [...counts].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
}

// A refresh replaces the list. Until then, adding letters or words can only
// narrow the matches. Keep them in the original order as their ranks can change.
const previous = new WeakMap<Note[], { original: Folded[]; words: string[]; matches: Folded[] }>()

/** The notes with every word in them, in the order they came, but the ones that are called just
 *  that first, then those with the words in their title, in their folder, and in a row. #sea also finds #sea/fish, and
 *  while no note has it, whatever begins like it. */
export function search(notes: Note[], query: string): Note[] {
  const all: string[] = []
  for (const { word, tag } of terms(query)) {
    if (tag === undefined) all.push(word)
    else {
      const whole = !tag ? [] : notes.filter(note => tagsOf(note).some(one => one === tag || one.startsWith(tag + '/')))
      notes = whole.length ? whole : notes.filter(note => tagsOf(note).some(one => one.startsWith(tag)))
    }
  }
  if (!all.length) return notes // Tags alone keep the order of the list.
  const want = all.join(' '), typed = query.trim().toLowerCase()
  const found: Note[][] = [[], [], [], [], [], [], []]
  const last = previous.get(notes), original = last?.original ?? notes.map(fold)
  const candidates = last && last.words.every((word, i) => all[i]?.startsWith(word)) ? last.matches : original
  const within = (where: string) => all.every(word => where.includes(word))
  const matches: Folded[] = []
  for (const one of candidates) {
    const { note, title, name } = one
    if (within(name)) found[title === want ? titleOf(note).toLowerCase() === typed ? 0 : 1 : !within(title) ? 4 : title.startsWith(want) ? 2 : 3].push(note)
    else if (body(one).includes(want)) found[5].push(note)
    else if (all.length > 1 && all.every(word => body(one).includes(word) || name.includes(word))) found[6].push(note)
    else continue
    matches.push(one)
  }
  previous.set(notes, { original, words: all, matches: matches.length === candidates.length ? candidates : matches })
  return Array<Note>().concat(...found)
}

/** At most three notes with the most of the words, for when none has all of them. Those that are called like it come first. */
export function closest(notes: Note[], query: string): Note[] {
  const all = terms(query)
  if (all.length < 2 || all.length > 8 || all.some(one => one.tag !== undefined)) return [] // each word costs a look through all notes
  // Group ties by how many words the name has. Only the first three in each can be shown.
  let most = Math.max(Math.min(2, all.length - 1), Math.ceil(all.length / 3)) // one word of many says nothing
  const close: Note[][] = []
  for (const one of previous.get(notes)?.original ?? notes.map(fold)) {
    const { note, name } = one
    let has = 0, named = 0
    for (const { word } of all) {
      if (name.includes(word)) named++
      else if (!body(one).includes(word)) continue
      has++
    }
    if (has < most) continue
    if (has > most) { most = has; close.length = 0 }
    const group = close[named] ??= []
    if (group.length < 3) group.push(note)
  }
  return close.reverse().flat().slice(0, 3)
}

export type Pattern = (text: string) => RegExp

/** What to mark, longest first when words overlap, or several words only where they are in a row. Only the list marks tags. */
export function pattern(query: string, how?: 'list' | 'row'): Pattern | undefined {
  if (query.length > 1000) return // a tag can be as long as a note, and no pattern can
  const all = terms(query).filter(one => one.word && (how === 'list' || one.tag === undefined)).map(one => one.word)
  if (all.length < (how === 'row' ? 2 : 1)) return
  if (how !== 'row') all.sort((a, b) => b.length - a.length)
  const escaped = all.map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const make = (words: string[]) => new RegExp(how === 'row' ? words.join('[^\\S\\n]+') : '(' + words.join('|') + ')', 'gi')
  const simple = make(escaped)
  // A separate accent belongs to its letter. Only text with such accents needs the slower pattern.
  let accents: RegExp | undefined
  return text => {
    if (!/[\u0300-\u036F]/.test(text)) return simple
    return accents ??= make(escaped.map(word => word.replace(/\p{L}/gu, '$&[\u0300-\u036F]*')))
  }
}

/** The first line with one of the words in it, cut around the word and without its Markdown. If there is room for
 *  more, a line that ends soon begins earlier. The line with the title says nothing new, so the next one is better. */
export function snippet(raw: string, match: Pattern | undefined, title = '', room = 0): string {
  const mark = match?.(raw)
  if (!mark) return ''
  const bare = flat(raw)
  mark.lastIndex = 0
  for (let times = 0; times < 9; times++) {
    const found = mark.exec(bare)
    if (!found) break
    const at = found.index
    const start = Math.max(raw.lastIndexOf('\n', at) + 1, at - 500), end = raw.indexOf('\n', at)
    const line = plain(raw.slice(start, Math.min(end < 0 ? raw.length : end, at + 500)).trim())
    const here = flat(line).search(mark) // -1: it was only in the address of a link
    if (here >= 0 && line !== title) {
      const at = Math.min(here - 8, line.length - room), from = Math.max(0, line.lastIndexOf(' ', at) + 1, at - 8) // not in the middle of a word, unless it is long
      return (from > 0 ? '…' : '') + line.slice(from, here + (room ? 500 : 120)).trim() // the list shows as much as fits
    }
    if (end < 0) break
    mark.lastIndex = end + 1
  }
  return ''
}

/** The line cut into parts, to mark the words that were found. */
export function parts(line: string, match: Pattern | undefined): { text: string; hit: boolean }[] {
  const mark = match?.(line)
  if (!mark) return [{ text: line, hit: false }]
  let at = 0
  return flat(line).split(mark).map(({ length }, i) => ({ text: line.slice(at, at += length), hit: i % 2 === 1 })).filter(part => part.text)
}
