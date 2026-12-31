// The notes on this device. What is typed goes to memory at once and to the
// disk within a moment. Other windows hear about every change.
import type { Asset } from './api.ts'
import { ask, Db } from './db.ts'
import { after, discarded, edited, editTime, isDue, isEmpty, isLocal, newNote, textOf, untrashed, unwritten, type Edit, type Listed, type Move, type Note, type References } from './model.ts'
import { carry, linkChanges, linkLines, moved } from './rename.ts'
import { isBlank } from './text.ts'

export interface Skipped { path: string; reason: string }

/** A picture or another file that the server does not have yet. */
export interface Waiting {
  name: string
  data: Blob
  /** Why the server did not take it. */
  refused?: string
}

/** A note or a folder on its way, and the notes whose links went along. Without links, those in other notes stay as they are. */
export interface Moving extends Move {
  key: string
  id?: string
  links: boolean
  files: Asset[]
  changed: { id: string; before: string; after: string }[]
  undone?: Moving
  /** Nobody heard how it went: the answer got lost, or it began before this start. */
  old?: boolean
  /** The notes are at their new place, and the links lead there. */
  done?: boolean
  /** Every note as it was then, by id. Not if some were still to come. */
  was?: Record<string, Was>
}
/** What the server had of a note, and which text that was here. Only lines that can have a link are kept. */
interface Was { path: string; base: string | null; rev: number; text?: string }

/** What this device knows about the server. */
export interface Server {
  vault?: string
  /** Where the notes are on the server. */
  folder?: string
  /** The folder for entries. */
  logs: string
  skipped: Skipped[]
  /** Folders with nothing in them. */
  empty?: string[]
  hasFiles?: boolean
  /** Set once a whole list has been taken over. */
  etag?: string
  /** A later list has notes that are not on this device yet. Saves can still go out. */
  incomplete?: boolean
  /** Keep the turn with the list so reopening offline need not send a draft twice. */
  turn?: string
  /** A move that was asked for. It stays here until the next list, or until the server says no. */
  moving?: Move
}

/** A list as the server had it, and the name that it has there. The notes are one text. That is read at once,
 *  and most of the time nobody has to look into it. */
export interface Last { name: string; notes: string }

/** The longest a keystroke waits in memory before it is written. */
const PAUSE = 200

/** How long other windows get to hand over what they did not write yet. One can be busy. */
const HAND_OVER = 3000

/** Where a window that closes leaves what is only in memory. Each has its own place, and holds a lock with
 *  that name for as long as it is open. */
const LEFT = 'logbook.left.'
const left = () => Object.keys(localStorage).filter(key => key.startsWith(LEFT))

/** Moved stays set even if the owner types after the links change. */
interface Typed extends Edit { view?: Note; over?: Note; moved?: boolean }
/** Before is the edit that was being written at that moment. */
interface Left extends Edit { id: string; before?: Omit<Edit, 'from'>; moved?: boolean }

/** When something is typed. The rest of a millisecond is at random, so that it stands for this edit only. */
const moment = () => Date.now() + Math.random()

/** What windows tell each other: which notes changed, or something else. */
interface Heard {
  ids: string[]
  server?: boolean
  files?: string | true // the name that changed, or all of them in older windows
  /** Somebody signs out, and has to know of everything that is only in memory. */
  leave?: boolean
  /** The answer, with the name of the window. What it writes for others on the device can take a moment to be seen. */
  typed?: [window: string, typed: Left[]]
  binned?: [id: string, path: string]
}

/** A tag that no list has. This device made a change on the server that its last list does not have. If another
 *  program takes that back, the list is the old one again, and with its tag this device would never hear of it. */
export const PAST = '"past"'

const alike = (a: Note, b: Note) => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof Note>
  return [...keys].every(key => a[key] === b[key])
}

/** Keys are random UUIDs. Ask for four parts together, so the browser can paint
 *  keystrokes between answers without waiting for us to ask for the next part. */
async function readNotes(notes: IDBObjectStore): Promise<Note[]> {
  const ranges = [IDBKeyRange.upperBound('4', true), IDBKeyRange.bound('4', '8', false, true),
    IDBKeyRange.bound('8', 'c', false, true), IDBKeyRange.lowerBound('c')]
  const parts = await Promise.all(ranges.map(range => ask<Note[]>(notes.getAll(range))))
  return parts.flat()
}

export class Store {
  readonly notes = new Map<string, Note>()
  /** During a sync: the notes that did not arrive yet, by path. They have
   *  no text, so they are never kept, and nothing may be made from them. */
  readonly missing = new Map<string, Note>()
  /** Where the server has put a note in its trash, by the id that it had here. */
  readonly binned = new Map<string, string>()
  /** By name. */
  files = new Map<string, Waiting>()
  server: Server = { logs: 'Logs', skipped: [] }
  get complete() { return !!this.server.etag && !this.server.incomplete }
  /** The device did not take the last write. The text is only in memory. */
  failed = false
  onchange: (ids: string[]) => void = () => {}
  onfiles = () => {}
  /** Another window wrote words that may be waiting for this window to sync. */
  ondraft = () => {}
  /** What the owner is writing continues in another note. */
  onsplit: (from: string, to: string) => void = () => {}
  onstale = () => {}
  /** Another window signed out. */
  onerased = () => {}

  #db = new Db()
  #typed = new Map<string, Typed>()
  #timer: ReturnType<typeof setTimeout> | undefined
  /** On a clock that only goes forward. The one of the device can be set back by an hour. */
  #wrote = 0
  #writing: Promise<boolean> | null = null
  #batch?: [string, Typed][]
  #left = LEFT + crypto.randomUUID()
  #backed?: Map<string, Typed>
  /** What this window took over from others, by its place, and has not written yet. */
  #taken = new Map<string, string>()
  #heard = (_window: string, _typed: Left[]) => {}
  /** The device was signed out, so nothing of the notes may stay. */
  #erased = false
  #channel = new BroadcastChannel('logbook')
  #frozen?: { ids: Set<string>; files?: boolean; server?: boolean }

  constructor() {
    this.#db.onstale = () => this.onstale()
    this.#db.onerased = () => { this.#erased = true; this.onerased() }
    void navigator.locks.request(this.#left, () => new Promise(() => {}))
    // Chrome still delivers messages to a frozen window. A database read there cannot
    // finish until it wakes and would hold up writes in the other windows.
    document.addEventListener('freeze', () => {
      this.#frozen ??= { ids: new Set() }
      if (!this.#batch?.length) return
      // A draft may already be on disk. Other windows can read it now.
      // Check again here after the reply, as they may have written more.
      const data = { ids: this.#batch.map(([id]) => id) }
      this.#channel.postMessage(data)
      void this.#writing?.then(() => this.#receive(data))
    })
    document.addEventListener('resume', () => {
      const frozen = this.#frozen
      this.#frozen = undefined
      if (!frozen || this.#erased) return
      if (frozen.files) void this.loadFiles()
      if (frozen.server || frozen.ids.size) void this.#readChanges([...frozen.ids], frozen.server)
    })
    this.#channel.onmessage = ({ data }: MessageEvent<Heard>) => this.#receive(data)
  }

  #receive(data: Heard) {
    if (this.#erased) return
    if (data.leave) return this.#channel.postMessage({ ids: [], typed: [this.#left, this.#leaves()] } satisfies Heard)
    if (data.typed) return this.#heard(...data.typed)
    if (data.binned) return void this.binned.set(...data.binned)
    const frozen = this.#frozen
    if (frozen) {
      for (const id of data.ids) frozen.ids.add(id)
      frozen.server ||= data.server
      frozen.files ||= !!data.files
      return
    }
    if (data.files === true) return void this.loadFiles()
    if (data.files) return void this.#readFile(data.files)
    void this.#readChanges(data.ids, data.server)
  }

  async #readChanges(ids: string[], server?: boolean) {
    const found = await this.#db.run('readonly', async (notes, device) => {
      if (server && !this.#know(await ask(device.get('server')) ?? this.server) && !ids.length) return
      return Promise.all(ids.map(id => ask<Note | undefined>(notes.get(id))))
    })
    if (!found) return
    ids.forEach((id, i) => found[i] ? this.#have(found[i]) : this.notes.delete(id))
    this.onchange(ids)
    if (found.some(note => note && isDue(note, Date.now()))) this.ondraft()
  }

  /** Reads what is known about the server and the note to show first, so that it can be
   *  shown before all the others are here. That is the one that was open last, if nobody asks for another. */
  async start(asked?: string | null): Promise<Note | undefined> {
    // One that cannot be read stays there, but Logbook has to start.
    for (const key of left()) await this.#takeOver(key).catch(error => console.error('Logbook could not read what a window left', error))
    const { server, note, writers } = await this.#db.run('readonly', async (notes, device) => {
      const [server, writers] = await Promise.all([
        ask<Server | undefined>(device.get('server')),
        ask(device.getAllKeys(IDBKeyRange.bound(LEFT, LEFT + '\uffff'))),
      ])
      const id = asked ?? await ask<string | undefined>(device.get('open')) // where earlier versions kept it
      return { server, note: id ? await ask<Note | undefined>(notes.get(id)) : undefined, writers: writers as string[] }
    })
    if (writers.length) void this.#forgetWriters(writers).catch(() => {})
    if (server) this.server = server
    if (note) this.notes.set(note.id, note)
    return note
  }

  /** Each writing window keeps one receipt. Retire it only after both window and backup are gone. */
  async #forgetWriters(writers: string[]) {
    const { held } = await navigator.locks.query()
    if (!held) return
    const gone = writers.filter(key => !held.some(lock => lock.name === key) && localStorage.getItem(key) === null)
    if (gone.length) await this.#db.run('readwrite', async (_, device) => { for (const key of gone) device.delete(key) })
  }

  #have(note: Note) {
    this.notes.set(note.id, note)
    // A local draft with the same name still needs a place of its own.
    if (note.base !== null || note.sent) this.missing.delete(note.path)
  }

  /** A new tag or time alone changes nothing on the screen. A move or a partial list may still need work. */
  #know(server: Server): boolean {
    const before = this.server
    this.server = server
    if (this.complete) this.missing.clear()
    const shown = ({ vault, folder, logs, skipped, empty, hasFiles }: Server) => JSON.stringify([vault, folder, logs, skipped, empty, hasFiles])
    return !before.etag || !server.etag || before.incomplete !== server.incomplete || !!before.moving || !!server.moving || shown(before) !== shown(server)
  }

  /** Reads everything that is on this device, and tells what is new in this window. */
  async reload(stop?: AbortSignal): Promise<string[]> {
    const { server, all } = await this.#db.run('readonly', async (notes, device) =>
      ({ server: await ask<Server | undefined>(device.get('server')), all: await readNotes(notes) }), stop)
    if (server) this.#know(server)
    const had = new Map(this.notes), added: string[] = []
    this.notes.clear()
    for (const one of all) {
      const here = had.get(one.id)
      const same = here && alike(here, one)
      this.#have(same ? here : one) // titles and links are remembered by the note
      if (same) had.delete(one.id)
      else if (!here) added.push(one.id)
    }
    return [...had.keys()].concat(added) // also those that are gone
  }

  /** Another window may have taken over a list, and this one did not hear of it yet. */
  async catchUp(stop?: AbortSignal): Promise<void> {
    const server = await this.#db.run('readonly', async (_, device) => ask<Server | undefined>(device.get('server')), stop)
    if (server?.etag && server.etag !== PAST && server.etag === this.server.etag && !server.moving && !this.server.moving) {
      this.server.turn = server.turn
      return
    }
    this.onchange(await this.reload(stop))
  }

  async load(): Promise<void> {
    await this.reload()
    await this.loadFiles()
    // The app was closed on a page with nothing on it.
    const empty = [...this.notes.values()].filter(isEmpty).map(note => note.id)
    if (empty.length) await this.change(empty, notes => notes.map(note => note && isEmpty(note) ? null : undefined))
  }

  /** The note with whatever is still being typed in it. */
  note(id: string): Note | undefined {
    const note = this.notes.get(id)
    const typed = this.#typed.get(id)
    if (!typed) return note
    const over = note ?? typed.from
    if (!typed.view || typed.over !== over) {
      typed.over = over
      typed.view = { ...over, draft: typed.text, ...editTime(over, typed) }
    }
    return typed.view
  }

  /** Every note, also the ones that are only in memory so far. */
  all(): Note[] {
    // Usually only the open note has a draft still in memory.
    if (this.#typed.size < 2) {
      const all = [...this.notes.values()]
      for (const id of this.#typed.keys()) {
        const saved = this.notes.get(id)
        all[saved ? all.indexOf(saved) : all.length] = this.note(id)!
      }
      return all
    }
    const out: Note[] = []
    for (const note of this.notes.values()) out.push(this.#typed.has(note.id) ? this.note(note.id)! : note)
    for (const id of this.#typed.keys()) if (!this.notes.has(id)) out.push(this.note(id)!)
    return out
  }

  /** The notes with words that the server does not have, also those in the trash here. */
  unsent = (notes = this.all()) => notes.filter(note => note.draft !== null && !isBlank(note.draft))

  isTyped = (id: string) => this.#typed.has(id)

  /** Paths that a new note cannot have. */
  paths(notes = this.all()): string[] {
    const paths = notes.map(note => note.path)
    for (const path of this.missing.keys()) paths.push(path)
    for (const one of this.server.skipped) paths.push(one.path)
    return paths
  }

  /** Shown: the note as it was on the screen, which can be older than the one here. */
  edit(id: string, text: string, shown?: Note) { this.editAll([[id, text, shown]]) }

  /** Changes many notes, and shows it once. If that updates the links after a move, nothing is left
   *  to do for it as soon as this is written. Doing it again could lead them to another note. */
  editAll(texts: [id: string, text: string, shown?: Note][], moved = false) {
    const ids: string[] = []
    for (const [id, text, shown] of texts) {
      const typed = this.#typed.get(id)
      const from = typed?.from ?? shown ?? this.notes.get(id)
      if (!from || (!typed && textOf(from) === text)) continue
      this.#typed.set(id, { text, from, at: moment(), links: moved ? !typed || typed.links : undefined, moved: moved || typed?.moved })
      ids.push(id)
    }
    if (!ids.length) return
    this.#schedule()
    this.onchange(ids)
  }

  create(path: string, text: string, source?: string): string {
    const id = crypto.randomUUID()
    const at = moment()
    this.#typed.set(id, { text, at, from: { ...newNote(id, path, text, at), source } })
    this.#schedule()
    this.onchange([id])
    return id
  }

  #schedule() {
    // A photo can arrive after the phone hides the app. The page can close
    // before the next timer runs.
    if (document.visibilityState === 'hidden') {
      this.backup()
      void this.#write()
      return
    }
    this.#timer ??= setTimeout(() => void this.#write(), Math.max(0, this.#wrote + PAUSE - performance.now()))
  }

  /** Writes everything that is only in memory. False: the device refused. */
  async flush(): Promise<boolean> {
    while (this.#typed.size) if (!await this.#write()) return false
    return true
  }

  /** The window may be gone in a moment. A write reads the note first, and that takes too
   *  long then, but this is done at once. */
  backup(): boolean {
    if (this.#erased || !this.#typed.size) return true
    try {
      const leaves = this.#leaves()
      if (!leaves.length) return true
      localStorage.setItem(this.#left, JSON.stringify(leaves))
      this.#backed = new Map(this.#typed)
      this.#written()
      return true
    } catch { return false }
  }

  async leave(): Promise<void> {
    if (this.#erased || !this.#typed.size) return
    this.backup()
    await this.flush()
  }

  #leaves(): Left[] {
    this.#handedOver()
    const batch = new Map(this.#batch)
    return [...this.#typed].map(([id, { text, at, from, moved, links }]) => {
      const before = batch.get(id)
      return { id, text, at, from, moved, links, before: before && { text: before.text, at: before.at } }
    })
  }

  // While we wait for a write, another window can take over our backup,
  // remove it (see #written) and go on editing. Only later typing is still ours.
  #handedOver() {
    if (!this.#backed || localStorage.getItem(this.#left) !== null) return
    for (const [id, edit] of this.#backed) {
      const latest = this.#typed.get(id)
      if (latest === edit) this.#typed.delete(id)
      else if (latest?.from === edit.from) latest.from = { ...edit.from, draft: edit.text }
    }
    this.#receive({ ids: [...this.#backed.keys()] })
    this.#backed = undefined
  }

  /** What was taken over is in the notes now, or among what this window leaves itself. A window
   *  that is still open may have left more there since, and that stays. */
  #written() {
    for (const [key, text] of this.#taken) if (localStorage.getItem(key) === text) localStorage.removeItem(key)
    this.#taken.clear()
  }

  async #takeOver(key: string): Promise<void> {
    const left = localStorage.getItem(key)
    if (left === null) return
    const typed: Left[] = JSON.parse(left)
    if (!typed.every(one => one.from.path)) throw new Error('An older Logbook left this')
    // A hidden window can add another shared photo while we wait for the note.
    if (!await this.#adopt(key, typed, () => localStorage.getItem(key) === left)) return this.#takeOver(key)
    this.#taken.set(key, left)
    if (await this.flush()) this.#written()
  }

  async #adopt(key: string, typed: Left[], current = () => true) {
    const [stored, written] = await this.#db.run('readonly', async (notes, device) => Promise.all([
      (await ask<Server | undefined>(device.get('server')))?.vault && Promise.all(typed.map(({ id }) => ask<Note | undefined>(notes.get(id)))),
      ask<Map<string, number> | undefined>(device.get(key)),
    ]))
    if (!current()) return false
    if (!stored) return true // signed out
    // Not before this. The owner may have typed something while the notes were read.
    if (typed.some(({ id, text }) => (this.#typed.get(id)?.text ?? text) !== text)) throw new Error('This window has other words in that note, and cannot write them')
    typed.forEach(({ id, moved, before, ...edit }, i) => {
      const left = unwritten(stored[i], edit, before, written?.get(id))
      if (left) this.#typed.set(id, { ...left, moved })
    })
    return true
  }

  async #otherWindows() {
    const open = (await navigator.locks.query()).held?.map(lock => lock.name!) ?? []
    const others = open.filter(name => name.startsWith(LEFT) && name !== this.#left)
    const answers = new Map<string, Left[]>()
    if (others.length) await new Promise<void>(resolve => {
      this.#heard = (window, typed) => {
        answers.set(window, typed)
        if (others.every(one => answers.has(one))) resolve()
      }
      this.#channel.postMessage({ ids: [], leave: true } satisfies Heard)
      setTimeout(resolve, HAND_OVER)
    })
    this.#heard = () => {}
    return { answers, all: others.every(one => answers.has(one)) }
  }

  /** A new draft need not change the server tag. Check the other windows
   *  before removing a file, and wait if one still has words only in memory. */
  async draftsReady() {
    const { answers, all } = await this.#otherWindows()
    if (!all || [...answers.values()].some(typed => typed.length)) return false
    // A closed window can leave a draft outside the database until the next start.
    if (left().some(key => key !== this.#left && !answers.has(key))) return false
    // Even the last other window may have saved a draft and closed before we heard about it.
    this.onchange(await this.reload())
    return true
  }

  /** Brings here what other windows have only in memory, and what one that closed could not write.
   *  False: a window or this device does not give everything, so there may be more. */
  async gather(): Promise<boolean> {
    let { answers, all } = await this.#otherWindows()
    const no = (error: unknown) => { console.error('Logbook could not read everything on this device', error); all = false }
    await this.flush()
    for (const [key, typed] of answers) await this.#adopt(key, typed).catch(no)
    for (const key of left()) if (key !== this.#left && !answers.has(key)) await this.#takeOver(key).catch(no)
    await this.flush()
    await this.load().catch(no)
    return all
  }

  #write(): Promise<boolean> {
    // A flush can beat the timer, especially when Quick Log closes.
    clearTimeout(this.#timer)
    this.#timer = undefined
    this.#writing ??= this.#writeNow().finally(() => {
      this.#writing = null
      this.#batch = undefined
      this.#wrote = performance.now()
      if (!this.#typed.size) { // or it would come back over what is newer
        if (this.#backed) {
          localStorage.removeItem(this.#left)
          this.#backed = undefined
        }
        this.#written()
      }
      if (this.#typed.size && !this.failed) this.#schedule()
    })
    return this.#writing
  }

  async #writeNow(): Promise<boolean> {
    this.#handedOver()
    const batch = this.#batch = [...this.#typed]
    if (!batch.length) return true
    let written: { id: string; typed: Typed; next: Note[] }[]
    try {
      written = await this.#db.run('readwrite', async (notes, device) => {
        const out = []
        for (const [id, typed] of batch) {
          const stored = await ask<Note | undefined>(notes.get(id))
          const next = edited(stored, typed, () => crypto.randomUUID(), () => this.paths())
          for (const note of next) if (note !== stored) notes.put(note)
          out.push({ id, typed, next })
        }
        // A frozen writer can leave this batch in its backup after it reached disk.
        // A later edit in another window replaces the note's own edit time.
        device.put(new Map(batch.map(([id, edit]) => [id, edit.at])), this.#left)
        if (batch.some(([, { moved }]) => moved)) device.delete('moving')
        return out
      })
    } catch (error) {
      console.error('Logbook could not write to this device', error)
      this.failed = true
      clearTimeout(this.#timer)
      this.#timer = setTimeout(() => void this.#write(), 5000)
      this.onchange(batch.map(([id]) => id))
      return false
    }
    this.failed = false
    this.#handedOver()
    const ids: string[] = []
    for (const { id, typed, next } of written) {
      const latest = this.#typed.get(id)
      for (const note of next) {
        if (latest || note.id !== id) this.#have(note)
        ids.push(note.id)
      }
      const now = next[next.length - 1]
      this.#typed.delete(id)
      if (latest && latest !== typed) {
        // After a handover the next words already start from a later edit.
        if (latest.from === typed.from) latest.from = after(now, typed)
        this.#typed.set(now.id, latest)
      }
      if (now.id !== id) this.onsplit(id, now.id)
    }
    this.#tell(ids)
    return true
  }

  #tell(ids: string[], server?: Server) {
    this.#channel.postMessage({ ids, server: !!server })
    if (!server || this.#know(server)) this.onchange(ids)
  }

  /** What is on disk, including a change this window may not have heard of yet. */
  stored(id: string, stop?: AbortSignal): Promise<Note | undefined> {
    return this.#db.run('readonly', notes => ask<Note | undefined>(notes.get(id)), stop)
  }

  /** Changes notes in one transaction. work gets the notes as they are stored,
   *  and gives back what they should be: null removes one, and a note that is
   *  not in the list is added. Only a sync that can start again from disk
   *  may pass stop. The change may already have reached the device.
   *  A batch of new notes can skip reading each ID. add never overwrites a
   *  note. If one got here first, redo the transaction with the stored notes. */
  async change(
    ids: string[],
    work: (stored: (Note | undefined)[]) => (Note | null | undefined)[],
    stop?: AbortSignal,
    fresh = false,
  ): Promise<(Note | null | undefined)[]> {
    const commit = (adding: boolean) => this.#db.run('readwrite', async notes => {
      const stored = adding ? Array<undefined>(ids.length).fill(undefined)
        : await Promise.all(ids.map(id => ask<Note | undefined>(notes.get(id))))
      const next = work(stored)
      const changed = new Map<string, { note: Note | null; before?: Note }>()
      next.forEach((note, i) => {
        if (note === undefined) return
        if (adding) {
          if (!note) return
          notes.add(note)
        } else if (!note) notes.delete(ids[i])
        else if (note !== stored[i]) notes.put(note)
        else if (!fresh) return // On retry, even an unchanged draft may be new to this window.
        const id = note?.id ?? ids[i]
        changed.set(id, { note, before: this.notes.get(id) })
      })
      return { next, changed }
    }, stop)
    const { next, changed } = await commit(fresh).catch(error => {
      if (fresh && error?.name === 'ConstraintError') return commit(false)
      throw error
    }).catch(error => this.#interrupted(error, stop, { ids }))
    // A reply can arrive after we have already heard of another write to this note.
    // Keep what is on screen until the device tells us which one came last.
    const again: string[] = []
    for (const [id, { note, before }] of changed) {
      if (before !== this.notes.get(id)) again.push(id)
      else if (note) this.#have(note)
      else this.notes.delete(id) // but not what is being typed in it
    }
    if (again.length) this.#receive({ ids: again })
    if (changed.size) this.#tell([...changed.keys()])
    return next
  }

  // Chrome may freeze after committing the change and before telling this
  // window. Let every window check what made it to disk.
  #interrupted(error: unknown, stop: AbortSignal | undefined, data: Heard): never {
    if (stop?.aborted) {
      this.#channel.postMessage(data)
      this.#receive(data)
    }
    throw error
  }

  /** A link change made on the stored note, inside the move transaction. */
  relinked(from: Note, text: string): Note {
    if (text === textOf(from)) return from
    return edited(from, { from, text, at: moment(), links: true }, () => crypto.randomUUID(), () => this.paths())[0]
  }

  /** A draft begun while a folder move waited for its answer has no file to
   *  follow. Move it only with the complete list. Until then another device
   *  can still move the folder back, even while we are closed. */
  async takeList(server: Server, move: Move, files: Asset[], stop?: AbortSignal): Promise<void> {
    const ids: string[] = []
    await this.#db.run('readwrite', async (notes, device) => {
      const all = await readNotes(notes)
      const drafts = carry(all, move, server, files)
      device.put(server, 'server')
      if (!drafts.length) return
      const next = new Map(all.map(note => [note.id, note]))
      for (const note of drafts) next.set(note.id, { ...note, path: moved(note.path, move.from, move.to) })

      // Quick Log can send these before any full window opens. Update the
      // links at the same time, also in a new log or a first pin list.
      const kept = await ask<Moving | undefined>(device.get('moving'))
      if (kept?.links && kept.from === move.from && kept.to === move.to) {
        const local = new Map(all.filter(note => note.base === null && !note.sent).map(note => [note.id, note.path]))
        // Another device can still take a draft's name. Remember which
        // links should follow it if the first save needs a different name.
        const sources = new Map<string, References>(drafts.map(note => [note.path, {}]))
        kept.changed = linkChanges({ ...kept, old: true }, [...next.values()], local, sources)
        for (const { id, after } of kept.changed) next.set(id, this.relinked(next.get(id)!, after))
        for (const note of drafts) {
          const refs = sources.get(note.path)!
          if (!Object.keys(refs).length) continue
          for (const [id, ref] of Object.entries(refs)) ref.rev = next.get(id)!.rev
          next.get(note.id)!.refs = refs
        }
        device.put({ ...kept, was: undefined, files: [], done: true }, 'moving')
      }
      for (const note of all) {
        const now = next.get(note.id)!
        if (now === note) continue
        notes.put(now)
        ids.push(note.id)
      }
    }, stop).catch(error => this.#interrupted(error, stop, { ids, server: true }))
    this.#channel.postMessage({ ids, server: true })
    await this.#readChanges(ids, true)
  }

  async setServer(server: Server, stop?: AbortSignal): Promise<void> {
    await this.#db.run('readwrite', async (_, device) => { device.put(server, 'server') }, stop)
      .catch(error => this.#interrupted(error, stop, { ids: [], server: true }))
    this.#tell([], server)
  }

  /** A list that the server sent, so that the next one can build on it. It is not always the latest. If the device
   *  cannot read or write it, the server sends everything. */
  last = (stop?: AbortSignal): Promise<Last | undefined> =>
    this.#db.run('readonly', async (_, device) => ask<Last | undefined>(device.get('list')), stop).catch(() => { stop?.throwIfAborted(); return undefined })
  async setLast(name: string, notes: Listed[], stop?: AbortSignal): Promise<void> {
    const last: Last = { name, notes: JSON.stringify(notes) }
    await this.#db.run('readwrite', async (_, device) => { device.put(last, 'list') }, stop).catch(() => stop?.throwIfAborted())
  }

  /** The files on the server, as this device last heard of them. */
  assets = (): Promise<Asset[] | undefined> => this.#db.run('readonly', async (_, device) => ask<Asset[] | undefined>(device.get('assets')))
  async setAssets(all: Asset[]): Promise<void> {
    await this.#db.run('readwrite', async (_, device) => { device.put(all, 'assets') })
  }

  /** A move whose links are still to be updated. The app can be closed before that is done. */
  async setMoving(moving: Moving | null, remember = false): Promise<void> {
    if (moving && remember) {
      // A link can begin to work while the phone is offline, when
      // somebody makes the note it named. Keep those lines too.
      moving.was = Object.fromEntries(this.all().map(note => {
        const { id, path, base, rev } = note
        return [id, { path, base, rev, text: linkLines(textOf(note)) }]
      }))
    }
    await this.#db.run('readwrite', async (_, device) => { moving ? device.put({ ...moving, undone: undefined }, 'moving') : device.delete('moving') })
  }
  moving = (): Promise<Moving | undefined> => this.#db.run('readonly', async (_, device) => ask<Moving | undefined>(device.get('moving')))

  /** The server has put a note in its trash. Undo may be asked for in another window. */
  bin(id: string, path: string) {
    this.binned.set(id, path)
    this.#channel.postMessage({ ids: [], binned: [id, path] } satisfies Heard)
  }

  /** Puts a note in the trash, if may says yes to it as it is stored now. A note that
   *  never had anything in it is only forgotten, and then this is false. */
  async trash(id: string, may = (_: Note) => true): Promise<boolean> {
    if (!await this.flush()) throw new Error('The device is full')
    const [kept] = await this.change([id], ([note]) => [note && may(note) ? discarded(note, Date.now()) : undefined])
    return Boolean(kept)
  }

  async untrash(id: string): Promise<boolean> {
    const [note] = await this.change([id], ([note]) => [note && untrashed(note, Date.now())])
    return Boolean(note)
  }

  /** Gives a note another path if the server never heard of it and it is still where the owner saw it. */
  async rename(id: string, from: string, path: string): Promise<'local' | 'server' | 'gone'> {
    if (!await this.flush()) throw new Error('The device is full')
    const [note] = await this.change([id], ([note]) => {
      if (!note || !isLocal(note)) return [note]
      if (note.path !== from || note.trashed !== undefined) return [undefined]
      return [{ ...note, path, refused: undefined }]
    })
    return !note ? 'gone' : isLocal(note) ? 'local' : 'server'
  }

  /** Reads the waiting files again. Another window may have added one. */
  async loadFiles(stop?: AbortSignal): Promise<Waiting[]> {
    const all = await this.#db.files('readonly', files => ask<Waiting[]>(files.getAll()), stop)
    this.files = new Map(all.map(file => [file.name, file]))
    this.onfiles()
    return all
  }

  /** Keeps a file here until the server has it. Fails if there is no room, or
   *  if a file with this name waits already. */
  async addFile(name: string, data: Blob): Promise<void> {
    const file = { name, data }
    await this.#changeFiles(file, files => files.add(file))
  }

  /** The server has it. */
  async forgetFile(name: string, stop: AbortSignal): Promise<void> {
    await this.#changeFiles(name, files => files.delete(name), stop)
  }

  /** The server will not take it as it is. Without a reason, it is sent again. */
  async refuseFile({ name, data }: Waiting, refused?: string, stop?: AbortSignal): Promise<void> {
    const file = { name, data, refused }
    await this.#changeFiles(file, files => files.put(file), stop)
  }

  async #readFile(name: string) {
    const file = await this.#db.files('readonly', files => ask<Waiting | undefined>(files.get(name)))
    this.#file(file ?? name)
  }

  /** Just the name if it is gone. */
  #file(change: Waiting | string) {
    if (typeof change === 'string') this.files.delete(change)
    else this.files.set(change.name, change)
    this.onfiles()
  }

  async #changeFiles(change: Waiting | string, work: (files: IDBObjectStore) => IDBRequest, stop?: AbortSignal): Promise<void> {
    const data: Heard = { ids: [], files: typeof change === 'string' ? change : change.name }
    await this.#db.files('readwrite', files => ask(work(files)), stop)
      .catch(error => this.#interrupted(error, stop, data))
    this.#file(change)
    this.#channel.postMessage(data)
  }

  /** What to send now, oldest first, so that the files keep that order too. Words that were taken out of a note go before it. */
  due(now: number): Note[] {
    const due: Note[] = []
    for (const note of this.notes.values()) if (isDue(note, now)) due.push(note)
    return due.sort((a, b) => Number(!a.source && !a.refs) - Number(!b.source && !b.refs) || a.modified - b.modified)
  }

  async erase(): Promise<void> {
    clearTimeout(this.#timer)
    this.#erased = true
    this.#typed.clear()
    const forget = () => left().forEach(key => localStorage.removeItem(key))
    forget()
    await this.#db.erase()
    forget() // another window may have closed meanwhile
  }
}
