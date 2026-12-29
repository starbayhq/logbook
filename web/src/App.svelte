<script lang="ts">
  import { flushSync, tick, untrack, type ComponentProps } from 'svelte'
  import { MediaQuery } from 'svelte/reactivity'
  import { App, remember, serviceWorker, targetOf, untilNext, type Scope } from './lib/app.svelte.ts'
  import { ARTICLE, clipping } from './lib/clip.ts'
  import { addresses } from './lib/files.ts'
  import { hits, LIMIT, type Hit } from './lib/hits.ts'
  import { label, pressed } from './lib/keys.ts'
  import { bytesOf, isWaiting, placeOf, textOf, titleOf, type Note } from './lib/model.ts'
  import { inLink, isHeading, labelOf } from './lib/names.ts'
  import { FOR_AGENTS, PINNED, shortest } from './lib/rename.ts'
  import { pattern } from './lib/search.ts'
  import { exportName, isNote, isTimed, plain, same, within } from './lib/text.ts'
  import { rowId, type Row } from './lib/tree.ts'
  import Editor from './Editor.svelte'
  import Headings, { type Heading } from './Headings.svelte'
  import Hint from './Hint.svelte'
  import Icon from './Icon.svelte'
  import List from './List.svelte'
  import Preview from './Preview.svelte'
  import Rename, { type Named } from './Rename.svelte'
  import Menu, { type Command } from './Menu.svelte'
  import Review from './Review.svelte'
  import Settings, { type Edit, type Section } from './Settings.svelte'
  import SignIn from './SignIn.svelte'
  import Tree from './Tree.svelte'

  const app = new App()
  let editor = $state<Editor>()
  let reader = $state<Preview>()
  let search = $state<HTMLInputElement>()
  let picker = $state<HTMLInputElement>()
  let answer = $state<string | null>(null)
  let panel = $state<'menu' | 'row' | 'settings' | 'rename' | 'headings' | 'tasks' | 'history' | null>(null)
  let section = $state<Section>('General')
  const touch = matchMedia('(pointer: coarse)').matches
  const wide = new MediaQuery('width >= 40em') // the list is beside the note

  app.focusEditor = at => {
    flushSync() // the field may have been hidden by the preview
    if (app.reading) document.querySelector('article')?.focus({ preventScroll: true })
    else editor?.focus(at)
  }
  app.become = id => editor?.become(id)
  app.updatePlaces = ids => editor?.updatePlaces(ids, app.store)
  app.depth = top => reader?.depth(top) ?? 0
  app.firstLine = () => reader?.first()?.[0]
  app.focusSearch = () => {
    app.showList()
    flushSync() // the next letter already belongs in the search
    search?.focus()
    search?.select()
  }
  const fresh = location.pathname === '/log/new'
  const seek = new URLSearchParams(location.search).has('search')
  void app.start()
  // Once the note is laid out, closing the app at once must not make it look stuck at the next start.
  $effect(() => {
    if (!app.open || !(app.reading ? reader?.sheet() : editor)) return
    const frame = requestAnimationFrame(() => { if (document.body.offsetHeight) remember('opening', '') })
    return () => cancelAnimationFrame(frame)
  })
  // Ready to type as soon as there is a page. On a phone that would only open
  // the keyboard over the note, unless the owner asked for a new one.
  $effect(() => {
    if (!editor || untrack(() => app.fromShare)) return
    if (seek) setTimeout(app.focusSearch)
    else if (!touch || fresh) {
      void app.reading // Back can lead from a task to what was being written
      if (document.activeElement !== search && !document.activeElement?.matches('.row')) app.focusEditor()
    }
  })
  /** What had the keys last, apart from a dialog. */
  let last: Element | undefined
  let broad = wide.current
  // What had the keys may be gone with the list, or behind the one of the two that is in front in a narrow window.
  // When a phone folds, the list stays in front unless a note was chosen or is being written.
  // Only set data-show in a narrow window, or Chrome blurs the field before it tells us of the change.
  $effect(() => {
    const list = wide.current ? app.rail : app.show === 'list', at = document.activeElement
    const seeks = search && last === search, page = !touch || at !== document.body && last?.closest('article, textarea, .row[aria-current]')
    const behind = broad !== wide.current && (list ? !wide.current && !seeks && page : seeks)
    broad = wide.current
    if (untrack(() => app.fromShare)) return
    if (behind) {
      app.toggleRail()
      return void tick().then(() => { if (seeks) search?.focus(); stay?.() }) // Chrome can have taken the keys out of it by now
    }
    // The same preview can come back from behind the list without rendering again.
    // It can take the arrow keys without opening the keyboard.
    if (touch && (wide.current || list || !app.reading)) return
    if (!list && !at?.closest('article, textarea, section')) app.focusEditor()
    else if (list && !wide.current && !at?.closest('aside')) toRow()
  })
  // A site can open this window under a click or a key that was meant for the site, or close the one in
  // front of it. So a shared page is not ready to type in, and nothing happens in the first second. What
  // comes too early begins another one, so that a key that is held, or many clicks, never get through.
  let offered = -Infinity
  let held = false // the button or the finger went down too early, however long it stays there
  const offer = () => { if (app.fromShare && app.phase === 'ready') offered = performance.now() }
  $effect(offer)
  function early(event: Event) {
    if (event.timeStamp - offered > 1000) return
    if (event.type === 'keydown' && (event.target as Element).closest('textarea, input')) return // it was clicked before
    offered = event.timeStamp
    event.preventDefault()
    event.stopPropagation()
  }
  void serviceWorker(app)

  const title = $derived(app.page ? exportName(bytesOf(app.page), app.page.path).slice(0, -3) : '')
  /** Counted at once for another note, and later while somebody types, or every letter would wait for it in a long one. */
  let words = $state(0)
  let tooLong = $state(false)
  let counted: string | undefined
  $effect(() => {
    const page = app.page
    const count = () => {
      counted = page?.id
      tooLong = page?.path === FOR_AGENTS && new TextEncoder().encode(bytesOf(page)).length > 3000
      words = page ? textOf(page).match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}'’-]*/gu)?.length ?? 0 : 0
    }
    if (page?.id !== counted) return count()
    const timer = setTimeout(count, 200)
    return () => clearTimeout(timer)
  })
  /** What the header says of the page: its folder, and its name. */
  const called = $derived.by(() => {
    const page = app.page, path = page?.path ?? app.opening?.path
    if (!path) {
      if (article) return ['', 'New note in Clippings']
      if (logs) return ['', 'New entry']
      const into = app.into
      return ['', into ? `New note in ${into}` : 'New note']
    }
    const name = path.lastIndexOf('/') + 1
    return page && !wide.current && isTimed(path) ? ['', titleOf(page)] : [path.slice(0, name), path.slice(name)]
  })
  $effect(() => { document.title = title ? `${title} – Logbook` : 'Logbook' })

  let matches = $state.raw<Hit[]>([])
  // A new result has yet to show its first match. An updated embed only replaces the ranges.
  let current = $derived.by(() => { void app.result; return -1 })
  const count = $derived(Math.min(matches.length, LIMIT))

  // A save can replace the note while the preview is on its way, or after the reader has gone on to another match.
  const changed = $derived.by(() => {
    const note = app.result?.note, page = app.page
    return note && note !== page && (page?.id !== note.id || page.path !== note.path || textOf(page) !== textOf(note))
  })

  $effect(() => {
    const result = app.result
    if (!result) return
    if (changed || app.query !== result.query) { app.result = undefined; return }
    const view = app.reading ? reader : editor
    const sheet = view?.sheet()
    if (!sheet) return // the preview is still on its way
    let here = true
    void tick().then(() => { // the editor has painted its new text
      if (!here) return
      const find = (how?: 'row') => hits(sheet, result.note, pattern(result.query, how), !app.reading), row = find('row')
      matches = row.length ? row : find() // where all the words are in a row, only those places count, as in the list
      if (CSS.highlights && matches.length) CSS.highlights.set('matches', new Highlight(...matches.slice(0, LIMIT).map(one => one.range)))
      step(0)
    })
    return () => {
      here = false
      matches = []
      CSS.highlights?.delete('matches')
      CSS.highlights?.delete('current')
    }
  })

  function step(by: number) {
    const refresh = !by && current >= 0
    current = current >= 0 && count ? (current + by + count) % count : 0
    const hit = matches[current]
    if (CSS.highlights && hit) CSS.highlights.set('current', new Highlight(hit.range))
    if (app.reading) reader?.match(hit, refresh)
    else editor?.match(hit)
  }

  // One list for the menu and the keys. The letter works while the menu is open, and the keys at any
  // time. They are the ones that most apps have on every system. Quick Log has only what says so.
  const WRITING = 't=bi`av', NOTE = 'eumcydkz>' // what needs a page to write on, and what needs a note
  const inFront = $derived(wide.current || app.show === 'page')
  const writing = $derived(!app.reading && !app.opening)
  let quote = $state.raw<Command>()
  const linkCommand = (note?: Note): Command => ({ key: 'k', name: 'Copy a link to this note', run: () => copyLink(note ?? about) })
  const pinName = (note?: Note) => app.pinned.some(one => one.id === note?.id) ? 'Unpin' : 'Pin to the top'
  /** What is above the keyboard. A narrow phone shows the first six or seven. */
  const TOOLS: [name: string, icon: ComponentProps<typeof Icon>['name'], run: () => void][] = [
    ['Add a file', 'clip', () => picker?.click()], ['Bold', 'bold', () => editor?.mark('**')], ['Italic', 'italic', () => editor?.mark('*')], ['List item', 'bullet', () => editor?.bullet()],
    ['Task', 'task', () => editor?.task()], ['Heading', 'heading', () => editor?.heading()], ['Link to a note', 'link', () => editor?.linkNote()],
    ['Move line up', 'raise', () => editor?.moveLines(-1)], ['Move line down', 'lower', () => editor?.moveLines(1)], ['Code', 'code', () => editor?.code()],
    ['Outdent', 'outdent', () => editor?.indent(true)], ['Indent', 'indent', () => editor?.indent(false)],
  ]
  const newKeys = app.tab ? 'mod+shift+o' : 'mod+n' // a tab keeps Ctrl+N for itself
  const logs = $derived(app.scope === 'log' || app.quick)
  const commands: Command[] = $derived([
    { key: 'n', name: 'New note', run: () => app.create(), keys: newKeys, quick: true, hidden: logs },
    { key: 'j', name: 'New log entry', run: () => app.create('log'), keys: logs ? newKeys : undefined, quick: true },
    { key: 'f', name: 'Search', run: () => app.focusSearch(), keys: 'mod+shift+f', quick: true },
    { key: 'x', name: 'Open tasks', run: () => show('tasks') },
    { key: 'h', name: 'Go to a heading', run: contents, hidden: !inFront },
    { key: '#', name: 'Find by tag', run: () => { app.findTag(''); app.focusSearch(); search?.setSelectionRange(1, 1) }, quick: true },
    { key: 'p', name: app.reading ? 'Edit' : 'Preview', run: preview, keys: 'mod+e', quick: true, hidden: !inFront },
    { key: 'o', name: app.scope === 'log' ? 'Show the notes' : 'Show the logs', run: () => scope(app.scope === 'log' ? 'all' : 'log'), quick: true },
    { key: 'l', name: app.tree ? 'Latest first' : 'Notes in folders', run: () => order(), quick: true },
    { key: 's', name: 'Hide or show the list', run: toggleList, keys: 'mod+\\', quick: true },
    ...app.quick ? [{ key: 'w', name: 'Open in a full window', run: () => app.enlarge(), keys: 'mod+o', quick: true }] : [],
    { key: 't', name: 'Make or tick tasks', run: () => editor?.task(), keys: 'mod+enter', quick: true },
    { key: '=', name: 'Insert the result', run: () => editor?.insertAnswer(), keys: 'tab', quick: true },
    { key: 'b', name: 'Bold', run: () => editor?.mark('**'), keys: 'mod+b', quick: true },
    { key: 'i', name: 'Italic', run: () => editor?.mark('*'), keys: 'mod+i', quick: true },
    { key: '`', name: 'Code', run: () => editor?.code(), quick: true },
    { key: 'a', name: 'Add a file', run: () => picker?.click(), quick: true },
    { key: 'v', name: 'Move words to a new note', run: () => { if (!editor?.swap(text => app.takeOut(text))) app.say('Choose the words first.') } },
    { key: 'e', name: 'Download', run: () => app.download(), keys: 'mod+shift+s' },
    { key: 'u', name: pinName(app.page), run: () => pin(about) },
    { key: 'm', name: 'Rename or move', run: rename, keys: 'f2' },
    { key: 'c', name: 'Make a copy', run: () => { if (app.page) name({ path: app.page.path, note: app.page, copy: true }) } },
    ...app.page ? [linkCommand()] : [],
    ...app.page && 'share' in navigator ? [{ key: 'z', name: 'Share the text', run: share }] : [],
    ...quote ? [quote] : [],
    { key: 'y', name: 'History', run: () => app.past() },
    { key: 'g', name: 'New folder', run: () => name({ path: '', make: true }) },
    { key: 'r', name: 'Open the trash', run: () => settings('Trash') },
    { key: 'd', name: 'Move to trash', run: () => app.trash(about) },
    ...touch ? [] : [{ key: 'q', name: 'Set up Quick Log', run: quickLog }],
    { key: ',', name: 'Settings', run: () => settings(), keys: 'mod+,' },
  ].filter(one => (writing && inFront || !WRITING.includes(one.key)) && (app.page && inFront || !NOTE.includes(one.key))
    && (!app.opening || !'hp'.includes(one.key)) && (app.scope === 'all' || one.key !== 'l') && (!app.quick || one.quick)))

  // A shortcut can arrive before the browser reports the new width and puts the search in front.
  function toggleList() {
    if (broad === wide.current) app.toggleRail()
    else requestAnimationFrame(() => app.toggleRail())
  }

  function preview() {
    front()
    const place = app.reading ? reader?.sight() : null
    app.sight = app.reading ? null : editor?.sight() ?? null
    app.read()
    flushSync()
    if (place && !app.reading) editor?.focus(...place)
    else app.focusEditor()
  }

  /** On in the editor at the word that was clicked, and it stays where it was on the screen. */
  function edit(place: number, y: number) {
    app.read()
    flushSync()
    if (!app.reading) editor?.focus(place, y)
  }

  /** A link that was pressed while writing leads where it leads in the preview. */
  async function follow(text: string, after: string) {
    const from = app.page?.path ?? ''
    let moved = false
    const stop = untilNext(() => { moved = true })
    const lib = await import('./lib/preview.ts').finally(stop).catch(() => { if (!moved) app.missingPart('Preview') })
    if (!lib) return
    const { address, forget } = addresses(app.store)
    const template = document.createElement('template')
    const links = (text: string) => {
      template.innerHTML = lib.render(text, from, { find: app.finder(), text: () => '', frames: false, address })
      return template.content.querySelectorAll('a')
    }
    const all = links(text), link = all[0]
    setTimeout(forget, 60_000) // a new tab has opened it by then
    if (!link || after && links('x ' + after).length >= all.length) return // it leads nowhere, and the first one is the next in the line
    if (link.dataset.note) {
      if (!moved && from === (app.page?.path ?? '')) app.follow(targetOf(link), from)
    } else document.adoptNode(link).click() // in a template it leads nowhere
  }

  /** Open the same entry once, while the key still allows a new window. */
  let opening = false
  app.enlarge = async () => {
    if (opening) return
    opening = true
    try {
      if (app.keeping) {
        await adding // the new window needs the link and its file in the upload queue
        if (!app.page) return // the file could not be kept
      }
      if (!await app.store.flush()) return // it would not have the last words
      if (navigator.userActivation && !navigator.userActivation.isActive) return app.say('The entry is ready.', 'Open in a full window', app.enlarge)
      window.open(app.here, '_blank', 'noopener')
      await leave()
    } finally { opening = false }
  }

  /** The small window closes, with everything kept and sent. */
  async function leave() {
    let kept
    do {
      kept = adding
      await kept
      if (!await app.leave()) return
    } while (kept !== adding) // another file came while the note was being sent
    close()
  }

  /** The note that was open when the menu came. An agent can take it away meanwhile, and then another one is there. */
  let about: Note | undefined
  /** In Quick Log the menu opens and nothing else. */
  function show(what: NonNullable<typeof panel>) {
    about = app.page
    if (what === 'menu') quote = about && inFront ? quoteCommand() : undefined
    if (what === 'menu' || !app.quick) panel = what
  }
  /** The last button that was pressed behind a dialog, so the one that opened it. Safari does not give it the focus. */
  let opener: HTMLElement | null = null
  function clicked(event: MouseEvent) {
    if (held) offered = event.timeStamp
    held = false
    early(event)
    const at = event.target as Element
    if (!at.closest('dialog')) opener = at.closest('button')
  }
  /** The mouse on a button beside the text leaves the keys in the text. On a phone, that would bring the keyboard back. */
  function leaveKeys(event: MouseEvent) {
    if (touch || !(event.target as Element).closest('main > header, .scopes')) return
    event.preventDefault()
    if (wide.current && !app.reading && !app.fromShare && document.activeElement?.closest('nav')) app.focusEditor() // the log that was chosen is being written
  }

  function settings(at: Section = 'General') {
    if (app.keeping) return app.say('Files are being saved. Try again in a moment.') // to sign out now would lose them
    section = at
    show('settings')
  }
  function quickLog() {
    app.hinted()
    settings('Capture')
  }

  /** What is being renamed or made, also if it changes meanwhile. */
  let naming = $state.raw<Named>()
  function name(named: Named) {
    naming = named
    show('rename')
  }
  function rename() { if (app.page) name({ path: app.page.path, note: app.page }) }

  let headings = $state.raw({ all: [] as Heading[], now: 0 })
  /** The headings on this page or in a note that it shows, without those of a note shown in it. */
  function outline(sheet: HTMLElement, through?: Node): Heading[] {
    const parts = [...sheet.querySelectorAll<HTMLElement>(app.reading ? ':is(h1, h2, h3, h4, h5, h6):not(:scope .embed *, .from *)' : '.md-heading')]
    if (through) {
      // A quote needs only the headings up to its first word. Comparing positions can walk thousands of siblings each time.
      let from = 0, to = parts.length
      while (from < to) {
        const middle = (from + to) >> 1
        if (through.compareDocumentPosition(parts[middle]) & Node.DOCUMENT_POSITION_FOLLOWING) to = middle
        else from = middle + 1
      }
      parts.length = from
    }
    return parts.map(part => ({ part, ...app.reading ? { name: part.textContent.trim(), level: Number(part.tagName[1]) }
      : { name: plain(part.textContent.slice(0, 1000)), level: part.firstElementChild!.textContent.length } })).filter(one => one.name)
  }

  /** Lets the owner choose a heading of the open note. */
  function contents() {
    const sheet = (app.reading ? reader : editor)?.sheet()
    if (!sheet) return // the preview is still on its way
    const all = outline(sheet)
    if (!all.length) return app.say('This note has no headings.')
    const { top } = sheet.closest('article, .scroll')!.getBoundingClientRect()
    headings = { all, now: Math.max(0, all.findLastIndex(({ part }) => part.getBoundingClientRect().top < top + 32)) }
    show('headings')
  }

  /** Add headings above this one only until the link leads here. */
  function sectionLink(all: Heading[], to: Heading) {
    let part = ''
    for (let i = all.indexOf(to); i >= 0; i = all.findLastIndex((one, j) => j < i && one.level < all[i].level)) {
      part = '#' + inLink(all[i].name) + part
      const is = isHeading(part.slice(1))
      if (all.find(h => is(h.level, inLink(h.name))) === to) return part
    }
    return null
  }

  /** What is chosen now, as the menu takes that away. */
  function quoteCommand(): Command | undefined {
    const view = app.reading ? reader : editor, sheet = view?.sheet(), chosen = view?.copied()
    if (!sheet || !chosen?.text.trim()) return
    const { start, text } = chosen, embed = (start instanceof Element ? start : start.parentElement)?.closest<HTMLElement>('.embed')
    const source = embed ? app.store.all().find(one => one.path === embed.dataset.from) : about
    if (!source) return
    const all = outline(embed ?? sheet, start), heading = all.at(-1)
    const part = embed?.firstElementChild?.getAttribute('data-note')?.match(/#.*/)?.[0] ?? (heading && (heading !== all[0] || heading.name !== titleOf(source)) && sectionLink(all, heading))
    return { key: '>', name: 'Copy a quote with a link', quick: true, run: () => copyLink(source, part, text) }
  }

  /** The whole path, as for a pin, since the link can go in any note. Part is null if no link can lead to that heading. */
  async function copyLink(page: Note | undefined, part?: string | false | null, quote = '') {
    const note = page && app.store.note(page.id)
    if (!note || note.trashed !== undefined) return app.say('This note is no longer on this device.')
    const to = shortest(note.path, PINNED, app.store.all())
    if (!to) return app.say('A wiki link cannot use # | [ or ] in a name. Use a Markdown link instead.')
    if (part === null && !quote) return app.say('Another heading before this one has the same name, and a link would lead there. Rename one of them first.')
    const label = !part && labelOf(note)
    const link = `[[${to}${part || (label ? '|' + label : '')}]]`
    try {
      await navigator.clipboard.writeText(quote && quote.replace(/^/gm, '> ') + '\n\nFrom ' + link || link)
      app.say(`Copied ${link}`)
    } catch { app.say('This browser does not let Logbook copy.') }
  }

  /** Gives the words to another app, such as a message to somebody. */
  function share() {
    if (about) navigator.share({ title: titleOf(about), text: textOf(about) }).catch(error => { if (error.name !== 'AbortError') app.say('This browser could not share the text.') })
  }

  /** In a narrow window the list can be in front of the page. */
  const front = () => { if (!inFront) flushSync(() => app.toggleRail()) }

  /** Puts back what was in sight when nothing had moved for a moment. */
  let stay: (() => void) | undefined
  let rest: ReturnType<typeof setTimeout> | undefined
  let tall = innerHeight, across = innerWidth
  let moving: 'window' | 'page' | undefined
  const keepSight = (lower?: number) => { stay = app.reading ? reader?.keep() : editor?.keep(lower, across !== innerWidth) }
  function look() {
    if (moving !== 'window') stay = undefined
    clearTimeout(rest)
    rest = setTimeout(settled, 200)
  }
  function settled() {
    moving = undefined
    if (innerHeight === tall && innerWidth === across) keepSight() // else it moves, and says so in a moment
  }
  // A swipe can end just before a phone folds. Scrolling the caret into view also fires scrollend.
  function scrolled() {
    if (moving === 'window') moving = undefined
    else if (moving === 'page' || app.reading) { clearTimeout(rest); settled() }
  }
  const lookAnew = () => { if (moving === 'window') moving = undefined; look() }
  $effect(() => { void app.page; void app.reading; lookAnew() })
  // The list can change the width of the page before the last scroll has settled.
  $effect.pre(() => {
    void app.rail
    if (!stay) untrack(() => keepSight())
    void tick().then(() => stay?.())
  })
  /** Another window takes some of the room, or the keyboard of a phone comes up. Every line can break somewhere else then. */
  function resized() {
    const before = tall, at = document.activeElement
    if (!stay) keepSight(before - innerHeight)
    tall = innerHeight, across = innerWidth
    moving = 'window'
    stay?.()
    look()
    if (!at?.closest('aside, dialog')) return
    // Each list looks after its chosen row, unless the owner scrolled away.
    const { top, bottom } = at.getBoundingClientRect()
    if (top > 0 && bottom <= before) at.scrollIntoView({ block: 'nearest' })
  }

  /** When the app goes away, it keeps where the owner is, to open there again. With the list in front there is no such place. */
  function left() {
    const listed = !wide.current && app.show === 'list'
    if (!document.hidden || !app.open || app.scope !== 'all' || app.reading && !listed && !reader?.sheet()) return
    const at = listed ? '' : app.reading ? app.depth() && app.firstLine?.() || 0
      : Math.max(0, (editor?.sight(true)?.at ?? 0) - 16) // the caret can be at the very end
    remember('place', `${app.open} ${at}`)
  }

  /** The heading comes to the top. While writing, the caret goes to the end of it, or its whole section is selected. */
  function goTo(to: Heading, whole = false) {
    const { part, level } = to
    if (!part.isConnected) return contents() // somebody else changed the note in the meantime
    front()
    lookAnew() // The keyboard can change height again before the scroll tells us where we went.
    if (app.reading) {
      const range = document.createRange()
      range.selectNodeContents(part)
      app.step()
      reader?.match({ range, at: 0 })
      return reader?.go(part)
    }
    if (whole) {
      const all = outline(editor!.sheet()), next = all.slice(all.findIndex(one => one.part === part) + 1).find(one => one.level <= level)?.part
      editor!.selectSection(part, next)
    } else editor?.focus(editor.placeOf(part) + part.textContent.length)
    part.scrollIntoView()
    // A heading can be taller than the space above the keyboard. Its last line has the caret.
    if (!whole && part.getBoundingClientRect().bottom > part.closest('.scroll')!.getBoundingClientRect().bottom) part.scrollIntoView({ block: 'end' })
  }

  /** When an agent made the change that led to the history. */
  let since = $state<number>()
  let change = $state<Edit>()
  app.past = at => {
    since = at
    if (app.page) show('history')
  }

  /** The menu of one row in the list. */
  let spot = $state.raw({ row: { path: '', depth: 0 } as Row, name: '', x: 0, y: 0 })
  // The old name can come back on something else. Keep the menu under the finger,
  // or Chrome sends the tap to the row behind it.
  let rowProblem = $state('')
  $effect(() => {
    if (panel === 'row' && !rowProblem) rowProblem = app.rowProblem(spot.row)
  })

  const forRow: Command[] = $derived.by(() => {
    const { path, note, empty } = spot.row
    const change = { key: 'm', name: 'Rename or move', run: () => name({ path, note, row: true }), keys: 'f2' }
    if (note) return [change, linkCommand(note), { key: 'u', name: pinName(note), run: () => pin(note) }, { key: 'y', name: 'History', run: () => { if (app.visit(note.path) && app.page?.id === note.id) app.past() } }, { key: 'd', name: 'Move to trash', run: () => app.trash(note).then(keepKeys), keys: 'delete' }]
    const logs = within(app.store.server.logs, path)
    const known = untrack(() => app.folderNotes(path)) // as they were when the menu opened
    return [
      { key: 'n', name: 'New note in this folder', run: () => { app.into = path; app.create() } },
      { key: 'g', name: 'New folder in this folder', run: () => name({ path, make: true, row: true }) },
      ...logs ? [] : [change],
      // Notes everywhere show what is in assets.
      ...logs || same(path) === 'assets' && !empty ? [] : [{ key: 'd', name: empty ? 'Remove this folder' : 'Move to trash', run: () => app.trashFolder(path, known), keys: 'delete' }],
    ]
  })
  const rowCommands = $derived(rowProblem ? forRow.map(one => ({ ...one, run: () => app.say(rowProblem) })) : forRow)

  // A sync can move a row while a finger is down. Chrome sends the click to
  // whichever button took its place, even the dots of a different note.
  let touched: { id: number; button: HTMLButtonElement } | undefined
  function touchRow(event: PointerEvent) {
    const button = event.pointerType === 'touch' && (event.target as Element).closest<HTMLButtonElement>('li button')
    touched = button ? { id: event.pointerId, button } : undefined
  }
  function tapRow(event: MouseEvent) {
    if (!touched || !(event instanceof PointerEvent) || event.pointerId !== touched.id || event.pointerType !== 'touch') return
    const { button } = touched
    touched = undefined
    if (button.contains(event.target as Node)) return
    event.preventDefault()
    event.stopPropagation()
    if (button.isConnected) button.click()
  }

  /** From the button, the right button of the mouse, a long press on Android or the menu key. */
  function rowMenu(event: MouseEvent, row: Row, name: string) {
    event.preventDefault()
    const from = event.target as Element, at = from.getBoundingClientRect() // Enter on the button has no place of its own
    rowProblem = ''
    spot = { row, name, x: event.clientX || at.left, y: event.clientY || at.bottom }
    from.closest('li')!.querySelector<HTMLElement>('.row')!.focus() // the button is hidden by then, and the keys come back here
    show('row')
  }

  /** Up and down include the folders. F2 and Delete do what they do in the menu of the row. */
  function rowKeys(event: KeyboardEvent, row: Row) {
    const key = pressed(event)
    if (key === 'arrowdown' || key === 'arrowup') return run(event, () => {
      const here = (event.target as Element).closest('li')!
      const button = (key === 'arrowdown' ? here.nextElementSibling : here.previousElementSibling)?.querySelector<HTMLButtonElement>('.row')
      button?.scrollIntoView({ block: 'nearest' })
      button?.focus({ preventScroll: true })
      if (button?.value) app.select(button.value, button.closest('.pin') ? 'pin' : 'result', true)
    })
    if (app.quick || key !== 'f2' && key !== 'delete') return
    event.preventDefault() // also if the row has no such command, or F2 would rename the open note
    if (event.repeat) return
    spot = { ...spot, row }
    forRow.find(one => one.keys === key)?.run()
  }

  // Moving a row after an agent edits or renames a note can leave F2 on the open note instead.
  $effect.pre(() => {
    void app.list
    const button = document.activeElement
    if (button instanceof HTMLButtonElement && button.matches('li[data-row] > button')) void tick().then(() => {
      if (button.isConnected && document.activeElement === document.body) button.focus()
    })
  })

  /** The row of the open note may be far down, where no row is yet. */
  const toRow = () => (document.getElementById(app.row) ?? document.querySelector<HTMLElement>('.row'))?.focus()

  /** The row that had the keys may be gone. This is not for a folder, which can take a while, or one more
   *  Delete would hit the open note. */
  function keepKeys() {
    flushSync()
    if (document.activeElement === document.body) toRow()
  }

  function pin(note: Note | undefined) {
    app.pin(note)
    keepKeys()
  }

  /** Another list, which may be hidden. The row that had the keys may not be in it. */
  const scope = (to: Scope) => { app.setScope(to); app.showList(); keepKeys() }
  const order = () => { app.toggleTree(); app.showList(); keepKeys() }

  /** A dialog that never opened must not keep the keys. */
  async function loadPanel<T>(what: 'tasks' | 'history', part: Promise<T>) {
    const id = untrack(() => app.page?.id)
    const stop = untilNext(event => {
      if (panel === what) panel = null
      else if (what === 'history' && change) change = undefined
      else return
      if (event instanceof KeyboardEvent && event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
      }
    })
    const loaded = await part.finally(stop).catch(() => null)
    // A sync can remove this note and open the next one while History loads.
    if (loaded && (what !== 'history' || id && app.page?.id === id)) return loaded
    if (panel === what || what === 'history' && change) {
      const gone = 'The note you chose is no longer open.'
      if (change) change.problem(loaded ? gone : 'Logbook could not load History. Try again in a moment.')
      else if (loaded) app.say(gone)
      else app.missingPart(what === 'tasks' ? 'Open tasks' : 'History')
      closed()
    }
    return { default: null }
  }

  /** The keys go on in the note, or at a row in the list. */
  function closed(path?: string) {
    if (change) {
      const { row } = change
      change = undefined
      flushSync()
      return row.focus()
    }
    if (panel === 'headings') headings = { all: [], now: 0 } // one heading can keep the whole preview alive
    panel = null
    flushSync()
    if (touch) return opener?.focus() // in the note, the keyboard would open
    const at = path && (naming?.note ? document.getElementById(rowId(naming.note.id, spot.row.pin)) : document.querySelector<HTMLElement>(`.row[title="${CSS.escape(path)}"]`))
    if (at) at.focus()
    if (at && document.activeElement === at) return // the list can be behind the page by now
    // When the browser itself has closed a dialog, Chrome gives the note the focus without a caret, and typing does nothing.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    app.focusEditor()
    keepKeys() // in a narrow window the note can be behind the list
  }

  /** What somebody shared becomes a note, and stays where it is on the screen. An article is there to read. */
  function save(text = app.shared!.text) {
    const id = app.type(text)
    if (!id) return
    app.become(id)
    app.reading = app.reads
  }
  const article = $derived(ARTICLE.exec(app.shared?.text ?? ''))
  /** Keep both ends of a long name, so its extension and last digits are still visible. */
  const sent = $derived.by(() => {
    const files = app.shared?.files ?? []
    if (files.length > 3) return `${files.length} files`
    return files.map(({ name }) => name.replace(/^(.{36}).{2,}(.{23})$/su, '$1…$2')).join(', ')
  })

  function run(event: KeyboardEvent, act: () => unknown) {
    event.preventDefault()
    act()
  }

  /** What the button in the message does. It is gone afterwards, so the keys go on in the note. On a touch screen that would open the keyboard. */
  function act() {
    app.toast?.act?.()
    flushSync()
    if (!touch && document.activeElement === document.body) app.focusEditor()
  }

  /** Undo finds nothing more that was typed here. What was done last may have an Undo of its own, and that can be the only way back. */
  function stuck(foreign: boolean) {
    const path = app.page?.path
    if (app.toast?.label === 'Undo') act()
    else if (foreign) app.say('These lines have changed since, so Undo stops here.', 'Open the history', app.quick || !path ? undefined : () => { if (app.visit(path)) app.past() })
  }

  /** The browser finds words in the note, and not also in the list. */
  let finding = $state(false)
  /** When a letter was typed where no text is. */
  let typed = -Infinity

  function keys(event: KeyboardEvent) {
    const key = pressed(event)
    finding = key === 'mod+f'
    if (event.isComposing || event.defaultPrevented || app.phase !== 'ready') return
    const at = event.target as Element
    if (key === 'mod+z' && app.toast?.label === 'Undo' && (panel === 'tasks' || !panel && !at.closest('textarea, input'))) return run(event, act)
    if (panel) return
    const move = () => {
      if (at.matches('.more')) (at.previousElementSibling as HTMLElement).focus() // or the keys stay there, and Delete hits that note
      app.move(key.endsWith('arrowdown') ? 1 : -1)
      if (!wide.current) keepKeys() // the list covers the note until Enter
    }
    // Each edit invalidates commands. Keep this check in sync with the shortcuts above, except the editor’s Tab.
    const command = (key === 'f2' || key.startsWith('mod+')) && commands.find(one => one.keys === key)
    if (command) run(event, command.run)
    else if (key === 'mod+k') run(event, () => show('menu'))
    else if (key === 'mod+a' && reader && inFront && !at.closest('textarea, input:not([type=checkbox])')) run(event, reader.selectAll)
    else if (key === 'mod+s') run(event, () => app.shared ? save() : app.retry()) // all else is saved already, so it only hurries
    else if (/^alt\+arrow(up|down)$/.test(key)) run(event, move)
    else if (count && (key === 'f3' || key === 'mod+g')) run(event, () => step(1))
    else if (count && (key === 'shift+f3' || key === 'mod+shift+g')) run(event, () => step(-1))
    else if (count && key === 'escape') run(event, () => { app.result = undefined })
    else if (key === 'escape' && app.page && app.reading !== app.reads) run(event, preview)
    else if (key === 'escape' && app.quick) run(event, leave)
    else if (key === 'escape' && history.state?.entry && app.scope === 'log') run(event, () => history.back())
    else if (!at.closest('textarea, input, button:not(.row)')) {
      const writes = writing && !app.fromShare // somebody who has clicked a log goes on in its text
      if (event.key === '?' && !writes && inFront && event.timeStamp - typed > 2000) run(event, () => show('menu')) // but not in a sentence, or its next letters are commands
      else if (key === 'enter' && app.reading && !at.closest('.row, a, summary')) run(event, preview)
      else if (key === 'enter' && at.id === app.row && wide.current) run(event, () => app.focusEditor()) // it is open already, so this goes into it
      else if (/^arrow(up|down)$/.test(key) && !at.closest('article, pre')) run(event, move)
      else if (/^(shift\+)?.$/u.test(key)) {
        if (!writes && key !== ' ') typed = event.timeStamp
        if (!writes || key === ' ' && at !== opener) return // a row that was not pressed yet takes Space for itself
        front()
        app.focusEditor()
      }
    }
  }

  let adding = Promise.resolve()
  function add(files: File[]) {
    // A small paste can finish before a larger drop. Closing waits for both.
    adding = Promise.all([adding, keep(files)]).then(() => {})
  }
  const bring = () => app.say('Import a ZIP in Settings or copy the notes into Logbook’s folder on the server.', 'Show where', app.quick ? undefined : () => settings())

  /** The files are kept on this device first. Then the note gets the links. */
  async function keep(files: File[]) {
    if (files.length > 1 && files.every(file => isNote(file.name))) return bring()
    if (app.fixed()) app.create()
    const at = document.activeElement, place = app.quick ? undefined : editor?.at()
    const links = await app.addFiles(files)
    if (!links.length) return
    if (app.fixed()) app.create()
    // The next letters may already belong to the search or another field.
    const follow = inFront && document.activeElement === at && at !== search
    if (follow) {
      app.reading = false
      app.focusEditor()
    }
    editor?.link(links, follow, place)
  }

  // A picture that is dragged from this page itself is not a new one.
  let ours = false
  function drop(event: DragEvent) {
    if (!event.dataTransfer?.types.includes('Files')) return
    event.preventDefault() // or the browser would leave Logbook to open it
    const files = [...event.dataTransfer.files]
    if (app.opening || !(event.target as Element).closest('main')) event.dataTransfer.dropEffect = 'none' // a row or a dialog takes none
    else if (event.type !== 'drop' || ours || !files.length || app.phase !== 'ready') return
    else if ([...event.dataTransfer.items].some(item => item.webkitGetAsEntry()?.isDirectory)) bring()
    else void add(files)
  }

  /** Words that are dragged into the search are looked for. The browser would also take them out of the note. */
  function dropWords(event: DragEvent) {
    const words = event.dataTransfer?.getData('text/plain')
    if (!words) return
    event.preventDefault()
    app.find(words.trim().replace(/\s+/g, ' '))
    search!.focus()
  }

  function searchKeys(event: KeyboardEvent) {
    if (event.isComposing) return
    if (event.key === 'Enter') run(event, () => app.found())
    else if (event.key === 'Escape') run(event, () => { if (app.query) app.find(''); else { front(); app.focusEditor() } })
    else if (event.key === 'ArrowDown') run(event, () => app.move(1))
    else if (event.key === 'ArrowUp') run(event, () => app.move(-1))
  }

</script>

<svelte:document onvisibilitychange={left} />
<svelte:window onresize={resized} onwheel={() => { moving = 'page' }} onfocusin={event => { const at = event.target as Element; if (!at.closest('dialog')) last = at; app.focused = at.closest('li')?.dataset.row }} onfocus={() => { finding = false; offer() }} onpointerdowncapture={event => { moving = 'page'; held = event.timeStamp - offered < 1000 }} onmousedowncapture={early} onmousedown={leaveKeys} onclickcapture={clicked} onkeydowncapture={early} onkeydown={keys} ondragovercapture={early} ondragover={drop} ondropcapture={early} ondrop={drop} ondragstart={() => { ours = true }} ondragend={() => { ours = false }}
  onpopstate={() => { if (app.back() && panel) closed() }} /><!-- what is open was about the note that Back leaves -->
<input bind:this={picker} type="file" multiple hidden
  onclick={() => { app.picking = true }} oncancel={() => { app.picking = false }}
  onchange={() => { app.picking = false; add([...picker!.files!]); picker!.value = '' }}>

{#if app.phase === 'sign-in'}
  <SignIn {app} />
{:else if app.phase === 'broken'}
  <main class="broken">
    <h1>Logbook cannot open its storage</h1>
    <p>This browser did not let it. A private window or a full disk are the usual reasons. Your synced notes are safe on the server.</p>
    <button class="button main" onclick={() => location.reload()}>Try again</button>
  </main>
{:else if app.phase === 'ready'}
  <div class={['app', { norail: !app.rail, told: app.toast }]} data-show={wide.current ? undefined : app.show}>
    <aside aria-label="Notes" inert={finding} onpointerdown={touchRow} onpointercancel={() => { touched = undefined }} onclickcapture={tapRow}>
      <div class="find">
        <div class="field dawn">
          <input bind:this={search} type="search" placeholder={app.scope === 'log' ? 'Search the logs' : 'Search all notes'} aria-label="Search"
            enterkeyhint="search" autocomplete="off" spellcheck="false" value={app.query} oninput={event => app.find(event.currentTarget.value)} onkeydown={searchKeys} ondrop={dropWords}>
        </div>
        <button class="icon wide" aria-label="New note" title="New note" onclick={() => app.create()}><Icon name="plus" /></button>
      </div>
      <div class="scopes" role="group" aria-label="Which notes">
        <button aria-pressed={app.scope === 'log'} onclick={() => scope('log')}>Logs <span>{app.counts.log}</span></button>
        <button aria-pressed={app.scope === 'all'} onclick={() => scope('all')}>Notes <span>{app.counts.all}</span></button>
        {#if app.query}<span class="found" role="status">{app.elsewhere.length ? `${app.elsewhere.length} in Notes` : `${app.list.length} found`}{app.searchComplete ? '' : ' so far'}{#if app.result}<span class="hidden">, {titleOf(app.result.note)} {placeOf(app.result.note)}</span>{/if}</span>
        {:else if app.scope === 'all'}
          {#if app.tree && !app.quick}<button class="icon" aria-label="New folder" title="New folder" onclick={() => name({ path: '', make: true })}><Icon name="folder" /></button>{/if}
          <button class="icon" aria-label="Latest first" title="Latest first" aria-pressed={!app.tree} onclick={order}><Icon name="clock" /></button>{/if}
      </div>
      {#if app.rows?.length}<Tree {app} rows={app.rows} onmenu={rowMenu} onkey={rowKeys} />{:else}<List {app} onmenu={rowMenu} onkey={rowKeys} onfiles={() => settings('Files')} />{/if}
      {#if app.hint && wide.current && app.scope === 'log' && app.rail}<Hint {app} onsetup={quickLog} />{/if}
      <footer>
        {#if !app.quick}<button class="icon" aria-label="Settings" title="Settings" onclick={() => settings()}><Icon name="gear" /></button>{/if}
        <span class="sync">{app.failed ? 'Not saved' : app.progress ? `Getting notes, ${app.progress.done} of ${app.progress.all}`
          : app.sync === 'offline' ? `No connection${app.counts.waiting ? `, ${app.counts.waiting} waiting` : app.complete ? '' : ', some notes are missing'}`
          : app.sync === 'signed-out' ? 'Signed out'
          : !app.complete ? 'Getting notes'
          : app.counts.waiting ? `${app.counts.waiting} waiting to sync` : app.typing || app.typed || app.keeping ? 'Saving' : app.loaded ? 'Synced' : ''}</span>
        {#if app.update && !app.shared && !app.keeping}<button class="link" onclick={() => app.update?.()}>Update</button>{/if}
        <button class="icon narrow" aria-label="Commands" onclick={() => show('menu')}><Icon name="more" /></button>
        <button class="icon main narrow" aria-label="New note" onclick={() => app.create()}><Icon name="plus" /></button>
      </footer>
    </aside>

    <main onscrollcapture={look} onscrollendcapture={scrolled} onselectionchange={lookAnew}>
      <header class={{ stepping: count > 1 }}>
        <button class="icon" aria-label={app.rail ? 'Hide or show the list' : 'Show the list'} title="List" onclick={() => app.toggleRail()}>
          <span class="wide"><Icon name="rail" /></span><span class="narrow"><Icon name="list" /></span>
        </button>
        <button class="path" title="Rename or move (F2)" disabled={!app.page || app.quick} onclick={rename}><span>{called[0]}</span><span>{called[1]}</span></button>
        <span class="matches" role="status">{count > 1 ? `${current + 1} of ${count}${matches.length > LIMIT ? '+' : ''}` : ''}</span>
        <div class="steps" hidden={count < 2}>
          <button class="icon" aria-label="Previous match" title="Previous match ({label('mod+shift+g')})" onclick={() => step(-1)}><Icon name="up" /></button>
          <button class="icon" aria-label="Next match" title="Next match ({label('mod+g')})" onclick={() => step(1)}><Icon name="down" /></button>
        </div>
        {#if count < 2}
          <span class="words idle">{label('mod+k')} for commands</span>
          {#if words}<span class="words">{words} {words === 1 ? 'word' : 'words'}</span>{/if}
        {/if}
        <span class="state">
          <!-- The list says it too, if it is beside the note. -->
          <span class={{ hidden: wide.current && app.rail }} aria-live="polite">{app.sync === 'offline' ? 'No connection' : ''}</span>
          <span aria-live="polite">{#if app.status.agent}<button class="status link calm" title="See what changed" onclick={() => app.past(app.page!.modified)}>{app.status.text}</button>{/if}</span>
          {#if !app.status.agent}<span class={['status', { bad: app.status.bad, calm: app.status.text === 'Synced' }]} role={app.status.bad ? 'alert' : undefined}>{app.status.text}</span>{/if}
        </span>
        <button class="icon" aria-label={app.reading ? 'Edit' : 'Preview'} title="{app.reading ? 'Edit' : 'Preview'} ({label('mod+e')})" disabled={!app.page} onclick={preview}><Icon name={app.reading ? 'write' : 'read'} /></button>
        <button class="icon" aria-label="Commands" title="Commands ({label('mod+k')})" onpointerdown={event => event.preventDefault()} onclick={() => show('menu')}><Icon name="more" /></button>
      </header>

      {#if app.failed}
        <div class="notice bad" role="alert"><p>This device did not save the last change. Its storage may be full. Keep this window open.</p>
          <button class="button" onclick={() => app.retry()}>Try again</button><button class="button" onclick={() => app.download()}>Download</button></div>
      {:else if app.stale && !app.shared && !app.keeping}
        <div class="notice" role="alert"><p>Logbook was updated in another window.</p><button class="button" onclick={app.reload}>Reload</button></div>
      {:else if app.sync === 'signed-out'}
        <div class="notice"><p>Sign in to sync. Your notes stay on this device.</p><button class="button" onclick={() => { app.phase = 'sign-in' }}>Sign in</button></div>
      {:else if app.sync === 'other-vault'}
        <div class="notice bad" role="alert"><p>This address has another notebook now, so nothing is sent to it. Sign out in {app.quick ? 'the Settings of a full window' : 'Settings'} to start with the new one.</p>
          {#if app.counts.waiting}<button class="button" onclick={() => app.downloadWaiting()}>Download what was not sent</button>{/if}</div>
      {:else if app.sync === 'trouble'}
        <div class="notice" role="alert"><p>The server has a problem, so your changes are only on this device. Logbook keeps trying.</p><button class="button" onclick={() => app.retry()}>Try now</button></div>
      {:else if app.stuck.length}
        <div class="notice bad" role="alert"><p>The server did not take {app.stuck[0]}{app.stuck.length > 1 ? ` and ${app.stuck.length - 1} more` : ''}. This device still has {app.stuck.length === 1 ? 'it' : 'them'}, and Logbook tries again later.</p>
          <button class="button" onclick={() => app.retry()}>Try now</button></div>
      {:else if app.refused.length}
        <div class="notice bad" role="alert"><p>The server refused {app.refused.length === 1 ? app.refused[0].name : `${app.refused.length} files`}{app.refused.every(file => file.refused === 'large') ? ' as too large' : ''}. This device still has {app.refused.length === 1 ? 'it' : 'them'}.</p>
          <button class="button" onclick={() => app.retryFiles()}>Try again</button><button class="button" onclick={() => app.downloadFiles(app.refused)}>Download</button></div>
      {/if}
      {#if app.unreadable}<div class="notice bad" role="alert"><p>{{ large: 'The file of this note is over 2 MB now', read: 'The server may not open the file of this note now' }[app.unreadable] ?? 'The file of this note is not in UTF-8 now'}, so Logbook cannot read it. {app.page && isWaiting(app.page) ? 'What you wrote is still on this device' : 'This is the text it had before'}.</p>
        {#if !app.quick}<button class="button" onclick={() => app.download()}>Download</button>{/if}</div>{/if}
      {#if tooLong}<div class="notice" role="status"><p>Too long to give agents at the start of a conversation. The limit is 3,000 bytes.</p></div>{/if}
      {#if app.shared}<div class="notice"><p>This is not saved yet{sent && `: ${sent}`}.{article ? ' Save keeps it as a note in Clippings.' : ''}</p><button class="button main" onclick={() => save()}>Save</button>
        {#if article}<button class="button" onclick={() => save(clipping({ url: article[1], title: article[2] }))}>Save only the link</button>{/if}</div>{/if}
      {#if app.page?.conflict && !app.fixed()}{#key app.page.id}<Review {app} note={app.page} />{/key}{/if}

      {#if app.reading && app.page}<Preview bind:this={reader} {app} note={app.page} onedit={edit} />{/if}
      <Editor bind:this={editor} bind:answer hidden={!writing} id={app.open} text={app.page ? textOf(app.page) : app.shared?.text ?? ''} atEnd={app.scope === 'log'} oninput={text => app.type(text)} onfiles={add} onlink={follow} oncompose={(wait, interrupts) => app.compose(wait, interrupts)}
        onstuck={stuck} suggest={app.names} known={app.loaded && app.known} />

      {#if app.opening}
        <div class="notice" role="status"><p>{app.opening.text}</p><button class="button" onclick={() => app.create()}>New note</button></div>
      {:else if !app.reading}
      <!-- Above the keyboard on a touch screen. The buttons must not take the focus, or the keyboard would close. -->
      <div class="tools" role="toolbar" aria-label="Editing" tabindex="-1" onpointerdown={event => event.preventDefault()}>
        <div class="most">
          <div class="strip">
            {#each TOOLS as [name, icon, run] (name)}<button class="icon" aria-label={name} onclick={run}><Icon name={icon} /></button>{/each}
          </div>
          {#if answer}<button class="answer" aria-label={`Insert ${answer}`} onclick={() => editor?.insertAnswer()}>= {answer}</button>{/if}
        </div>
        {#if editor?.redoes()}<button class="icon redo" aria-label="Redo" onclick={() => editor?.undo(true)}><Icon name="redo" /></button>{/if}
        <button class="icon" aria-label="Undo" onclick={() => editor?.undo()}><Icon name="undo" /></button>
        <button class="icon main" aria-label="New note" onclick={() => app.create()}><Icon name="plus" /></button>
      </div>
      {/if}
    </main>
  </div>
  {#if panel === 'settings'}<Settings {app} {section} onclose={one => { if (one) change = one; else closed() }} />
  {:else if panel === 'rename' && naming}<Rename {app} named={naming} onclose={path => closed(naming?.row ? path : undefined)} />
  {:else if panel === 'headings'}
    <Headings all={headings.all} now={headings.now} writing={!app.reading} onclose={(to, how) => {
      const { all } = headings
      closed()
      if (to) how === 'copy' ? copyLink(about, sectionLink(all, to)) : goTo(to, how === 'select')
    }} />
  {:else if panel === 'tasks'}
    {#await loadPanel('tasks', import('./Tasks.svelte')) then { default: Tasks }}<Tasks {app} onclose={() => { closed(); reader?.arrive() }}>{@render message()}</Tasks>{/await}
  {:else if panel === 'row'}<Menu commands={rowCommands} {spot} onclose={() => { panel = null }} />
  {:else if panel === 'menu'}<!-- What is above the keyboard is not here too. --><Menu commands={touch ? commands.filter(one => !'#st=bi`a'.includes(one.key)) : commands} onclose={() => { panel = null; quote = undefined; if (!touch && document.activeElement === opener) app.focusEditor() }} />{/if}
  {#if panel === 'history' || change}
    {#await loadPanel('history', import('./History.svelte')) then { default: History }}
      <History {app} at={change?.at ?? since} onclose={() => closed()} onrestore={change && (() => { change = undefined; closed() })} />
    {/await}
  {/if}
{/if}

{#if panel !== 'tasks'}{@render message()}{/if}
{#snippet message()}
<!-- The box is always there, or a screen reader would not say what comes into it. -->
<div class="says" role="status">
  {#if app.toast}
    <!-- svelte-ignore a11y_no_static_element_interactions (it only waits) -->
    <div class="toast" onpointerenter={() => app.linger(true)} onpointerleave={event => app.linger(event.currentTarget.contains(document.activeElement))}
      onfocusin={() => app.linger(true)} onfocusout={() => app.linger(false)}><span>{app.toast.text}</span>{#if app.toast.act}<button class="link" onclick={act}>{app.toast.label}</button>{/if}</div>
  {/if}
</div>
{/snippet}

<style>
  .app { display: grid; grid-template-columns: min(50%, clamp(14rem, 34vw, 17.5rem)) minmax(0, 1fr); height: 100dvh; padding-inline: env(safe-area-inset-left) env(safe-area-inset-right); }
  /* With larger text, icons that share a line would push each other out of the window. */
  .scopes, main > header, .tools { --control: var(--tool); }
  .norail aside { grid-area: 1 / 1; visibility: hidden; content-visibility: hidden; } /* with display: none, the list would lose its place and all of its rows */
  @supports (content-visibility: hidden) { .norail aside > :global(nav) { visibility: visible; } }
  .norail main { grid-area: 1 / 1 / auto / -1; }
  aside { container-type: size; display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--surface); border-inline-end: 1px solid var(--line); padding-top: env(safe-area-inset-top); }
  main { container-type: inline-size; display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--background); padding-top: env(safe-area-inset-top); }

  .find { display: flex; gap: 0.25rem; padding: 0.5rem 0.5rem 0.25rem 0.75rem; }
  .field { flex: 1; min-width: 0; }
  .field input { height: calc(var(--control) - 2px); }
  .field input::-webkit-search-cancel-button { filter: grayscale(1); }
  .scopes { display: flex; gap: 1rem; min-height: calc(var(--control) + 0.5rem); padding: 0.25rem 0.5rem 0.25rem 1rem; border-bottom: 1px solid var(--line); }
  .scopes button:not(.icon) { color: var(--secondary); border-bottom: 2px solid var(--unseen); margin-bottom: -0.3125rem; }
  .scopes button span { font: 0.75rem var(--mono); }
  @media (hover: hover) { .scopes button:not([aria-pressed="true"]):hover, .path:hover { color: var(--heading); } }
  .scopes button[aria-pressed="true"]:not(.icon) { color: var(--accent); font-weight: 600; border-bottom-color: var(--accent); }
  .scopes .icon { margin-inline-start: auto; }
  .scopes .icon + .icon { margin-inline-start: -1rem; }
  .found { margin: auto 0.5rem auto auto; font-size: 0.75rem; color: var(--secondary); }
  footer { display: flex; align-items: center; gap: 0.25rem; min-height: calc(var(--control) + 0.5rem); padding: 0 0.75rem 0 0.5rem; border-top: 1px solid var(--line); padding-bottom: env(safe-area-inset-bottom); }
  .sync { flex: 1; font-size: 0.75rem; color: var(--secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* At large type sizes the counts can wrap onto the first note. */
  @container (width < 14rem) {
    .find, footer { --control: var(--tool); }
    .find { padding: 0.25rem 0.25rem 0.125rem 0.5rem; }
    .scopes { flex-shrink: 0; gap: 0.375rem; padding: 0 0.25rem; }
    .scopes button:not(.icon) { margin-bottom: -1px; line-height: 1.2; }
    .scopes .icon + .icon { margin-inline-start: -0.375rem; }
    footer { min-height: var(--control); }
  }
  /* Leave a search result above the keyboard when the phone is on its side. */
  @container (height < 13rem) {
    .find, .scopes, footer { --control: min(var(--tool), 44px); min-height: var(--control); }
    .find { padding-block: 2px 0; }
    .scopes { padding-block: 0; }
    .scopes button:not(.icon) { margin-bottom: -1px; }
  }

  main > header { position: relative; display: flex; align-items: center; gap: 0.5rem; padding: 0.25rem 0.5rem; min-height: calc(var(--control) + 0.5rem); }
  .path { flex: 1; min-width: 0; min-height: var(--control); display: flex; align-items: center; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 0.75rem var(--mono); color: var(--secondary); }
  .path span { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .path span:first-child { flex-shrink: 9999; } /* without room for all of it, the folders go before the name */
  .path:disabled { opacity: 1; pointer-events: none; }
  .state { display: grid; justify-items: end; line-height: 1rem; }
  .matches:empty { position: absolute; }
  .matches { font-variant-numeric: tabular-nums; }
  .steps:not([hidden]) { display: flex; }
  .state, .words, .matches { font-size: 0.75rem; color: var(--secondary); white-space: nowrap; }
  .words { margin-inline-end: 0.5rem; }
  main:has(:global(textarea:focus)) .idle, main:not(:has(:global(textarea:focus))) .idle ~ .words { display: none; }
  [aria-pressed="true"].icon { color: var(--accent); }
  .status.bad { color: var(--red); font-weight: 600; }
  .status.link { max-width: min(10rem, 30cqi); overflow: hidden; text-overflow: ellipsis; }
  @media (pointer: coarse) { .status.link { padding-inline: 0.5rem; margin-inline: -0.5rem; min-height: var(--control); } }
  @media (forced-colors: active) { [aria-pressed="true"].icon { forced-color-adjust: none; background: Highlight; color: HighlightText; } }

  /* Long file names can otherwise push Save and the note off the screen. */
  .notice { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; padding: 0.5rem var(--side); border-block: 1px solid var(--line); background: var(--surface); max-height: 40dvh; overflow: auto; }
  .notice p { flex: 1 1 16rem; overflow-wrap: anywhere; }
  .notice.bad p { color: var(--red); }
  /* Keep Save beside the names while they scroll, where there is room for both. */
  @container (width >= 10rem) {
    .notice p:has(+ .main:last-child) { flex-basis: 0; }
    .notice .main:last-child { align-self: flex-start; position: sticky; top: 0.5rem; }
  }

  /* A finger moves the buttons sideways where they do not all fit. A long answer has a row of its own. The last buttons do not move for it. */
  .tools { display: none; padding: 0.125rem 0.25rem; padding-bottom: calc(0.125rem + env(safe-area-inset-bottom)); border-top: 1px solid var(--line); background: var(--surface); user-select: none; }
  .most { flex: 1; min-width: 0; display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; }
  .strip { flex: 1 1 0; min-width: min(100%, 3 * var(--control)); display: flex; padding-inline-end: 1rem; overflow-x: auto; overscroll-behavior-x: contain; scrollbar-width: none; mask-image: linear-gradient(to left, transparent, #000 1.25rem); }
  /* At the end of the strip, keep the same button under the finger when Redo goes away. */
  .tools:not(:has(.redo)) .strip { padding-inline-end: calc(1rem + var(--control)); }
  .strip .icon:focus-visible { outline-offset: -2px; }
  .answer { min-height: 2.25rem; max-width: calc(100% - 1rem); margin-inline: 0.5rem; padding: 0 0.625rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 0.875rem var(--mono); color: var(--sea); background: color-mix(in srgb, var(--sea) 12%, transparent); }
  .icon.main { background: var(--accent); color: var(--background); }
  .tools .main { margin-inline-start: 0.5rem; } /* Undo is pressed many times */
  @media (pointer: coarse) { .tools { display: flex; } .words.idle { display: none; } }
  .told :global(.scroll) { scroll-padding-bottom: 7.75rem; } /* a message does not lie over what is being written */

  .says { position: fixed; z-index: 2; inset-inline: 1rem; bottom: calc(4.5rem + env(safe-area-inset-bottom)); width: fit-content; max-width: calc(100vw - 2rem); margin-inline: auto; }
  .toast { display: flex; gap: 1rem; align-items: center;
    min-height: var(--control); padding: 0.375rem 1rem; background: var(--raised); color: var(--heading); border: 1px solid var(--border); box-shadow: 0 0.5rem 1.5rem rgb(0 0 0 / 0.2); }
  .toast span { min-width: 0; overflow-wrap: anywhere; }
  .toast .link { flex: none; align-self: stretch; margin: -0.375rem -1rem; padding-inline: 1rem; }
  .toast .link:focus-visible { outline-offset: -2px; }

  .broken { height: 100%; display: grid; align-content: center; justify-items: start; gap: 1rem; max-width: 26rem; margin-inline: auto; padding: 1.5rem; }
  .broken h1 { font-size: 1.125rem; }

  @container (max-width: 27rem) {
    /* What went wrong has a row of its own. That all is well does not need one. */
    main > .stepping { flex-shrink: 0; flex-wrap: wrap; gap: 0 0.25rem; padding-inline: 0.25rem; }
    .stepping .path span:first-child { width: 0; }
    .stepping .state { order: 1; flex-basis: 100%; padding-inline-end: 0.75rem; }
    .stepping .calm { display: none; }
  }
  @container (max-width: 30rem) { .words { display: none; } }
  @container (max-width: 22rem) {
    .path span:first-child { width: 0; }
    /* Another digit in the count must not move the arrows under a finger. */
    .stepping .matches { order: 1; flex-basis: 100%; text-align: center; }
  }
  @container (max-width: 16rem) {
    main > header { flex-shrink: 0; flex-wrap: wrap; gap: 0 0.25rem; padding-inline: 0.25rem; }
    .state { order: 1; flex-basis: 100%; padding-inline-end: 0.75rem; }
    .status.link { max-width: 90cqi; }
  }
  .wide, .narrow { display: inline-grid; }
  .narrow { display: none; }
  @media (width < 40em) {
    .wide, .words.words { display: none; }
    [data-show] .narrow { display: inline-grid; }
    .app { grid-template-columns: minmax(0, 1fr); }
    .norail aside { visibility: visible; content-visibility: visible; }
    aside, main { grid-area: 1 / 1; }
    aside { border: 0; background: var(--background); }
    [data-show="page"] aside, [data-show="list"] main { visibility: hidden; }
    /* Hide the contents together, so Chrome need not change the visibility of every row. */
    @supports (content-visibility: hidden) {
      [data-show="page"] aside { content-visibility: hidden; }
      [data-show="page"] aside > :global(nav) { visibility: visible; }
    }
    .tools { display: flex; }
    .notice p:has(+ button + button) { flex-basis: 100%; }
  }
  @media print {
    .app { display: block; height: auto; }
    .app :is(aside, main > header, .notice, .tools), .says { display: none; }
    .app main { display: block; visibility: visible; }
  }
</style>
