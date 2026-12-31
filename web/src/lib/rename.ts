// What it takes to give a note or a folder another path: a name that can be had,
// and links that still lead where they led.
import type { Asset } from './api.ts'
import { ADDRESS, finder, unescaped } from './files.ts'
import { after, type Inside } from './markdown.ts'
import { bare, beside, decoded, exportName, fileName, folder, freePath, frontMatter, noteEnd, NOTE_LINK, PDF, PICTURE, same, TIME_NAME, toEditor, within } from './text.ts'
import { freeName, textOf, type Move, type Note, type References } from './model.ts'
import type { Moving, Server } from './store.ts'
import { above } from './tree.ts'

interface Named { path: string }

/** Every folder that has something in it, also the ones around it. */
export function folders(paths: Iterable<string>): string[] {
  const every = new Set<string>()
  // Once a folder is known, so are the ones above it.
  for (const path of paths) if (path.indexOf('/') > 0) {
    for (let dir = folder(path); dir && !every.has(dir); dir = folder(dir)) every.add(dir)
  }
  return [...every].sort((a, b) => a.localeCompare(b))
}

/** Where a path leads after the note or the folder at from went to to. */
export const moved = (path: string, from: string, to: string) => within(path, from) ? to + path.slice(from.length) : path

/** Whether the server has the folder at its new place only. */
export const arrived = (paths: string[], from: string, to: string) =>
  !paths.some(path => within(path, from)) && paths.some(path => within(path, to))

/** Local drafts that can safely follow a folder after a lost reply. */
export function carry(notes: Note[], { from, to }: Move, { logs, empty = [], skipped }: Pick<Server, 'logs' | 'empty' | 'skipped'>, assets: Named[] = []): Note[] {
  const there = notes.filter(note => note.base !== null).map(note => note.path).concat(empty)
  if (!arrived(there, from, to)) return []
  const waiting = notes.filter(note => note.base === null && note.path.startsWith(from + '/'))
  if (!waiting.length) return []
  const blocked = skipped.map(one => same(one.path.replace(/\/$/, '')))
  const files = new Set<string>(), dirs = new Map<string, string>()
  const reserve = (path: string) => {
    files.add(same(path))
    for (const dir of above(path)) dirs.set(same(dir), dir)
  }
  for (const note of notes) if (!note.path.startsWith(from + '/')) reserve(note.path)
  for (const dir of empty) reserve(dir + '/')
  for (const file of assets) reserve(file.path)
  for (const one of skipped) reserve(one.path)
  // Never split a group. A relative link between two drafts can open a different note.
  return waiting.every(note => {
    if (note.sent || note.refused || note.conflict || note.trashed !== undefined) return false
    const path = moved(note.path, from, to), name = same(path)
    if (files.has(name) || dirs.has(name) || pathProblem(path, '', [], logs)) return false
    if (blocked.some(one => within(same(note.path), one) || within(name, one))) return false
    return above(path).every(dir => !files.has(same(dir)) && (dirs.get(same(dir)) ?? dir) === dir)
  }) ? waiting : []
}

// Skip plain text, checkboxes and unfinished links before building a path index.
const inlineLink = (text: string) => text.includes('](') || text.includes('[[') && text.includes(']]')
const mayLink = (text: string) => inlineLink(text) || text.includes(']:')

/** Which links need to be updated after this move. Drafts are the notes
 *  written locally during the move, with the paths the owner saw. */
export function linkChanges({ id, from, to, links, files, undone, old, was }: Moving, notes: Note[], drafts?: Map<string, string>, sources?: Map<string, References>) {
  const changed: Moving['changed'] = []
  const restore = undone && new Map(undone.changed.map(one => [one.id, one]))
  // Until the answer was missed, others went on. What came since is not what the links were about, not even at the
  // old path. And in a note that somebody else changed since, there can be new links.
  const known = old ? was : undefined
  const at = new Map(Object.values(known ?? {}).map(one => [one.path, one]))
  // Undo can bring a note back. Its links and the links pointing to
  // it still belong to that note while drafts are being carried.
  const visible = drafts ? notes : notes.filter(note => note.trashed === undefined)
  const all = visible.flatMap(note => {
    const path = drafts?.get(note.id) ?? moved(note.path, to, from)
    const same = known?.[note.id], then = same ?? (within(note.path, from) ? undefined : at.get(path)) // its id is new if it was changed and moved
    if (known && !then && !drafts?.has(note.id)) return []
    return { note, path, before: then && then.base !== note.base && same?.rev !== note.rev ? then.text ?? '' : undefined }
  })
  let relink: ReturnType<typeof relinker>
  for (const { note, path, before } of all) {
    if (!links && note.id !== id) continue
    const undo = restore?.get(note.id)
    if (!undo && !mayLink(note.draft ?? note.raw)) continue
    const text = textOf(note)
    const follows = sources && ((goal: string, index: number) => {
      const refs = sources.get(goal)
      if (!refs) return
      const entry = refs[note.id] ??= { rev: note.rev, at: [], base: note.base ?? undefined }
      entry.at.push(index)
    })
    const after = undo?.after === text ? undo.before
      : (relink ??= relinker(all, from, to, files, visible))(text, path, before, { follows })
    if (after !== text) changed.push({ id: note.id, before: text, after })
  }
  return changed
}

/** The other links in a note may have come from another device. */
export function keepLinks(draft: Note, note: Note) {
  const before = draft.refs?.[note.id]
  const free = note.id === draft.source || note.base === null
  if (!before) {
    if (free) return
    const lines = new Set(toEditor(note.raw).split('\n'))
    return (_: string, _i: number, line: string) => lines.has(line)
  }
  const links = new Set(before.at)
  const other = (_: string, index: number) => !links.has(index)
  if (before.rev === note.rev) return other
  if (free) return
  const old = targetsOf(toEditor(note.raw))
  // A period beside a link does not make it a new link. Two links
  // spelled alike can still belong to different notes.
  if (before.base === note.base) {
    const now = targetsOf(textOf(note))
    if (now.length === old.length && old.every((target, i) => links.has(i) || now[i] === target)) return other
  }
  const keep = new Set(old.filter((_, i) => before.base !== note.base || !links.has(i)))
  return (target: string) => keep.has(target)
}

function targetsOf(text: string) {
  const targets: string[] = []
  const record = (target: string) => { targets.push(target); return target }
  changeLinks(text, record, record)
  return targets
}

/** The path with its folders written as they are there already. With same, capitals may differ too. */
export function spelled(path: string, every: string[], as = (path: string) => path.normalize()): string {
  const name = as(path), near = every.filter(one => within(name, as(one))).sort((a, b) => b.length - a.length)[0]
  return near === undefined ? path : [near, ...path.split('/').slice(near.split('/').length)].join('/')
}

/** What to offer as the new name: the old one, or the title if the note is only named after
 *  the moment it was made, without what no link can say, and no half of an emoji. Without .md. A new note gets a name
 *  that none has in any folder, as it could get the links to that one. An agent may have written
 *  the title, and must not get its words into the notes that every agent or the list follows. */
export function suggested(path: string, raw: string, others: string[], fresh = false): string {
  const taken = [...others, FOR_AGENTS, PINNED]
  const name = path.slice(path.lastIndexOf('/') + 1)
  const timed = TIME_NAME.test(name) && !/[^\d\s:._Th-]/.test(name.slice(0, name.length - noteEnd(name).length))
  const title = (exportName(raw, path).slice(0, -3).replace(/[#^[\]\s\p{Cs}]+/gu, ' ').replace(/^[. ]+|(?:[. ]|\.(?:md|markdown))+$/gi, '') || fileName(path)) + '.md'
  const wish = timed ? path.slice(0, -name.length) + title : path
  const next = fresh ? freeName(wish, taken) : timed ? freePath(wish, taken) : wish
  return next.slice(0, next.length - noteEnd(next).length)
}

/** The path for what was written in the field. It keeps the ending the file has. A folder has none, and old is ''.
 *  Pinned.md.md is in the field as Pinned.md, and must not become the note with the pins by that. */
export function pathFor(written: string, old: string): string {
  const end = noteEnd(old), name = written.trim(), twice = noteEnd(old.slice(0, old.length - end.length))
  return name.slice(0, name.length - (twice ? 0 : noteEnd(name).length)).replace(/^\/+/, '').split('/').map(part => part.trim()).join('/') + end
}

const utf8 = new TextEncoder()
const size = (text: string) => /[^\x00-\x7F]/.test(text) ? utf8.encode(text).length : text.length

/** Why a note or a folder cannot have this path, in words. Null: it can. Every is
 *  all folders, and old is '' for a new one. The server has the same rules in vault.go. */
export function pathProblem(path: string, old: string, others: string[], logs: string, every = folders([...others, old]), kind: 'note' | 'folder' = 'note'): string | null {
  const parts = path.split('/')
  const stem = path.slice(0, path.length - noteEnd(path).length)
  if (!stem || stem.endsWith('/')) return `Give the ${kind} a name.`
  if (parts.includes('')) return 'There is a / too many.'
  if (parts.some(part => part.startsWith('.'))) return 'A name cannot start with a dot.'
  if (/[\u0000-\u001f\u007f]/.test(path)) return 'There is a character in this name that a file cannot have.'
  if (parts.some(part => size(part) > 255) || size(path) > 3000 || parts.length > (kind === 'note' ? 32 : 31)) return 'This name is too long.'
  const low = same(path)
  if ([logs && logs + '/', ''].some(top => within(low, same(`${top}trash`)))) return 'This folder is the trash. Choose another one.'
  if (kind === 'folder') {
    if ([old, path].some(one => one && within(same(logs), same(one)))) return `New entries go to the folder ${logs}, so it keeps its name and place.`
    if (old && path !== old && within(path, old)) return 'A folder cannot go into itself.'
    const taken = every.find(one => one !== old && same(one) === low)
    if (taken) return `There is a folder called ${taken} already.`
  } else if (others.some(other => same(other) === low)) return 'Another note has this name already.'
  const near = every.find(one => low.startsWith(same(one) + '/') && !path.startsWith(one + '/'))
  return near ? `There is a folder called ${near} already. Write it with the same capitals.` : null
}

/** An escaped character, code, [[a wiki link|with a label]], [a link](to/a.md) or another bracket. Code has a limit,
 *  or a long line of backticks takes minutes. */
const LINK = new RegExp(/\\.|(`{1,9})(?!`)[^]{1,5000}?(?<!`)\1(?!`)|`+|\[\[([^[\]|\n]+)((?:\|(?:\[(?!\[)|[^[\]\n])+)?\]\])/.source +
  `|\\]\\([ \\t]*(<[^<>\\n]+>|${ADDRESS})(?=[^\\S\\n]|\\)|\\n[ \\t>]*["'()])|[[\\]]`, 'g')

/** [name]: to/a.md on a line of its own says where [x][name] leads. */
const DEFINITION = /^(?:[\s>]|[-*+] |\d{1,9}[.)] )*\[(?!\^)(?:\\.|[^[\]\\])*\S\]:[ \t]*(<[^<>]+>|[^\s<]\S*)(?=\s*$|\s+["'(])/

/** "[[Crew]]" among the properties at the top, where Obsidian has links only in quotes. */
const PROPERTY = /(?<=")\[\[([^[\]|"\n]+)(?=(?:\|[^[\]"\n]+)?\]\]")/g

/** A link to a file that is not a note. */
const FILE_LINK = /^[^:?#]+\.\w+(?:#.*)?$/

/** What does not go on with the paragraph above it: an item, a footnote, where a [name] leads, a fence, and a heading
 *  or a row of a table, which have only one line. */
const STARTS = /^\s*(?:([-*+]|\d{1,9}[.)])(\s+\S|\s*$)|(\[\^[^\]\s]+\]:)|\[(?:\\.|[^\]\\])+\]:|`{3}|~{3}|(#{1,6}(?:\s|$)|\|))/

/** The text with every link to a note or a file changed. Code stays as it is. */
export function changeLinks(text: string, change: (target: string, plain: boolean, line: string) => string, skipSite?: (target: string) => void): string {
  if (!mayLink(text)) return text
  let now = ''
  const lead = (all: string, url: string) => {
    const angle = url.startsWith('<')
    const written = angle ? url.slice(1, -1) : url
    if (written.length >= 5000) return all // or it can take minutes
    const [said, place] = cut(written), address = unescaped(said), target = address + place
    if (!(NOTE_LINK.test(address) || FILE_LINK.test(address))) return all
    if (target.startsWith('//')) {
      // Drafts saved by older versions count this address in their link positions.
      skipSite?.(target)
      return all
    }
    const next = change(target, true, now)
    if (next === target) return all
    const [name, part] = cut(next)
    return all.slice(0, -url.length) + (angle ? `<${next}>` : name.replace(/\s/g, encodeURIComponent).replaceAll('(', '%28').replaceAll(')', '%29') + part)
  }
  // Code in backticks can go on in the next line, so a paragraph is looked at as a whole.
  const inline = (text: string) => {
    if (!inlineLink(text)) return text
    let brackets = 0, end = -1
    return text.replace(LINK, (all, _code, wiki?: string, rest?: string, url?: string, at = 0) => {
      const closes = all[0] === ']' && brackets > 0
      if (closes) brackets--
      else if (all === '[') brackets++
      if (!wiki && !(url && closes)) return all
      if (at > end) {
        end = text.indexOf('\n', at)
        if (end < 0) end = text.length
        now = text.slice(text.lastIndexOf('\n', at) + 1, end)
      }
      return url ? lead(all, url) : '[[' + change(wiki!.replace(/\\$/, ''), false, now) + (wiki!.endsWith('\\') ? '\\' : '') + rest // \| in a table
    })
  }
  const out: string[] = []
  let paragraph: string[] = []
  const flush = () => {
    if (paragraph.length) out.push(inline(paragraph.join('\n')))
    paragraph = []
  }
  const fences = text.includes('```') || text.includes('~~~')
  let inside: Inside = frontMatter(text) ? 'top' : null
  let blank = true, code = false, quoted = 0, depth = 0
  // Where the text of each item around this line begins, in the quote and outside it.
  let items: number[] = [], outer: number[] = []
  for (const line of text.split('\n')) {
    // A fence in a quote ends with the quote. Extra > signs inside the fence are code.
    let before = inside, body = line, deep = 0
    while (!inside || deep < quoted) {
      const mark = /^ {0,3}>[ \t]?/.exec(body)
      if (!mark) break
      body = body.slice(mark[0].length)
      deep++
    }
    const empty = body.trim() === '', wide = /^[ \t]*/.exec(body)![0].replaceAll('\t', '    ').length
    // It ends with its item too.
    if (deep < quoted || !empty && wide < (items.at(-1) ?? 0)) before = null
    const starts = before || empty ? null : STARTS.exec(body), other = deep !== depth
    if (!before && other) {
      if (!depth) outer = items.filter(at => at <= /^ */.exec(line)![0].length)
      items = deep ? [] : outer
      blank ||= deep > depth
      depth = deep
    }
    if (!before && !empty) {
      if (blank || code || starts) while (items.at(-1)! > wide) items.pop()
      // Four more spaces are code too, but not in the middle of a paragraph.
      code = (blank || code) && wide >= (items.at(-1) ?? 0) + 4
      if (starts && !code) {
        const [, mark, space, note] = starts
        if (mark) items.push(wide + mark.length + (space.length > 1 && space.length < 6 ? space.length - 1 : 1))
        else if (note) items.push(wide + 4)
      }
    }
    if (inside || fences) inside = wide - (items.at(-1) ?? 0) > 3 ? before : after(body, before)
    quoted = inside ? depth : 0
    blank = empty || Boolean(before || inside || starts?.[4])
    if (before === 'top' || before === '---') {
      out.push(line.replace(PROPERTY, (all, said: string) => {
        const next = change(said, false, line)
        return /["\\]/.test(next) ? all : '[[' + next // or no app can read the properties
      }))
      continue
    }
    if (starts || other || blank || code) flush()
    if (before || inside || code || empty) {
      out.push(line)
      continue
    }
    now = line
    const defined = line.includes(']:') && DEFINITION.test(line)
    paragraph.push(defined ? line.replace(DEFINITION, lead) : line)
    if (defined || starts?.[4]) flush()
  }
  flush()
  return out.join('\n')
}

/** What the device keeps of a note while a move has no answer: the links, and what can make them code. */
export const linkLines = (text: string) => mayLink(text)
  ? text.match(/^(?:[^\S\n]*|(?:---|\.\.\.).*|.*(?:\[\[|\][(:]|`|~~~).*)$/gm)?.join('\n') : undefined

/** What a link says about the note, and about the place in it. */
function cut(target: string): [name: string, part: string] {
  const at = target.search(/\\?#/) // \# is the same in an address
  return at < 0 ? [target, ''] : [target.slice(0, at), target.slice(at)]
}

/** The name that a link says. In a [[wiki link]] a % is only a %, as in preview.ts. */
const named = (said: string, plain: boolean) => plain ? decoded(said) : said

/** The name of the note that a link means, without the place in it. */
export const meant = (target: string, plain: boolean) => named(cut(target)[0], plain)

/** What the last part of a link has to be, to lead to this path. */
export const last = (path: string) => bare(path.slice(path.lastIndexOf('/') + 1).trim()).trim()

const lasts = new WeakMap<Named, string>()

/** The same for a note. This is asked of all notes while somebody types, so it is kept. */
export function lastOf(note: Named): string {
  let name = lasts.get(note)
  if (name === undefined) lasts.set(note, name = last(note.path))
  return name
}

/** Notes by the end of their path, for each number of parts that a link says. */
const endings = new WeakMap<Named[], Map<string, any[]>[]>()

/** Rank the paths matching a note name in one pass. A decoded # is part of the name. */
function resolve<N extends Named>(name: string, from: string, notes: N[]): N | undefined {
  if (!notes.length) return
  name = name.trim()
  if (PICTURE.test(name) || PDF.test(name)) return
  const end = noteEnd(name).toLowerCase(), here = folder(from)
  const exact = end || name.startsWith('.') ? bare(beside(from, name)) : ''
  const want = bare(name.replace(/^(?:\.{0,2}\/)+/, '')), suffix = '/' + want
  const earlier = (a: string, b: string) => a.length === b.length ? a < b : a.length < b.length
  let best: N | undefined, place = Infinity
  for (const note of notes) {
    const { path } = note, stem = bare(path)
    if (stem !== want && !stem.endsWith(suffix)) continue
    const ext = noteEnd(path).toLowerCase()
    if (end && end !== ext) continue
    const near = stem === exact ? 0 : stem === want ? 1 : folder(path) === here ? 2 : 3
    const rank = near + (end || ext === '.md' ? 0 : 4)
    if (!rank) return note
    if (!best || rank < place || rank === place && near === 3 && earlier(path, best.path)) {
      best = note
      place = rank
    }
  }
  return best
}

/** Resolve all links in a text, up to a limit. An agent could write thousands of them with a name that
 *  thousands of notes have. If a link says folders too, it can mean only the few that end like that. */
export function limited(): typeof resolve {
  let room = 500_000
  return (target, from, notes) => {
    const name = target.trim().replace(/^(?:\.{0,2}\/)+/, ''), parts = name.split('/').length
    if (parts > 1) {
      if (!endings.has(notes)) endings.set(notes, [])
      const known = endings.get(notes)!
      if (!known[parts] && (room -= notes.length) >= 0) known[parts] = Map.groupBy(notes, note => bare(note.path).split('/').slice(-parts).join('/'))
      notes = known[parts]?.get(bare(name)) ?? []
    }
    return (room -= notes.length) < 0 ? undefined : resolve(target, from, notes)
  }
}

/** Tells whether a link in a text leads to the note at path. Notes are all of them. */
export function leadsTo(path: string, notes: Named[]): (text: string, from: string) => boolean {
  const wanted = last(path)
  const called = notes.filter(note => last(note.path) === wanted) // a link can mean only these
  const lead = limited()
  return (text, from) => {
    let found = false
    changeLinks(text, (target, plain) => {
      const name = meant(target, plain)
      found ||= last(name) === wanted && lead(name, from, called)?.path === path
      return target
    })
    return found
  }
}

/** The way from one note to another: ../Crew.md */
function between(from: string, to: string): string {
  const here = folder(from).split('/').filter(Boolean)
  const there = to.split('/')
  let same = 0
  while (same < here.length && here[same] === there[same]) same++
  return '../'.repeat(here.length - same) + there.slice(same).join('/')
}

/** The note that every agent is told to read first. The server knows it by this name. */
export const FOR_AGENTS = 'For my agents.md'
/** The note with a link to each note at the top of the list. */
export const PINNED = 'Pinned.md'
export const hasPins = ({ path }: Named) => path.length === PINNED.length && same(path) === same(PINNED)
/** Links in these two have the whole path, or a new note with the same name could take the place of the right one. */
const whole = (path: string) => path === FOR_AGENTS || hasPins({ path })

/** The shortest [[name]] that leads from one note to the other, or name.md for a plain link.
 *  Undefined: no link can say it. A .markdown file beside a .md with its name needs the whole name. */
export function shortest(path: string, from: string, notes: Named[], plain = false): string | undefined {
  // [[Map.png]] opens a picture and [[Plan.md]] means Plan, so keep the ending in these names.
  const stem = bare(path), markdown = plain
  if (PICTURE.test(stem) || PDF.test(stem) || noteEnd(stem)) plain = true
  const end = noteEnd(path)
  const way = path.slice(0, path.length - end.length).split('/')
  const ends = plain ? [end] : end.toLowerCase() === '.md' ? [''] : ['', end]
  const leads = (name: string) => (markdown || !/[#|[\]]|\s$/.test(name)) && resolve(name, from, notes)?.path === path
  const names = way.map((_, i) => way.slice(i).join('/'))
  if (!whole(from)) names.reverse()
  // Even the whole path may lead to a nearer note, or have a folder that no link can say. Then start in the folder of the link.
  return ends.flatMap(end => names.map(name => name + end)).find(leads) ?? ends.map(end => between(from, way.join('/') + end)).find(leads)
}

interface LinkOptions {
  /** A link to the old path. Another device can still take a draft's name. */
  follows?: (goal: string, index: number) => void
  /** The link belongs to a different note and stays as it is. */
  keep?: (target: string, index: number, line: string) => boolean
}

/** Keeps links working when the note or the folder at from goes to to. Notes and
 *  files are all of them as they were before, and here is what there is now. The result
 *  takes a text and the path it was at, and gives back the text with new links where the
 *  old ones would lead somewhere else. If somebody else wrote in it after the move, before
 *  is the text without that. A link in a line that came with it is about what is there now,
 *  if it leads anywhere. */
export function relinker(notes: Named[], from: string, to: string, files: Asset[] = [], here?: Named[]):
  (text: string, path: string, before?: string, options?: LinkOptions) => string {
  const now = (path: string) => moved(path, from, to)
  // Only a note that is called the same can be what a link means, or be in its way.
  const then = Map.groupBy(notes, note => last(note.path))
  const after = Map.groupBy(here ?? notes.map(({ path }) => ({ path: now(path) })), note => last(note.path))
  const names = new Set<string>()
  for (const { path } of notes) if (within(path, from)) names.add(last(path)).add(last(now(path)))
  const find = finder(files)
  const findNow = files.some(file => within(file.path, from)) ? finder(files.map(file => ({ ...file, path: now(file.path) })), true) : find
  return (text, path, before, { follows, keep } = {}) => {
    const here = now(path), moving = within(path, from)
    const old = before === undefined ? null : new Set(before.split('\n'))
    const prior = follows && before ? targetsOf(before) : undefined
    const lead = limited()
    let room = 2_000_000 - size(text) // for new links. A note can have a little more, but thousands with a long path would take all the memory
    let index = -1
    return changeLinks(text, (target, plain, line) => {
      index++
      if (room < 0 || keep?.(target, index, line)) return target
      const [said, part] = cut(target)
      const write = (to: string) => {
        const next = (plain ? to.replace(/[%#:?|<>\\]/g, encodeURIComponent) : to) + part
        return (room -= size(next) - size(target)) < 0 ? target : next
      }
      const name = named(said, plain), end = last(name)
      const note = moving || names.has(end) ? lead(name, path, then.get(end) ?? [])?.path : undefined
      const goal = note ?? find(name, path)?.path
      if (!goal) return target
      const there = now(goal)
      // An agent can have named a folder on the way, and here that would be the owner's word. So a name alone stays one.
      if (path === FOR_AGENTS && bare(name) !== bare(goal)) {
        const next = last(goal) === last(there) ? undefined : shortest(there, '', after.get(last(there)) ?? [], plain)
        return next && !next.includes('/') ? write(next) : target
      }
      const called = after.get(end) ?? []
      if (old && !old.has(line)) {
        const original = within(goal, from) && prior?.[index] === target
        if (!original && (resolve(name, here, called) ?? findNow(name, here))) return target
      }
      if (note) follows?.(note, index)
      // A link that every app can follow stays one.
      if (plain && beside(path, name) === goal) return beside(here, name) === there ? target : write(between(here, there))
      const longer = goal !== there && whole(here)
      if (!longer && (note ? resolve(name, here, called) : findNow(name, here))?.path === there) return target
      if (!note) {
        const way = between(here, there)
        // In Trip#2/map.png the # would begin a heading.
        const next = plain ? way : [there, there.replace(/^.*[#|[\]][^/]*\//, ''), way].find(one => !/[#|[\]]/.test(one) && findNow(one, here)?.path === there)
        return next ? write(next) : target
      }
      const short = shortest(there, here, after.get(last(there)) ?? [], plain)
      return short ? write(short) : target
    }, () => { index++ })
  }
}
