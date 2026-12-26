// How a file becomes text in the editor and goes back, and what a note is called.

const LINE = /([^\r\n]*)(\r\n|\r|\n|$)/g

/** The text to edit: without a byte order mark, with \n line endings and
 *  without the newline that closes the file. */
export function toEditor(raw: string): string {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  return text.endsWith('\n') ? text.slice(0, -1) : text
}

/** The file for an edited text. Lines that were not touched keep their bytes,
 *  so a note from Windows does not change as a whole. For every text,
 *  toEditor(fromEditor(raw, text)) is the text again. */
export function fromEditor(raw: string, text: string): string {
  if (text === toEditor(raw)) return raw
  if (text === '') return ''
  const mark = raw.startsWith('\uFEFF') ? '\uFEFF' : ''
  const close = raw.length === mark.length || /[\r\n]$/.test(raw) || text.endsWith('\n')
  if (!raw.includes('\r')) return mark + text + (close ? '\n' : '')

  const old: { text: string; end: string }[] = []
  const count: Record<string, number> = {}
  for (const [all, line, end] of raw.slice(mark.length).matchAll(LINE)) {
    if (all === '') break
    old.push({ text: line, end })
    if (end) count[end] = (count[end] ?? 0) + 1
  }
  const usual = Object.keys(count).sort((a, b) => count[b] - count[a])[0]
  const lines = text.split('\n')
  let head = 0
  while (head < lines.length && head < old.length && lines[head] === old[head].text) head++
  let tail = 0
  while (tail < lines.length - head && tail < old.length - head &&
    lines[lines.length - 1 - tail] === old[old.length - 1 - tail].text) tail++
  return mark + lines.map((line, i) => {
    const same = i < head ? old[i] : i >= lines.length - tail ? old[old.length - lines.length + i] : null
    const last = i === lines.length - 1
    return line + (last && !close ? '' : same?.end || usual)
  }).join('')
}

/** 12 notes and 3 files. '' for none. */
export const amount = ({ notes, files }: { notes: number; files: number }) => [[notes, 'note'], [files, 'file']]
  .flatMap(([count, what]) => count ? `${count.toLocaleString()} ${what}${count === 1 ? '' : 's'}` : []).join(' and ')

export const isBlank = (text: string) => text.trim() === ''

const FRONT_MATTER = /^---[ \t]*\n(?:.*\n)*?(?:---|\.\.\.)[ \t]*(?:\n|$)/

/** The length of the properties some apps keep between --- lines at the top. */
export const frontMatter = (text: string) => text.startsWith('---') ? FRONT_MATTER.exec(text)?.[0].length ?? 0 : 0

export const TIME_NAME = /^\d{4}-?\d{2}-?\d{2}[-_ T]?\d{2}[-:.h]?\d{2}/

export const fileName = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '')
export const folder = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))
export const within = (path: string, dir: string) => path === dir || path.startsWith(dir + '/')
/** For names that count as the same: capitals make no difference, nor does the way a Mac writes ü. */
export const same = (path: string) => path.normalize('NFC').toLowerCase()
/** Named after the moment it was made, as entries are. */
export const isTimed = (path: string) => TIME_NAME.test(fileName(path))

/** Any other file is a picture, a PDF or the like. */
export const isNote = (path: string) => /\.(?:md|markdown)$/i.test(path)

/** How the name of a note ends: .md or .markdown. '' if it does not say so. */
export const noteEnd = (path: string) => /\.(?:md|markdown)$/i.exec(path)?.[0] ?? ''

export const PICTURE = /\.(?:png|jpe?g|gif|webp|avif|svg)$/i
export const PDF = /\.pdf$/i
/** What a name ends in that means a file, unless a note has it. */
export const ENDING = /\.(?!(?:md|markdown)$)(?=\d*[a-z])[a-z\d]{1,8}$/i

/** A # and then this is no tag: only a number, or a color such as #a7c489. */
export const NO_TAG = /(?!(?:\d+|(?=[a-f]*\d)[\da-f]{6}(?:[\da-f]{2})?)(?![\p{L}\p{M}\p{N}_/-]))/iu.source
/** A #tag, as Obsidian has it: not inside a word or an address. */
export const TAG = new RegExp(`(?<![^\\s(,;])#${NO_TAG}([\\p{L}\\p{M}\\p{N}_/-]*[\\p{L}\\p{M}\\p{N}_])`, 'giu')

/** A link to a note that is not a [[wiki link]]. */
export const NOTE_LINK = /^[^:]+\.(?:md|markdown)(?:#.*)?$/i

/** What a link says, without %20 and the like. */
export function decoded(target: string): string {
  try { return decodeURIComponent(target) } catch { return target } // it has a % of its own
}

export const bare = (path: string) => path.slice(0, path.length - noteEnd(path).length).toLowerCase()

/** Where ../Crew.md leads from a note, for every app. */
export function beside(from: string, target: string): string {
  const way = folder(from).split('/')
  for (const part of target.split('/')) {
    if (part === '..') way.pop()
    else if (part !== '.') way.push(part)
  }
  return way.filter(Boolean).join('/')
}

/** The note a link means: [[Crew]], [[Projects/Crew#Names]] or ../Crew.md. Of
 *  several with the name, the one in the same folder comes first. Crew.markdown is
 *  only meant if the link says so, or if no .md file has the name. */
export function linked<N extends { path: string }>(target: string, from: string, notes: N[]): N | undefined {
  const name = target.replace(/#.*/, '').trim()
  if (PICTURE.test(name) || PDF.test(name)) return // Preview always opens these as files.
  const end = noteEnd(name).toLowerCase()
  const exact = end || name.startsWith('.') ? bare(beside(from, name)) : ''
  const want = bare(name.replace(/^(?:\.{0,2}\/)+/, ''))
  const called = notes.filter(note => `/${bare(note.path)}`.endsWith(`/${want}`))
  const some = called.filter(note => noteEnd(note.path).toLowerCase() === (end || '.md'))
  const found = end || some.length ? some : called
  return found.find(note => bare(note.path) === exact) ?? found.find(note => bare(note.path) === want) ?? found.find(note => folder(note.path) === folder(from)) ??
    found.sort((a, b) => a.path.length - b.path.length || (a.path < b.path ? -1 : 1))[0]
}

/** What the list shows. A note with a name of its own goes by its heading or
 *  that name. An entry, named after the moment it was made, goes by its first line. */
export function summary(raw: string, path: string, withPreview = true): { title: string; preview: string } {
  const start = raw.slice(0, 4096).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const lines: string[] = []
  for (const [line] of start.slice(frontMatter(start)).matchAll(/\S.*/g)) {
    // No row has room for more, and a long line of brackets would take the square of its length.
    if (!/^(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line) && lines.push(line.trimEnd().slice(0, 500)) === (withPreview ? 2 : 1)) break
  }
  const first = lines[0] ?? ''
  const titled = /^#{1,6}\s/.test(first) || (first && isTimed(path))
  return {
    title: titled ? plain(first) : fileName(path),
    preview: withPreview ? plain(titled ? lines[1] ?? '' : first) : '',
  }
}

/** A line without its Markdown, for a list that shows text only. */
export function plain(line: string): string {
  return line
    .replace(/^\s*(?:#{1,6}\s+|>\s*|(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?)/, '')
    .replace(/!?\[((?:\\.|[^\]\\])*)\]\([^)]*\)/g, '$1')
    .replace(/(?<!\\)(\*\*|__|~~|`)(.+?)\1/g, '$2')
    .replace(/(^|[^\w*])([*_])(\S.*?)\2(?![\w*])/g, '$1$3')
    .replace(/\\([!-/:-@[-`{-~])/g, '$1')
    .trim() || line.trim()
}

const two = (n: number) => String(n).padStart(2, '0')

/** JotDown's names for new notes: 2026-12-23-101530.md */
export function entryName(at: Date): string {
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}-${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}.md`
}

/** The path, or the first of path-2, path-3 … that is not taken. Names that
 *  differ only in case count as the same. */
export function freePath(path: string, taken: Iterable<string>): string {
  const used = new Set<string>()
  for (const one of taken) used.add(one.toLowerCase())
  if (!used.has(path.toLowerCase())) return path
  const end = noteEnd(path)
  const stem = path.slice(0, path.length - end.length)
  for (let n = 2; ; n++) {
    const next = `${stem}-${n}${end}`
    if (!used.has(next.toLowerCase())) return next
  }
}

/** What a picture or another file is called in the notes: its own name without
 *  what breaks a link or a path, and a few random letters, so that two devices
 *  never pick the same one. A pasted picture has no name of its own. */
export function assetName(name: string, type: string, at: Date, random: string): string {
  const own = /\.[a-z0-9]{1,10}$/i.exec(name)?.[0] ?? ''
  const end = own || (type.startsWith('image/') ? '.' + /\w+/.exec(type.slice(6))![0] : '')
  const stem = name.slice(0, name.length - own.length).normalize('NFC').slice(0, 60)
    .replace(/[\p{C}\p{Z}[\]|#^\\/:*?"<>%`]+/gu, ' ').replace(/^[.\s]+|[.\s]+$/g, '')
  return `${!stem || stem.toLowerCase() === 'image' ? entryName(at).slice(0, -3) : stem}-${random}${end}`
}

/** A name for a download: the title, without what a file name cannot have. */
export function exportName(raw: string, path: string): string {
  const name = summary(raw, path, false).title.replace(/[/\\:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ')
    .slice(0, 60).replace(/^[.\s]+|[.\s]+$/g, '')
  return (name || fileName(path) || 'note') + '.md'
}

/** Words that the preview leaves out: comments, and where a link goes. Each stops
 *  where the next could begin, or a long line of brackets takes minutes. */
const UNSHOWN = /%%[^]*?%%|\[\[[^[\]|\n]+\||(?<=\])\([^)\]\s]*\)/g

/** The place in the text of a note for one in its preview, given what is shown
 *  before it and after it. It looks for the same word, as often as it was there
 *  before, so markup does not matter. */
export function shownAt(text: string, before: string, after: string): number {
  const start = /(?<![\p{L}\p{M}\p{N}])[\p{L}\p{M}\p{N}]*$/u.exec(before)![0]
  const word = start + /^[\p{L}\p{M}\p{N}]*/u.exec(after)![0]
  if (!word) { // right of a short line, or between two words: the last one before that is meant
    let end = before.length
    while (end && !/[\p{L}\p{M}\p{N}]/u.test(before[end - 1])) end--
    return end ? shownAt(text, before.slice(0, end), '') : 0
  }
  const seen = text.replace(UNSHOWN, all => ' '.repeat(all.length))
  let at = -1
  for (let times = before.slice(0, before.length - start.length).split(word).length; times > 0; times--) {
    const next = seen.indexOf(word, at < 0 ? 0 : at + word.length)
    if (next < 0) break
    at = next
  }
  return at < 0 ? 0 : at + start.length
}

/** A word that both the text and its preview have, how often it came before that, and its height on the screen. */
export interface Sight { word: string; times: number; y: number }

/** The way back: the longest word soon after a place in the text, where it is, and how often it came before. */
export function wordAt(text: string, place: number): { word: string; at: number; times: number } | null {
  const seen = text.replace(UNSHOWN, all => ' '.repeat(all.length))
  const [best] = [...seen.slice(place, place + 200).matchAll(/(?<![\p{L}\p{M}\p{N}])[\p{L}\p{M}\p{N}]+/gu)].sort((a, b) => b[0].length - a[0].length)
  return best ? { word: best[0], at: place + best.index, times: seen.slice(0, place + best.index).split(best[0]).length - 1 } : null
}
