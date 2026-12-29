<!-- The notes as a log: the time on the left, what was written beside it. -->
<script lang="ts">
  import type { App } from './lib/app.svelte.ts'
  import { bytesOf, isWaiting, placeOf, type Note } from './lib/model.ts'
  import { atEnd } from './lib/atEnd.ts'
  import { fullDate, shortDate, when } from './lib/dates.ts'
  import { parts, pattern, snippet } from './lib/search.ts'
  import { folder, isBlank, summary } from './lib/text.ts'
  import { near, rowId, type Row } from './lib/tree.ts'
  import Icon from './Icon.svelte'

  let { app, onmenu, onkey, onfiles }: { app: App; onfiles: () => void; onmenu: (event: MouseEvent, row: Row, name: string) => void; onkey: (event: KeyboardEvent, row: Row) => void } = $props()

  const searching = $derived(!isBlank(app.query))
  const few = $derived(searching && app.list.length <= 3)
  /** How many rows come at a time. In a search they are few, as each letter changes them all. */
  const page = $derived(searching ? 32 : 80)
  let limit = $derived.by(() => { void app.query; void app.scope; return page })
  let box: HTMLElement
  const terms = $derived(pattern(app.query))
  const inRow = $derived(pattern(app.query, 'row'))
  const markedWords = $derived(pattern(app.query, 'list'))

  const names = new WeakMap<Note, { title: string; preview: string }>()
  function name(note: Note) {
    let one = names.get(note)
    // In Chrome an unchanged line in the list can keep the whole old text it was cut from.
    if (!one) names.set(note, one = structuredClone(summary(bytesOf(note), note.path)))
    return one
  }

  const midnight = () => new Date().setHours(0, 0, 0, 0)
  let today = $state(midnight()) // the window can stay open for days, and on a journey
  $effect(() => { const timer = setInterval(() => { today = midnight() }, 60_000); return () => clearInterval(timer) })

  function line(note: Note, pin: boolean, pins: Note[], now: Date) {
    const { group, mark } = pin ? { group: 'Pinned', mark: shortDate(note.modified, now) } : when(note.modified, now, searching)
    const { title, preview: intro } = name(note)
    const raw = terms ? bytesOf(note) : '', room = few ? 60 : 0 // letters, in three lines
    const found = raw && (snippet(raw, inRow, title, room) || snippet(raw, terms, title, room))
    const preview = pin ? '' : app.store.missing.has(note.path) ? 'Not here yet' : found || intro
    const beside = near(note, pin && app.scope === 'all' ? pins : undefined)
    const place = app.scope === 'log' || pin ? '' : searching ? placeOf(note) : folder(note.path) // the search looks at names of files too
    const status = note.conflict ? 'Needs review' : isWaiting(note) ? 'Not synced yet' : ''
    // A button must still have a name when the browser skips drawing its contents off screen.
    const label = [mark, title, beside, pin && 'Pinned', status, place, place && preview && !found && '·', preview].filter(Boolean).join(' ')
    // Short lists have longer excerpts. A warning may wrap too.
    const lines = few || note.conflict ? undefined : place && found ? 3 : place || preview ? 2 : 1
    return {
      note, title, group, heading: '', id: rowId(note.id, pin), row: { path: note.path, depth: 0, note, pin } satisfies Row,
      mark, found, preview, beside, place, label, status, lines,
    }
  }

  // Only pins depend on other notes. A short list of matches has room for longer excerpts.
  const ordinary = $derived.by(() => {
    void today; void app.scope; void app.query; void few
    return new WeakMap<Note, ReturnType<typeof line>>()
  })
  const rows = $derived.by(() => {
    const now = new Date(today), { pins, close } = app, cache = ordinary
    let last = ''
    return pins.concat(app.list, close).slice(0, limit).map((note, i) => {
      const pin = i < pins.length
      let one = !pin && cache.get(note)
      if (!one) {
        one = line(note, pin, pins, now)
        if (!pin) cache.set(note, one)
      }
      const heading = close.length && !i ? 'Close matches' : !searching && one.group !== last ? one.group : ''
      last = one.group
      return heading ? { ...one, heading } : one
    })
  })

  const stop = $derived(rows.find(({ id }) => id === app.tabRow)?.id ?? rows[0]?.id)
  $effect(() => { void app.query; void app.scope; box.scrollTop = 0 })
  // Keeps the open note in sight while the keys walk through the list.
  $effect(() => {
    const row = document.getElementById(app.row)
    if (!row) return
    row.scrollIntoView({ block: 'nearest' })
    if (document.activeElement?.matches('.row')) row.focus({ preventScroll: true })

    // Keep it in sight when the keyboard or larger text leaves less
    // room. Scrolling away counts, hiding the list to read does not.
    let here = true
    const seen = new IntersectionObserver(([one]) => {
      if (box?.checkVisibility()) here = one.isIntersecting
    }, { root: box })
    const resize = new ResizeObserver(() => {
      if (here) row.scrollIntoView({ block: 'nearest' })
    })
    seen.observe(row)
    resize.observe(box)
    return () => { resize.disconnect(); seen.disconnect() }
  })
</script>

{#snippet marked(line: string)}{#each parts(line, markedWords) as part}{#if part.hit}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}{/snippet}

<nav aria-label="Notes" bind:this={box}>
  {#if app.tags.length}
    <!-- The keys stay in the search, for more words. -->
    <div class="tags" role="group" aria-label="Tags">
      {#each app.tags.slice(0, 60) as { tag, count } (tag)}
        <button onmousedown={event => event.preventDefault()} onclick={() => app.find(app.query.replace(/\S*$/, '#' + tag + ' '))}>#{tag} <span>{count}</span></button>
      {/each}
    </div>
  {/if}
  {#if app.loaded && !app.list.length}
    {#if !searching && !app.counts.all && app.hasFiles}
      <p class="empty">Logbook reads Markdown notes (.md or .markdown) and lists other files in <button class="link" onclick={onfiles}>Settings &gt; Files</button>.</p>
    {/if}
    <p class="empty">
      {#if app.query.trim() === '#'}No note{app.scope === 'log' ? ' in the logs' : ''} has a #tag yet{app.complete ? '' : ', but some notes are not here yet'}.
      {:else if searching}Nothing has {app.query.trim().includes(' ') ? 'all those words' : `“${app.query.trim()}”`}{app.scope === 'log' ? ' in the logs' : ''}{app.complete ? '' : ', but some notes are not here yet'}.
      {:else if !app.complete}Getting your notes.
      {:else}<button class="link" onclick={() => app.create()}>Write your first {app.scope === 'log' ? 'entry' : 'note'}</button>. Logbook saves as you type.{/if}
    </p>
    {#if searching && app.complete && !app.elsewhere.length && app.query.trim() !== '#'}<p class="empty">{app.chosen ? 'Enter to open, or ' : 'Press Enter to '}<button class="link" onclick={() => app.found(true)}>make it a new note</button>.</p>{/if}
    {#if searching && app.scope === 'log'}
      {const matches = $derived(app.elsewhere.length)}
      <p class="empty"><button class="link" onmousedown={event => event.preventDefault()} onclick={() => matches ? app.found() : app.setScope('all')}>
        {matches === 1 ? `Open “${name(app.elsewhere[0]).title}”` : matches ? `Show ${matches} matches in all notes` : 'Search all notes'}
      </button></p>
    {/if}
  {/if}
  <ul class={{ excerpts: few }}>
    {#each rows as { note, title, heading, id, row, mark, preview, place, beside, found, label, status, lines } (id)}
      {const tabindex = $derived(id === stop ? 0 : -1)}
      <li data-row={id} class={{ pin: row.pin }} data-lines={lines}>
        {#if heading}<h2>{heading}</h2>{/if}
        <button {id} {tabindex} value={note.id} class="row" aria-label={label} aria-current={id === app.row ? 'true' : undefined} onclick={() => app.select(note.id, row.pin ? 'pin' : 'result')}
          oncontextmenu={event => onmenu(event, row, title)} onkeydown={event => onkey(event, row)}>
          <time datetime={new Date(note.modified).toISOString()} title={fullDate(note.modified)}>{mark}</time>
          <span class="title">{@render marked(title)}</span>{#if beside || row.pin}<span class="near">{beside}</span>{/if}
          {#if note.conflict}<span class="flag">{status}</span>
          {:else if status}<span class="dot" title={status}></span>{/if}
          {#if place || preview}
            <span class="preview">{#if place}<span class={{ place: true, found }}>{@render marked(place)}</span>{#if preview && !found}{' · '}{/if}{/if}{@render marked(preview)}</span>
          {/if}
        </button>
        {#if !app.quick}<button {tabindex} class="icon more" aria-label="Actions for {title}" title="Actions" aria-haspopup="dialog" onclick={event => onmenu(event, row, title)} oncontextmenu={event => onmenu(event, row, title)} onkeydown={event => onkey(event, row)}><Icon name="more" /></button>{/if}
      </li>
    {/each}
  </ul>
  {#if limit < app.pins.length + app.list.length}{#key limit}<div {@attach atEnd(() => { limit += page })}></div>{/key}{/if}
</nav>

<style>
  nav { flex: 1; min-height: 0; overflow: hidden auto; overscroll-behavior: contain; padding-bottom: 1rem; }
  .tags { display: flex; flex-wrap: wrap; gap: 0.375rem; padding: 0.75rem 1rem 0.5rem; }
  .tags button { padding: 0.125rem 0.5rem; border: 1px solid var(--line); border-radius: 1rem; color: var(--sea); }
  @media (hover: hover) { .tags button:hover { color: var(--heading); border-color: var(--border); } }
  .tags span { font-size: 0.75rem; color: var(--secondary); }
  ul { list-style: none; }
  li { --pad: 0.4375rem; display: grid; grid-template-columns: minmax(0, 1fr); }
  @supports (content-visibility: auto) {
    @media (width < 40em) {
      /* On Back, draw only nearby rows. Let the list item keep their place and size.
         The browser's remembered height can be from before a change of text size. */
      li[data-lines] { grid-template-rows: auto calc(2 * var(--pad) + var(--first, 1lh) + var(--extra, 0lh)); }
      li[data-lines] .row { content-visibility: auto; overflow-anchor: none; }
      li[data-lines="2"] { --extra: 1lh; }
      li[data-lines="3"] { --extra: 2lh; }
    }
  }
  li > button { grid-area: 2 / 1; }
  .more { place-self: center end; z-index: 0; } /* content-visibility gives the row its own stacking context */
  h2 { padding: 0.75rem 1rem 0.125rem; font-size: 0.75rem; font-weight: 600; letter-spacing: 0; color: var(--secondary); }
  .row { display: grid; grid-template-columns: 3.375rem 1fr auto; align-items: baseline; padding: var(--pad) 1rem var(--pad) 0.875rem; }
  .pin .row { grid-template-columns: 3.375rem 1fr minmax(0, auto) auto; }
  .near { max-width: 7rem; }
  time { font-size: 0.75rem; font-variant-numeric: tabular-nums; color: var(--secondary); white-space: nowrap; }
  .title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 560; color: var(--heading); }
  .row[aria-current] .title { color: var(--accent); }
  .preview { grid-column: 2 / -1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--secondary); }
  .excerpts .preview { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; line-clamp: 3; white-space: normal; overflow-wrap: anywhere; }
  .place { color: var(--sea); }
  /* The words that were found get a line of their own, or a long folder would push them out of sight. */
  .place.found { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  mark { background: none; color: var(--accent); font-weight: 650; }
  .empty { padding: 1.5rem 1rem 0; color: var(--secondary); overflow-wrap: anywhere; }
  .empty + .empty { padding-top: 0.5rem; }
  @media (pointer: coarse) { .empty:has(button) + .empty { padding-top: 1.5rem; } } /* a finger needs room for each */
  /* Leave room for the dots when text wraps, so moving the mouse cannot move the next row. */
  @media (hover: hover) { .excerpts .row, li:is(:has(> button:hover), :focus-within) .row { padding-inline-end: calc(var(--control) + 0.25rem); } }
  @media (hover: none) { .row { padding-inline-end: calc(var(--control) + 0.25rem); } }
  @media (pointer: coarse) { .tags button { padding: 0.5rem 0.75rem; } li { --pad: 0.6875rem; --first: 1.5rem; } .title { font-size: 1rem; } }
</style>
