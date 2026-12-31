// What a note is on this device, and every way it may change. All of it is
// plain data in and plain data out. store.ts saves the result and sync.ts
// talks to the server.
import { merged, overlap } from './diff.ts'
import { bare, fileName, folder, fromEditor, isBlank, isTimed, noteEnd, summary, toEditor, within } from './text.ts'

/** One version of a note on the server, and the agent that wrote it, if it was one. */
export interface Version { hash: string; text: string; modified: number; agent?: string }

export interface Note {
  /** Only for this device. A path can change, this cannot. */
  id: string
  path: string
  /** The hash of the server's version that this one started from. Null if the
   *  server has none yet. */
  base: string | null
  /** The exact text of that version. A draft copied to a new file keeps it for the line endings. */
  raw: string
  /** The agent that wrote it, if it was one. */
  agent?: string
  /** What the editor has. Null only if the server has it for certain, see withDraft. */
  draft: string | null
  /** Only links have changed in this draft, after a move. */
  links?: boolean
  /** Goes up when the text changes, but not when the server accepts it. Also when it
   *  is only a guess where the note went. */
  rev: number
  modified: number
  /** The last edit that is in it, see Edit. */
  typed?: number
  /** Hashes sent without an answer. A match can also come from another device.
   *  An empty list means a retry left the outcome uncertain across a reload. */
  sent?: string[]
  /** Another version that came up while this one has a draft, or 'gone' if the
   *  note was removed. Nothing is sent until the owner has chosen. */
  conflict?: Version | 'gone'
  /** Where a removed note may be now: a new one has the text it had. */
  place?: string
  /** The note that these words came out of, until the server has them. */
  source?: string
  /** Which links followed a draft during a folder move, until its first save. */
  refs?: References
  /** When it was put in the trash here. The server hears of it a little later. */
  trashed?: number
  /** Why the server will never take this draft as it is. */
  refused?: 'text' | 'path'
}

export const textOf = (note: Note) => note.draft ?? toEditor(note.raw)
export const bytesOf = (note: Note) => note.draft === null ? note.raw : fromEditor(note.raw, note.draft)

/** Links are numbered in the order they occur in each referring note. */
export type References = Record<string, { rev: number; at: number[]; base?: string }>

const titles = new WeakMap<Note, string>()

/** The first line of a note, which is looked up once. */
export function titleOf(note: Note): string {
  let title = titles.get(note)
  if (title === undefined) titles.set(note, title = summary(bytesOf(note), note.path, false).title)
  return title
}

/** Its folder, with the name of the file if the title is another one. */
export const placeOf = (note: Note) =>
  isTimed(note.path) || fileName(note.path) === titleOf(note) ? folder(note.path) : note.path.replace(/\.\w+$/, '')

/** Whether the server does not have everything yet. */
export const isWaiting = (note: Note) => note.draft !== null || note.trashed !== undefined

/** Whether the server cannot know of it, so that its path is this device's own business. */
export const isLocal = (note: Note) => note.base === null && (!note.sent || note.refused === 'path')

/** Nothing is on it, and the server never heard of it, also not from another window. */
export const isEmpty = (note: Note) => isLocal(note) && !note.conflict && isBlank(textOf(note))

/** Whether somebody emptied it here. One that the server has like this is somebody's note as it is. */
export const isEmptied = (note: Note) => note.draft !== null && isBlank(note.draft) && !note.conflict

/** How long a trashed note stays here only, so that Undo is instant. */
export const TRASH_DELAY = 10_000

/** Whether it was put in the trash a moment ago. If that is still to come, the clock was wrong then, and nobody waits for it. */
const justNow = (trashed: number, now: number) => trashed <= now && now - trashed < TRASH_DELAY

/** Whether there is something to send now. An emptied note is not sent, so
 *  what was in it can still go to the trash. */
export function isDue(note: Note, now: number): boolean {
  if (note.conflict || note.refused) return false
  if (note.trashed !== undefined) return !justNow(note.trashed, now)
  return note.draft !== null && !isBlank(note.draft)
}

/** The path, or path-2, path-3 … if a note in any folder has its name already, as this one could get the links to that one. */
export function freeName(path: string, taken: Iterable<string>): string {
  const at = path.lastIndexOf('/') + 1, dir = path.slice(0, at), end = noteEnd(path), stem = path.slice(at, path.length - end.length)
  const key = (name: string) => bare(name).normalize() // the way a Mac writes ü makes no difference
  const used = new Set<string>()
  for (const one of taken) used.add(key(one.slice(one.lastIndexOf('/') + 1)))
  // The server counts bytes, 255 for the name and 3000 for the path. A long name gives up its last letters.
  const utf8 = new TextEncoder(), room = Math.min(255, 3000 - utf8.encode(dir).length) - end.length
  let name = stem
  for (let n = 2; used.has(key(name + end)); n++) {
    const tail = '-' + n, { read } = utf8.encodeInto(stem, new Uint8Array(Math.max(0, room - tail.length)))
    name = room < 3 ? (n - 2).toString(36) : stem.slice(0, read) + tail // so deep down there is only room for 0, 1 … z
  }
  return dir + name + end // if nothing fits, the server says no and the owner has to choose another
}

export function newNote(id: string, path: string, text: string, now: number, raw = ''): Note {
  return { id, path, base: null, raw, draft: text, rev: 0, modified: now }
}

function clean(note: Note): Note {
  const { agent: _agent, links: _links, sent: _sent, conflict: _conflict, place: _place, trashed: _trashed, refused: _refused, ...rest } = note
  return rest
}

/** The note with this text. That it is the one the note started from says nothing while
 *  the server may have another: a save has no answer yet, or the owner has to choose. */
function withDraft(note: Note, text: string): Note {
  const known = note.base !== null && !note.sent && !note.conflict
  // Compare the editor text directly. Only a literal carriage return needs the file's line endings.
  const unchanged = known && (text.includes('\r') ? fromEditor(note.raw, text) === note.raw : text === toEditor(note.raw))
  return unchanged ? { ...note, draft: null, links: undefined } : { ...note, draft: text }
}

/** The server has the version that this note started from, so there is nothing to choose any more. */
export function settled(note: Note): Note {
  const { conflict: _conflict, place: _place, ...rest } = note
  return withDraft(rest, textOf(note))
}

/** What was written here and somewhere else, in one text. Null: the owner has to choose. */
function together(old: string, mine: string, theirs: string, retry?: string): string | null {
  if (theirs === old) return mine
  if (isBlank(mine) || isBlank(theirs)) return null
  // The first save might have arrived. Keep both versions if Undo touched
  // its lines or merging from the two possible starting points would disagree.
  const unsure = retry !== undefined && mine !== retry && overlap(old, retry, theirs)
  if (unsure && overlap(retry, old, mine)) return null
  const both = merged(old, mine, theirs)
  if (both !== null && unsure && both !== merged(retry, mine, theirs)) return null
  return both === null || isBlank(both) ? null : both
}

export interface Edit { text: string; links?: boolean; /** No other edit has the same. */ at: number; /** The note as it was when the edit began. */ from: Note }

/** A move keeps the time in the list, but the edit still needs a time of its own for recovery. */
export function editTime(note: Note, edit: Edit) {
  const links = edit.links && (note.draft === null || note.links)
  return { modified: links ? note.modified : edit.at, typed: edit.at, links }
}

/** Puts an edit into the note as it is stored now, which can be newer than the
 *  one the edit was made in. The second note is a copy that keeps both. */
export function edited(stored: Note | undefined, edit: Edit, newId: () => string, taken: () => Iterable<string>): Note[] {
  const { text, at, from } = edit, when = editTime(stored ?? from, edit)
  const gone = (more: Partial<Note>): Note => ({ ...clean(from), draft: text, rev: from.rev + 1, ...when, conflict: 'gone', ...more })
  if (!stored) {
    if (from.base === null) return [{ ...from, draft: text, rev: from.rev + 1, ...when }]
    // It was removed on the server while the owner was writing in it.
    return [gone({})]
  }
  // A window can bring a removed note back with a revision that another window saw
  // before it was removed. Check the words too. An answer to a save leaves those alone.
  const same = stored.rev === from.rev && (stored.draft === null && from.draft === null ? stored.base === from.base : textOf(stored) === textOf(from))
  // The edit was made where the note was before, and this may be another one.
  if (!same && from.base !== null && from.path !== stored.path) return [stored, gone({ id: newId(), place: stored.path })]
  // Only a concurrent edit needs the stored text for a merge.
  const now = same ? text : textOf(stored)
  // A matching edit arrived while Undo was still on screen. A confirmed save
  // leaves the revision alone and takes the ordinary path through same.
  const matched = !stored.conflict && from.base !== null && stored.base !== null && from.base !== stored.base && from.draft === now
  const both = now === text ? text : stored.trashed || stored.conflict ? null
    : matched ? continued(toEditor(from.raw), text, toEditor(stored.raw)) : together(textOf(from), text, now)
  if (both !== null) {
    const { refused: _refused, ...rest } = stored
    const next = withDraft({ ...rest, rev: stored.rev + 1, ...when }, both)
    const other = next.conflict
    if (other && other !== 'gone' && toEditor(other.text) === both) return [{ ...clean(next), base: other.hash, raw: other.text, draft: null }]
    return [next]
  }
  if (!stored.trashed && (matched || stored.draft === null || now === together(toEditor(from.raw), textOf(from), toEditor(stored.raw)))) {
    // All of it is on the server or in these words, so nothing else can get lost.
    return [{ ...clean(from), path: stored.path, draft: text, rev: stored.rev + 1, ...when,
      conflict: { hash: stored.base!, text: stored.raw, modified: stored.modified, agent: stored.agent } }]
  }
  return [stored, newNote(newId(), freeName(from.path, taken()), text, at, from.raw)]
}

/** Where the next edit begins, now that this one is in the note. If somebody else's words came in with it, the
 *  owner has not seen them yet. */
export const after = (note: Note, { text, from }: Omit<Edit, 'at'>): Note => textOf(note) === text ? note : { ...from, draft: text }

/** What is still to write of an edit that a window left when it closed. Before is the one that was being
 *  written at that moment. The window's last receipt can outlast the edit time on the note.
 *  Null: all of it got there. */
export function unwritten(stored: Note | undefined, edit: Edit, before?: Omit<Edit, 'from'>, written?: number): Edit | null {
  if (written === edit.at) return null
  if (!stored) return edit
  const latest = stored.typed ?? stored.modified
  if (textOf(stored) === edit.text || latest === edit.at) return null
  if (!before || before.at !== latest && before.at !== written) return edit
  return before.text === edit.text ? null : { ...edit, from: after(stored, { ...before, from: edit.from }) }
}

/** The note as a new one, for a file that is gone. */
export const asNew = (note: Note): Note => ({ ...clean(note), base: null, draft: textOf(note), rev: note.rev + 1 })

/** A text goes to the server. This is written down first, as the answer may never arrive. */
export const sending = (note: Note, hash: string): Note =>
  ({ ...note, draft: textOf(note), sent: [...(note.sent ?? []).filter(old => old !== hash), hash].slice(-50) })

/** The server took this text. The owner may have written more since. The note
 *  keeps the time it was written, so the list does not change its order. If only
 *  links changed, the server says which time from before it has. */
export function accepted(note: Note, hash: string, text: string, modified = note.modified, written = true): Note {
  // The server also says yes when someone else already ticked the same box.
  // If we undid it meanwhile, that answer alone cannot undo their tick.
  if (!written && note.base !== hash && note.draft !== null && !expected(note, text)) {
    return received(note, { hash, text, modified }, { open: false, retry: toEditor(text) })
  }
  const { agent: _agent, sent: _sent, source: _source, refs: _refs, ...rest } = note
  // Meanwhile the owner was asked about somebody else's words. They are in this text too, so now it is the other version.
  if (note.conflict && note.conflict !== 'gone') return { ...rest, conflict: { hash, text, modified: note.conflict.modified } }
  return withDraft({ ...rest, base: hash, raw: text, modified: note.links ? modified : note.modified }, textOf(note))
}

/** The note as the server has it, with nothing left to send. */
function fromServer(note: Note, version: Version, modified = version.modified): Note {
  return { ...clean(note), base: version.hash, raw: version.text, agent: version.agent, draft: null, rev: note.rev + 1, modified }
}

/** A new file, a restored original or a note going to the trash with its last words. */
function expected(note: Note, text: string) {
  return note.base === null && (!note.raw || note.raw === text) ||
    note.trashed !== undefined && (note.draft === null || isBlank(note.draft) || note.draft === toEditor(text))
}

/** Both devices sent the same words. Later typing can stay when it only
 *  appends to an addition or changes separate lines. */
function continued(old: string, mine: string, sent: string): string | null {
  if (isBlank(mine) || isBlank(sent)) return null
  if (sent.startsWith(old) && mine.startsWith(sent)) return mine
  return overlap(sent, old, mine) ? null : mine
}

/** The server has this version now, whoever wrote it. Open: a save got no answer, so nobody knows whether
 *  those words are in it. */
export function received(note: Note, version: Version, answer: { open?: boolean; retry?: string; saved?: string } = {}): Note {
  const { open = Boolean(note.sent), retry, saved } = answer
  if (note.base === version.hash) return note.conflict ? settled(note) : note
  // For an edit to an existing note, a matching hash alone is no receipt.
  const match = note.sent?.includes(version.hash)
  if (match && (saved === version.hash || expected(note, version.text))) {
    return accepted(note, version.hash, version.text, version.modified)
  }
  // Something else changed it after it was put in the trash here: keep it.
  if (note.draft === null) return fromServer(note, version)
  // Once the owner is asked, nobody else decides. They may be putting it together by hand.
  const theirs = toEditor(version.text)
  const both = theirs === note.draft ? theirs : note.conflict || note.trashed ? null
    : match || retry === theirs ? continued(toEditor(note.raw), note.draft, theirs)
    : open ? null : together(toEditor(note.raw), note.draft, theirs, retry)
  if (both !== null) {
    return withDraft({ ...fromServer(note, version, Math.max(note.modified, version.modified)), links: note.links }, both)
  }
  const { trashed: _trashed, sent: _sent, ...rest } = note
  return { ...rest, conflict: version }
}

/** The server has no file here any more, whoever removed it. Null: nothing is
 *  lost by forgetting it. Words that it never got stay, also those written since
 *  it was asked. Place is where the note may be now. */
export function removed(note: Note, place = note.conflict === 'gone' ? note.place : undefined): Note | null {
  if (note.base === null) return note // it was taken back meanwhile
  if (note.draft === null || isBlank(note.draft)) return null
  return { ...clean(note), conflict: 'gone', place }
}

/** The file with the text of this note is at another path now. If it is not sure
 *  that it was moved there, it may be another note with the same text, such as
 *  one from a template. Words that were never sent do not go there then, nor what
 *  is written in a window that did not hear of it: see edited. */
export function followed(note: Note, { path, sure }: Moved): Note | null {
  if (sure) return settled({ ...note, path })
  return note.draft === null ? { ...note, path, rev: note.rev + 1 } : removed(note, path)
}

/** The note on its way to the trash. Null: nothing was ever on it, so it is only forgotten. */
export function discarded(note: Note, now: number): Note | null {
  // The words in a note that is gone from the server go to the trash as a new one.
  const from = note.conflict === 'gone' ? asNew(note) : note
  if (isEmpty(from)) return null
  // The trash gets what was there before the note was emptied. While a save has no
  // answer, nobody knows what that is, so the note stays empty here.
  const { conflict: _conflict, refused: _refused, ...rest } = from.sent ? from : filled(from)
  return { ...rest, trashed: now, rev: note.rev + 1 }
}

/** An emptied note with the text that it had before, as far as this device knows. */
const filled = (note: Note): Note => note.base !== null && isBlank(textOf(note)) ? withDraft(note, toEditor(note.raw)) : note

/** The note after Undo of the trash. The server may have been asked by then, and
 *  nobody knows what it did. So the note is like a new one that was sent already. */
export function untrashed(note: Note, now: number): Note {
  const { trashed, ...rest } = filled(note)
  if (trashed === undefined || note.base === null || justNow(trashed, now)) return { ...rest, rev: note.rev + 1 }
  return { ...asNew(rest), sent: [...note.sent ?? [], note.base] }
}

/** The server will never take the note like this. The owner has to see it, also if it was
 *  on its way to the trash. If it is about the path, that has something else on it now, so
 *  this is a new note, which can have another name. */
export function refuse(note: Note, why: 'text' | 'path'): Note {
  const { trashed: _trashed, ...rest } = why === 'path' && note.base !== null ? asNew(note) : note
  return { ...rest, refused: why }
}

export type Choice = 'both' | 'mine' | 'theirs' | 'there'

/** Whether a note is still what the owner saw when they chose. */
export function seen(note: Note, page: Note): boolean {
  const other = ({ conflict }: Note) => conflict === 'gone' ? conflict : conflict?.hash
  return note.path === page.path && textOf(note) === textOf(page) && other(note) === other(page)
}

/** Whether a removed note may be this one now: it has the text that one had, and nothing is being done with it here. */
export const isPlace = (there: Note, note: Note) => note.conflict === 'gone' && there.path === note.place && there.base === note.base &&
  there.draft === null && there.trashed === undefined && !there.conflict

/** The owner says that a removed note is now the one that is there. Null: not any more. */
export const joined = (note: Note, there: Note): Note | null => isPlace(there, note) ? settled({ ...note, path: there.path }) : null

/** Settles a conflict. Null: forget the note. For 'both', the draft moves to
 *  the second note. */
export function resolved(note: Note, choice: Choice, newId: () => string, taken: () => Iterable<string>, now: number): [Note | null, Note?] {
  const { conflict, links: _links, ...rest } = note
  if (!conflict) return [note]
  if (conflict === 'gone') return [choice === 'theirs' ? null : { ...asNew(note), modified: now }]
  if (choice === 'mine') {
    return [withDraft({ ...rest, base: conflict.hash, raw: conflict.text, rev: note.rev + 1, modified: now }, textOf(note))]
  }
  const theirs = fromServer(note, conflict)
  if (choice === 'theirs') return [theirs]
  return [theirs, newNote(newId(), freeName(note.path, taken()), textOf(note), now, note.raw)]
}

/** Notes at the place of another one, by ID. What a closed window left can bring that about. Only one
 *  of two is that file, and rather the one without words that the server does not have. */
export function doubles(notes: Iterable<Note>): string[] {
  const first = new Map<string, Note>(), out: string[] = []
  for (const note of notes) {
    if (note.base === null) continue
    const other = first.get(note.path)
    if (other?.conflict === 'gone' && note.conflict === 'gone') continue // neither is there, and the owner is asked about both
    const stays = other && (other.draft === null || note.draft !== null) ? other : note
    first.set(note.path, stays)
    if (other) out.push(stays === other ? note.id : other.id)
  }
  return out
}

/** Of a note or a folder. */
export interface Move { from: string; to: string }
/** Sure: this device asked for that move. */
export interface Moved { path: string; sure: boolean }

export interface Listed { path: string; hash: string; modified: number }

/** The server's list, from an older one and what is different since. The older one can be the text that the device
 *  keeps. Null: that is damaged, or the result does not add up to what the server has. */
export function whole(older: Listed[] | string, notes: Listed[], gone: string[], sum: number): Listed[] | null {
  try {
    const prior = typeof older === 'string' ? JSON.parse(older) as Listed[] : older
    if (!Array.isArray(prior)) return null
    const all = new Map<string, Listed>()
    for (const one of prior) all.set(one.path, one)
    for (const path of gone) all.delete(path)
    for (const one of notes) all.set(one.path, one)
    const now = [...all.values()]
    return now.reduce((sum, { hash }) => sum + parseInt(hash.slice(0, 8), 16), 0) === sum ? now : null
  } catch { return null }
}

export interface Plan {
  /** Notes whose text has to be fetched. */
  fetch: Listed[]
  /** Notes the server no longer has, by ID. */
  gone: string[]
  /** Notes that were moved by another device or program. */
  moved: (Moved & Listed & { id: string })[]
  /** New notes here whose name was taken there, by ID. */
  clash: string[]
  /** Conflicts that are over, because the file was put back as it was, by ID. */
  over: string[]
}

/** For Old/Day/Map.md, try Map.md, Day/Map.md and then the whole path. */
function* endings(path: string) {
  for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1)) yield path.slice(at + 1)
  yield path
}

/** Only repeated text, e.g. a folder full of empty notes, needs a path index. */
class Copies extends Map<string, Listed> {
  #ends?: Map<string, Set<Listed>>

  /** A single copy is enough. With several, a longer part of the old path can break a tie. */
  likest(path: string): Listed | undefined {
    if (this.size < 2) return this.values().next().value
    if (!this.#ends) {
      this.#ends = new Map()
      for (const one of this.values()) for (const end of endings(one.path)) {
        let some = this.#ends.get(end)
        if (!some) this.#ends.set(end, some = new Set())
        some.add(one)
      }
    }
    for (const end of endings(path)) {
      const some = this.#ends.get(end)
      if (!some?.size) return
      if (some.size === 1) return some.values().next().value
    }
  }

  take(one: Listed) {
    this.delete(one.path)
    if (this.#ends) for (const end of endings(one.path)) this.#ends.get(end)!.delete(one)
  }
}

/** Compares the server's list with the notes on this device. Skipped is what the server
 *  could not read. If that is a folder, it has a slash at the end, and nobody knows what
 *  is in it now. Moving is a move that this device asked for without an answer. */
export function compare(listed: Listed[], skipped: Iterable<string>, notes: Iterable<Note>, moving?: Move): Plan {
  const plan: Plan = { fetch: [], gone: [], moved: [], clash: [], over: [] }
  const known = new Map<string, Note>()
  const fresh = new Map<string, Note>()
  for (const note of notes) (note.base === null ? fresh : known).set(note.path, note)
  const unknown = new Map<string, Listed | Copies>()
  const unread = new Set(skipped)
  const closed = [...unread].filter(path => path.endsWith('/'))
  for (const one of listed) {
    const note = known.get(one.path)
    if (note) {
      known.delete(one.path)
      if (note.base !== one.hash) plan.fetch.push(one)
      else if (note.conflict) plan.over.push(note.id)
      continue
    }
    const mine = fresh.get(one.path)
    if (mine && !mine.sent?.includes(one.hash)) plan.clash.push(mine.id)
    const same = unknown.get(one.hash)
    if (!same) unknown.set(one.hash, one)
    else if (same instanceof Copies) same.set(one.path, one)
    else unknown.set(one.hash, new Copies([[same.path, same], [one.path, one]]))
  }
  // Only the notes left in known have gone away. Each can claim at most one
  // new path with the same text. Keep unclaimed copies in their original order.
  for (const note of known.values()) {
    if (unread.has(note.path) || closed.some(dir => note.path.startsWith(dir))) continue
    const hash = note.base!, same = unknown.get(hash)
    const asked = moving && within(note.path, moving.from) && moving.to + note.path.slice(moving.from.length)
    const now = same instanceof Copies ? (asked && same.get(asked)) || same.likest(note.path) : same
    const sure = !!asked && now?.path === asked
    // A note in the trash is only followed for the words in it that were never sent.
    if (now && (sure || note.trashed === undefined || note.draft !== null) && !fresh.has(now.path)) {
      plan.moved.push({ ...now, id: note.id, sure })
      if (same instanceof Copies) same.take(now)
      else unknown.delete(hash)
    } else plan.gone.push(note.id)
  }
  for (const same of unknown.values()) {
    if (same instanceof Copies) for (const one of same.values()) plan.fetch.push(one)
    else plan.fetch.push(same)
  }
  return plan
}
