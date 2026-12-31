<!-- Keep each task in its place until the list closes, even after a tick. -->
<script lang="ts">
  import { flushSync, untrack, type Snippet } from 'svelte'
  import type { App } from './lib/app.svelte.ts'
  import { atEnd } from './lib/atEnd.ts'
  import { keepInView } from './lib/focus.ts'
  import { placeOf, textOf, titleOf, type Note } from './lib/model.ts'
  import { openTasks, type TaskGroup } from './lib/preview.ts'
  import { low, words } from './lib/search.ts'
  import Icon from './Icon.svelte'

  let { app, onclose, children }: { app: App; onclose: () => void; children: Snippet } = $props()
  let dialog: HTMLDialogElement
  let field: HTMLInputElement
  let list: HTMLElement
  let following = $state(false)
  let typed = $state('')
  let picked = $state(0)
  // A tick here belongs to the same list, also after the server takes it. Keep its box and its Undo.
  const kept = new Map<string, { note: Note; group: TaskGroup; rows: TaskGroup['rows'] }>()
  const now = $derived.by(() => {
    void app.counts
    return app.store.all().map(note => {
      const old = kept.get(note.id)
      return old && old.note !== note && !app.taskProblem(old.group) ? old.note : note
    })
  })
  let notes = $state.raw(untrack(() => now))
  const changed = $derived(now.length !== notes.length || now.some((note, i) => note !== notes[i]))
  let all = untrack(() => openTasks(notes, app.pinned))
  const seen: { group: TaskGroup; rows: TaskGroup['rows']; name: string }[] = []
  let next = 0
  let enter = false
  let groups = $state<{ group: TaskGroup; rows: TaskGroup['rows']; start: number }[]>([])
  let done = $state(false)
  let turn = $state(0)
  const PAGE = 100
  /** How many tasks of the last note are here, as an agent can write 250,000 of them. */
  let limit = $state(PAGE)
  function more() {
    turn++
    const last = groups.at(-1)
    if (last && limit < last.rows.length) return void (limit += PAGE)
    const terms = words(typed), end = performance.now() + 32
    let start = last ? last.start + last.rows.length : 0
    for (let n = 0; n < 16 && performance.now() < end;) {
      if (next === seen.length) {
        const one = all.next()
        if (one.done) { done = true; break }
        const { note, rows } = one.value
        const old = kept.get(note.id)
        const group = $state(old?.note === note ? old.group : one.value)
        kept.set(note.id, { note, group, rows })
        seen.push({ group, rows, name: low(titleOf(note) + '\n' + note.path) })
      }
      const { group, name, rows: tasks } = seen[next++]
      const need = terms.filter(word => !name.includes(word))
      const rows = need.length ? tasks.filter(row => need.every(word => row.words.includes(word) || low(row.heading).includes(word))) : tasks
      if (!rows.length) continue
      groups.push({ group, rows, start })
      limit = PAGE
      start += rows.length
      n += rows.length
      if (enter) {
        enter = false
        if (document.activeElement === field) return open(group, rows[0].at)
      }
    }
  }
  more()

  // Fill an empty list once if we opened it during a download. Later changes wait for Refresh.
  let waiting = untrack(() => !app.complete)
  $effect(() => {
    if (!waiting || !app.complete) return
    waiting = false
    untrack(() => { if (!groups.length && changed) find(typed) })
  })

  $effect(() => {
    dialog.showModal()
    if (!matchMedia('(pointer: coarse)').matches) field.focus()
  })
  // Follow a choice made with the keys. Tapping the field or loading the next page leaves the list in place.
  $effect(() => {
    if (following && groups[0]) return keepInView(list, document.getElementById('task-' + picked)!)
  })

  function find(text: string) {
    if (changed) {
      notes = now
      all = openTasks(notes, app.pinned, kept)
      seen.length = 0
    }
    following = document.activeElement === field
    typed = text
    groups = []
    enter = false
    done = false
    list.scrollTop = picked = next = 0
    more()
  }

  function keys(event: KeyboardEvent) {
    if (event.isComposing) return
    if (event.key === 'Escape' && typed) {
      event.preventDefault()
      find('')
      return field.focus()
    }
    const by = { ArrowDown: 1, ArrowUp: -1, Enter: 0 }[event.key]
    if (event.target !== field || by === undefined) return
    event.preventDefault()
    const rows = list.getElementsByTagName('button')
    if (!rows.length) { enter = !by && !done; return } // the first match may be in a note still to come
    if (!by) return rows[picked].click()
    const to = picked + by
    // A tall task can keep the end of a page out of sight. Wrap only at the end of the list.
    if (!done && !rows[to]) {
      if (to < 0) {
        const end = groups.at(-1)!.rows.length
        if (end > limit + PAGE) return // don't draw a whole long note to go backwards
        limit = end
      }
      flushSync(more)
      if (!done && !rows[to]) return
    }
    following = true
    picked = (to + rows.length) % rows.length
  }

  function open(group: TaskGroup, at: number) {
    const note = app.store.note(group.note.id)
    if (!note || note.trashed !== undefined) return app.say('This note was removed.')
    app.arrive(note, textOf(note) === group.text ? at : '')
    onclose()
  }
</script>

<dialog class="sheet" bind:this={dialog} aria-labelledby="tasks" {onclose} onkeydown={keys} onclick={event => { if (event.target === dialog) onclose() }}>
  <header>
    <h1 id="tasks">Open tasks</h1>
    {#if changed}<button class="link" onclick={event => { find(typed); if (!event.detail) field.focus() }}>Notes changed. Refresh</button>{/if}
    <button class="icon" aria-label="Close" onclick={onclose}><Icon name="close" /></button>
  </header>
  <div class="field dawn">
    <input bind:this={field} type="search" value={typed} oninput={event => find(event.currentTarget.value)} placeholder="Find a task, note or heading" aria-label="Find a task"
      onblur={() => following = false} enterkeyhint="go" autocomplete="off" autocapitalize="off" spellcheck="false" aria-controls="task-list" aria-activedescendant={groups.length ? 'task-' + picked : undefined}>
  </div>
  <div class="tasks" id="task-list" bind:this={list}>
    {#each groups as { group, rows, start }, i (group.note.id)}
      {const why = $derived(app.taskProblem(group))}
      <h2 title={why || group.note.path} class={{ stale: !!why }}>{titleOf(group.note)} <span class="near">{placeOf(group.note)}</span></h2>
      {#if why}<p class={group.note.conflict ? 'flag' : 'hidden'} role="status">{why}</p>{/if}
      {#each i < groups.length - 1 ? rows : rows.slice(0, limit) as { at, box, html, heading }, j (at)}
        {const id = $derived('task-' + (start + j))}
        <div class={['item', { picked: start + j === picked }]}>
          <input type="checkbox" aria-labelledby={id} disabled={!!why} checked={group.text[box] !== ' '} onclick={event => { if (!app.tick(at, group)) event.preventDefault() }}>
          <button {id} onclick={() => open(group, at)}>{@html html}{#if heading && heading !== titleOf(group.note) && heading !== rows[j - 1]?.heading}{' '}<small class="near">{heading}</small>{/if}</button>
        </div>
      {/each}
    {/each}
    <div role="status">{#if !groups.length && done && app.complete}<p>{typed.trim() ? 'No matching tasks.' : 'There are no open tasks. A line that starts with - [ ] is one.'}</p>{/if}</div>
    {#if !done}{#key turn}<div {@attach atEnd(more)}></div>{/key}
    {:else if !app.complete}<p>Some notes are not here yet.</p>{/if}
  </div>
  {@render children()}
</dialog>

<style>
  dialog[open] { display: flex; flex-direction: column; container-type: size; overflow-y: auto; }
  .sheet > header { container-type: inline-size; gap: 0.5rem; }
  .link { min-height: var(--control); margin-inline: auto 0.75rem; }
  @container (width < 14rem) {
    /* The message takes the title's place. The dialog keeps its name. */
    h1:has(+ .link) { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    .link { margin: 0; }
  }
  @media (width >= 40em) { dialog { max-width: 38rem; } }
  .field { margin: 0.75rem 1.25rem 0; }
  .field input::-webkit-search-cancel-button { filter: grayscale(1); }
  .tasks { flex: 1; overflow: hidden auto; overscroll-behavior: contain; padding: 0 1.25rem 1rem; }
  /* Leave room for Undo so a second tap reaches the same box, even at the bottom. */
  dialog > :global(.says) { position: static; min-height: calc(var(--control) + 1.25rem); }
  dialog :global(.toast) { margin-block: 0.5rem; }
  /* Large text or a landscape keyboard can leave room for only one task. */
  @container (height < 22rem) {
    .sheet > header { padding: 0 0.5rem; }
    .field { margin: 0.25rem 0.75rem 0; }
    .tasks { min-height: var(--control); padding-bottom: 0; }
    .tasks h2 { margin-top: 0.375rem; }
    dialog > :global(.says) { min-height: calc(var(--control) + 0.25rem); }
    dialog :global(.toast) { margin-block: 0.125rem; }
  }
  @media (height < 22em) {
    dialog[open] { height: 100dvh; max-height: 100dvh; }
    @media (width >= 32em) {
      dialog[open] { display: grid; grid-template: auto 1fr auto / 1fr 1fr; }
      .sheet > header { grid-area: 1 / 2; border: 0; }
      .field { grid-area: 1 / 1; min-width: 0; align-self: center; margin: 0.125rem 0.5rem; }
      .tasks, dialog > :global(.says) { grid-column: 1 / -1; }
    }
  }
  h2 { margin: 1rem 0 0.25rem; overflow-wrap: anywhere; font-size: 0.9375rem; }
  p { color: var(--secondary); margin: 1rem 0; }
  .stale, .flag { color: var(--red); }
  .flag { margin: 0; }
  h2:not(:first-child) { padding-top: 1rem; border-top: 1px solid var(--line); }
  .near { font-family: var(--sans); font-weight: 400; letter-spacing: 0; white-space: normal; }
  .item { display: flex; align-items: baseline; margin-inline-start: -0.5em; padding-inline-start: 2.25em; font: 1rem/1.5 var(--reading); }
  .field:focus-within + .tasks .picked { background: var(--tint); box-shadow: -2px 0 var(--accent); }
  @media (forced-colors: active) { .field:focus-within + .tasks .picked { outline: 2px solid Highlight; outline-offset: -2px; } }
  .item input { flex: none; margin-inline-end: 0.875em; }
  .item input::after { inset: calc((1em - var(--control)) / 2); }
  .item button { flex: 1; min-height: var(--control); overflow-wrap: anywhere; }
  :checked + button { text-decoration: line-through; color: var(--secondary); }
  button :global(span) { color: var(--sea); }
  @media (hover: hover) { .item button:hover { color: var(--accent); } }
</style>
