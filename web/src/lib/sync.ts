// Keeps this device and the server the same. Every save names the version it
// was made from, so the server refuses one that would undo somebody else's
// work. Only one window at a time does this. Pictures and other files go by
// themselves, after the notes, so that a large one holds nothing up.
import { changed, fileAddress, files, finishImport, inventory, knock, leaving, list, makeFolder, move, nextSave, read, Refused, removeFolder, restore, restoreFolder, save, sendFile, signOut, stepped, trash, trashed, trashFolder, Unreachable, version, versions, type Asset, type ImportPreview, type List, type Past, type Trash, type TrashedFolder } from './api.ts'
import { accepted, asNew, bytesOf, compare, doubles, followed, freeName, isDue, isEmptied, isEmpty, isWaiting, received, refuse, removed, sending, settled, textOf, TRASH_DELAY, whole, type Listed, type Move, type Note, type Version } from './model.ts'
import { folders, keepLinks, moved, relinker, spelled } from './rename.ts'
import { PAST, type Moving, type Server, type Store } from './store.ts'
import { folder, freePath, isBlank, isNote, PDF, PICTURE, same, within } from './text.ts'

/** A stale turn. Only a receipt can identify the earlier save as ours. */
interface Retry { note: Note; saved?: string }

export type State =
  | 'idle' | 'busy'
  | 'offline' // no answer
  | 'trouble' // the server has a problem, such as a full disk
  | 'signed-out'
  | 'other-vault' // this address has other notes now

const AFTER_TYPING = 1000
const WHILE_TYPING = 5000
const POLL = 20_000
const WAITS = [1000, 3000, 8000, 15_000]
/** So that an agent that changes many notes does not keep this device busy. */
const REST = 500
const BATCH = 500
/** The newest notes come before the others, so that the list has something to show. */
const NEWEST = 50
/** After how many changes the list is written to the device again. That is much for one changed word, and an older one does too. */
const BEHIND = 100
/** What did not get through costs data every time, so the waits grow to ten minutes. */
const longWait = (failures: number, first = 5000) => Math.min(first * 2 ** failures, 600_000)
/** The clock for waits. The one of the device can be set back by an hour. */
const clock = () => performance.now()

// Chrome can pause a reply while this window has the turn to sync. Stop
// waiting, but let the store finish writing and account for every edit.
function whileAwake<T>(start: () => Promise<T>, stop?: AbortSignal): Promise<T> {
  stop?.throwIfAborted()
  const result = start()
  if (!stop) return result
  return new Promise<T>((resolve, reject) => {
    const cancel = () => reject(stop.reason)
    stop.addEventListener('abort', cancel)
    result.then(resolve, reject).finally(() => stop.removeEventListener('abort', cancel))
  })
}

async function hashOf(text: string, stop?: AbortSignal): Promise<string> {
  const sum = await whileAwake(() => crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)), stop)
  return Array.from(new Uint8Array(sum), byte => byte.toString(16).padStart(2, '0')).join('')
}

export class Sync {
  state: State = 'idle'
  /** The first sync: how many notes are here, of how many. */
  progress: { done: number; all: number } | null = null
  onchange = () => {}
  /** A new list is only taken over in part. The texts of some notes may be from before it. */
  partly = false
  /** The path of the note that the owner waits for. It comes before all others. */
  wanted: () => string | undefined = () => undefined

  #store: Store
  #timer: ReturnType<typeof setTimeout> | undefined
  #at = Infinity
  #running = false
  #awake = new AbortController()
  #pull = false
  #failures = 0
  #typing = 0
  #sending = false
  #filesAt = 0
  #fileFailures = 0
  /** How often in a row a text was not what the list says. */
  #odd = 0
  /** Notes that the server did not take, for a reason that Logbook does not know: one file has another
   *  owner there, or a proxy does not like the text. The others go on. Rev is what was sent, and at is when to try again. */
  #stuck = new Map<string, { error: Refused; rev: number; tries: number; at: number }>()
  /** While this window waits for the server to say that something changed. */
  #waiting: AbortController | undefined
  #waitFailures = 0
  /** The tag of a list that the server called old twice, and the last one that it called old. */
  #old = ''
  #told = ''
  /** The server's last list, and how many changes the one on the device is behind it. */
  #last?: { name: string; notes: Listed[] | string }
  #behind = 0

  /** All notes on this device were read. Before that, nothing is synced. */
  #started = false
  #abandonedPreview: string | null = null

  constructor(store: Store) {
    this.#store = store
    store.ondraft = () => { if (this.#running && this.partly) this.typed() }
    // From the beginning, as the note that was open last can be written in before the others are read.
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void this.leave() })
    addEventListener('pagehide', () => void this.leave())
    // A frozen window cannot read the answer. Let another one take over.
    document.addEventListener('freeze', () => this.#awake.abort())
    document.addEventListener('resume', () => {
      this.#awake = new AbortController()
      // Even while hidden, look for drafts another window left while this one slept.
      this.soon(0, this.state !== 'idle' || !this.#canWaitForNews())
    })
  }

  start() {
    this.#started = true
    try { this.#abandonedPreview = sessionStorage.getItem('logbook.discard') } catch { /* storage is unavailable */ }
    const now = () => {
      if (document.visibilityState !== 'visible') return
      this.#old = this.#told = ''
      this.soon(0, true)
    }
    addEventListener('online', () => { this.#filesAt = 0; now() })
    addEventListener('focus', now)
    document.addEventListener('visibilitychange', now)
    setInterval(now, POLL)
    if (document.visibilityState === 'visible') now()
    else void this.leave() // what was typed is sent, also if the owner has gone on already
  }

  /** Cancel the long poll and any retry until the next sync. */
  stopWaiting() {
    this.#waiting?.abort()
    this.#waiting = undefined
  }

  /** The window may be closed at any moment now. */
  async leave() {
    this.stopWaiting()
    await this.#store.leave()
    if (this.hasDue()) this.soon(0)
  }

  /** Checking whether a save is due need not sort every draft in the notebook. */
  hasDue() {
    const now = Date.now()
    for (const note of this.#store.notes.values()) if (isDue(note, now) && !this.#waits(note)) return true
    return false
  }

  #waits({ id, rev }: Note): boolean {
    const stuck = this.#stuck.get(id)
    return stuck !== undefined && stuck.rev === rev && clock() < stuck.at
  }

  /** The notes that the server did not take. */
  stuck(): Note[] { return this.#stuck.size ? this.#store.due(Date.now()).filter(note => this.#stuck.has(note.id)) : [] }

  /** Something was typed. */
  typed() {
    const now = clock()
    if (this.#running && this.#at <= now) return // a save that is due stays due as typing continues
    this.#typing ||= now
    this.#plan(Math.min(now + AFTER_TYPING, this.#typing + WHILE_TYPING), true)
  }

  soon(delay = 0, pull = false) {
    this.#pull ||= pull
    if (pull || delay === 0) this.#failures = Math.min(this.#failures, 1)
    this.#plan(clock() + delay)
  }

  /** Tries everything again at once. */
  retry() {
    this.#filesAt = 0
    for (const one of this.#stuck.values()) one.at = 0
    this.soon(0, true)
  }

  #plan(at: number, later = false) {
    if (!this.#started || !later && this.#at <= at) return
    clearTimeout(this.#timer)
    this.#at = at
    this.#timer = setTimeout(() => void this.#run(), Math.max(0, at - clock()))
  }

  #set(state: State) {
    if (state === this.state) return
    if (this.state === 'offline' || this.state === 'signed-out') this.#filesAt = 0
    this.state = state
    this.onchange()
  }

  #canWaitForNews() {
    const { server, files } = this.#store
    return document.visibilityState === 'hidden' && server.etag && server.etag !== PAST &&
      !server.moving && !leaving() && !files.size && !this.#store.all().some(isWaiting)
  }

  async #run() {
    this.#at = Infinity
    const { signal } = this.#awake
    if (signal.aborted) return
    if (this.#running) { this.#at = 0; return } // due again when this run finishes, or between two batches
    // A retry may have been set before the window was hidden. If all it needs
    // is news, it asks for that as soon as it is visible again.
    if (this.state === 'offline' && this.#canWaitForNews()) return
    this.#running = true
    this.#typing = 0
    try {
      await navigator.locks.request('logbook.sync', { signal }, async () => {
        if (this.state !== 'offline' && this.state !== 'signed-out') this.#set('busy')
        if (leaving()) await signOut()
        await whileAwake(() => this.#store.flush(), signal)
        // A new note that is sent into nowhere cannot get another path here, as the server may know it.
        if (this.state === 'offline' || !navigator.onLine) await knock(signal)
        await this.#store.catchUp(signal)
        // The first list says which vault this is, and nothing is sent before that. After a move
        // without an answer, it says where the notes are, and which of them somebody else has changed.
        const first = !this.#store.server.etag || Boolean(this.#store.server.moving)
        if (first) await this.#take(false, signal, NEWEST)
        let full = await this.#send(signal)
        if (this.#pull && !first) {
          await this.#take(false, signal, full ? undefined : NEWEST)
          full = await this.#send(signal)
        }
        this.#pull = false
        if (full) throw full
      })
      this.#failures = 0
      this.#set('idle')
      // A phone can reload offline. Wait for the first successful sync to release its ZIP preview.
      if (this.#abandonedPreview) {
        void finishImport(this.#store.server.vault!, this.#abandonedPreview, 'discard').catch(() => {})
        this.#abandonedPreview = null
        try { sessionStorage.removeItem('logbook.discard') } catch { /* a repeat is harmless */ }
      }
      void this.#sendFiles()
      void this.#listen()
    } catch (error) {
      if (!signal.aborted) this.#fail(error)
    } finally {
      this.#running = false
      if (this.#at === 0) this.#plan(clock(), true)
      const wait = this.#wait()
      if (wait !== null) this.#plan(clock() + wait)
    }
  }

  /** Waits until the server has something new, and then syncs. This holds
   *  nothing up, and one visible window does it for the whole device. When it
   *  does not work, the look every 20 seconds is still there. */
  async #listen() {
    const store = this.#store
    // A proxy may change tags, and then asking again would never end. The first time, a change may have been undone.
    if (store.server.etag !== this.#told) this.#old = this.#told = '' // there was something new
    if (this.#waiting || this.state !== 'idle' || document.visibilityState !== 'visible' || !store.server.etag || store.server.etag === this.#old) return
    const { signal } = this.#waiting = new AbortController()
    let rest = REST
    try {
      await navigator.locks.request('logbook.wait', { signal }, async () => {
        const asked = store.server.etag
        if (!asked) return
        // A long wait already spaced these requests apart. After a quiet
        // spell, a second edit can follow the first without another pause.
        const start = clock()
        const tag = await changed(asked, signal)
        rest -= clock() - start
        if (tag !== asked) {
          if (this.#told === asked) this.#old = asked
          this.#told = asked
        }
        // After a save of this device that is under way, it may be no news at all.
        if (tag !== asked && await navigator.locks.request('logbook.sync', { signal }, () => tag !== store.server.etag)) this.soon(0, true)
      })
      this.#waitFailures = 0
    } catch {
      if (!signal.aborted) {
        rest = WAITS[Math.min(this.#waitFailures++, WAITS.length - 1)]
        this.soon(0, true) // finds out what is wrong
      }
    }
    if (rest > 0) await new Promise(resolve => setTimeout(resolve, rest))
    if (signal.aborted) return // a later sync can already have its own listener
    this.#waiting = undefined
    if (!this.#pull) void this.#listen() // a pending sync will listen with the new tag
  }

  #fail(error: unknown) {
    if (error instanceof Refused && error.status === 401) return this.#set('signed-out')
    if (error instanceof Refused && error.reason === 'vault') return this.#set('other-vault')
    this.#failures++
    if (error instanceof Unreachable) return this.#set('offline')
    if (!(error instanceof Refused)) console.error('Logbook could not sync', error)
    this.#set('trouble')
  }

  /** How long until there is something to do. Null: until something happens. */
  #wait(): number | null {
    if (this.state === 'signed-out' || this.state === 'other-vault') return null
    if (this.state === 'offline' || this.state === 'trouble') return WAITS[Math.min(this.#failures, WAITS.length) - 1] ?? WAITS[0]
    if (this.hasDue()) return AFTER_TYPING
    let next = this.#filesDue() ? this.#filesAt - clock() : Infinity
    for (const { id } of this.stuck()) next = Math.min(next, this.#stuck.get(id)!.at - clock())
    for (const note of this.#store.notes.values()) {
      if (note.trashed !== undefined && !note.conflict && !note.refused && !this.#stuck.has(note.id)) next = Math.min(next, note.trashed + TRASH_DELAY - Date.now())
    }
    return next === Infinity ? null : Math.max(100, next)
  }

  /** Does one thing the owner waits for, while nothing else is synced. */
  #alone<T>(work: (vault: string) => Promise<T>, signal?: AbortSignal): Promise<T> {
    return navigator.locks.request('logbook.sync', { signal }, async () => {
      if (!await whileAwake(() => this.#store.flush(), signal)) throw new Error('The device is full')
      await this.#store.catchUp(signal)
      const vault = this.#store.server.vault!
      // When an answer gets lost, the browser can ask again by itself, and hears that nothing is there any more.
      // The second time, a move finds in the list that it has worked.
      return work(vault).catch(error => { if (error.reason !== 'conflict') throw error; return work(vault) })
    }).finally(() => this.soon(0, true))
  }

  /** For work that can safely start again after a freeze, such as a list or a ZIP with a receipt. */
  async #prepare<T>(work: (vault: string, stop: AbortSignal) => Promise<T>): Promise<T> {
    for (;;) {
      const { signal } = this.#awake
      try { return await this.#alone(vault => work(vault, signal), signal) }
      catch (error) { if (!signal.aborted) throw error }
      if (this.#awake.signal.aborted) await new Promise(resolve => document.addEventListener('resume', resolve, { once: true }))
    }
  }

  /** Gives a note another path. An earlier try may have worked without an
   *  answer, so this looks at the list first, which follows the note. */
  move(id: string, moving: Moving): Promise<void> {
    const { from, to } = moving
    return this.#alone(async vault => {
      const note = await this.#agreed(id)
      if (note.path !== from && note.path !== to) throw new Refused(409, 'gone') // the list has found a different note with the same text
      if (note.path === to) return
      await this.#move(vault, moving)
      await this.#leaves(note.path)
      await this.#one(id, now => ({ ...now, path: to }))
    })
  }

  /** The note as the server has it too, or why it has not. */
  async #agreed(id: string, stop?: AbortSignal): Promise<Note> {
    await this.#take(false, stop)
    await this.#sendOne(id, stop)
    const note = await this.#store.stored(id, stop)
    if (!note || note.trashed !== undefined || note.conflict === 'gone') throw new Refused(409, 'gone')
    if (note.conflict || note.refused) throw new Refused(409, note.conflict ? 'choose' : 'refused')
    return note
  }

  /** What the note says and what it said before. */
  async versions(id: string): Promise<Past[]> {
    const { vault, path } = await this.#prepare(async (vault, stop) => ({ vault, path: (await this.#agreed(id, stop)).path }))
    return versions(vault, path)
  }

  /** The note says again what it said in the version with this ID, if the server still has what it says here. */
  bringBack = (note: Note, id: string): Promise<string> => this.#alone(async vault => {
    const { path, base } = note
    const text = await version(vault, path, id, base!).catch(error => { throw error.current ? new Refused(409, 'changed') : error })
    // A cleared note stays blank here until it is closed. Let the restored text take its place.
    if (isEmptied(note)) await this.#one(note.id, now =>
      now.rev === note.rev && now.path === path && now.base === base && now.trashed === undefined && isEmptied(now)
        ? { ...now, draft: null, rev: now.rev + 1 } : now)
    await this.#take()
    return text
  })

  /** Asks for a move. This is written down first, as the answer may never arrive. The next list tells how it went. */
  async #move(vault: string, moving: Moving) {
    const store = this.#store, { from, to } = moving
    // The owner may have asked while notes were still arriving. Remember their links
    // before the server moves anything, in case we never hear the answer.
    if (!moving.was && (moving.id !== undefined || moving.links)) await store.setMoving(moving, true)
    const know = (moving?: Move) => store.setServer({ ...store.server, moving })
    await know({ from, to })
    await move(vault, from, to).catch(async error => {
      if (error instanceof Refused && error.status < 500 && error.reason !== 'conflict') await know()
      throw error
    })
  }

  /** Gives a folder another path, with everything in it. */
  moveFolder(moving: Moving): Promise<void> {
    const { from, to } = moving
    return this.#alone(async vault => {
      const store = this.#store
      await this.#take()
      await this.#send()
      const inside = (dir: string) => [...store.notes.values()].filter(note => within(note.path, dir))
      const known = (dir: string) => inside(dir).some(note => note.base !== null) || store.server.empty?.some(one => within(one, dir))
      if (known(from)) {
        await this.#move(vault, moving)
        await this.#past()
      } else if (!inside(from).length) { // an earlier try may have worked without an answer
        if (known(to)) return
        throw new Refused(409, 'conflict')
      }
      await store.change(inside(from).map(note => note.id), notes => notes.map(note => note && {
        ...note, path: moved(note.path, from, to), refused: note.refused === 'path' ? undefined : note.refused,
      }))
      await store.setServer({ ...store.server, moving: undefined, empty: store.server.empty?.map(one => moved(one, from, to)) })
    })
  }

  /** Looks what the server has now, so that a move without an answer has one. */
  look = (): Promise<void> => this.#alone(() => this.#take())

  /** Makes an empty folder, or removes one. */
  folder(path: string, make: boolean): Promise<void> {
    return this.#alone(async vault => {
      await this.#take()
      if (make && this.#store.server.empty?.includes(path)) return // an earlier try worked without an answer
      await (make ? makeFolder : removeFolder)(vault, path)
      await this.#take()
    })
  }

  /** Moves a folder to the trash with everything in it. Without an answer it looks
   *  whether that worked. */
  async trashFolder(path: string, known: Set<string>): Promise<TrashedFolder> {
    // A last sync can bring in a note the owner did not see. Give the server
    // the same check, in case another one comes just after that.
    const store = this.#store
    const seen = await hashOf([...known].sort().join('\n'))
    return this.#alone(async vault => {
      const inside = () => [...store.notes.values()].filter(note => within(note.path, path))
      await this.#take()
      const notes = inside()
      if (notes.some(note => note.trashed === undefined && !isEmpty(note) && !known.has(note.path.slice(path.length + 1)))) throw new Refused(409, 'inside')
      const no = await this.#trashNow(notes) ?? this.stuck().filter(note => within(note.path, path)).map(note => this.#stuck.get(note.id)!.error)[0]
      if (no) throw no // the trash would get an older text
      if (inside().some(note => note.conflict || note.refused)) throw new Refused(409, 'review')
      const gone = await trashFolder(vault, path, seen).catch(async error => {
        if (!(error instanceof Unreachable)) throw error
        await this.#take()
        if (inside().some(note => note.base !== null) || store.server.empty?.some(one => within(one, path))) throw error
        return (await trashed()).folders.filter(one => one.from === path).sort((a, b) => b.modified - a.modified)[0]
          ?? { path: '', from: path, modified: 0, notes: 0, files: 0 }
      })
      await this.#take().catch(() => {}) // it has worked, and the next sync does this too
      return gone
    })
  }

  /** Takes a whole folder out of the trash, and gives its path. */
  restoreFolder(from: string, to: string): Promise<string> {
    return this.#alone(async vault => {
      const { path } = await restoreFolder(vault, from, to)
      await this.#take()
      return path
    })
  }

  /** Sends everything, also what went to the trash here a moment ago. */
  async #trashNow(notes: Iterable<Note>, stop?: AbortSignal): Promise<Refused | undefined> {
    const ids = [...notes].filter(note => note.trashed !== undefined).map(note => note.id)
    await this.#store.change(ids, notes => notes.map(note => note?.trashed === undefined ? note : { ...note, trashed: 1 }), stop)
    return this.#send(stop)
  }

  /** The next list is asked for as if there was none before. This comes before the change here, so that a crash
   *  in between cannot take it away. */
  async #past(more: Partial<Server> = {}, stop?: AbortSignal) {
    const { server } = this.#store
    await this.#store.setServer({ ...server, ...more, etag: server.etag && PAST }, stop)
  }

  /** A note is not at this path any more. Its folder stays, also after the last one. The list says so too, but only later. */
  #leaves = (path: string) => this.#past(folder(path) ? { empty: [...this.#store.server.empty ?? [], folder(path)] } : {})

  /** Even if the answer gets lost, do not promise the new notes are here until the next sync. */
  importFolder(vault: string, plan: ImportPreview, name: string, check: boolean) {
    return this.#prepare(async (here, stop) => {
      if (here !== vault) throw new Refused(409, 'vault')
      if (this.#store.complete && plan.notes > plan.unreadable) await this.#past({ incomplete: true }, stop)
      return finishImport(vault, plan.id, check ? 'status' : 'confirm', name, stop)
    })
  }

  /** The files on the server. When they are here, every note that uses one is too. */
  files() {
    return this.#prepare(async (_, stop) => {
      const all = await inventory(stop)
      await this.#take(false, stop)
      if (this.partly) throw new Refused(409, 'incomplete')
      return all
    })
  }

  /** What is in the trash, with what was put there a moment ago. */
  async trashed(): Promise<Trash> {
    await this.#prepare((_, stop) => this.#trashNow(this.#store.notes.values(), stop))
    return trashed()
  }

  /** Takes a note out of the trash. */
  restore(from: string, to: string): Promise<{ id: string; path: string }> {
    return this.#alone(async vault => {
      const note = await restore(vault, from, to)
      await this.#past()
      const [id] = await this.#keep([note])
      return { id, path: note.path }
    })
  }

  /** Sends the notes, one after the other. A no to one is no reason to keep back the others, unless
   *  the disk there is full. Then it gives that back. */
  async #send(stop?: AbortSignal): Promise<Refused | undefined> {
    for (const { id, rev } of this.#store.due(Date.now()).filter(note => !this.#waits(note))) {
      try {
        await this.#sendOne(id, stop)
      } catch (error) {
        if (!(error instanceof Refused) || error.status === 401 || error.reason === 'vault') throw error
        if (error.reason === 'full') return error
        const tries = this.#stuck.get(id)?.tries ?? 0
        this.#stuck.set(id, { error, rev, tries: tries + 1, at: clock() + longWait(tries) })
      }
    }
  }

  #filesDue() { return !this.#sending && [...this.#store.files.values()].some(file => !file.refused) }

  /** Sends the files, the small ones first. Each gets one try, and then the
   *  next one its turn. */
  async #sendFiles() {
    const store = this.#store
    if (!this.#filesDue() || clock() < this.#filesAt) return
    this.#sending = true
    const { signal } = this.#awake
    let failed = false
    try {
      await navigator.locks.request('logbook.files', { signal }, async () => {
        // Read once when it is our turn. Files added meanwhile get the next turn.
        const waiting = (await store.loadFiles(signal)).filter(file => !file.refused).sort((a, b) => b.data.size - a.data.size)
        while (waiting.length && !this.hasDue()) { // notes go before files
          const file = waiting.pop()!
          try {
            await sendFile(store.server.vault!, file.name, file.data, signal)
            if (PICTURE.test(file.name) || PDF.test(file.name)) {
              navigator.serviceWorker?.controller?.postMessage({ added: fileAddress('assets/' + file.name, ''), data: file.data })
            }
            await store.forgetFile(file.name, signal)
            this.#fileFailures = 0
          } catch (error) {
            if (signal.aborted) throw error // another window can send the same bytes, even if they arrived
            const reason = error instanceof Refused ? error.status === 413 ? 'large' : error.reason : ''
            if (reason === 'session' || reason === 'vault') throw error
            if (reason === 'large' || reason === 'name' || reason === 'path') await store.refuseFile(file, reason, signal)
            else failed = true
            if (error instanceof Unreachable) this.#pull = true // is it this file, or the connection?
          }
        }
      })
    } catch (error) {
      this.#sending = false
      if (!signal.aborted) this.#fail(error)
      return
    }
    this.#sending = false
    if (failed) this.#filesAt = clock() + longWait(this.#fileFailures++)
    if (this.#pull) this.soon()
    else if (this.#filesDue()) this.#plan(Math.max(this.#filesAt, clock() + AFTER_TYPING))
  }

  async #one(id: string, work: (note: Note) => Note | null, stop?: AbortSignal): Promise<Note | null | undefined> {
    return (await this.#store.change([id], ([note]) => [note && work(note)], stop))[0]
  }

  async #sendOne(id: string, stop?: AbortSignal) {
    await this.#tryOne(id, stop)
    this.#stuck.delete(id)
  }

  async #tryOne(id: string, stop?: AbortSignal) {
    const vault = this.#store.server.vault!
    const tried: string[] = [] // a shortened name could come round again, as this device may not know who has it
    let retry: Retry | undefined
    for (let tries = 0; tries < 5; tries++) {
      let note = await this.#store.stored(id, stop)
      if (!note || !isDue(note, Date.now())) return
      let before: string[] | undefined, hash = ''
      try {
        if (note.draft !== null && !isBlank(note.draft)) {
          const text = bytesOf(note)
          hash = await hashOf(text, stop)
          const asked = await this.#one(id, now => {
            before = now.sent
            return sending(now, hash)
          }, stop)
          if (!asked) return
          const saved = await save(vault, this.#store.server.turn ?? '', asked.path, note.base ?? '', text, note.links, stop)
          note = await this.#one(id, now => accepted(now, saved.hash, text, saved.modified, !!(saved.step || saved.written)), stop) ?? undefined
          const { server } = this.#store
          if (saved.step && server.etag) await this.#store.setServer({ ...server, turn: nextSave, etag: stepped(server.etag, saved.step) }, stop)
          else await this.#past({ turn: nextSave }, stop) // it was there already or there is no list yet
        }
        if (!note || note.trashed === undefined || !isDue(note, Date.now())) return
        if (note.draft !== null && !isBlank(note.draft)) continue // more was written meanwhile
        if (note.base === null) return void await this.#one(id, now => isEmpty(now) ? null : now)
        this.#store.bin(id, (await trash(vault, note.path, note.base)).path)
        await this.#leaves(note.path)
        await this.#one(id, now => removed(now))
        return
      } catch (error) {
        if (error instanceof Refused && error.status === 412 && error.reason === 'turn') {
          // The browser may have repeated a successful save, or the first one
          // never got through. Its text alone cannot tell us who wrote it.
          // Keep earlier unanswered saves and any hash added by Undo meanwhile.
          await this.#one(id, now => {
            if (!now.sent?.includes(hash)) return now
            const sent = [...before ?? [], ...now.sent.slice(now.sent.indexOf(hash) + 1)]
            return { ...now, sent }
          })
          if (retry || !nextSave) throw error
          retry = { note: note!, saved: error.saved }
          await this.#store.setServer({ ...this.#store.server, turn: nextSave })
          tries--
          continue
        }
        if (note) tried.push(note.path)
        if (!(error instanceof Refused) || !await this.#answer(id, note!, error, tried, retry, stop)) throw error
      }
    }
    // No name was free, so it is a folder that only the server knows. The owner has to choose another.
    await this.#one(id, now => now.base === null ? refuse(now, 'path') : now)
  }

  /** Deals with a no that is about this one note. False: it is about more. */
  async #answer(id: string, asked: Note, error: Refused, tried: string[], retry?: Retry, stop?: AbortSignal): Promise<boolean> {
    if (error.reason === 'conflict') {
      const current = error.current
      const now = await this.#store.stored(id, stop)
      if (!current) await this.#take(true, stop) // it is gone, or it only moved
      else if (now?.base === null && !now.sent?.includes(current.hash)) await this.#rename(id, [], stop, tried)
      else {
        // Without a checked turn the retry itself could have saved too.
        const first = retry?.note, sameNote = first?.path === asked.path && first.base === asked.base
        const again = sameNote && !first.sent && asked.sent?.length === 0 &&
          (error.turnChecked || first.draft === asked.draft)
        const sent = again ? textOf(first) : !asked.sent && !error.turnChecked ? asked.draft ?? undefined : undefined
        await this.#one(id, now => received(now, current, {
          open: !!asked.sent && !again, retry: sent, saved: sameNote ? retry?.saved : undefined,
        }))
      }
      return true
    }
    if (error.reason === 'name' && asked.base === null) {
      await this.#take(false, stop) // a folder may have other capitals now
      if (this.#store.notes.get(id)?.path !== asked.path) return true
      // A folder with only photos has no entry in the notes list.
      const dir = same(folder(asked.path)), assets = dir ? await files(stop) : []
      if (assets.some(file => within(dir, same(file.path)))) {
        // No name for the note can turn a file into a folder.
        await this.#one(id, now => now.base === null && now.path === asked.path ? refuse(now, 'path') : now, stop)
      } else await this.#rename(id, assets, stop, tried)
      return true
    }
    if (error.reason === 'name' || error.reason === 'path' || error.reason === 'text') {
      // Not if it was changed meanwhile. It may be short enough now.
      await this.#one(id, now => now.rev === asked.rev ? refuse(now, error.reason === 'text' ? 'text' : 'path') : now)
      return true
    }
    return false
  }

  /** A new note gets another name if its own is taken, or its folder as the server writes it. */
  async #rename(id: string, assets: Asset[], stop?: AbortSignal, tried: string[] = []) {
    const store = this.#store, { notes, server } = store
    const before = notes.get(id)
    if (!before || before.base !== null) return
    const sources = Object.keys(before.refs ?? {})
    if (before.source) sources.push(before.source)
    await whileAwake(() => store.flush(), stop)
    const all = store.all(), paths = store.paths(all)
    // A pin or a link may have been added while the first save was waiting.
    // In those notes only follow links in lines written here.
    for (const note of all) if (note.draft !== null && !note.conflict && /\[\[|\][(:]/.test(note.draft)) sources.push(note.id)
    const every = folders([...notes.values()].flatMap(note => note.base === null ? [] : note.path)
      .concat((server.empty ?? []).map(path => path + '/'), server.skipped.map(one => one.path), assets.map(one => one.path)))
    // A window can close or go to sleep as soon as the new name is saved.
    // Keep it and the links that follow it in the same transaction.
    await store.change([...new Set([id, ...sources])], ([now, ...refs]) => {
      if (!now || now.base !== null || now.path !== before.path) return []
      const path = spelled(now.path, every, same)
      const renamed = { ...now, path: path === now.path ? freeName(path, paths.concat(tried, path)) : freePath(path, paths.filter(one => one !== now.path)), sent: undefined,
        refused: now.refused === 'path' ? undefined : now.refused }
      if (!sources.length) return [renamed]
      const relink = relinker(all, now.path, renamed.path)
      return [renamed, ...refs].map(note => {
        if (!note) return
        const keep = keepLinks(now, note)
        const after = relink(textOf(note), note.id === id ? now.path : note.path, undefined, { keep })
        return store.relinked(note, after)
      })
    })
  }

  /** Asks for the server's list. If it still knows the last one, it sends only what is different since. */
  async #list(etag?: string, stop?: AbortSignal): Promise<List | null> {
    const last = this.#last ??= await this.#store.last(stop) ?? { name: '', notes: [] }
    const now = await list(etag, last.name, stop)
    const { vault } = this.#store.server
    if (now && vault && vault !== now.vault) throw new Refused(409, 'vault')
    if (!now?.name) return now
    const notes = now.gone ? whole(last.notes, now.notes, now.gone, now.sum!) : now.notes
    this.#last = notes ? { name: now.name, notes } : { name: '', notes: [] }
    this.#behind += notes ? now.notes.length + (now.gone?.length ?? 0) : Infinity
    return notes ? { ...now, notes } : this.#list(etag, stop) // now it sends everything
  }

  /** Takes over what changed on the server, or everything that is there. Only the regular
   *  sync gives a batch size. A move or a save may need the whole list before it can go on. */
  async #take(everything = false, stop?: AbortSignal, batch?: number): Promise<void> {
    try {
      while (await this.#takeList(everything, stop, batch)) {
        // Keep the lock. A save can change the list, the next turn and even a note's path.
        // Ask again, keeping the texts already here. The old plan must not finish.
        batch = await this.#send(stop) ? undefined : BATCH
      }
    } finally {
      if (this.progress) { this.progress = null; this.onchange() }
    }
  }

  /** True when a save is due between batches. */
  async #takeList(everything: boolean, stop?: AbortSignal, batch?: number): Promise<true | void> {
    const store = this.#store
    const server = store.server
    const listed = await this.#list(everything ? undefined : server.etag, stop)
    if (this.state === 'signed-out' || this.state === 'offline') this.#set('busy') // the server let this device in, however long the notes take
    if (!listed) {
      this.partly = false // another window may have done the rest
      if (server.moving || server.turn !== nextSave) await store.setServer({ ...server, turn: nextSave, moving: undefined }, stop)
      return
    }
    // Without the tag, a list that is only half taken over is asked for again.
    const next = { vault: listed.vault, turn: nextSave, folder: listed.folder, logs: listed.logs, skipped: listed.skipped, empty: listed.empty ?? [], hasFiles: listed.hasFiles }
    if (!server.vault) await store.setServer(next, stop)
    else if (server.etag || server.turn !== nextSave) await this.#past({ turn: nextSave }, stop) // and the same if this ends halfway and the server then has the old list again
    await whileAwake(() => store.flush(), stop)
    this.partly = true

    for (const id of doubles(store.notes.values())) await this.#one(id, now => now.draft === null ? null : { ...asNew(now), path: freeName(now.path, store.paths()) }, stop)
    const plan = compare(listed.notes, listed.skipped.map(one => one.path), store.notes.values(), server.moving)
    const left = new Map<string, Listed>()
    for (const one of plan.fetch.sort((a, b) => b.modified - a.modified)) left.set(one.path, one)
    const moves = new Map(plan.moved.map(one => [one.id, one]))
    const gone = new Set(plan.gone)
    const ids = [...moves.keys(), ...plan.over, ...gone]
    // Another window can write while names are settled. Remember only the notes this plan will change.
    const had = ids.map(id => store.notes.get(id))
    for (const id of plan.clash) await this.#rename(id, [], stop)
    if (ids.length) {
      let late = false
      await store.change(ids, notes => notes.map((note, i) => {
        if (!note) return note
        const here = had[i]
        if (note.base !== here?.base || note.path !== here.path) {
          late = true
          return note
        }
        if (gone.has(note.id)) return removed(note)
        const move = moves.get(note.id)
        return move ? followed(note, move) : settled(note)
      }), stop)
      if (late) { // another window changed one, and this one did not hear of it yet, so the plan was wrong
        await store.reload(stop)
        return this.#takeList(everything, stop, batch)
      }
    }
    // What was not followed is a note of its own.
    for (const one of plan.moved) if (store.notes.get(one.id)?.path !== one.path) left.set(one.path, one)

    // A later sync can bring in a whole notebook too. Show the names now
    // and remember across a reload that some of the texts are still missing.
    if (left.size || store.missing.size) {
      const here = this.#here(left), before = new Map(store.missing)
      store.missing.clear()
      for (const [path, { hash, modified }] of left) {
        if (here.has(path)) continue
        store.missing.set(path, { id: before.get(path)?.id ?? crypto.randomUUID(), path, base: hash, raw: '', draft: null, rev: 0, modified })
      }
      if (store.missing.size && store.complete) await this.#past({ incomplete: true }, stop)
      else if (store.missing.size || before.size) store.onchange([])
    }
    // On reconnect, the run itself may have consumed a save timer before getting the first list.
    if (batch === NEWEST && !server.etag && !server.moving && left.size && this.#at === Infinity && this.hasDue() && !leaving()) return true
    const shown = left.size > 20 || store.missing.size > 0
    const all = listed.notes.length
    let different = false
    let size = batch ?? NEWEST
    while (left.size) {
      const wanted = this.wanted()
      const paths: string[] = []
      if (wanted !== undefined && left.has(wanted)) paths.push(wanted)
      else for (const path of left.keys()) {
        paths.push(path)
        if (paths.length === size) break
      }
      if (paths.length > 1) size = BATCH
      const answer = read(listed.vault, paths, stop)
      if (shown) { this.progress = { done: all - left.size, all }; this.onchange() } // while the server is at it
      const { notes, done } = await answer
      // One may be away or have other words just for this read. If it comes back as it was,
      // the list has the same tag again, but this device does not have what it says.
      different ||= notes.length !== done || notes.some(note => note.hash !== left.get(note.path)?.hash)
      await this.#keep(notes, stop)
      for (const path of paths.slice(0, Math.max(1, done))) {
        left.delete(path)
        store.missing.delete(path) // it may be gone from the server by now
      }
      if (batch && left.size && !server.moving && this.#at <= clock() && !leaving()) {
        clearTimeout(this.#timer)
        this.#typing = 0
        this.#at = Infinity
        await whileAwake(() => store.flush(), stop)
        if (this.hasDue()) return true
      }
    }

    // A note that was emptied before the server answered, and never arrived.
    const isLost = (note?: Note) => note?.base === null && note.trashed !== undefined && isBlank(note.draft ?? '')
    const lost = [...store.notes.values()].filter(isLost)
    if (lost.length) await store.change(lost.map(note => note.id), notes => notes.map(note => isLost(note) ? null : note), stop)
    // A folder can have only pictures in it. Check those names too,
    // and make sure no note arrived while the others were being read.
    const move = server.moving
    const carry = move && listed.etag && !isNote(move.to) && [...store.notes.values()].some(note => note.base === null && note.path.startsWith(move.from + '/'))
    const assets = carry && !different ? await files(stop) : undefined
    if (assets) {
      const latest = await this.#list(listed.etag, stop)
      different ||= !!latest && latest.etag !== listed.etag
    }
    if (different && move) {
      if (everything) throw new Refused(409, 'changed')
      return this.#take(true, stop)
    }
    this.partly = different
    const taken = { ...next, etag: different ? undefined : listed.etag }
    if (move && assets) await store.takeList(taken, move, assets, stop)
    else await store.setServer(taken, stop)
    if (listed.name && this.#behind > BEHIND) { // not before this, because the notes need the room more
      this.#behind = 0
      await store.setLast(listed.name, listed.notes, stop)
    }
    if (different) this.soon(longWait(this.#odd++, REST))
    else this.#odd = 0
  }

  /** Only index the paths being fetched. A sync often changes just one note. */
  #here(wanted: { has(path: string): boolean }): Map<string, string> {
    const here = new Map<string, string>()
    for (const note of this.#store.notes.values()) {
      if (wanted.has(note.path) && (note.base !== null || note.sent)) here.set(note.path, note.id)
    }
    return here
  }

  /** Takes over the text of some notes, and says which they are here. */
  async #keep(versions: (Version & { path: string })[], stop?: AbortSignal): Promise<string[]> {
    if (!versions.length) return []
    // The new notes already have IDs. If one arrived in the meantime, even
    // from another window, the store took it out of missing.
    let here: Map<string, string> | undefined
    const ids = versions.map(({ path }) => {
      const missing = this.#store.missing.get(path)
      if (missing) return missing.id
      here ??= this.#here(new Set(versions.map(one => one.path)))
      return here.get(path) ?? crypto.randomUUID()
    })
    const fresh = !here && ids.length > 1
    await this.#store.change(ids, notes => notes.map((note, i) => {
      const { path, hash, text, modified, agent } = versions[i]
      return note ? received(note, { hash, text, modified, agent })
        : { id: ids[i], path, base: hash, raw: text, agent, draft: null, rev: 0, modified }
    }), stop, fresh)
    return ids
  }
}
