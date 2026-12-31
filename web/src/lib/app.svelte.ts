// What the screen shows, and what the keys and buttons do.
import { addAgent, agents, exported, fileAddress, files, forget, leaving, MAX_FILE, read, Refused, removeAgent, restore, signIn, signOut, trash, Unreachable, version, type ImportPreview, type Inventory, type Trashed, type TrashedFolder } from './api.ts'
import { linkedFrom, type From } from './backlinks.ts'
import { ARTICLE, files as sentFiles, received } from './clip.ts'
import { merged } from './diff.ts'
import { named, uses } from './files.ts'
import { toggleTask } from './markdown.ts'
import { bytesOf, freeName, isEmptied, isEmpty, isLocal, isPlace, isWaiting, joined, resolved, seen, textOf, type Choice, type Note } from './model.ts'
import { Files, headings, names } from './names.ts'
import { NoPasskey, usePasskey } from './passkeys.ts'
import { pinned, START, toggled } from './pins.ts'
import { arrived, folders, FOR_AGENTS, hasPins, last, lastOf, limited, linkChanges, meant, moved, pathProblem, PINNED, shortest, spelled, suggested } from './rename.ts'
import type { TaskGroup } from './preview.ts'
import { tried } from './quick.ts'
import { closest, search, tags } from './search.ts'
import { Store, type Moving, type Waiting } from './store.ts'
import { Sync, type State } from './sync.ts'
import { above, rowId, rows, shownAs, type NameOrder, type Row } from './tree.ts'
import { amount, assetName, beside, decoded, ENDING, exportName, fileName, folder, freePath, isBlank, isNote, entryName, noteEnd, PDF, PICTURE, same, toEditor, within, type Sight } from './text.ts'

export type Scope = 'log' | 'all'
const COMING = 'Getting this note.'
const MISSING = 'This note is not on this device yet. Getting it needs a connection.'
interface Restored { text?: string; open?: () => void }
interface Toast { text: string; label?: string; act?: () => void }

/** Why something that needs the server did not work, in words. */
export function why(error: unknown): string {
  if (error instanceof Unreachable) return 'The server does not answer. This needs a connection, so try again later.'
  if (error instanceof NoPasskey) return error.message
  if (!(error instanceof Refused)) return 'This device could not save that. Its storage may be full.'
  return {
    session: 'Sign in first.',
    key: 'That is not the access key.',
    passkey: 'Logbook does not take this passkey. It may have been removed, or belong to another address.',
    address: 'The server does not know that it has this address, so a passkey would not work. Its guide says what the proxy has to pass on.',
    wait: 'Too many tries. Wait a minute and try again.',
    agent: 'A name has up to 64 letters and does not start with a hyphen.',
    vault: 'This address has another notebook now.',
    name: 'Something else has this name already.',
    path: 'The server does not take this name.',
    folder: 'This folder cannot go there.',
    review: 'A note in this folder has changes that the server does not have, so nothing was moved. Open that note first.',
    drafts: 'Logbook could not check all drafts. Check other windows or open a new one to recover unsaved changes.',
    incomplete: 'Notes changed while Logbook was checking which files they use. Try again.',
    inside: 'This folder changed somewhere else. Look at it again first.',
    changed: 'This note changed somewhere else. Look at it again first.',
    gone: 'This note was removed or renamed somewhere else.',
    conflict: 'It is not there any more. Something else moved it.',
    choose: 'This note was also changed somewhere else. Choose which version to keep first.',
    refused: 'The server does not take this note as it is, so its name has to stay too.',
  }[error.reason] ?? 'The server has a problem. Try again later.'
}

export const updated = (count: number) => count ? ` Links updated in ${count} ${count === 1 ? 'note' : 'notes'}.` : ''

export const address = (path: string) => '/note/' + path.split('/').map(encodeURIComponent).join('/')

export interface Target { name: string; part: string }

/** Split a Markdown address before decoding it. A % in a wiki link is just a %. */
export function targetOf(anchor: HTMLAnchorElement): Target {
  const { link, note } = anchor.dataset
  const target = link ?? note!, part = target.match(/#[^]*/)?.[0] ?? ''
  return { name: meant(target, !!link), part: link ? decoded(part) : part }
}

/** Back, another tap or more typing can come before a download or a restore finishes. */
export function untilNext(leave: (event: Event) => void, ...also: string[]) {
  const stop = new AbortController()
  const cancel = (event: Event) => { stop.abort(); leave(event) }
  for (const event of ['pointerdown', 'click', 'keydown', 'compositionstart', 'input', 'popstate', ...also]) {
    window.addEventListener(event, cancel, { capture: true, signal: stop.signal })
  }
  return () => stop.abort()
}

/** Safari takes only so many of these in a short time, as when a key is held in the list. Chrome then does nothing. */
const record = (how: 'pushState' | 'replaceState', state: unknown, path?: string) => { try { history[how](state, '', path) } catch { /* see #mark */ } }

/** The hint about Quick Log comes once on each computer. The window that has it keeps it, also after a reload, until
 *  any window answers it. */
function mayHint() {
  try {
    const [all, here] = [localStorage, sessionStorage].map(one => one.getItem('logbook.hint'))
    return here === 'seen' ? all !== 'answered' : !here && !all
  } catch { return false } // it would come every time
}
/** Runs this when there is nothing else to do. Safari cannot tell when that is. */
const idle = (run: () => void) => { if ('requestIdleCallback' in window) requestIdleCallback(run, { timeout: 500 }); else setTimeout(run, 50) }

const narrow = () => matchMedia('(width < 40em)').matches
function layout() {
  const page = document.querySelector('main')
  return page && `${page.clientWidth} ${getComputedStyle(page).fontSize}`
}

/** All that can be done in Quick Log: read notes, and write logs. Anything else that is asked of the App there does
 *  nothing, so what is made for the full window stays out until its name is here. */
const QUICK: (keyof App)[] = ['start', 'focusEditor', 'focusSearch', 'become', 'showList', 'toggleRail', 'setScope', 'toggle', 'toggleTree', 'folders', 'find', 'findTag', 'found', 'move', 'select', 'back', 'fixed', 'read', 'linked', 'finder', 'lead', 'unmade', 'linkedFrom', 'names', 'follow', 'step', 'arrive', 'enlarge', 'past',
  'create', 'type', 'compose', 'tick', 'addFiles', 'resolve', 'retry', 'retryFiles', 'download', 'downloadWaiting', 'downloadFiles', 'signIn', 'reload', 'leave', 'say', 'linger', 'depth']

export class App {
  phase = $state<'start' | 'sign-in' | 'ready' | 'broken'>('start')
  /** Entries are the notes in one folder, named after the moment they were made. */
  scope = $state<Scope>('log')
  query = $state('')
  /** Each choice in the results goes to the words again, even in the same note. */
  result = $state.raw<{ note: Note; query: string }>()
  /** Those that the word being typed in the search can become. */
  tags = $state.raw<ReturnType<typeof tags>>([])
  /** The open note. Null is a blank page, which becomes a note once something is on it. */
  open = $state<string | null>(null)
  page = $state.raw<Note | undefined>()
  /** What another site or app shared. It is only on the blank page of this window
   *  until the owner saves it or types in it. A reload keeps the text there. */
  shared = $state.raw<{ text: string; files: File[] }>()
  /** Keys from the other app can still be on their way even if nothing arrived. */
  #missedShare = $state(false)
  get fromShare() { return !!this.shared || this.#missedShare }
  /** What a small screen shows. A large one has room for both. */
  show = $state<'list' | 'page'>('page')
  /** The page shows the note as it reads, not the text field. */
  reading = $state(false)
  rail = $state(recalled('rail') !== 'hidden')
  /** The notes in the order they are seen. */
  list = $state.raw<Note[]>([])
  /** The notes that come close, if the search finds none. */
  close = $state.raw<Note[]>([])
  /** All notes in their folders. If not, the latest come first. */
  tree = $state(recalled('order') !== 'latest')
  /** The folders and notes to show. Null while the list is a flat one. */
  rows = $state.raw<Row[] | null>(null)
  /** The notes that the owner has put at the top of the list. They also stay in their place. */
  pinned = $state.raw<Note[]>([])
  /** Those that the list shows now. */
  pins = $derived(!isBlank(this.query) ? [] : this.scope === 'all' ? this.pinned : this.pinned.filter(note => this.#inScope(note)))
  pinsByName = $derived(Map.groupBy(this.pinned, shownAs))
  #sections = new Map<string, string>()
  /** The open note was opened at the top, and not in its place. */
  #atPin = $state(false)
  /** The row where the owner is. The arrow keys go on from there. */
  row = $derived(rowId(this.open, this.#atPin && this.pins.some(note => note.id === this.open)))
  /** Tab follows the keys in the list, even on a folder. Else it goes to the open note. */
  focused = $state<string>()
  tabRow = $derived(this.focused ?? this.row)
  /** The folder that was pressed last, for the next new note. Opening a note ends that. */
  get into(): string | null {
    void this.counts
    return this.#into && !this.folders().includes(this.#into) ? null : this.#into // a new note does not bring back one that is gone
  }
  set into(path) { this.#into = path }
  #into = $state<string | null>(null)
  counts = $state.raw({ log: 0, all: 0, waiting: 0, files: 0 })
  /** Files that the server did not take. */
  refused = $state.raw<Waiting[]>([])
  toast = $state.raw<Toast | null>(null)
  /** The files on the server, since a link was typed in this window. */
  known = $state.raw<Files | undefined>()
  #asked = 0
  hasFiles = $derived.by(() => { void this.counts; return this.store.server.hasFiles })

  sync = $state<State>('idle')
  progress = $state.raw<{ done: number; all: number } | null>(null)
  /** Every note has arrived at least once. */
  complete = $derived.by(() => { void this.counts; return this.store.complete })
  /** Every note on this device was read. The one that was open last is shown before that. */
  loaded = $state(false)
  /** A search can rule out a match only once this window has read all the notes. */
  searchComplete = $derived(this.loaded && this.complete)
  failed = $state(false)
  /** Something was typed a moment ago. */
  typing = $state(false)
  typed = $state(false)
  /** Another window changed the database or the app under this one. */
  stale = $state(false)
  /** Applies a new version of the app. */
  update = $state.raw<(() => void) | null>(null)
  /** The server is answering again. A check for an update may have missed it. */
  reconnected?: () => void
  /** Whether the browser could save the app itself. Undefined until it knows. */
  shell = $state<boolean>()

  /** A tab of the browser, and not a window of its own. */
  readonly tab = matchMedia('(display-mode: browser)').matches
  /** Quick Log, the small window that desktop/logbook-entry opens. It writes only logs. */
  readonly quick: boolean
  /** Whether to tell about Quick Log. */
  hint = $state(false)

  /** Set by the editor. */
  focusEditor: (at?: number) => void = () => {}
  focusSearch: () => void = () => {}
  /** The text in the editor is this note from now on. */
  become: (id: string) => void = () => {}
  updatePlaces?: (ids: string[]) => void
  /** From Quick Log to a full window. Set by the page. */
  enlarge: () => void = () => {}
  /** Opens the history of the open note, also at the time when an agent changed it. */
  past: (at?: number) => void = () => {}
  /** The heading that a link asked for, the words to show, or where the line of a task starts. The preview goes there. */
  goal = $state.raw<string | Sight | number>('')
  /** How far down the preview is, or is to be, and where Back wants the next one. */
  depth: (top?: number) => number = () => 0
  top: number | { at: number } = 0
  /** Where in the text the first line in sight begins. */
  firstLine?: () => number | undefined
  /** How far down each note was read, as long as this window is open, and what was in sight in the last one before. */
  readonly #places = new Map<string, App['top']>()
  /** What was in sight while this note was written, so that it is there to read. */
  sight: Sight | null = null

  readonly store = new Store()
  readonly #sync = new Sync(this.store)
  #toastTimer: ReturnType<typeof setTimeout> | undefined
  #typingTimer: ReturnType<typeof setTimeout> | undefined
  #forLinks?: Note[]
  #listTimer: ReturnType<typeof setTimeout> | undefined
  /** The open folders. */
  #folders = new Set(recalled('folders')?.split('\n'))
  /** Another note was opened, and the folders above it may be closed. */
  #unseen = false

  /** Agent: it wrote the note last, and the history shows what. */
  status = $derived.by((): { text: string; bad?: boolean; agent?: boolean } => {
    const note = this.page
    if (!note || isBlank(textOf(note))) return { text: this.keeping ? 'Saving' : '' }
    if (this.failed && this.typed) return { text: 'Not saved', bad: true }
    if (note.conflict) return { text: 'Needs review', bad: true }
    if (note.refused) return { text: note.refused === 'text' ? 'Too large to sync' : 'Cannot sync this name', bad: true }
    if (this.typing || this.typed || this.keeping) return { text: 'Saving' }
    if (this.unreadable && !isWaiting(note)) return { text: 'Not up to date', bad: true }
    const waits = isWaiting(note) || this.counts.files && [...this.store.files.keys()].some(name => textOf(note).includes(name))
    if (!waits && note.agent && !this.quick) return { text: `by ${note.agent}`, agent: true }
    return { text: waits ? 'Saved on device' : this.sync === 'offline' ? '' : 'Synced' }
  })

  /** Where the open note may be now that it was removed, if that can be chosen here. Quick Log writes only logs. */
  place = $derived.by((): Note | undefined => {
    const { page } = this
    if (page?.conflict !== 'gone' || !this.counts.all) return // counts, as the notes themselves tell of no change
    return [...this.store.notes.values()].find(note => isPlace(note, page) && !this.fixed(note.path))
  })

  /** The server can skip a file or read it again without a change to any of the notes. */
  skipped = $derived.by(() => { void this.counts; return this.store.server.skipped })

  /** Why Logbook cannot read the file of the open note any more. The note still has the text from before. */
  unreadable = $derived.by((): string | undefined => {
    const { page } = this
    return page && this.skipped.find(({ path }) => path === page.path || path.endsWith('/') && page.path.startsWith(path))?.reason
  })

  /** The notes that the server did not take, by path. All others are synced. */
  stuck = $state.raw<string[]>([])

  constructor() {
    // Never in a tab: the browser suggests this address there too, and can make a tab of the small window.
    this.quick = !this.tab && new URLSearchParams(location.search).has('small')
    try {
      if (this.tab && tried()) this.quick = true
      else if (this.tab) sessionStorage.removeItem('logbook.small')
      if (this.quick) sessionStorage.setItem('logbook.small', '1') // for a reload
      this.quick = sessionStorage.getItem('logbook.small') !== null
    } catch { /* without storage, the page only says so */ }
    if (!this.quick) {
      this.hint = !matchMedia('(pointer: coarse)').matches && mayHint()
      addEventListener('storage', () => { this.hint &&= mayHint() })
      return
    }
    const all = { ...Object.getOwnPropertyDescriptors(App.prototype), ...Object.getOwnPropertyDescriptors(this) }
    for (const [name, { value }] of Object.entries(all)) {
      if (typeof value === 'function' && !(QUICK as string[]).includes(name)) Object.defineProperty(this, name, { value: () => this.say('Quick Log is only for logs.') })
    }
  }

  #share(text = '', files: File[] = []) {
    this.shared = text || files.length ? { text, files } : undefined
    this.#rememberShare(text, files.length)
  }

  #rememberShare(text: string, count = 0) {
    try {
      sessionStorage.setItem('logbook.shared', text)
      sessionStorage.setItem('logbook.files', String(count))
    } catch { /* a reload loses it then */ }
  }

  async start() {
    const sent = location.pathname === '/share'
    const { id: again, show, receiving } = history.state ?? {} // after a reload
    let shared: ReturnType<typeof received> = sent ? received() : { text: '' }
    // The phone may restart this window before its files arrive. On reload Safari sends the form again, Chrome does not.
    if (sent && (!receiving || shared.text || shared.files)) this.#rememberShare(shared.text, shared.files)
    else try { shared = { text: sessionStorage.getItem('logbook.shared') ?? '', files: Number(sessionStorage.getItem('logbook.files')) } } catch { /* then nothing was kept there */ }
    if (shared.problem) this.say(shared.problem)
    const files = shared.files ? sentFiles() : [], came = shared.text || shared.files
    this.#read(sent || came ? '/log' : location.pathname)
    if (again && show) this.show = show
    history.replaceState({ show: this.show, id: again ?? null, receiving: sent && !!came }, '', location.pathname + location.search)
    this.store.onchange = ids => this.#changed(ids)
    this.store.onfiles = () => {
      // An upload changes the count, but none of the rows, pins or search results.
      const files = this.store.files.size
      this.counts = { ...this.counts, files, waiting: this.counts.waiting - this.counts.files + files }
      this.refused = [...this.store.files.values()].filter(file => file.refused)
    }
    this.store.onsplit = (from, to) => { if (this.open === from) this.#goOn(to) }
    this.store.onstale = () => { this.stale = true }
    this.store.onerased = () => { this.#share(); location.replace('/') }
    this.#sync.onchange = () => this.#synced()
    this.#sync.wanted = () => this.#wish?.path ?? (this.open || this.#blank ? undefined : this.#linked ?? this.#first()?.path)
    addEventListener('beforeunload', event => { if (this.failed || this.keeping || !this.store.backup()) event.preventDefault() })

    // Some texts are too much for a browser, and the app would stop at every start. What began just now is another window.
    const [, since, name] = /^(\d+) (.+)/.exec(recalled('opening') ?? '') ?? []
    const stuck = Date.now() - Number(since) > 5000 && (this.#linked ?? name) === name && name
    document.addEventListener('visibilitychange', () => remember('opening', '')) // a page that can say this did not stop
    const fresh = sent || came || stuck || location.pathname === '/log/new'
    try {
      const id = new URLSearchParams(location.search).get('open') ?? (this.#linked && again)
      const last = await this.store.start(id ?? recalled('open'))
      const [left, at] = recalled('place')?.split(' ') ?? []
      if (Number(at) && (this.#linked === undefined || left === again)) this.#places.set(left, { at: Number(at) }) // a link leads to the start
      const arrived = await files
      if (fresh) {
        this.#fresh()
        if (shared.files && !arrived.length) this.say('The files did not arrive. Share them once more.')
        this.#share(shared.text, arrived)
        this.#missedShare = !!(sent || came) && !this.shared
        if (stuck) this.say(`${stuck} took too long to open, so no note is open now.`)
      } else if (last && !this.#returning && (this.#linked === undefined || this.#linked === last.path) && this.#inScope(last) && last.trashed === undefined) {
        this.#begin(last.id)
        if (this.reading && left === last.id && at && narrow() && this.show === 'list') this.#go('page')
      }
      // A link to another note must not put the keys on a blank page while we look for it.
      const wait = this.#linked !== undefined
      const load = this.store.load()
      if (wait) await load
      if (this.store.server.vault) this.phase = 'ready'
      else if (leaving()) this.phase = 'sign-in' // the server may take long to answer
      if (!wait) await load
      this.loaded = true
      if (this.#returning) this.back()
    } catch (error) {
      console.error(error)
      this.phase = 'broken'
      return
    }
    void this.#settle()
    this.#refresh()
    // A note that is not here yet may come with the first sync.
    if (!this.open && !this.#blank && (this.#linked === undefined || this.store.paths().includes(this.#linked))) this.#showFirst()
    this.#sync.start()
  }

  /** The note a link asked for. */
  #linked = $state<string>()
  opening = $derived(this.#linked ? { path: this.#linked, text: this.sync === 'offline' ? MISSING : COMING } : undefined)

  #read(path: string) {
    this.scope = path.startsWith('/log') ? 'log' : 'all'
    this.show = this.scope === 'log' ? 'page' : 'list'
    if (!path.startsWith('/note/')) return
    this.show = 'page'
    try {
      this.#linked = decodeURIComponent(path.slice(6))
      this.goal = decodeURIComponent(location.hash)
    } catch { /* not a link of ours */ }
  }

  #inScope(note: Note): boolean {
    return this.scope === 'all' || folder(note.path) === this.store.server.logs
  }

  #changed(ids: string[]) {
    this.updatePlaces?.(ids)
    this.failed = this.store.failed
    if (this.#moving || this.store.server.moving) void this.#settle() // also one that another window began
    if (this.open) {
      const id = this.open, now = this.store.note(id)
      if (!now) {
        // Another device removed it, and nothing was being written in it. If somebody goes on
        // writing, that does not go into the note that would be shown next.
        if (!this.reading) this.#blank = true
        else if (!this.#going) this.#linked = this.page?.path // to say so, or to find it by its name
        this.#sheet = { id: null }
        this.open = null
        this.page = undefined
        this.reading = false
        this.#mark()
      } else if (ids.includes(id)) {
        const { page = now } = this
        // Its words came in between those that are being written, and may be out of sight.
        if (now.agent && now.base !== page.base && now.draft !== null && !page.conflict && !this.quick && !this.toast?.act) {
          const { modified } = this.store.notes.get(id)! // what is being typed is later
          this.say(`${now.agent} wrote in this note too.`, 'See what changed', () => {
            const note = this.store.note(id)
            if (note && this.open !== id) this.#visit(note)
            if (this.open === id) this.past(modified)
          })
        }
        const wait = this.#composing || this.#interrupts?.(textOf(now))
        if (!wait || this.store.isTyped(id) || textOf(page) === textOf(now)) {
          this.page = now
          this.#mark() // it may have another path now
        }
      }
      this.typed = this.open !== null && this.store.isTyped(this.open)
      if (this.fixed()) this.reading = true // it was moved out of the logs while it was open here
    }
    if (!this.loaded) return // start fills the list once the notes and files are here
    if (this.typing) {
      // The list waits for a rest.
      clearTimeout(this.#listTimer)
      this.#listTimer = setTimeout(() => this.#refresh(), 250)
      return
    }
    const change = ids.length === 1 && this.#saving(ids[0])
    if (change === 'sending') return // The dot is already there.
    // After a spell offline, many dots can go away in a moment. Refresh the
    // list along the way and as soon as the last answer comes in.
    if (change === 'saved' && this.#drafts.size) this.#listTimer ??= setTimeout(() => this.#refresh(), 80)
    else this.#refresh()
  }

  /** The notes that are not in the trash, also those that are not here yet. Only what
   *  needs no text can be asked of all of them. */
  #all(notes = this.store.all()): Note[] {
    const all = notes.filter(note => note.trashed === undefined)
    for (const note of this.store.missing.values()) all.push(note)
    return all
  }

  #notes = $state.raw<Record<Scope, Note[]>>({ log: [], all: [] })
  #latest = $derived(this.#notes[this.scope].toSorted((a, b) => b.modified - a.modified))

  /** Which drafts in the last count are still waiting. */
  #drafts = new Map<string, Note>()

  /** Only the dot might have changed. A move, an edit or a problem needs a fresh list. */
  #saving(id: string) {
    const was = this.#drafts.get(id), now = this.store.note(id)
    if (!was || !now || was.conflict || now.conflict || was.refused || now.refused) return
    if (was.trashed !== undefined || now.trashed !== undefined || was.path !== now.path) return
    if (was.rev !== now.rev || was.modified !== now.modified || was.draft !== textOf(now)) return
    if (now.draft !== null) return !was.sent && now.sent && now.base === was.base ? 'sending' : undefined
    this.#drafts.delete(id)
    return 'saved'
  }

  #refresh() {
    clearTimeout(this.#listTimer)
    this.#listTimer = undefined
    const here = this.store.all(), all = this.#all(here)
    const entries = all.filter(note => folder(note.path) === this.store.server.logs)
    const files = this.store.files.size
    this.stuck = this.#sync.stuck().map(note => note.path)
    this.#drafts.clear()
    for (const note of this.store.unsent(here)) this.#drafts.set(note.id, note)
    this.counts = { log: entries.length, all: all.length, waiting: this.#drafts.size + files, files }
    this.#notes = { log: entries, all }
    this.#sections.clear()
    this.pinned = pinned(all, this.#sections)
    if (this.#atPin && !this.#moving && !this.pinned.some(note => note.id === this.open)) { // the note is only in its place now
      this.#atPin = false
      this.#unseen = this.scope === 'all'
    }
    this.#list(here)
  }

  #order: NameOrder = new Map()
  #list(here?: Note[]) {
    this.tags = tags(this.#notes[this.scope], this.query)
    this.close = []
    if (this.scope === 'all' && this.tree && isBlank(this.query)) {
      if (this.#unseen && this.page) this.#setFolders([...this.#folders, ...above(this.page.path)])
      this.#unseen = false
      const more = (this.store.server.empty ?? []).concat((here ?? this.store.all()).filter(note => note.trashed !== undefined).map(note => folder(note.path)))
      const tree = rows(this.#notes.all, this.#folders, this.store.server.logs, more, this.#order)
      this.rows = [...this.pins.map(note => ({ path: note.path, depth: 0, note, pin: true })), ...tree]
      this.list = tree.flatMap(row => row.note ?? [])
      return
    }
    this.#order.clear()
    this.rows = null
    const list = this.#latest
    this.list = isBlank(this.query) ? list : search(list, this.query)
    if (!this.list.length && !this.elsewhere.length) this.close = closest(list, this.query)
  }

  #setFolders(open: string[]) {
    this.#folders = new Set(open)
    remember('folders', open.join('\n'))
  }

  /** Reuse the notes unless a change is waiting to be shown. */
  #reorder() {
    if (this.#listTimer) this.#refresh()
    else this.#list()
  }

  /** Opens a folder or closes it. */
  toggle(path: string) {
    this.into = path
    this.#setFolders(this.#folders.has(path) ? [...this.#folders].filter(one => one !== path) : [...this.#folders, path])
    this.#reorder()
  }

  toggleTree() {
    this.tree = !this.tree
    remember('order', this.tree ? 'folders' : 'latest')
    this.#reorder()
  }

  #synced() {
    const offline = this.sync === 'offline'
    this.sync = this.#sync.state
    if (offline && (this.sync === 'busy' || this.sync === 'idle')) this.reconnected?.()
    this.stuck = this.#sync.stuck().map(note => note.path)
    this.progress = this.#sync.progress
    if (this.phase !== 'ready') {
      if (!this.store.server.vault) {
        if (this.sync !== 'busy') this.phase = 'sign-in'
        return
      }
      this.phase = 'ready'
      void navigator.storage?.persist?.().catch(() => {})
    }
    if (!this.open && !this.#blank && (this.sync === 'idle' || this.store.missing.size)) this.#showFirst()
    if (!this.quick && !this.counts.all && this.sync === 'idle' && this.store.server.hasFiles === undefined) void files().then(all => { this.hasFiles = all.length > 0 }, () => {})
    if (!this.quick && this.sync === 'idle' && navigator.serviceWorker?.controller && performance.now() - this.#brought > 600_000) void this.#bring().catch(() => { this.#brought = -Infinity })
    const wish = this.#wish, note = wish && this.store.note(wish.id)
    if (note) wish.goal === undefined ? this.select(note.id, wish.pin ? 'pin' : undefined) : this.arrive(note, wish.goal)
    else if (wish && !this.progress) {
      this.#wants()
      this.say(MISSING)
    }
  }

  #brought = -Infinity

  /** The pictures and PDFs of pinned notes and of those from the last week are brought along, for when there is no
   *  connection, up to 100 MB. sw.js keeps what comes. */
  async #bring() {
    const { connection } = navigator as Navigator & { connection?: EventTarget & { saveData: boolean, type?: string } } // only Chrome says
    const skip = () => this.stale || document.visibilityState !== 'visible' || !navigator.onLine || connection?.saveData || connection?.type === 'cellular'
    if (skip()) return
    this.#brought = performance.now()
    const stop = new AbortController(), { signal } = stop
    // A frozen window must give up its turn even if it cannot read the answer.
    const stopped = new Promise<void>(resolve => {
      const cancel = () => {
        this.#brought = -Infinity // try again on the next sync
        resolve()
        stop.abort()
        navigator.serviceWorker.controller?.postMessage('stop-preload') // the worker has its own fetch
      }
      document.addEventListener('freeze', cancel, { signal })
      addEventListener('pagehide', cancel, { signal })
      addEventListener('offline', cancel, { signal })
      navigator.serviceWorker.addEventListener('controllerchange', cancel, { signal })
      const check = () => { if (skip()) cancel() }
      document.addEventListener('visibilitychange', check, { signal })
      connection?.addEventListener('change', check, { signal })
    })
    try {
      await new Promise(resolve => setTimeout(resolve, 3000)) // what the owner sees goes first
      if (!signal.aborted) await navigator.locks.request('logbook.preload', { signal }, () => Promise.race([stopped, this.#bringFiles(signal)]))
    } finally { stop.abort() }
  }

  async #bringFiles(signal: AbortSignal) {
    const preload = { 'X-Logbook-Preload': 'check' }
    const here = await caches.open('logbook-files'), week = Date.now() - 7 * 864e5
    const recent = this.#all().filter(note => note.modified > week).sort((a, b) => b.modified - a.modified).slice(0, 1000) // after an import all of them are new
    const seen = new Set<string>()
    let room = 100e6, until = performance.now() + 8
    for (const note of [...this.pinned, ...recent]) {
      if (performance.now() >= until) { // leave time to type, also after a large import
        await new Promise<void>(idle)
        if (signal.aborted) return
        until = performance.now() + 8
      }
      for (const name of named(textOf(note))) {
        if (name.includes(':') || !PICTURE.test(name) && !PDF.test(name)) continue
        const at = fileAddress(name, note.path)
        if (seen.has(at)) continue
        seen.add(at)
        if (signal.aborted || (room -= 1e5) < 0) return // each costs something, so there is an end
        const kept = (await here.keys(at))[0]?.headers.get('X-Logbook-Size')
        const answer = kept ? null : await fetch(at, { method: 'HEAD', signal, headers: preload })
        const tag = answer?.headers.get('X-Logbook-Preload')
        if (tag === null) return // an older worker would ignore If-Match
        const size = kept ?? answer?.headers.get('Content-Length')
        if (size && /^[1-9]\d*$/.test(size) && Number(size) <= room && (!answer || answer.status === 200)) {
          room -= Number(size)
          // The file may have grown since the HEAD. Ask only for the version we measured.
          if (tag && /^"[^"]*"$/.test(tag)) await fetch(at, { signal, headers: { 'X-Logbook-Preload': size, 'If-Match': tag } })
        }
        until = performance.now() + 8
      }
    }
  }

  /** The latest note. The one with the pins changes with every pin, and says nothing new. */
  #first(all = this.#all().filter(note => this.#inScope(note))): Note | undefined {
    let first: Note | undefined, latest: Note | undefined
    for (const note of all) {
      if (!latest || note.modified > latest.modified) latest = note
      if ((!first || note.modified > first.modified) && !hasPins(note)) first = note
    }
    return first ?? latest
  }

  /** Shows the note in the address, or the latest one, unless it is still to come. */
  #showFirst() {
    const asked = this.#linked, all = this.#all().filter(note => this.#inScope(note)), there = asked && all.find(note => note.path === asked)
    const name = asked && !there ? same(fileName(asked)) : undefined
    const called = name === undefined ? [] : all.filter(note => same(fileName(note.path)) === name)
    const moved = [called.filter(note => note.path.endsWith('/' + asked)), called].find(some => some.length === 1)?.[0]
    const first = there || moved || this.#first(all)
    if (first && this.store.missing.has(first.path)) return
    this.#linked = undefined
    if (asked && !there) {
      if (!moved) this.goal = ''
      const gone = () => {
        const old = this.toast?.act && this.toast // its Undo stays
        this.say(`${old ? old.text + ' ' : ''}There is no note at ${asked}.${moved ? ' This one has the same name.' : ''}`, old?.label, old?.act)
      }
      if (isNote(asked)) gone()
      else void files().catch(() => []).then(all => {
        if (this.#blank || this.open !== (first?.id ?? null)) return // the owner went on meanwhile
        if (all.some(file => file.path === asked)) location.replace(fileAddress(asked, ''))
        else gone()
      })
    }
    if (first) this.#begin(first.id)
  }

  /** The owner asked for the blank page, so no note takes its place. */
  #blank = false

  /** The note to open as soon as it is here, unless the owner goes on with something else. */
  #wish: Note & { pin?: boolean; /** Where a link leads in it. */ goal?: App['goal'] } | undefined

  #wants(note?: Note & { pin?: boolean }) {
    this.#wish = note
    if (note) this.say(COMING)
    else if (this.toast?.text === COMING) this.toast = null
  }

  /** A file can take longer to read than the owner stays on a page. A blank one gets its id with the first words. */
  #sheet: { id: string | null } = { id: null }

  #show(id: string | null, atPin = false) {
    this.#linked = undefined
    this.#returning = false
    this.#missedShare = false
    if (this.open && this.reading) this.#places.set(this.open, this.depth())
    this.#sheet = { id }
    this.#atPin = atPin
    this.#wants()
    const opening = id !== this.open && !document.hidden // a rename shows the same note again
    this.open = id
    this.page = id ? this.store.note(id) : undefined
    remember('opening', opening && this.page ? `${Date.now()} ${this.page.path}` : '')
    this.typed = id !== null && this.store.isTyped(id)
    this.#blank = id === null
    if (!id) this.reading = false // a blank page is for writing
    this.into = null
    this.top = id ? this.#places.get(id) ?? 0 : 0
    this.sight = null
    if (this.shared) {
      const { text, files } = this.shared
      this.#share()
      this.say('What was shared was not saved.', 'Save it', () => { this.setScope('log'); this.create(); this.#share(text, files); this.type(text) })
    }
    remember('open', id ?? '') // a reload can come before the database has written which note is open
    this.#mark()
    const page = this.page, listed = !this.#listTimer && page && this.rows?.some(row => row.note === page && !!row.pin === atPin)
    this.#unseen = this.scope === 'all' && !atPin && !listed
    if (this.rows && !listed) this.#refresh()
  }

  /** The owner goes on in their own text, which is another note now. */
  #goOn(id: string) {
    this.become(id)
    this.#show(id)
  }

  /** Tells the browser what is shown, for the address and for Back. */
  #mark() {
    clearTimeout(this.#markTimer)
    const path = this.scope === 'log' ? '/log' : this.page ? address(this.page.path) : '/'
    const right = () => location.pathname === path && history.state?.id === this.open && history.state?.show === this.show
    if (right()) return
    const { steps, entry, id } = history.state ?? {}
    record('replaceState', { show: this.show, steps, entry: entry && id === null, id: this.open }, path) // not how another note was left
    if (!right()) this.#markTimer = setTimeout(() => this.#mark(), 1000)
  }
  #markTimer: ReturnType<typeof setTimeout> | undefined

  /** This went back by itself, from a page to the list or the other way, and what is open stays open. */
  #stays = false
  /** Back asked for another note before the rest of the notebook was read. */
  #returning = false

  /** Back, or forward again: to another screen of a phone, or to the note with the link that was followed. False: that was no key of the owner. */
  back(): boolean {
    const { show, id, top, at, size, reading, query, into = null } = history.state ?? {}, log = location.pathname.startsWith('/log'), own = this.#stays
    if (!own) this.show = show ?? (log ? 'page' : 'list') // the list button already chose the screen
    // A phone keeps the open note behind the same list, unless a jump led away from it.
    const stays = own || narrow() && this.show === 'list' && reading === undefined && this.scope === (log ? 'log' : 'all')
    const note = stays ? undefined : this.store.note(id)
    this.#returning = !this.loaded && !stays && id !== undefined && !note
    if (this.#returning) return true // leave the destination in history until then
    if (!own) {
      this.result = undefined
      if (query !== undefined) this.find(query)
      this.goal = '' // the note that is left may not be drawn yet
      this.#wants()
      this.setScope(log && (!note || folder(note.path) === this.store.server.logs) ? 'log' : 'all')
    }
    this.#stays = false
    if (note && note.trashed === undefined) {
      if (note.id !== this.open) this.select(note.id, undefined, true)
      else if (this.reading && reading) this.depth(top)
      if (reading !== undefined && !this.fixed()) this.reading = reading // as it was left
      this.top = at && size !== layout() ? { at } : top ?? this.top
    } else if (!stays && id === null && (this.open || this.#linked)) {
      this.#fresh()
      this.into = into
    }
    this.#mark()
    return !own
  }

  /** Whether this can only be read here, as everything but the logs in Quick Log. */
  fixed(path = this.page?.path): boolean { return this.quick && path !== undefined && folder(path) !== this.store.server.logs }

  #refuse() {
    this.say('You can only edit logs here.', 'Open in a full window', () => this.enlarge())
  }

  /** What this window shows, for another one. A log is open there to go on writing. */
  get here(): string {
    const { page } = this
    return !page ? '/log/new' : this.scope === 'log' && this.#inScope(page) ? '/log?open=' + page.id : address(page.path)
  }

  /** Notes are mostly read, and logs mostly written. So that is how they open. */
  get reads(): boolean { return this.fixed() || this.scope === 'all' && this.page !== undefined && !isBlank(textOf(this.page)) }

  #begin(id: string, atPin = false) {
    const missing = [...this.store.missing.values()].find(note => note.id === id)
    if (missing) return this.progress ? this.#wants({ ...missing, pin: atPin }) : this.say(MISSING)
    this.#show(id, atPin)
    this.reading = this.reads
  }

  /** An emptied note goes to the trash with the text it had before. */
  #left(id: string | null) {
    const note = id && this.store.note(id)
    if (!note || !isEmptied(note) || this.fixed(note.path)) return
    void this.store.trash(note.id, isEmptied).then(kept => { // another window may have words in it by now
      if (!kept) return
      this.#offerUndo('Empty note moved to trash', note.id)
      this.#sync.soon(0)
    }).catch(() => {})
  }

  select(id: string, how?: 'result' | 'enter' | 'pin', stay = false) {
    this.#picked = true
    if (!id) return this.focusEditor()
    if (id === this.open) this.#wants() // a later choice, even if we stay here
    else {
      const before = this.open
      this.#begin(id, how === 'pin')
      if (this.open !== id) return // it is not here yet
      this.#left(before)
    }
    this.#atPin = how === 'pin'
    if (!stay && narrow() && this.show === 'list') this.#go('page')
    const part = how === 'pin' && this.#sections.get(id)
    if (part) { this.reading = true; this.result = undefined; this.goal = part; this.top = 0 }
    if (how && this.page && !isBlank(this.query)) {
      this.goal = ''
      this.result = { note: this.page, query: this.query }
    }
    if (how === 'enter') this.focusEditor()
  }

  /** Between writing and reading. A blank page has nothing to read. */
  read() {
    if (this.reading && this.fixed()) this.#refuse()
    else {
      this.result = undefined
      this.top = 0 // the preview shows what was in sight in the editor
      this.reading = !this.reading && Boolean(this.page)
    }
  }

  /** The note that a link in the note at from means. #Names is a place in that note itself. */
  linked(target: string | Target, from: string) { return this.finder(1)(target, from) }

  /** One link only needs matching notes. A page can look all its names up together. */
  finder(count?: number) {
    const find = limited()
    let called: Map<string, Note[]> | undefined
    return (target: string | Target, from: string) => {
      const path = typeof target === 'string' ? meant(target, false) : target.name
      const to = path || from, name = last(to)
      if (!path) from = '' // a heading here, even if another folder repeats the whole path
      if (count === 1) return find(to, from, this.#all().filter(note => lastOf(note) === name))
      called ??= Map.groupBy(this.#all(), lastOf)
      return find(to, from, called.get(name) ?? [])
    }
  }

  /** Whether each of these links leads to the note at that path, or to none. */
  lead(links: [target: string, from: string, path?: string][]): boolean {
    return !links.length || links.every(this.#leads(links.length))
  }

  /** Whether every note is known, at least by its name. */
  get #known(): boolean { return this.loaded && Boolean(this.store.complete || this.store.missing.size) }

  /** Preview need not check every link when only the words of another note changed.
   *  During the first sync a note keeps its id when its words arrive. */
  #paths = new Map<string, string>()
  #targets = $derived.by(() => {
    const { all } = this.#notes
    if (!this.#known) return
    if (all.length !== this.#paths.size || all.some(note => this.#paths.get(note.id) !== note.path))
      this.#paths = new Map(all.map(note => [note.id, note.path]))
    return this.#paths
  })

  /** Whether each of these links leads to no note. */
  unmade(links: [target: Target, from: string][]): boolean[] {
    return links.map(links.length && this.#targets ? this.#leads(links.length) : () => false)
  }

  #leads(count: number) {
    const find = this.finder(count)
    return ([target, from, path]: [target: string | Target, from: string, path?: string]) => find(target, from)?.path === path
  }

  /** What linkedFrom found last. The notes do not change without the counts. */
  #from: { path: string; counts: App['counts']; found: From[] } | undefined
  #looking = false
  /** How often a look at many notes came to its end. */
  #looks = $state(0)

  /** The notes that link to the one at this path. Null: it is not known yet. The first look at many notes goes on by
   *  itself, whenever there is nothing else to do, and then this has an answer. */
  linkedFrom(path: string): From[] | null {
    void this.#looks
    const { counts } = this
    if (!this.loaded) return null
    if (this.#from?.path === path && this.#from.counts === counts) return this.#from.found
    const look = linkedFrom(path, this.#all())
    const found = look(2)
    if (found) this.#from = { path, counts, found }
    else if (!this.#looking) {
      this.#looking = true
      this.#lookOn(look)
    }
    return found
  }

  #lookOn(look: ReturnType<typeof linkedFrom>) {
    idle(() => {
      if (!look(8)) return this.#lookOn(look)
      this.#looking = false
      this.#looks++ // look again with the notes as they are now
    })
  }

  /** The names to offer for what was typed after [[ in the open note, and after a # the
   *  headings of that one. The shortest link can only be told when every name is known.
   *  Quick Log offers only notes. */
  names = (typed: string, shown: boolean) => {
    if (!this.#known) return []
    const from = this.page?.path ?? ''
    if (typed.includes('#')) {
      const note = this.linked(typed, from)
      return note ? headings(note, typed) : []
    }
    if (!this.quick && Date.now() - this.#asked > 60_000) {
      this.#asked = Date.now()
      void this.#files().catch(() => {}) // without a connection, those from before
    }
    // A refresh between letters can reuse the groups. names checks for changed notes.
    if (this.typing) this.#forLinks ??= this.#notes.all
    return names(this.#all(), typed, from, this.store.server.logs, this.known, shown, this.#forLinks ?? this.#notes.all)
  }

  async #files() {
    const kept = this.known ? undefined : await this.store.assets()
    if (kept) this.known = new Files(kept)
    const all = await files()
    this.known = new Files(all)
    await this.store.setAssets(all)
  }

  /** Opens that note, here or apart in a window of its own. */
  follow(target: Target, from: string, apart = false) {
    const note = this.linked(target, from)
    if (!note) {
      const can = !this.quick && this.#known && this.#pathOf(target, from)
      return this.say(`There is no note called ${target.name}.`, 'Make it', can ? () => this.#make(target, from) : undefined)
    }
    this.arrive(note, target.part, apart)
  }

  /** Before another note, or another place in this one. Back leads here again. */
  step(id = this.open, top = this.depth()): void {
    if (this.#stays) return addEventListener('popstate', () => this.step(id, top), { once: true }) // the list of the logs has not gone yet
    const { state } = history
    const entry = id === null
    // Folding a phone, hiding the list or changing the type size can move a passage by several pages before Back.
    const at = this.reading && id !== this.open && top && this.firstLine?.()
    const show = entry || narrow() ? this.show : 'page' // a link in a wide window was followed from the page
    record('replaceState', { ...state, show, top, at, size: at && layout(), reading: this.reading, into: this.into, query: entry ? this.query : undefined })
    record('pushState', { show: 'page', id, entry, steps: entry || this.scope === 'log' ? 0 : this.show === 'list' ? 1 : state?.steps && state.steps + 1 })
    this.show = 'page'
  }

  /** Opens that note at this place in it. In a window of its own, only a heading can be one. */
  arrive(note: Note, goal: string | Sight | number = '', apart = false) {
    const part = typeof goal === 'string' ? goal.replace(/[^#]+/g, encodeURIComponent) : ''
    if (apart) return void window.open(address(note.path) + part, '_blank', 'noopener')
    const listed = narrow() && this.show === 'list' // from there the page is a step of its own
    if (this.store.note(note.id) && (listed || note.id !== this.open || goal !== '')) this.step(note.id)
    this.result = undefined
    this.#visit(note)
    if (this.open !== note.id) return void (this.#wish && (this.#wish.goal = goal)) // it is still to come
    if (goal !== '') this.reading = true // also in a log, as only the preview finds the place
    this.goal = goal
    this.top = 0 // a link leads to the start, or to its own place
  }

  /** Where a note belongs that only a link knows yet: beside the note with the link, but not among the logs. '': nowhere. */
  #pathOf(target: Target, from: string): string {
    const { logs } = this.store.server
    const name = target.name.trim(), end = noteEnd(name) || '.md'
    const near = noteEnd(name) || name.startsWith('.') ? beside(from, name) : name.includes('/') || folder(from) === logs ? name : beside(from, name)
    const paths = this.store.paths(), every = this.folders(paths)
    const path = spelled(near.slice(0, near.length - noteEnd(near).length) + end, every, same)
    return pathProblem(path, '', paths, logs, every) ? '' : path
  }

  #make(target: Target, from: string) {
    const path = this.#pathOf(target, from)
    if (!path || this.linked(target, from)) return this.follow(target, from) // it came from somewhere else meanwhile
    const start = `# ${fileName(path)}\n\n`, id = this.store.create(path, start)
    this.#sync.typed()
    this.step(id)
    this.#visit(this.store.note(id)!)
    this.reading = false
    this.focusEditor(start.length)
  }

  /** The chosen words become a note of their own, called what their first line says. Gives the link that takes their place. */
  takeOut(text: string): string {
    const from = this.page?.path ?? this.#newPath(), now = entryName(new Date())
    const at = folder(from) === this.store.server.logs ? now : beside(from, now)
    const path = suggested(at, text, this.store.paths(), true) + '.md'
    const id = this.store.create(path, text, this.page?.id)
    this.#sync.typed()
    this.say(`${fileName(path)} is a note of its own now.`, 'Open it', () => { const note = this.store.note(id); if (note) this.arrive(note) })
    return `[[${shortest(path, from, this.#all()) ?? fileName(path)}]]`
  }

  /** The note once more under this path, to go on from, as from a template. */
  copy(note: Note, path: string) {
    this.#visit(this.store.note(this.store.create(path, textOf(this.store.note(note.id) ?? note)))!)
    this.#sync.soon(0)
  }

  #visit(note: Note) {
    if (!this.#inScope(note)) this.setScope('all')
    this.select(note.id)
  }

  /** A change outside the editor, also in a note that is not open. */
  #put(id: string, text: string) {
    this.store.edit(id, text)
    this.#sync.typed()
  }

  /** After a change, the line may hold another task. The same text at a new path may be another note. */
  taskProblem({ note, text }: TaskGroup): string {
    void this.counts
    const now = this.store.note(note.id)
    return !now || now.trashed !== undefined ? 'This note was removed.' : now.conflict ? 'Needs review' :
      now.path !== note.path || textOf(now) !== text ? 'This note changed.' : ''
  }

  /** Ticks the task on the line that starts at this place. False: not here. */
  tick(at: number, group?: TaskGroup): boolean {
    const note = group?.note ?? this.page
    if (!note || group && this.taskProblem(group)) return false
    if (this.fixed(note.path)) return this.#refuse(), false
    const text = group?.text ?? textOf(note)
    const { from, to, insert } = toggleTask(text, at)
    const next = text.slice(0, from) + insert + text.slice(to)
    if (!group) this.type(next)
    else {
      this.#put(note.id, group.text = next)
      this.say(insert === 'x' ? 'Task done.' : 'Task open again.', 'Undo', () => {
        const problem = this.taskProblem(group)
        if (problem) this.say(problem)
        else this.#put(note.id, group.text = text)
      })
    }
    return true
  }

  #fresh() {
    const into = this.into ?? folder(this.page?.path ?? '')
    this.#left(this.open)
    this.#show(null)
    this.into = into
  }

  create(log?: 'log'): void {
    if (log && this.#stays) return addEventListener('popstate', () => this.create(log), { once: true })
    if (log) this.step(null)
    if (log || this.quick) this.setScope('log')
    this.query = ''
    this.#fresh()
    this.#refresh()
    if (narrow() && this.show === 'list') this.#go('page')
    this.focusEditor()
  }

  /** On a phone the list and the page are two screens, and Back leads from the second to the first.
   *  Every link that was followed is one more step on the way back there. */
  #go(show: 'list' | 'page') {
    const home = this.scope === 'log' ? 'page' : 'list'
    this.show = show // Back takes a moment, and the next letter may belong in the search
    if (show === home && history.state?.steps) {
      this.#stays = true
      history.go(-history.state.steps)
    } else record(show === home ? 'replaceState' : 'pushState', { show, id: this.open, steps: show === home ? 0 : 1 })
  }

  setScope(scope: Scope) {
    if (scope === this.scope) return
    this.scope = scope
    record('replaceState', { ...history.state, show: this.show }, scope === 'log' ? '/log' : '/')
    this.#refresh()
  }

  /** The hint is on the screen, or was answered. */
  hinted(how: 'seen' | 'answered' = 'answered') {
    this.hint = how === 'seen' && mayHint() // another window may have been first
    if (how === 'seen' && !this.hint) return
    remember('hint', how)
    try { sessionStorage.setItem('logbook.hint', how) } catch { /* a reload forgets it then */ }
  }

  toggleRail() {
    if (narrow()) return this.#go(this.show === 'list' ? 'page' : 'list')
    this.rail = !this.rail
    remember('rail', this.rail ? 'shown' : 'hidden')
  }

  /** The list comes beside the page, or in front of it. */
  showList() { if (narrow() ? this.show === 'page' : !this.rail) this.toggleRail() }

  find(query: string) {
    this.result = undefined
    this.query = query
    this.#picked = false
    this.#reorder()
  }

  /** Whether the open note was chosen since the words in the search changed. If not, it is only there by chance. */
  #picked = $state(false)
  /** The same of a note that only comes close. */
  chosen = $derived(this.#picked && this.close.some(note => note.id === this.open))

  /** The notes with a tag, wherever they are. */
  findTag(tag: string) {
    this.setScope('all')
    this.find('#' + tag)
    this.showList()
  }

  /** A miss in Logs may still have a match in Notes. */
  elsewhere = $derived(this.scope === 'log' && !this.list.length && !isBlank(this.query) ? search(this.#notes.all, this.query) : [])

  /** Enter in the search: on to the note that was chosen with the arrow keys, or to the first
   *  one that was found. If there is none, or whoever asks wants it anew, the words become a new note. */
  found(anew = false) {
    if (this.elsewhere.length) {
      this.setScope('all')
      if (this.list.length !== 1) return // choose among the matches first
    }
    const none = !this.list.length && (anew || !this.chosen)
    if (none && !this.searchComplete) return
    if (none && !isBlank(this.query) && this.query.trim() !== '#') {
      const text = this.query.trim()
      this.create()
      this.type(text)
      this.focusEditor(text.length)
    } else if (this.open && this.row === rowId(this.open, true)) {
      this.select(this.open, 'pin')
      this.focusEditor()
    } else this.select(((!this.query || this.#picked) && this.list.find(note => note.id === this.open) || this.list[0])?.id ?? this.open ?? '', 'enter')
  }

  /** To the next note down the list, or up. A list that covers the note stays until Enter. */
  move(by: 1 | -1) {
    if (this.#listTimer) this.#refresh()
    const { pins } = this, all = pins.concat(this.list, this.close)
    const at = all.findIndex((note, i) => rowId(note.id, i < pins.length) === this.row)
    // The first arrow after new words goes to the first note they found.
    const to = at < 0 || this.query && !this.#picked ? 0 : at + by
    if (all[to]) this.select(all[to].id, to < pins.length ? 'pin' : 'result', true)
  }

  #newPath() {
    const into = this.scope === 'log' || this.quick ? this.store.server.logs : this.into
    return (into ? into + '/' : '') + entryName(new Date())
  }

  #composing: ReturnType<typeof setTimeout> | undefined
  #interrupts?: (text: string) => boolean
  /** A keyboard composes a word. A change from elsewhere waits a while, or until the word is done if it would interrupt it. */
  compose(wait: number, interrupts?: (text: string) => boolean) {
    this.#interrupts = interrupts
    clearTimeout(this.#composing)
    this.#composing = setTimeout(() => {
      this.#composing = undefined
      if (this.open && this.page !== this.store.note(this.open)) this.#changed([this.open])
    }, wait)
  }

  type(text: string): string | null {
    this.typing = true
    clearTimeout(this.#typingTimer)
    this.#typingTimer = setTimeout(() => { this.typing = false; this.#forLinks = undefined }, 500)
    if (this.open) this.store.edit(this.open, text, this.page)
    else {
      const files = this.shared?.files
      this.#share()
      if (files?.length) void this.addFiles(files, true)
      if (isBlank(text)) {
        this.#blank = true // Even a first line break keeps a late note from taking its place.
        return null
      }
      const paths = this.store.paths(), article = this.scope === 'log' && !this.quick && ARTICLE.test(text)
      const path = article ? suggested(spelled('Clippings/' + entryName(new Date()), this.folders(paths), same), text, paths, true) + '.md' : freePath(this.#newPath(), paths)
      this.#sheet.id = this.store.create(path, text)
      if (article) this.setScope('all')
      this.#show(this.#sheet.id)
    }
    this.#wants()
    this.#sync.typed()
    return this.open
  }

  /** The owner may be taking a picture while an update arrives. */
  picking = false
  /** Files are on their way to this device. */
  keeping = $state(0)

  /** Keeps files on this device and returns the links to them. They are sent
   *  after the note that gets the links. A file that could not be kept has none.
   *  Each shared file gets its link below the text at once, as a phone can close the app before the next file is here. */
  async addFiles(files: File[], shared = false): Promise<string[]> {
    const sheet = this.#sheet, path = sheet.id ? '' : this.#newPath()
    const links: string[] = []
    let problem = ''
    /** To the note that was open then. The one that is open now stays as it is. */
    const put = (text: string, gap = '\n') => {
      const note = sheet.id && this.store.note(sheet.id)
      if (note && !this.fixed(note.path)) {
        const before = textOf(note)
        // With no caption, keep the empty line for writing below the last file.
        this.store.edit(note.id, before + (gap === '\n' && before.endsWith('\n') ? text + '\n' : gap + text))
      } else sheet.id = this.store.create(freePath(path || this.#newPath(), this.store.paths()), text + '\n')
      if (!this.open && sheet === this.#sheet) this.#show(sheet.id)
      this.#sync.typed()
    }
    this.keeping++
    for (const file of files) {
      const random = Array.from(crypto.getRandomValues(new Uint8Array(4)), byte => (byte % 36).toString(36)).join('')
      let name = assetName(file.name, file.type.replace('*', 'jpeg'), new Date(), random) // some apps only say image/*
      if (!isNote(name) && !ENDING.test(name)) name += '.' + (/\/([a-z]\w{1,7})$/.exec(file.type)?.[1] ?? 'bin') // or its link would be one to a note
      if (isNote(name)) problem = `${file.name} is a note. Open it and copy its text here.`
      else if (file.size > MAX_FILE) problem = `${file.name} is over 50 MB, so it was not added.`
      else {
        // The service worker already read shared files from the form. A picked file can still disappear.
        const data = shared ? file : await file.arrayBuffer().catch(() => null)
        if (!data) { problem = `${file.name} could not be read, so it was not added.`; continue }
        try {
          await this.store.addFile(name, new Blob([data], { type: file.type }))
          links.push(`[[${name}]]`)
          if (shared) put(links.at(-1)!, links.length > 1 ? '\n' : '\n\n')
        } catch (error) {
          console.error('Logbook could not keep a file on this device', error)
          problem = `This device has no room for ${file.name}, so it was not added.`
        }
      }
    }
    this.keeping--
    const missing = files.length - links.length
    if (problem) this.say(missing > 1 ? `${problem} In all, ${missing} files were not added.` : problem)
    if (shared || !links.length || sheet === this.#sheet || sheet.id && sheet.id === this.open) return links
    put(links.join('\n'))
    return []
  }

  /** Offers the files that were refused to the server once more. */
  async retryFiles() {
    for (const file of this.refused) await this.store.refuseFile(file)
    this.#sync.retry()
  }

  /** A row menu may outlive its note or folder. */
  rowProblem({ path, note, empty }: Row): string {
    if (!note) return this.rows?.some(row => row.path === path && row.empty === empty) ? '' : why(new Refused(409, 'inside'))
    void this.counts
    const now = this.store.note(note.id) ?? this.store.missing.get(path)
    return now?.id === note.id && now.path === path && now.trashed === undefined ? '' : why(new Refused(409, 'gone'))
  }

  async trash(page = this.page) {
    if (!page) return
    const { id, path } = page
    if (!this.store.note(id)) return this.say(this.store.missing.has(path) ? MISSING : why(new Refused(409, 'gone')))
    if (this.#listTimer) this.#refresh() // it may not have this note yet
    const at = this.list.findIndex(note => note.id === id)
    try {
      const kept = await this.store.trash(id, note => {
        // Another window may only have guessed where this note went.
        if (note.path !== path) throw new Refused(409, 'gone')
        if (!seen(note, page)) throw new Refused(409, 'changed')
        return true
      })
      this.#refresh()
      if (id !== this.open) return void (this.#offerUndo('Moved to trash', id), this.#sync.soon(0))
      const next = at < 0 ? undefined : this.list[at] ?? this.list[at - 1]
      if (!next || !this.store.note(next.id)) this.#show(null)
      if (next) this.#begin(next.id)
      else this.#showFirst()
      if (kept) this.#offerUndo('Moved to trash', id)
      this.#sync.soon(0)
    } catch (error) { this.say(why(error)) }
  }

  /** Puts a note at the top of the list, or takes it away from there. */
  pin(page = this.page) {
    if (!page) return
    const all = this.#all(), note = all.find(note => note.id === page.id), list = all.find(hasPins)
    if (!note) return this.say(why(new Refused(409, 'gone')))
    if (list ? !this.store.note(list.id) : !this.#known) return this.say(MISSING)
    // It is still on its way to the trash, or the server cannot read it.
    if (!list && this.store.paths().some(path => hasPins({ path }))) return this.say('The note Pinned cannot be changed right now. Try again in a moment.')
    const before = list && textOf(list) || START, next = toggled(before, note, all)
    if (typeof next === 'string') return this.say(next)
    const id = list?.id ?? this.store.create(PINNED, START)
    this.#put(id, next.text)
    this.say(next.pinned ? 'Pinned to the top of the list.' : 'Unpinned.', 'Undo', () => {
      const all = this.#all(), now = all.find(note => note.id === id && hasPins(note)), both = now && merged(next.text, before, textOf(now))
      const ids = (notes: Note[]) => pinned(notes).map(one => one.id), is = ids(all), others = (ids: string[]) => ids.filter(id => id !== page.id).join()
      if (is.includes(page.id) !== next.pinned) return // somebody else did it meanwhile, or something else in that note
      const then = both ? ids(all.map(note => note === now ? { ...note, draft: both } : note)) : is
      if (both && then.includes(page.id) !== next.pinned && others(then) === others(is)) this.#put(id, both)
      else this.pin(page) // one of the two has another name by now, or a line leads to another note
    })
  }

  /** Every folder, also those with nothing in them. */
  folders = (paths = this.store.paths()) => folders([...paths, ...(this.store.server.empty ?? []).map(path => path + '/')])

  /** Why the note or the folder at from cannot go to to, in words. */
  problem(from: string, to: string, kind: 'note' | 'folder') {
    const paths = this.store.paths()
    return pathProblem(to, from, paths.filter(path => path !== from), this.store.server.logs, this.folders(paths), kind)
  }

  /** A move whose links are still to be updated. It waits here for the notes
   *  to arrive at their new path, as the server's answer can get lost. The device
   *  has it too, for the next start and for other windows. */
  #moving: Moving | null = null

  /** The move that is not finished, if there is one. The device knows, as another window can finish it. */
  async #unfinished(): Promise<Moving | null> {
    const kept = await this.store.moving(), mine = this.#moving
    if (!kept || kept.key === this.#done) return this.#moving = null
    return this.#moving = { ...kept, undone: mine?.key === kept.key ? mine.undone : undefined, old: true }
  }
  /** The last one that was finished here. The device may not have taken that yet. */
  #done: string | undefined

  #settling = false
  /** Finishes a move whose answer got lost, or that has to wait for notes. If a window is still at it, that comes first. */
  async #settle() {
    if (this.#settling || this.quick) return
    this.#settling = true
    try {
      await navigator.locks.request('logbook.move', async () => {
        const moving = await this.#unfinished()
        this.#settling = false // what changes from now on needs another look
        if (moving) await this.#relink()
        if (moving && !this.#moving) await this.store.flush()
      })
    } catch (error) {
      console.error('Logbook could not finish a move', error)
      this.#settling = false
    }
  }

  /** Gives a note another path, or a folder if there is no id. from is the one
   *  the owner saw. Undone is what this takes back. Returns why not, in words.
   *  Only one at a time, also in other windows, as each needs the paths from before it. */
  rename(from: string, to: string, links: boolean, id?: string, undone?: Moving): Promise<string | null> {
    return navigator.locks.request('logbook.move', () => this.#rename(from, to, links, id, undone))
  }

  async #rename(from: string, to: string, links: boolean, id?: string, undone?: Moving): Promise<string | null> {
    const every = this.folders()
    const made = above(to).filter(path => !every.includes(path))
    let moving: Moving = { key: crypto.randomUUID(), id, from, to, links, files: [], changed: [], undone }
    try {
      if (!await this.store.flush()) throw new Error('The device is full') // links of the move before this one may be in it
      let before = await this.#unfinished()
      if (before) { // nobody heard how it went, and the links are still to be updated
        await this.#relink()
        if (this.#moving) {
          await this.#sync.look()
          before = await this.#unfinished()
          await this.#relink()
        }
        await this.store.flush()
      }
      if (id !== undefined ? this.store.note(id)?.path === to : this.#arrived(from, to)) { // an earlier try worked without an answer
        if (before?.done && before.from === from && before.to === to) moving = before
      } else if (before?.done && (id === undefined && within(from, before.from) || within(to, before.from))) {
        return 'An earlier move went through after all. Look at the names again.'
      } else {
        // Only a move we asked for can change the place that the owner saw.
        if (id !== undefined && before?.done && before.id === id) moving.from = from = before.to
        this.#moving = links || id !== undefined ? moving : null
        if (id === undefined ? links : folder(from) !== folder(to) && this.#needsFiles(id)) moving.files = await files()
        await this.store.setMoving(this.#moving, this.store.complete && !this.#sync.partly)
        if (id === undefined) await this.#sync.moveFolder(moving)
        else {
          const where = await this.store.rename(id, from, to)
          if (where === 'gone') throw new Refused(409, 'gone')
          if (where === 'server') await this.#sync.move(id, moving)
          else this.#sync.soon(0) // the server may take it under this name
        }
        await this.#relink()
        await this.store.flush() // the next move, here or in another window, begins with the new links
      }
    } catch (error) {
      if (this.#moving === moving) {
        if (error instanceof Refused && error.status < 500 || !this.store.server.moving) await this.#moved() // it said no, or was never asked
        else moving.old = true
      }
      return why(error)
    }
    this.#setFolders([...this.#folders].map(path => moved(path, from, to)).concat(above(to)))
    if (this.#into) this.#into = moved(this.#into, from, to)
    if (this.page && this.open && within(this.page.path, to)) this.#show(this.open, this.#atPin) // the address has the path in it
    this.#refresh()
    const count = moving.changed.length
    const undo = async () => {
      const problem = await this.rename(to, from, links, id, moving)
      if (problem) this.say(problem, 'Undo', undo)
      else await this.#removeFolders(made)
    }
    this.say((folder(from) === folder(to) ? `Renamed to ${fileName(to)}.` : folder(to) ? `Moved to ${folder(to)}.` : 'Moved out of its folder.') + updated(count), 'Undo', undo)
    return null
  }

  /** Whether a note can show another file from another folder, which only the list of files can tell. The server is
   *  needed to move a note anyway, but not for a new one. A file that waits here is the only one with its name. */
  #needsFiles(id: string) {
    const note = this.store.note(id)
    return !note || !isLocal(note) || named(textOf(note)).some(name => /^[^:]+\.\w+$/.test(name) && !isNote(name) && !this.store.files.has(name))
  }

  /** Puts a note or a folder that was dragged into another folder. */
  async drop(from: string, into: string, id?: string) {
    const to = (into && into + '/') + from.slice(from.lastIndexOf('/') + 1)
    const problem = this.problem(from, to, id === undefined ? 'folder' : 'note') ?? await this.rename(from, to, true, id)
    if (problem) this.say(problem)
  }

  /** Nothing is left to do for a move. */
  async #moved() {
    this.#moving = null
    await this.store.setMoving(null).catch(() => {}) // there was nothing to change, so doing it again does no harm
  }

  /** Updates the links after a move, once the notes are where it was to bring them. Only with the lock, see rename. */
  async #relink() {
    const moving = this.#moving
    // A note that is not here yet may have such a link, and one with another text on the server cannot be changed yet.
    if (!moving || !this.store.complete || this.#sync.partly) return
    if (moving.done) { // the phone's drafts and their links went along with the list
      if (moving.changed.length && !this.toast?.act) this.say(updated(moving.changed.length).trim())
      return this.#moved()
    }
    const { id, from, to, old } = moving
    if (old) {
      if (this.store.server.moving) return // the next list tells how it went
      this.#changed(await this.store.reload()) // another window may have that list, and what it tells arrives here in any order
    }
    if (id !== undefined ? this.store.note(id)?.path !== to : !this.#arrived(from, to)) {
      if (old) await this.#moved() // the server never heard of it
      return
    }
    this.#moving = null
    this.#done = moving.key
    moving.done = true
    const changed = moving.changed = linkChanges(moving, this.store.all())
    if (!changed.length) return this.#moved()
    this.store.editAll(changed.map(one => [one.id, one.after]), true)
    if (!this.toast?.act) this.say(updated(changed.length).trim())
    this.#sync.soon(0)
  }

  #arrived(from: string, to: string) {
    const there = [...this.store.notes.values()].filter(note => note.base !== null).map(note => note.path).concat(this.store.server.empty ?? [])
    return arrived(there, from, to)
  }

  /** Shows a folder in the list, with what is in it. */
  #reveal(path: string) {
    this.query = ''
    this.setScope('all')
    if (!this.tree) this.toggleTree()
    this.#setFolders([...this.#folders, ...above(path + '/')])
    this.into = path
    this.#refresh()
    if (narrow() && this.show === 'page') this.#go('list')
  }

  /** Makes an empty folder. Returns why not, in words. */
  async makeFolder(path: string): Promise<string | null> {
    const every = this.folders()
    const made = above(path + '/').filter(one => !every.includes(one))
    try { await this.#sync.folder(path, true) } catch (error) { return why(error) }
    this.#reveal(path)
    this.say(`Made the folder ${fileName(path)}.`, 'Undo', () => this.#removeFolders(made))
    return null
  }

  /** The folder that is on its way to the trash. Asking for it again would only take the Undo away. */
  #going = ''

  /** The notes shown when the menu opened, relative to the folder. */
  folderNotes(path: string) {
    const known = new Set<string>()
    const add = (name: string) => { if (within(name, path)) known.add(name.slice(path.length + 1)) }
    for (const note of this.#notes.all) if (!isEmpty(note)) add(note.path)
    for (const { path, reason } of this.store.server.skipped) if (reason !== 'path' && reason !== 'name' && !path.endsWith('/')) add(path)
    return known
  }

  /** Moves a folder to the trash with everything in it, or removes an empty one. */
  async trashFolder(path: string, known: Set<string>) {
    if (path === this.#going) return
    this.#going = path
    const open = this.page?.path
    try {
      const gone = await this.#sync.trashFolder(path, known)
      const all = amount(gone)
      this.#undo(all ? `Moved to trash with ${all}.` : 'Empty folder removed.', () => this.#takeBackFolder({ ...gone, from: path }, open))
    } catch (error) { this.say(why(error)) }
    this.#going = ''
  }

  /** Those that something is in by now stay. */
  async #removeFolders(paths: string[]) {
    for (const path of paths.reverse()) await this.#sync.folder(path, false).catch(() => {})
  }

  /** The files on the server that are not notes, in the server's order. */
  files = () => this.#sync.files()

  // A reload keeps the objects of unchanged notes. A new list of files can
  // change what even an unchanged link means.
  #uses = new WeakMap<Inventory, { notes: Note[]; used: Map<string, Note[]> }>()
  fileUses(list: Inventory | undefined) {
    if (!list) return new Map<string, Note[]>()
    void this.counts // Keep the panel up to date, but check the actual notes before removal.
    const notes = this.store.all()
    const last = this.#uses.get(list)
    if (last && notes.length === last.notes.length && notes.every((note, i) => note === last.notes[i])) return last.used
    const used = uses(list.files, notes.filter(note => note.trashed === undefined).sort((a, b) => b.modified - a.modified))
    this.#uses.set(list, { notes, used })
    return used
  }

  /** Compare the actual notes, including drafts and conflicts, even if the count is unchanged.
   *  The server checks the files and saved notes in the same lock as the move. */
  async trashFile(list: Inventory, path: string, known: Set<string>) {
    if (!await this.store.draftsReady()) throw new Refused(409, 'drafts')
    if (!list.base || !this.store.complete || this.store.missing.size || this.#sync.partly) return
    const now = this.fileUses(list).get(path) ?? []
    if (now.length !== known.size || now.some(note => !known.has(note.id))) return
    try {
      return (await trash(this.store.server.vault!, path, list.base)).base
    } catch (error) {
      if (!(error instanceof Refused && error.reason === 'conflict')) throw error
    }
  }

  /** What is in the trash, the latest first. */
  trashed = () => this.#sync.trashed()

  /** The text of some of it, as much as the server gives at once. */
  readTrash = (paths: string[]) => read(this.store.server.vault!, paths)

  /** The panel opens the note only if it is still showing the same choice. */
  takeBack(one: Trashed | TrashedFolder) {
    return this.#restore(() => 'notes' in one ? this.#takeBackFolder(one) : this.#takeBack(one))
  }

  /** A late answer must not replace a newer Undo, even when the connection failed. */
  async #restore(take: () => Promise<Restored>) {
    const toast = this.toast
    const newer = () => this.toast !== toast && this.toast?.act && this.toast
    try {
      const { text, open } = await take()
      if (newer()) return
      if (text) this.say(text)
      return open
    } catch (error) {
      const next = newer()
      if (!next) throw error
      this.say(`${why(error)} ${next.text}`, next.label, next.act)
    }
  }

  /** Undo works outside the panel. A slow one must not take the next words or the next new note. */
  #undo(text: string, take: () => Promise<Restored>) {
    const undo = async () => {
      const sheet = this.#sheet
      let moved = false
      const stop = untilNext(() => { moved = true }, 'select') // even moving the caret
      try {
        const open = await this.#restore(take)
        if (!moved && sheet === this.#sheet) open?.()
      } catch (error) { this.say(why(error), 'Undo', undo) }
      finally { stop() }
    }
    this.say(text, 'Undo', undo)
  }

  async #takeBack({ path, from }: Pick<Trashed, 'path' | 'from'>): Promise<Restored> {
    const to = spelled(from, this.folders(), same) // the folder may have other capitals now
    const now = isNote(from) ? await this.#sync.restore(path, to) : await restore(this.store.server.vault!, path, to)
    const text = now.path === to ? 'Taken back from the trash.' : `Its name was taken, so it is now called ${now.path.replace(/\.md$/i, '')}.`
    return { text, open: 'id' in now ? () => this.#visit(this.store.note(now.id)!) : undefined }
  }

  async #takeBackFolder({ path, from }: Trashed, was?: string): Promise<Restored> {
    if (!path) { // an empty folder was only removed
      await this.#sync.folder(from, true)
      return { open: () => this.#reveal(from) }
    }
    const now = await this.#sync.restoreFolder(path, spelled(from, this.folders(), same))
    const text = same(now) === same(from) ? 'Taken back from the trash.' : `Its name was taken, so it is now called ${now}.`
    return { text, open: () => {
      this.#reveal(now)
      if (was && within(was, from) && !narrow()) this.visit(moved(was, from, now))
    } }
  }

  /** The agents and what they changed. Those notes come to this device now too. */
  agents() {
    this.#sync.soon(0, true)
    return agents()
  }
  addAgent = (key: string, agent: Parameters<typeof addAgent>[2]) => addAgent(this.store.server.vault!, key, agent)
  removeAgent = (name: string) => removeAgent(this.store.server.vault!, name)

  /** Opens the note for all agents, or begins it. False: whether there is one is not clear yet. */
  tellAgents(): boolean {
    if (this.visit(FOR_AGENTS)) return true
    if (!this.#known || this.store.paths().includes(FOR_AGENTS)) return false
    const start = `# ${fileName(FOR_AGENTS)}\n\n## Who I am\n\n`
    const id = this.store.create(FOR_AGENTS, start + '\n\n## Where things are\n\n\n\n## How I like it\n\n\n\n## Leave alone\n\n')
    this.#sync.typed()
    this.#visit(this.store.note(id)!)
    this.reading = false
    this.focusEditor(start.length)
    return true
  }

  /** What a note said before, and the text of one of these versions. */
  versions = (id: string) => this.#sync.versions(id)
  version = async (path: string, id: string) => toEditor(await version(this.store.server.vault!, path, id))
  forget = (path: string, id: string) => forget(this.store.server.vault!, path, id)

  /** The note says again what it said in an earlier version. */
  async bringBack({ id, path }: Note, version: string) {
    const now = this.store.note(id)
    if (!now?.base) throw new Refused(409, 'gone')
    const last = textOf(now)
    const text = toEditor(await this.#sync.bringBack(now, version))
    this.say('This version is back.', 'Undo', () => {
      const note = this.store.note(id)
      if (note && textOf(note) === text) this.#put(id, last)
      else this.#apart(path, last)
    })
  }

  /** Opens the note or the folder at a path. False: there is none. */
  visit(path: string): boolean {
    const note = this.#all().find(note => note.path === path)
    if (note) this.#visit(note)
    else if (this.folders().includes(path)) this.#reveal(path)
    else return false
    return true
  }

  #offerUndo(text: string, id: string) {
    const from = this.store.note(id)?.path
    this.store.binned.delete(id)
    this.#undo(text, async () => {
      if (await this.store.untrash(id)) {
        if (this.store.note(id)?.draft != null) this.#sync.soon()
        return { open: () => { this.#left(this.open); this.#begin(id) } }
      }
      // The button stays while the mouse or the keys are on it, and by now the server has the note in its trash. If
      // its answer got lost, nobody knows under which name.
      const path = this.store.binned.get(id)
      return path ? this.#takeBack({ path, from: from! }) : { text: 'It is in the trash by now. Open the trash to take it back.' }
    })
  }

  say(text: string, label?: string, act?: () => void) {
    this.toast = { text, label, act: act && (() => { this.toast = null; act() }) }
    this.linger(false)
  }

  /** It stays while the mouse or the keys are on it. */
  linger(on: boolean) {
    clearTimeout(this.#toastTimer)
    if (!on) this.#toastTimer = setTimeout(() => { this.toast = null }, 8000)
  }

  async resolve(choice: Choice) {
    const { page, place } = this, sheet = this.#sheet
    if (!page?.conflict || this.fixed() || !await this.store.flush()) return
    let next: Note | undefined, settled = false
    if (choice === 'both' && sheet === this.#sheet) this.compose(1000) // the page waits for the note with the same words, and the caret stays in them
    const [kept] = await this.store.change(choice === 'there' && place ? [page.id, place.id] : [page.id], ([note, there]) => {
      // The next letters may still be in memory while the device reads these versions.
      if (!note || !seen(note, page) || this.store.isTyped(note.id) || there && this.store.isTyped(there.id)) return [note, there]
      if (choice === 'there') {
        const now = there && joined(note, there)
        if (!now) return [note, there]
        next = now
        return [now, null]
      }
      const [first, second] = resolved(note, choice, () => crypto.randomUUID(), () => this.store.paths(), Date.now())
      next = second
      settled = true
      return second ? [first, second] : [first]
    })
    if (next && sheet === this.#sheet && this.store.note(page.id) === kept) this.#goOn(next.id)
    if (next && choice === 'both') this.say(`Yours is now a note of its own.`)
    // One press must not cost what somebody wrote.
    const lost = choice === 'theirs' ? textOf(page) : choice === 'mine' && page.conflict !== 'gone' ? toEditor(page.conflict.text) : ''
    if (settled && !isBlank(lost)) this.say(choice === 'mine' ? 'The other version was dropped.' : page.conflict === 'gone' ? 'Removed here too.' : 'Your version was dropped.', 'Undo', () => this.#apart(page.path, lost, page.place))
    this.#sync.soon(0)
  }

  /** What was dropped comes back beside the note that was at this path, or went to that place. */
  #apart(path: string, text: string, place = '') {
    this.#visit(this.store.note(this.store.create(freeName(path, [...this.store.paths(), place]), text))!)
    this.say('It is a note of its own now.')
    this.#sync.soon(0)
  }

  /** Tries again at once, after a failure of the disk or the connection. */
  async retry() {
    await this.store.flush()
    this.#sync.retry()
  }

  /** The connection can go before the whole app is here. */
  missingPart(name: string) {
    const text = `Logbook could not load ${name}.`
    if (this.stale) this.say(text + ' Reload and try again.')
    else if (!this.shell && this.sync === 'offline') this.say(text + ' Try again when you have a connection.')
    else this.say(text, 'Reload', this.reload)
  }

  // Chrome can leave an update waiting if a long poll starts just as the new worker takes over.
  applyUpdate(worker: ServiceWorker) {
    this.#sync.stopWaiting()
    worker.postMessage('use-now')
  }

  reload = async () => {
    // A file can arrive while the new version takes over or the note is being saved.
    if (await this.store.flush() && !this.shared && !this.picking && !this.keeping) location.reload()
  }

  /** Without the access key, it takes a passkey. */
  async signIn(key?: string): Promise<string | null> {
    try {
      if (leaving()) await signOut()
      await (key === undefined ? usePasskey() : signIn(key))
    } catch (error) {
      if (error instanceof NoPasskey) return error.message
      if (!(error instanceof Refused)) return 'The server does not answer. Check the connection and try again.'
      if (error.status === 403 || error.status === 429) return why(error)
      return 'The server could not sign you in. Its log says why.'
    }
    this.sync = 'busy'
    this.#sync.soon(0, true)
    return null
  }

  /** The window is about to close. The server gets a moment to answer, because
   *  the note may be wanted on another device before this one runs again. */
  async leave(): Promise<boolean> {
    if (!await this.store.flush()) return false
    this.#sync.soon()
    for (let tries = 0; tries < 50 && this.sync !== 'offline' && this.#sync.hasDue(); tries++) {
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    return true
  }

  /** What would be lost without this device: the words by note, and files. */
  #unsent = () => new Map([...this.store.unsent().map(note => [note.id, note.draft!] as const), ...[...this.store.files.keys()].map(name => [name, ''] as const)])

  /** The same as the owner was told when they asked to sign out. Null: they did not, or not any more. */
  out = $state.raw<Map<string, string> | null>(null)
  /** Some of it is not what they were told before. */
  newer = $state(false)
  /** This device or a window did not give everything that it has, so there may be more to lose than anybody knows. */
  unsure = $state(false)
  /** How often they were asked again. For a moment after that, nobody can say yes, as a double click would. */
  again = $state(0)
  early = $state(false)

  askOut(yes: boolean) {
    this.out = yes ? this.#unsent() : null
    this.newer = this.unsure = false
  }

  /** The notes go first, however long the server takes. Without its answer, the
   *  next start asks it again. If there is more to lose than the owner was told,
   *  nothing happens and they are told again. */
  async signOut() {
    const told = this.out
    const all = await this.store.gather()
    this.#refresh()
    if (!told || told !== this.out) return // they changed their mind meanwhile
    const now = this.#unsent(), newer = [...now].some(([one, text]) => told.get(one) !== text)
    if (newer || !all && !this.unsure) {
      Object.assign(this, { out: now, newer, unsure: !all, again: this.again + 1, early: true })
      return void setTimeout(() => { this.early = false }, 1000)
    }
    void signOut().catch(() => {})
    await this.store.erase()
    this.#share('')
    localStorage.removeItem('logbook.folders')
    localStorage.removeItem('logbook.open')
    location.replace('/')
  }

  download() {
    const note = this.page
    if (note && !this.fixed()) save(exportName(bytesOf(note), note.path), bytesOf(note))
  }

  /** Refresh file suggestions at the next [[. */
  async importFolder(vault: string, plan: ImportPreview, name: string, check: boolean) {
    const result = await this.#sync.importFolder(vault, plan, name, check)
    if (result && plan.files) { this.hasFiles = true; this.#asked = 0 }
    return result
  }

  /** Saves all notes and files that the server has. */
  async exportAll() {
    try {
      const link = document.createElement('a')
      link.href = await exported(this.store.server.vault!)
      link.download = `logbook_${entryName(new Date()).replace(/-(\d+)\.md$/, '_$1')}.zip`
      link.click()
      if (this.counts.waiting) this.say('What is not synced yet is not in the export.')
    } catch (error) { this.say(why(error)) }
  }

  /** Everything the server does not have: the notes in one file, and the other files. */
  downloadWaiting() {
    const waiting = this.store.unsent()
    if (waiting.length) save('logbook-not-synced.md', waiting.map(note => `<!-- ${note.path} -->\n\n${bytesOf(note)}`).join('\n\n'))
    this.downloadFiles([...this.store.files.values()])
    if (this.out) Object.assign(this, { out: this.#unsent(), newer: false }) // now this is what they know of
  }

  downloadFiles(files: Waiting[]) { for (const file of files) save(file.name, file.data) }
}

/** A browser that keeps nothing for a site does not even let it look. */
function recalled(name: string): string | null {
  try { return localStorage.getItem('logbook.' + name) } catch { return null }
}

/** Keeps how it looks for the next start. A full disk must not get in the way of writing. */
export function remember(name: string, value: string) {
  try { localStorage.setItem('logbook.' + name, value) } catch { /* it looks as before then */ }
}

function save(name: string, data: string | Blob) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(typeof data === 'string' ? new Blob([data], { type: 'text/markdown' }) : data)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
}

/** Installs the app on this device and notices new versions of it. */
export async function serviceWorker(app: App) {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) { app.shell = false; return }
  let had = Boolean(navigator.serviceWorker.controller)
  let asked = false
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!had && !asked) { had = true; return } // the first version took over
    if (!asked) { app.stale = true; app.update = null; return }
    asked = false
    app.update = app.reload // the new version took over, even if this window cannot save yet
    void app.reload()
  })
  void navigator.serviceWorker.ready.then(() => { app.shell = true })
  const installed = await navigator.serviceWorker.register('/sw.js').catch(() => undefined)
  if (!installed) { app.shell ??= had; return } // an earlier version may still work
  const offer = () => {
    const { waiting } = installed, { controller } = navigator.serviceWorker
    // On the first visit, Safari can say for a moment that one version is both.
    if (waiting && controller && waiting !== controller) app.update = () => { asked = true; app.applyUpdate(waiting) }
  }
  offer()
  installed.addEventListener('updatefound', () => installed.installing?.addEventListener('statechange', offer))
  let checked = Date.now()
  const check = () => {
    if (document.visibilityState !== 'visible' || app.sync === 'offline' || Date.now() - checked < 3_600_000) return
    checked = Date.now()
    void installed.update().catch(() => { checked = 0 }) // try on the next return or successful connection
  }
  document.addEventListener('visibilitychange', check)
  app.reconnected = check
}
