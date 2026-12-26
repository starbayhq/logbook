<!-- The notes as a log: the time on the left, what was written beside it. -->
<script lang="ts">
  import type { App } from './lib/app.svelte.ts'
  import { bytesOf, isWaiting, type Note } from './lib/model.ts'
  import { atEnd } from './lib/atEnd.ts'
  import { fullDate, shortDate, when } from './lib/dates.ts'
  import { parts, pattern, snippet } from './lib/search.ts'
  import { fileName, folder, isBlank, isTimed, summary } from './lib/text.ts'
  import { near, rowId, type Row } from './lib/tree.ts'
  import Icon from './Icon.svelte'

  let { app, onmenu, onkey }: { app: App; onmenu: (event: MouseEvent, row: Row, name: string) => void; onkey: (event: KeyboardEvent, row: Row) => void } = $props()

  const PAGE = 80
  /** How many rows there are. Another search begins with few, before any of them changes. */
  let limit = $derived.by(() => { void app.query; void app.scope; return PAGE })
  let box: HTMLElement
  const searching = $derived(!isBlank(app.query))
  const terms = $derived(pattern(app.query))
  const markedWords = $derived(pattern(app.query, true))

  const names = new WeakMap<Note, { title: string; preview: string }>()
  function name(note: Note) {
    let one = names.get(note)
    if (!one) names.set(note, one = summary(bytesOf(note), note.path))
    return one
  }

  const rows = $derived.by(() => {
    const now = new Date()
    const { pins } = app
    let last = ''
    return pins.concat(app.list).slice(0, limit).map((note, i) => {
      const pin = i < pins.length
      const { group, mark } = pin ? { group: 'Pinned' } : when(note.modified, now)
      const first = group !== last && !searching
      last = group
      const { title, preview } = name(note)
      const found = searching ? snippet(bytesOf(note), terms, title) : ''
      return {
        note, title, group: first ? group : '', id: rowId(note.id, pin), row: { path: note.path, depth: 0, note, pin } satisfies Row,
        mark: searching || !mark ? shortDate(note.modified, now) : mark,
        found, preview: app.store.missing.has(note.path) ? 'Not here yet' : found || preview,
        // The search looks at names of files too, and one can have another title.
        place: app.scope === 'log' ? '' : pin ? near(note) : searching && !isTimed(note.path) && fileName(note.path) !== title ? note.path.replace(/\.\w+$/, '') : folder(note.path),
      }
    })
  })

  $effect(() => { void app.query; void app.scope; box.scrollTop = 0 })
  // Keeps the open note in sight while the keys walk through the list.
  $effect(() => {
    const row = document.getElementById(app.row)
    if (!row) return
    row.scrollIntoView({ block: 'nearest' })
    if (document.activeElement?.matches('.row')) row.focus({ preventScroll: true })
  })
</script>

{#snippet marked(line: string)}{#each searching ? parts(line, markedWords) : [{ text: line, hit: false }] as part}{#if part.hit}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}{/snippet}

<nav aria-label="Notes" bind:this={box}>
  {#if app.tags.length}
    <!-- The keys stay in the search, for more words. -->
    <div class="tags" role="group" aria-label="Tags">
      {#each app.tags.slice(0, 60) as { tag, count } (tag)}
        <button onmousedown={event => event.preventDefault()} onclick={() => app.find(app.query.replace(/\S*$/, '#' + tag + ' '))}>#{tag} <span>{count}</span></button>
      {/each}
    </div>
  {/if}
  <ul>
    {#each rows as { note, title, group, id, row, mark, preview, place, found } (id)}
      <li class={{ pin: row.pin }}>
        {#if group}<h2>{group}</h2>{/if}
        <button {id} class="row" aria-current={id === app.row ? 'true' : undefined} onclick={() => app.select(note.id, row.pin ? 'pin' : 'result')}
          oncontextmenu={event => onmenu(event, row, title)} onkeydown={event => onkey(event, row)}>
          <time datetime={new Date(note.modified).toISOString()} title={fullDate(note.modified)}>{mark}</time>
          <span class="title">{@render marked(title)}</span>{#if row.pin}<span class="near">{place} <span class="hidden">Pinned</span></span>{/if}
          {#if note.conflict}<span class="flag">Needs review</span>
          {:else if isWaiting(note)}<span class="dot" title="Not synced yet"><span class="hidden">Not synced yet</span></span>
          {:else if note.agent && !row.pin}<span class="near">by {note.agent}</span>{/if}
          {#if !row.pin && (place || preview)}
            <span class="preview">{#if place}<span class={{ place: true, found }}>{@render marked(place)}</span>{#if preview && !found}{' · '}{/if}{/if}{@render marked(preview)}</span>
          {/if}
        </button>
        {#if !app.quick}<button class="icon more" aria-label="Actions for {title}" title="Actions" aria-haspopup="dialog" onclick={event => onmenu(event, row, title)}><Icon name="more" /></button>{/if}
      </li>
    {/each}
  </ul>
  {#if limit < app.pins.length + app.list.length}{#key limit}<div {@attach atEnd(() => { limit += PAGE })}></div>{/key}{/if}
  {#if !app.list.length}
    <p class="empty">
      {#if app.query.trim() === '#'}No note{app.scope === 'log' ? ' in the logs' : ''} has a #tag yet{app.complete ? '' : ', but some notes are not here yet'}.
      {:else if searching}Nothing has {app.query.trim().includes(' ') ? 'all those words' : `“${app.query.trim()}”`}{app.scope === 'log' ? ' in the logs' : ''}{app.complete ? '' : ', but some notes are not here yet'}.
      {:else if !app.complete}Getting your notes.
      {:else if !app.counts.all}<button class="link" onclick={() => app.create()}>Write your first {app.scope === 'log' ? 'entry' : 'note'}</button>. Logbook saves as you type.
      {:else if app.scope === 'log'}Your entries will be here.
      {:else}Your notes will be here.{/if}
    </p>
    {#if searching && app.complete && !app.elsewhere && app.query.trim() !== '#'}<p class="empty">Press Enter to <button class="link" onclick={() => app.found()}>make it a new note</button>.</p>{/if}
    {#if searching && app.scope === 'log'}<p class="empty"><button class="link" onclick={() => app.setScope('all')}>Search all notes</button>{#if app.elsewhere} or press Enter to open the first match.{/if}</p>{/if}
  {/if}
</nav>

<style>
  nav { flex: 1; min-height: 0; overflow: hidden auto; overscroll-behavior: contain; padding-bottom: 1rem; }
  .tags { display: flex; flex-wrap: wrap; gap: 0.375rem; padding: 0.75rem 1rem 0.5rem; }
  .tags button { padding: 0.125rem 0.5rem; border: 1px solid var(--line); border-radius: 1rem; color: var(--sea); }
  @media (hover: hover) { .tags button:hover { color: var(--heading); border-color: var(--border); } }
  .tags span { font-size: 0.75rem; color: var(--secondary); }
  ul { list-style: none; }
  li { display: grid; grid-template-columns: minmax(0, 1fr); }
  li > button { grid-area: 2 / 1; }
  .more { place-self: center end; }
  h2 { padding: 0.75rem 1rem 0.125rem; font-size: 0.75rem; font-weight: 600; letter-spacing: 0; color: var(--secondary); }
  .row { display: grid; grid-template-columns: 3.375rem 1fr auto; align-items: baseline; padding: 0.4375rem 1rem 0.4375rem 0.875rem; }
  .pin .row { grid-template-columns: 3.375rem 1fr minmax(0, auto) auto; }
  .near { max-width: 7rem; }
  time { font-size: 0.75rem; font-variant-numeric: tabular-nums; color: var(--secondary); white-space: nowrap; }
  .title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 560; color: var(--heading); }
  .row[aria-current] .title { color: var(--accent); }
  .preview { grid-column: 2 / -1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--secondary); }
  .place { color: var(--sea); }
  /* The words that were found get a line of their own, or a long folder would push them out of sight. */
  .place.found { display: block; overflow: hidden; text-overflow: ellipsis; }
  mark { background: none; color: var(--accent); font-weight: 650; }
  .empty { padding: 1.5rem 1rem 0; color: var(--secondary); }
  .empty + .empty { padding-top: 0.5rem; }
  /* The dots take their room only while they are there. */
  @media (hover: hover) { li:is(:has(> button:hover), :focus-within) .row { padding-inline-end: calc(var(--control) + 0.25rem); } }
  @media (hover: none) { .row { padding-inline-end: calc(var(--control) + 0.25rem); } }
  @media (pointer: coarse) { .tags button { padding: 0.5rem 0.75rem; } .row { padding-block: 0.6875rem; } .title { font-size: 1rem; } }
</style>
