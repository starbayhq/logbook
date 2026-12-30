<!-- The note as it reads. Tasks can be ticked and links followed here too. -->
<script lang="ts">
  import { tick } from 'svelte'
  import { address as pathOf, targetOf, type App, type Target } from './lib/app.svelte.ts'
  import { shown as told, sightOf, type From } from './lib/backlinks.ts'
  import { shortDate } from './lib/dates.ts'
  import { placeIn } from './lib/diff.ts'
  import { addresses } from './lib/files.ts'
  import { reveal, texts, unnamed, type Hit } from './lib/hits.ts'
  import { markdown } from './lib/paste.ts'
  import { held } from './lib/keys.ts'
  import { placeOf, textOf, type Note } from './lib/model.ts'
  import { isBlank, isTimed, shownAt, wordAt, type Sight } from './lib/text.ts'

  let { app, note, onedit }: { app: App; note: Note; onedit: (place: number, y: number) => void } = $props()
  const text = $derived(textOf(note))
  let html = $state.raw('')
  let plain = $state<'offline' | 'keep'>()
  let source = $state.raw({ id: '', path: '' }) // the note that goes with the HTML
  const switching = $derived(!plain && !!source.id && source.id !== note.id)
  let page: HTMLElement
  let ready = $state.raw<typeof shown>()
  export function sheet() { return ready?.id === app.open ? page : undefined }
  /** Where the search or Open tasks took us, until the reader chooses another place. */
  let aim: Range | HTMLElement | undefined
  let following = false
  export function match(hit?: Hit, refresh = false) {
    aim = hit?.range
    if (!refresh || following) reveal(page, aim)
  }
  /** The note alone, without the list or what other notes say about it. */
  export function selectAll() {
    if (switching) return
    const all = [...page.childNodes], from = page.querySelector('.from')
    getSelection()!.setBaseAndExtent(page, 0, page, from ? all.indexOf(from) : all.length)
  }
  export function depth(top?: number) {
    if (!plain && shown.id !== app.open) return typeof app.top === 'number' ? app.top : 0
    if (page && top !== undefined) {
      aim = undefined
      page.scrollTop = top
      page.focus({ preventScroll: true }) // and not a heading further down
    }
    return page?.scrollTop ?? 0
  }
  /** What the page shows now. */
  let shown = { id: '', path: '', text: '', complete: false }
  /** What it is to show, which can be the next one before the last one is drawn. */
  let wanted = shown
  /** The notes that it embeds, as they are on the page. */
  let embedded: Note[] = []
  /** What it asked for, and where that is. */
  let asked: [target: string, from: string, path?: string][] = []

  // Before the old note disappears, leave its links and selection behind.
  $effect.pre(() => {
    if (!switching) return
    const selection = getSelection()
    if (selection && page.contains(selection.anchorNode)) selection.removeAllRanges()
    if (page.contains(document.activeElement)) page.focus({ preventScroll: true })
  })

  // Chrome can deliver a whole click to a box that wasn't there when the press began.
  // The first resize notification comes after layout, just before paint.
  let laidOut = Infinity
  $effect(() => {
    if (!ready || !html.includes(' data-at=')) return
    void app.show // Back can leave the same page behind the list.
    laidOut = Infinity
    const firstLayout = new ResizeObserver(() => {
      laidOut = performance.now()
      firstLayout.disconnect()
    })
    firstLayout.observe(page)
    return () => firstLayout.disconnect()
  })
  let pointer: { id: number; at: number } | undefined

  /** The notes that link to this one, and how many of them are there at first. */
  let from = $state.raw<From[]>([])
  const FEW = 10
  /** The note where the owner wanted all of them, and whether the page shows that one. */
  let every = ''
  let all = $state(false)
  const rows = $derived((all ? from : from.slice(0, FEW)).map(one => {
    const { path, modified } = one.note
    return { ...told(one), note: one.note, where: isTimed(path) ? shortDate(modified, new Date()) : placeOf(one.note) }
  }))

  /** When Show all goes away, the next link takes its place. */
  async function showAll() {
    every = note.id
    all = true
    await tick()
    page.querySelectorAll<HTMLAnchorElement>('.from a')[FEW]?.focus()
  }

  let waiting: ReturnType<typeof addresses> | undefined
  $effect(() => () => {
    waiting?.forget()
    if (html.includes('<img ')) stop('all') // leave the connections for Edit
  })

  // A phone may open a PDF and still show nothing in a frame.
  const frames = navigator.pdfViewerEnabled && matchMedia('(hover: hover) and (pointer: fine)').matches

  /** Whether an embedded note is still what the page shows. */
  function same(old: Note) {
    const now = app.store.note(old.id) ?? app.store.missing.get(old.path)
    return now === old || now && now.path === old.path && now.trashed === old.trashed && textOf(now) === textOf(old)
  }

  /** Where the task that was at this place is now, and not another one in its place. With one more or less that looks the same, nobody knows. */
  function taskIn(next: string, old: string, at: number): number | undefined {
    const [now, was, task] = [next, old, old.slice(at).split('\n', 1)[0]].map(text => (text + '\n').replace(/\[[xX]\]/g, '[ ]')), place = placeIn(now, was, at)
    if (now.startsWith(task, place) && placeIn(now, was, at + task.length - 1) === place + task.length - 1 && now.split(task).length === was.split(task).length) return place
  }

  $effect(() => {
    const retry = plain && wanted.id === note.id
    if (retry && (plain !== 'offline' || app.sync !== 'idle')) return
    void app.counts // the notes themselves tell of no change
    // Hiding the contents resets the scroll position. Back can return before they change.
    if (wanted.id !== note.id && shown.id === note.id && typeof app.top === 'number') page.scrollTop = app.top
    // What it embeds may be here only at the end of the first sync.
    const now = wanted = { id: note.id, path: note.path, text, complete: app.complete }
    if (now.id === shown.id && now.path === shown.path && now.text === shown.text && now.complete === shown.complete && embedded.every(same) && app.lead(asked)) return
    // Once loaded, draw the next note before the browser delivers the next key.
    void (preview ? Promise.resolve(preview) : import('./lib/preview.ts')).then(async lib => {
      if (!page || now !== wanted) return // it was closed meanwhile, or Back came first
      // Don't replace the text under someone already reading or copying it.
      if (retry && (page.scrollTop || !getSelection()?.isCollapsed)) { plain = 'keep'; return }
      plain = undefined
      preview = lib
      const other = now.id !== shown.id, old = shown.text, held = other ? null : hold()
      const had = other ? page : document.activeElement as HTMLElement // the keys
      // When an embed changes, follow a match still in sight, not one the reader has left.
      following = aim instanceof Range && !!visible(aim)
      shown = now
      source = now
      aim = undefined
      const before = waiting
      waiting = addresses(app.store)
      embedded = []
      asked = []
      const find = app.finder()
      const next = lib.render(now.text, now.path, {
        find(target, from) {
          const found = find(target, from)
          asked.push([target, from, found?.path])
          return found
        },
        address: waiting.address,
        text(note) { embedded.push(note); return textOf(note) },
        frames,
      }).replaceAll('<pre><code', '<pre><button aria-label="Copy"></button><code')
      // A local tick changed the box in place. With the same HTML again
      // (another copy of the list, or a tick undone elsewhere), it stays.
      if (next === html) {
        for (const box of page.querySelectorAll<HTMLInputElement>('input[data-at]')) box.checked = box.defaultChecked
      } else html = next
      all = every === now.id
      from = app.linkedFrom(now.path) ?? (other ? [] : from) // before Back goes to where the page was, which can be there
      await tick()
      before?.forget()
      if (!page) return
      // The link that was followed is gone, or the task that had the keys is a new box now, or was removed.
      if (document.activeElement === document.body && had !== document.body) {
        const { at } = had.dataset
        ;(at && page.querySelector<HTMLElement>(`[data-at="${taskIn(now.text, old, Number(at))}"]`) || page).focus({ preventScroll: true })
      }
      for (const frame of page.querySelectorAll('iframe')) void fill(frame)
      if (other) {
        const { top } = app, found = typeof top === 'object' && wordAt(unnamed(now.text.slice(0, top.at + 16)), top.at) // only the first few words in a narrow window
        page.scrollTop = typeof top === 'object' ? 0 : top
        if (found) void document.fonts.ready.then(() => { if (page && shown === now && !aim) show({ ...found, y: page.getBoundingClientRect().top + 32 }) }) // in Safari, no line has a height before
        began = 0
        if (page.toggleAttribute('data-returning', !!app.sight && html.includes('<img '))) {
          for (const event of ['touchmove', 'wheel', 'keydown']) page.addEventListener(event, moved, { once: true, passive: true })
        }
        if (app.sight) {
          show(app.sight)
          began = page.scrollTop
        }
      } else if (held) {
        const at = placeIn(now.text, old, held.at), found = wordAt(now.text.slice(0, at + held.word.length), at)
        if (found?.word === held.word) show({ ...found, y: held.y })
      }
      if (app.goal !== '' && now.id === app.open) jump()
      ready = now
    }, () => {
      if (!page || now !== wanted) return
      plain = app.sync === 'offline' ? 'offline' : 'keep'
      app.missingPart('Preview')
    })
  })

  // Any note can get a link to this one, or lose it.
  $effect(() => {
    const found = app.linkedFrom(note.path)
    if (found && note.id === shown.id) from = found
  })

  /** The title of an embed is a link in this note. The links below it are in the other note. */
  function destination(link: HTMLAnchorElement): [Target, string] {
    const embed = link.closest<HTMLElement>('[data-from]')
    return [targetOf(link), embed && link !== embed.firstElementChild ? embed.dataset.from! : source.path]
  }

  // A link to a note that is not there yet looks like one, until somebody makes the note.
  $effect(() => {
    void html
    const links = [...page.querySelectorAll<HTMLAnchorElement>('a[data-note]')]
    app.unmade(links.map(destination)).forEach((none, i) => {
      links[i].classList.toggle('unmade', none)
      links[i].title = none ? 'There is no such note yet' : ''
    })
  })

  /** The note can come before its files. Only ask again for the ones that did not come. */
  const lost = new Map<() => void, ReturnType<typeof setTimeout> | undefined>()
  const copies = new Map<string, (() => void)[]>()
  let checks: AbortController | undefined
  function stop(stopPictures: 'HEAD' | 'all') {
    checks?.abort()
    checks = undefined
    navigator.serviceWorker?.controller?.postMessage({ stopPictures })
  }
  $effect.pre(() => {
    const pictures = html.includes('<img ')
    return () => {
      for (const timer of lost.values()) clearTimeout(timer)
      lost.clear()
      // A new page can use the same download, but never the old page's HEAD.
      if (checks) stop('HEAD')
      if (!pictures || !page) return
      // A missing picture stays off the page while we check for it and decode it.
      const left = new Set(copies.keys())
      copies.clear()
      // A slow page can take every connection. Leave the pictures the next one needs alone.
      for (const picture of page.querySelectorAll('img')) if (!picture.complete) left.add(picture.src)
      if (left.size) void tick().then(() => {
        if (page) for (const picture of page.querySelectorAll('img')) left.delete(picture.src)
        if (left.size) navigator.serviceWorker?.controller?.postMessage({ left })
      })
    }
  })
  function wake() {
    if (app.sync === 'idle' && document.visibilityState === 'visible') for (const [run, timer] of lost) if (!timer) run()
  }
  $effect(wake)

  const paused = () => document.visibilityState !== 'visible' || app.sync === 'offline'
  function later(at: Element, load: () => Promise<boolean>, put: () => void, done?: () => void, delay = 5000) {
    if (!at.isConnected) return
    async function run() {
      if (paused()) return void lost.set(run, undefined)
      lost.delete(run)
      const came = await load()
      if (!at.isConnected) return
      // Hiding the window can interrupt even the last try. Give it back on return.
      if (!came && paused()) return void lost.set(run, undefined)
      if (!came && delay < 80_000) return later(at, load, put, done, delay * 2)
      done?.()
      if (!came) return
      const held = hold(), back = held ? () => show(held) : keep()
      put()
      back?.()
    }
    lost.set(run, paused() ? undefined : setTimeout(run, delay))
  }

  // The arrow keys scroll it, but not while they go through the list.
  $effect(() => { if (!document.activeElement?.closest('.row, input')) page.focus({ preventScroll: true }) })

  function there(href: string) {
    checks ??= new AbortController()
    return fetch(href, { method: 'HEAD', signal: checks.signal }).then(answer => answer.ok, () => false)
  }

  /** Without the file, the line above the frame is enough. */
  async function fill(frame: HTMLIFrameElement) {
    const link = frame.previousElementSibling as HTMLAnchorElement
    if (await there(link.href)) frame.src = link.href
    else {
      frame.remove()
      later(link, () => there(link.href), () => { frame.src = link.href; link.after(frame) })
    }
  }

  let preview: typeof import('./lib/preview.ts')
  function jump() {
    const { goal } = app
    app.goal = ''
    aim = undefined
    if (typeof goal === 'string') {
      const there = preview.heading(page, goal)
      if (there && document.activeElement?.closest('aside')) there.scrollIntoView() // the arrows go on through the pins
      else if (there) go(there)
      else app.say(`There is no ${goal[1] === '^' ? '' : 'heading called '}${goal.slice(1).replaceAll('#', ' > ')} in this note.`)
    } else if (typeof goal === 'number') {
      const box = page.querySelector<HTMLElement>(`[data-at="${goal}"]`)
      if (box) { aim = box; box.focus() }
      else onedit(goal, page.getBoundingClientRect().top + page.clientHeight / 4) // the note is so long that the page ends before it
    } else show(goal)
  }

  /** The heading or text comes to the top and shines for a moment, and Tab goes on from there. */
  export function go(heading: HTMLElement) {
    heading.tabIndex = -1
    heading.focus()
    heading.scrollIntoView()
    heading.animate({ background: ['var(--tint)', 'transparent'] }, { duration: 2000, easing: 'ease-in' })
  }

  /** Goes to a goal in the note that is open already. Another one goes there once it is drawn. */
  export function arrive() { if (app.goal !== '' && note.id === shown.id) jump() }
  $effect(() => { if (typeof app.goal === 'string') arrive() })

  /** A picture that does not come leaves its name. */
  function missing({ target }: Event) {
    if (!(target instanceof HTMLImageElement)) return
    const name = document.createElement('span')
    name.className = 'missing'
    name.textContent = target.dataset.name!
    const link = target.closest('a'), picture = link?.target && link.href === target.src ? link : target
    picture.replaceWith(name)
    // Ask once and put all copies back together, so the words only have to find their place once.
    const src = target.src, other = copies.get(src)
    const again = () => { target.loading = 'eager'; target.src = src }
    if (other) {
      other.push(() => { again(); name.replaceWith(picture) })
      return
    }
    const more: (() => void)[] = []
    copies.set(src, more)
    later(name, async () => {
      if (!await there(src) || !name.isConnected) return false
      again()
      return target.decode().then(() => true, () => false)
    }, () => { name.replaceWith(picture); for (const put of more) put() }, () => copies.delete(src))
  }

  /** How far down the page was when it opened with what was in sight in the editor. */
  let began = 0
  const moved = () => page.removeAttribute('data-returning')

  /** What is on the page and not in the note itself. */
  const OTHER = '.embed, .from, .missing, .pdf'

  /** The words on the page, without those of other notes. */
  const words = () => texts(page).filter(one => !one.parentElement!.closest(OTHER))

  /** How high on the screen that word is. */
  function heightOf({ word, times }: Pick<Sight, 'word' | 'times'>): number | undefined {
    const all = words(), text = all.map(one => one.data).join('')
    let at = text.indexOf(word)
    while (at >= 0 && times-- > 0) at = text.indexOf(word, at + word.length)
    const one = at < 0 ? undefined : all.find(one => at < one.length || (at -= one.length, false))
    if (!one) return
    const range = document.createRange()
    range.setStart(one, at)
    range.setEnd(one, at + 1)
    const { top, height } = range.getBoundingClientRect()
    return top + height / 2
  }

  /** Puts that word at the height it had before. */
  function show(sight: Sight) {
    const y = heightOf(sight)
    if (y !== undefined) page.scrollTop += y - sight.y
  }

  /** A word in the first line in sight. It stays there while an agent changes what is above it, but not at the start of the page. */
  function hold() {
    const place = page.scrollTop < 1 ? null : first(), found = place && wordAt(unnamed(shown.text), place[0]), y = found && heightOf(found)
    return y ? { ...found, y } : null
  }

  function visible(target: Range | HTMLElement) {
    const box = page.getBoundingClientRect(), line = Array.from(target.getClientRects()).at(-1)
    if (line && line.top >= box.top && line.bottom <= box.bottom && line.right > box.left && line.left < box.right) return line
  }

  /** Where the owner reads on. Null: nobody has moved since the editor had it. */
  export function sight(): [number, number] | null {
    if (aim && getSelection()?.isCollapsed && shown.id === note.id && shown.text === text) {
      const line = visible(aim)
      if (line) {
        const at = aim instanceof Range ? app.result && place(aim.endContainer, aim.endOffset)
          : (text + '\n').indexOf('\n', Number(aim.dataset.at))
        if (at) return [at, line.top + line.height / 2]
      }
    }
    if (Math.abs(page.scrollTop - began) < 1) return null
    // The scrollbar can move as pictures arrive while the words stay put.
    if (app.sight && html.includes('<img ') && Math.abs((heightOf(app.sight) ?? Infinity) - app.sight.y) < 1) return null
    return first()
  }

  /** The place in the text for the first line in sight, and its height. */
  export function first(): [place: number, y: number] | null {
    const box = page.getBoundingClientRect(), x = box.left + parseFloat(getComputedStyle(page).paddingLeft) + 2
    for (let y = box.top + 16; y < box.bottom; y += 16) {
      const there = document.elementFromPoint(x, y), place = page.contains(there) && !there!.closest(OTHER) ? placeAt(x, y) : 0
      if (place) return [place, y]
    }
    return null
  }

  /** For when the window gets another size: what is at the top now stays there. */
  export function keep() {
    const box = page.getBoundingClientRect()
    if (page.scrollTop >= 1) for (let y = box.top + 16; y < box.bottom; y += 16) {
      const part = document.elementFromPoint(box.left + box.width / 2, y)
      if (!part || part === page || !page.contains(part)) continue
      const { top, height } = part.getBoundingClientRect(), share = (y - top) / height
      return () => {
        const now = part.getBoundingClientRect()
        if (now.height && page.clientHeight) page.scrollTop += now.top + share * now.height - y // or something else is in front
      }
    }
  }

  function edit({ target, clientX: x, clientY: y }: MouseEvent) {
    if (!(target as Element).closest('a, button, input, summary, ' + OTHER)) onedit(placeAt(x, y), y)
  }

  /** The place in the text of the note for the letter at this point of the screen. */
  function placeAt(x: number, y: number): number {
    const spot = document.caretPositionFromPoint?.(x, y), range = spot ? null : document.caretRangeFromPoint(x, y) // Safari
    return place(spot?.offsetNode ?? range?.startContainer, spot?.offset ?? range?.startOffset ?? 0)
  }

  function place(end: Node | undefined, offset: number): number {
    if (!(end instanceof Text)) return 0 // a picture has no place in the text
    if (plain) return offset
    // Count list markers and code labels too. They are in the file but
    // have no text node of their own. Skip whole embedded notes.
    let before = ''
    function read(node: Node): boolean {
      for (let one = node.firstChild; one; one = one.nextSibling) {
        if (one === end) return true
        if (one instanceof Text) before += one.data + ' '
        else if (one instanceof HTMLElement) {
          if (one.className && one.matches(OTHER)) continue
          if (one instanceof HTMLLIElement) before += (one.getAttribute('data-marker') ?? '') + ' '
          else if (one.tagName === 'CODE' && one.className.startsWith('language-'))
            before += one.className.slice('language-'.length) + ' '
          if (read(one)) return true
        }
      }
      return false
    }
    read(page)
    return shownAt(preview.source(shown.text), before + end.data.slice(0, offset), end.data.slice(offset))
  }

  /** A mail gets the words with their form, and not the dark colors of this page, its buttons, or what leads only to this server.
   *  Without an event: the words as Markdown, and where they begin. */
  export function copied(event?: ClipboardEvent) {
    const chosen = getSelection()!, box = document.createElement('div')
    if (chosen.isCollapsed) return
    const range = chosen.getRangeAt(0).cloneRange(), { startContainer: start, commonAncestorContainer: around } = range, before = document.createRange()
    if (!event && (!page.contains(around) || (start instanceof Element ? start : start.parentElement)?.closest('.from'))) return
    const tick = (start instanceof Element ? start : start.parentElement!).closest('li')?.querySelector(':scope > input, :scope > p > input')
    if (tick && range.cloneContents().querySelector('li')) { // who chooses some tasks begins at the words of the first one
      before.setStart(tick, 0)
      before.setEnd(start, range.startOffset)
      if (isBlank(String(before))) range.setStartBefore(tick)
    }
    box.append(range.cloneContents())
    if (!event) for (const shut of box.querySelectorAll('details:not([open])')) shut.replaceChildren(...shut.querySelectorAll(':scope > summary')) // a quote has only what was in sight
    // Keep the link around selected words, and the list or table around its items or cells.
    for (let up = around instanceof Element ? around : around.parentElement!; up.matches('ul, ol, table, thead, tbody, tr, pre, code') || up.closest('a[href]'); up = up.parentElement!) {
      const outer = up.cloneNode() as Element
      outer.append(...box.childNodes)
      box.append(outer)
    }
    if (!event) return { start, text: markdown(box) ?? String(chosen) }
    const tasks = box.querySelector('input')
    event.clipboardData!.setData('text/markdown', markdown(box) ?? '') // for a note here
    for (const one of box.querySelectorAll('*')) {
      if (one instanceof HTMLButtonElement) one.remove()
      else if (one instanceof HTMLInputElement) one.replaceWith(one.checked ? '☑' : '☐')
      else if (one instanceof HTMLImageElement) one.replaceWith(one.dataset.name?.endsWith(one.alt) ? '' : one.alt)
      else if (one instanceof HTMLAnchorElement && one.origin === location.origin) one.replaceWith(...one.childNodes)
      else for (const name of one.getAttributeNames()) if (!['href', 'align', 'start', 'open'].includes(name)) one.removeAttribute(name)
      if (one instanceof HTMLTableElement) one.border = '1'
    }
    event.clipboardData!.setData('text/html', box.innerHTML)
    if (tasks) page.append(box) // or it has no lines
    event.clipboardData!.setData('text/plain', tasks ? box.innerText.replace(/^☐/gm, '- [ ]').replace(/^☑/gm, '- [x]') : String(chosen)) // tasks in another note too
    box.remove()
    event.preventDefault()
  }

  async function copy(code: Element) {
    try {
      await navigator.clipboard.writeText(code.textContent.replace(/\n+$/, ''))
      app.say('Copied.')
    } catch { // as at an address without https
      getSelection()!.selectAllChildren(code)
      app.say('The code is selected, so you can copy it.')
    }
  }

  /** With Ctrl or the middle button, a note opens in a window of its own, as a website does. */
  function press(event: MouseEvent) {
    aim = undefined
    const down = pointer
    pointer = undefined
    const target = event.target as HTMLElement
    const link = target.closest('a')
    const href = link?.getAttribute('href')
    if (link?.dataset.note) {
      event.preventDefault()
      app.follow(...destination(link), held(event) || event.button === 1)
      arrive()
    } else if (link?.dataset.id) {
      event.preventDefault()
      const one = from.find(({ note }) => note.id === link.dataset.id)!
      // The link is where people read, a little below the top.
      app.arrive(one.note, sightOf(one, page.getBoundingClientRect().top + page.clientHeight / 4), held(event) || event.button === 1)
    } else if (link?.dataset.tag) {
      event.preventDefault()
      app.findTag(link.dataset.tag)
    } else if (href?.startsWith('#')) {
      event.preventDefault() // to a footnote, or back
      app.step()
      const there = page.querySelector<HTMLElement>(href)
      there?.scrollIntoView({ block: 'center' })
      there?.focus({ preventScroll: true })
    } else if (target.matches('pre > button')) {
      void copy(target.nextElementSibling!)
    } else if (target instanceof HTMLInputElement) {
      if (event.detail) page.focus({ preventScroll: true }) // after a click the keys are for the page again
      const at = event instanceof PointerEvent && event.pointerId === down?.id ? down.at : event.timeStamp
      if (event.detail && at < laidOut) return event.preventDefault()
      // The box is ticked already, so the page stays as it is, with its open callouts and PDFs.
      if (shown.id !== note.id || shown.text !== text /* the next one is not drawn yet */ || !app.tick(Number(target.dataset.at))) return event.preventDefault()
      shown.text = text
    }
  }
</script>

<svelte:window onpagehide={() => stop('all')} onoffline={() => stop('all')} />
<svelte:document onvisibilitychange={() => document.visibilityState === 'visible' ? wake() : stop('all')} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions (only links and boxes react, and they have their own keys) -->
<article bind:this={page} class={{ long: html.length > 40_000, switching }} tabindex="-1" onpointerdown={event => { pointer = { id: event.pointerId, at: event.timeStamp } }} onpointercancel={() => { pointer = undefined }}
  onclick={press} onauxclick={event => { if (event.button === 1 && (event.target as Element).closest('a')) press(event) }} ondblclick={edit} oncopy={copied} onerrorcapture={missing}>
  {#if plain}<p style:white-space="pre-wrap">{text}</p>{:else}{@html html}{/if}
  {#if from.length}
    <section class="from" aria-labelledby="from">
      <h2 id="from">Linked from</h2>
      <ul>
        {#each rows as { note, title, where, line } (note.id)}
          <li>
            <a href={pathOf(note.path)} data-id={note.id}>
              <span class="title">{title}</span>
              <span class="where">{where}</span>
              {#if line}<span class="line">{line[0]}<b>{line[1]}</b>{line[2]}</span>{/if}
            </a>
          </li>
        {/each}
      </ul>
      {#if from.length > rows.length}<button class="link" onclick={showAll}>Show all {from.length.toLocaleString()}</button>{/if}
    </section>
  {/if}
</article>

<style>
  article { flex: 1; outline: 0; touch-action: manipulation; min-height: 0; overflow: hidden auto; overscroll-behavior: contain; scroll-padding-top: 16px; scrollbar-gutter: stable; overflow-wrap: break-word;
    padding: 1.25rem var(--side) 30vh; font: 1.125rem/1.73 var(--reading); text-wrap: pretty; }
  /* Keep the article focusable without redrawing the old note behind the new title. */
  .switching { content-visibility: hidden; }
  @supports not (content-visibility: hidden) { .switching > :global(*) { visibility: hidden; } }
  /* To make lines pretty, Safari weighs all of them, and that takes seconds in a long note. */
  .long { text-wrap: wrap; }
  /* Anchor on the words from the editor until the reader moves. A picture above them is only a line high at first. */
  article:global([data-returning]) :global(p:has(> a > img)) { overflow-anchor: none; }
  article :global {
    :is(p, ul, ol, pre, blockquote, table, hr) { margin: 0 0 1.25em; }
    :is(h1, h2, h3, h4, h5, h6) { margin: 1.5em 0 0.75rem; font: 560 1em/1.33 var(--display); letter-spacing: -0.015em; color: var(--heading); text-wrap: balance; outline: 0; }
    h1 { font-size: 1.75em; line-height: 1.18; color: var(--accent); }
    h2 { font-size: 1.5em; }
    h3 { font-size: 1.25em; font-weight: 500; font-style: italic; }
    :is(h5, h6) { font: 600 0.875em/1.5 var(--sans); letter-spacing: 0; color: var(--secondary); }
    > :first-child, .front + * { margin-top: 0; }
    strong { color: var(--heading); font-weight: 600; }
    a { font-weight: 500; color: var(--sea); text-decoration: underline dashed 1px; text-underline-offset: 4px; }
    @media (hover: hover) { a:hover { color: var(--accent); } }
    a[data-tag] { text-decoration: none; }
    a.unmade { color: var(--secondary); text-decoration-style: dotted; }
    :is(ul, ol) { padding-inline-start: 1.75em; }
    li :is(ul, ol) { margin-bottom: 0; }
    li + li, li > :is(ul, ol) { margin-top: 0.25em; }
    li > pre { margin-top: 0.5em; }
    li::marker { color: var(--accent); }
    li:has(> input, > p > input) { list-style: none; }
    li:has(> input:checked, > p > input:checked) { color: var(--secondary); }
    @media (pointer: coarse) { input::after { inset-inline: -1rem auto; width: var(--control); } }
    blockquote { padding-inline-start: 1em; border-inline-start: 4px solid var(--rose); font-style: italic; }
    :is(blockquote, h3) em { font-style: normal; }
    blockquote > :last-child { margin-bottom: 0; }
    :is(code, pre) { font: 0.875em/1.7 var(--mono); font-variant-ligatures: none; }
    :not(pre) > code { padding: 0.125rem 0.25rem; font-weight: 600; background: var(--raised); -webkit-box-decoration-break: clone; box-decoration-break: clone; }
    pre { font-size: 0.8125em; tab-size: 4; padding: 0.75rem 1rem; overflow-x: auto; background: var(--surface); border: 1px solid var(--line); }
    pre:has(code) { display: flex; flex-direction: row-reverse; align-items: flex-start; padding: 0; }
    pre code { flex: 1; padding: 0.75rem 1rem; overflow-x: auto; font-size: inherit; }
    pre button { flex: none; margin: 0.375rem 0.375rem 0; padding: 0.125rem 0.5rem; font: 500 0.75rem/1.5 var(--sans); color: var(--secondary); background: var(--raised); border: 1px solid var(--line); }
    pre button::after { content: "Copy"; } /* no text of the page, so nothing finds or counts it */
    @media (hover: hover) { pre:not(:hover) > button:not(:focus-visible) { opacity: 0; } pre button:hover { color: var(--accent); } }
    @media (pointer: coarse) { pre button { padding: 0.375rem 0.75rem; } }
    .front { padding: 0; background: none; border: 0; color: var(--secondary); }
    :is(.front, table) { font: 0.875em/1.6 var(--sans); font-variant-numeric: tabular-nums; }
    table { display: block; overflow-x: auto; border-collapse: collapse; }
    :is(table, pre code) { animation: more step-end both; animation-timeline: scroll(self inline); animation-range-end: calc(100% - 2px); } /* what goes on to the side fades there */
    :is(th, td) { padding: 0.375rem 0.75rem; border: 1px solid var(--line); }
    th:not([align]) { text-align: start; }
    th { color: var(--heading); font-weight: 600; background: var(--surface); }
    p:empty { display: none; }
    mark { color: inherit; background: color-mix(in srgb, var(--accent) 24%, transparent); }
    @media (forced-colors: active) { mark { forced-color-adjust: none; color: MarkText; background: Mark; } }
    img { max-width: 100%; height: auto; vertical-align: middle; border: 1px solid var(--line); }
    .missing, .pdf a { font: 0.875em/1.5 var(--sans); }
    .missing { padding: 0.125rem 0.5rem; color: var(--secondary); border: 1px dashed var(--border); }
    .pdf { display: block; border: 1px solid var(--line); }
    .pdf a { display: block; padding: 0.5rem 1rem; background: var(--surface); }
    iframe { display: block; width: 100%; height: 70vh; border: 0; }
    .callout { --tone: var(--sea); margin: 0 0 1.25em; padding: 0.75rem 1rem; border-inline-start: 4px solid var(--tone); background: color-mix(in srgb, var(--tone) 8%, transparent); }
    .callout.good { --tone: var(--green); }
    .callout.warning { --tone: var(--gold); }
    .callout.danger { --tone: var(--red); }
    .callout > :is(.title, summary) { margin: 0; font: 600 0.9375em/1.5 var(--sans); color: var(--tone); }
    .callout > :nth-child(2) { margin-top: 0.25em; }
    .callout > :last-child { margin-bottom: 0; }
    summary { cursor: pointer; }
    .embed { margin: 0 0 1.25em; padding: 0.75rem 1rem; border: 1px solid var(--line); }
    .embed > a { font: 500 0.875em/1.5 var(--sans); }
    .embed > :nth-child(2) { margin-top: 0.25em; }
    .embed > :last-child { margin-bottom: 0; }
    sup { font: 0.75em/0 var(--sans); }
    sup a { padding: 0 0.125rem; text-decoration: none; }
    .footnotes { padding-top: 0.75rem; border-top: 1px solid var(--line); color: var(--secondary); font-size: 0.875em; }
    .footnotes ::marker { font-family: var(--sans); }
    .footnotes p { margin-bottom: 0.25em; }
    .footnotes a[id] { padding: 0.125rem 0.5rem; font: 500 1rem/1 var(--sans); text-decoration: none; }
    hr { border: 0; border-top: 1px solid var(--border); }
  }
  .from { margin-top: 2.5rem; padding-top: 0.75rem; border-top: 1px solid var(--line); font: 0.875rem/1.5 var(--sans);
    h2 { margin: 0 0 0.25rem; font: 600 0.75rem/1.5 var(--sans); letter-spacing: 0; color: var(--secondary); }
    ul { margin: 0 -0.75rem; padding: 0; list-style: none; }
    li { margin: 0; }
    a { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 1rem; align-items: baseline; padding: 0.4375rem 0.75rem; font-weight: inherit; color: var(--secondary); text-decoration: none; }
    @media (hover: hover) { a:hover { color: var(--secondary); background: color-mix(in srgb, var(--accent) 5%, transparent); } }
    a:focus-visible { outline-offset: -2px; }
    .title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 560; color: var(--heading); }
    .where { max-width: 12rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.75rem; font-variant-numeric: tabular-nums; }
    .line { grid-column: 1 / -1; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
    b { font-weight: inherit; color: var(--accent); }
    button { margin-top: 0.5rem; }
    @media (pointer: coarse) { a { padding-block: 0.6875rem; } .title { font-size: 1rem; } button { padding: 0.75rem; margin: 0 -0.75rem; } }
  }
  @keyframes -global-more { from { mask: linear-gradient(to left, transparent, #000 2.5rem); } to { mask: none; } }
  @container (width < 40em) { article { padding-top: 0.75rem; font-size: 1.0625rem; line-height: 1.68; } article :global(h1) { font-size: 1.65em; } }
  @media print {
    article { overflow: visible; padding: 0; overflow-wrap: anywhere; }
    .from, article :global(pre button) { display: none; }
    article :global {
      input { appearance: auto; }
      :is(pre, pre code) { overflow: visible; white-space: pre-wrap; }
      table { display: table; }
      :is(th, td) { padding-inline: 0.375rem; }
      :is(h1, h2, h3, h4, h5, h6) { break-after: avoid; }
      details::details-content { content-visibility: visible; }
    }
  }
</style>
