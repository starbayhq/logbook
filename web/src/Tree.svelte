<!-- The notes in their folders. Every row has the same height, so only those
     near the ones in sight are on the page, however many there are. -->
<script lang="ts">
  import { tick, untrack } from 'svelte'
  import type { App } from './lib/app.svelte.ts'
  import Icon from './Icon.svelte'
  import { isWaiting } from './lib/model.ts'
  import { near, rowId, shownAs, type Row } from './lib/tree.ts'
  import { baseName, folder, within } from './lib/text.ts'

  let { app, rows, onmenu, onkey }: { app: App; rows: Row[]; onmenu: (event: MouseEvent, row: Row, name: string) => void; onkey: (event: KeyboardEvent, row: Row) => void } = $props()

  const PAGE = 20
  const MOST = 6 * PAGE // a tall screen has room for 70
  let from = $state(0)
  let box: HTMLElement
  const start = $derived(Math.max(0, Math.min(from, rows.length - MOST)))
  const shown = $derived(rows.slice(start, start + MOST))
  const key = ({ note, pin, path }: Row) => note ? rowId(note.id, pin) : 'folder-' + path
  const stop = $derived(Math.max(0, shown.findIndex(row => key(row) === app.tabRow)))
  let height = 0, first = 0, lastRoom = 0
  /** The place of the row with the keys, or of the open note, if it is in sight. */
  function held() {
    const row = box.querySelector('li:focus-within') ?? box.querySelector('[aria-current]')?.closest('li')
    const i = Number(row?.getAttribute('data-at'))
    return i + 1 > first && i < first + lastRoom / height ? i : undefined
  }
  const draw = () => { from = (Math.floor(first / PAGE) - 1) * PAGE }
  function look(at?: number) {
    const next = box?.querySelector('li')?.getBoundingClientRect().height // a scroll can arrive after the list is gone
    if (!next) return
    const room = box.clientHeight
    let top = box.scrollTop
    if (at === undefined && height && (height !== next || room < lastRoom)) {
      // A new text size can put every row we drew outside the window.
      if (height !== next) top = first * next
      at = held()
    }
    height = next
    lastRoom = room
    if (at !== undefined) {
      const bottom = (at + 1) * height + parseFloat(getComputedStyle(box).paddingTop)
      top = Math.min(at * height, Math.max(top, bottom - room))
    }
    if (top !== box.scrollTop) box.scrollTop = top
    first = box.scrollTop / height
    draw()
  }

  // Notes that arrive above leave the rows in sight, and the keys, where they are.
  let last: Row[] = []
  $effect.pre(() => {
    const old = last
    last = rows
    if (!first) return
    const at = held() ?? Math.ceil(first), row = old[at] && key(old[at])
    const by = rows.findIndex(one => key(one) === row) - at
    if (!by || by < -at) return // still there, or gone
    first += by
    draw()
    void tick().then(() => { box.scrollTop = first * height })
  })

  $effect(() => {
    const watch = new ResizeObserver(() => look())
    watch.observe(box)
    watch.observe(box.querySelector('ul')!, { box: 'border-box' })
    return () => watch.disconnect()
  })

  const called = ({ note, path }: Pick<Row, 'note' | 'path'>) => note ? shownAs(note) : baseName(path)

  // Keeps the open note in sight, also when it was opened from elsewhere.
  $effect(() => {
    const id = app.row
    const at = untrack(() => rows.findIndex(({ note, pin }) => note && rowId(note.id, pin) === id))
    if (at < 0) return
    look(at)
    if (document.activeElement?.matches('.row')) void tick().then(() => document.getElementById(id)?.focus({ preventScroll: true }))
  })

  const rowAt = (event: Event): Row | undefined => rows[Number((event.target as Element).closest('li')?.dataset.at)]

  function menu(event: MouseEvent) {
    const row = rowAt(event)
    if (row) onmenu(event, row, called(row))
  }

  // Only with a mouse. A finger that moves scrolls the list, and has the button with the dots.
  const mouse = matchMedia('(pointer: fine)').matches
  const KIND = 'application/x-logbook-row' // not text, or the note would take it in
  let pressed: string | undefined
  let dragged: Row | undefined
  /** The folder that would get it. '' is none of them. */
  let into = $state<string | null>(null)

  function drag(event: DragEvent) {
    dragged = rowAt(event)
    if (dragged?.path !== pressed) return event.preventDefault() // the list has moved below the mouse
    event.dataTransfer?.setData(KIND, '')
  }

  function over(event: DragEvent) {
    if (!dragged || !event.dataTransfer?.types.includes(KIND)) return
    const row = rowAt(event)
    const to = row?.note ? folder(row.path) : row?.path ?? ''
    into = row?.pin || to === folder(dragged.path) || !dragged.note && within(to, dragged.path) ? null : to
    if (into === null) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
  }

  function drop(event: DragEvent) {
    if (!dragged || into === null) return
    event.preventDefault()
    void app.drop(dragged.path, into, dragged.note?.id)
    into = null
  }

  function keys(event: KeyboardEvent) {
    const row = rowAt(event)!
    const { path, note, open } = row
    onkey(event, row)
    if (note || event.key !== (open ? 'ArrowLeft' : 'ArrowRight') || event.altKey || event.ctrlKey || event.metaKey) return
    event.preventDefault()
    app.toggle(path)
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (only for a drag, and Safari has no pointerdown right after one) -->
<nav aria-label="Notes" class={{ into: into === '' }} bind:this={box} onscroll={() => look()} oncontextmenu={menu}
  onmousedown={event => { pressed = rowAt(event)?.path }} ondragstart={drag} ondragover={over} ondrop={drop} ondragleave={() => { into = null }} ondragend={() => { into = null }}>
  <ul style:height="calc({rows.length} * var(--control))" style:padding-top="calc({start} * var(--control))">
    {#each shown as row, i (key(row))}
      {const { path, depth, note, pin, open, review, empty } = $derived(row), tabindex = $derived(i === stop ? 0 : -1)}
      <li data-row={key(row)} aria-level={depth + 1} style:--depth={Math.min(depth, 8)} data-at={start + i} draggable={mouse && !app.quick} class={{ into: !note && into === path, pin }}>
        {#if note}
          {const beside = $derived(near(note, pin ? app.pinsByName : undefined))}
          <button {tabindex} value={note.id} id={rowId(note.id, pin)} class="row" title={path} aria-current={rowId(note.id, pin) === app.row ? 'true' : undefined} onclick={() => app.select(note.id, pin ? 'pin' : undefined)} onkeydown={keys}>
            {#if pin}<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.25" role="img" aria-label="Pinned"><path d="M4 1.5h4M4.5 1.5V5L3 7h6L7.5 5V1.5M6 7v4" /></svg>{/if}<span class="name">{shownAs(note)}</span>{#if beside}<span class="near">{beside}</span>{/if}
            {#if note.conflict}<span class="flag">Needs review</span>
            {:else if isWaiting(note)}<span class="dot" title="Not synced yet"><span class="hidden">Not synced yet</span></span>{/if}
          </button>
        {:else}
          <button {tabindex} class={['row', 'folder', { holds: !open && app.page?.path.startsWith(path + '/') }]} title={path} aria-expanded={open}
            onclick={() => app.toggle(path)} onkeydown={keys}>
            <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d={open ? 'M2.5 4.5L6 8l3.5-3.5' : 'M4.5 2.5L8 6l-3.5 3.5'} /></svg>
            <span class="name">{called({ path })}</span>
            {#if review && !open}<span class="flag">Needs review</span>{:else if empty}<span class="empty">Empty</span>{/if}
          </button>
        {/if}
        {#if !app.quick}<button {tabindex} class="icon more" aria-label="Actions for {called({ path, note })}" title="Actions" aria-haspopup="dialog"
          onclick={menu} onkeydown={keys}><Icon name="more" /></button>{/if}
      </li>
    {/each}
  </ul>
</nav>

<style>
  nav { flex: 1; min-height: 0; overflow: hidden auto; overscroll-behavior: contain; padding-block: 0.25rem 1rem; }
  ul { list-style: none; }
  li { height: var(--control); position: relative; }
  /* A step to the right for each folder, with a thin line below its arrow. */
  .row { display: flex; align-items: center; height: 100%; padding-inline: calc(2rem + var(--depth) * 0.75rem) calc(var(--control) + 0.25rem); position: relative; }
  .row::before { content: ""; position: absolute; inset-block: 0; inset-inline-start: 1.125rem; width: calc(var(--depth) * 0.75rem); background: linear-gradient(90deg, var(--line) 1px, transparent 0) 0 0 / 0.75rem 100%; }
  :is(.folder, .pin > .row) { padding-inline-start: calc(0.75rem + var(--depth) * 0.75rem); }
  .pin:not(:has(+ .pin)) { border-bottom: 1px solid var(--line); }
  svg { flex: none; width: 0.75rem; height: 0.75rem; margin-inline-end: 0.5rem; color: var(--secondary); }
  .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .folder .name { font-weight: 560; color: var(--heading); }
  .row[aria-current] .name, .holds .name { color: var(--accent); }
  .row[aria-current] .name { font-weight: 560; }
  /* The open note is in there. */
  .holds { border-inline-start-color: var(--accent); }
  .flag, .dot, .empty { flex: none; }
  .empty { margin-inline-start: 0.5rem; font-size: 0.75rem; color: var(--secondary); }
  .near { max-width: 50%; }
  .more { position: absolute; inset-block-start: 0; inset-inline-end: 0; }
  .into { outline: 2px solid var(--accent); outline-offset: -2px; background: var(--tint); }
  @media (pointer: coarse) { .name { font-size: 1rem; } }
</style>
