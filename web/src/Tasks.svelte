<!-- Keep each task in its place until the list closes, even after a tick. -->
<script lang="ts">
  import { untrack, type Snippet } from 'svelte'
  import type { App } from './lib/app.svelte.ts'
  import { atEnd } from './lib/atEnd.ts'
  import { placeOf, textOf, titleOf } from './lib/model.ts'
  import { openTasks, type TaskGroup } from './lib/preview.ts'
  import Icon from './Icon.svelte'

  let { app, onclose, children }: { app: App; onclose: () => void; children: Snippet } = $props()
  const all = untrack(() => openTasks(app.store.all(), app.pinned))
  let groups = $state<TaskGroup[]>([])
  let done = $state(false)
  let turn = $state(0)
  const PAGE = 100
  /** How many tasks of the last note are here, as an agent can write 250,000 of them. */
  let limit = $state(PAGE)
  function more() {
    turn++
    if (limit < (groups.at(-1)?.rows.length ?? 0)) return void (limit += PAGE)
    const end = performance.now() + 100 // then the app gets a turn, however long the notes of an agent take
    for (let n = 0; n < 16 && performance.now() < end;) {
      const next = all.next()
      if (next.done) { done = true; break }
      if (next.value.rows.length) { groups.push(next.value); limit = PAGE }
      n += next.value.rows.length
    }
  }
  more()

  function open(group: TaskGroup, at: number) {
    const note = app.store.note(group.note.id)
    if (!note || note.trashed !== undefined) return app.say('This note was removed.')
    app.arrive(note, textOf(note) === group.text ? at : '')
    onclose()
  }
</script>

<dialog class="sheet" {@attach dialog => dialog.showModal()} aria-labelledby="tasks" {onclose} onclick={event => { if (event.target === event.currentTarget) onclose() }}>
  <header><h1 id="tasks">Open tasks</h1><button class="icon" aria-label="Close" onclick={onclose}><Icon name="close" /></button></header>
  <div class="tasks">
    {#each groups as group, i (group.note.id)}
      {const why = $derived(app.taskProblem(group))}
      <h2 title={group.note.path}>{titleOf(group.note)} <span class="near">{placeOf(group.note)}</span></h2>
      {#if why}<p class="flag" role="status">{why}</p>{/if}
      {#each i < groups.length - 1 ? group.rows : group.rows.slice(0, limit) as { at, box, html } (at)}
        {const id = $derived(group.note.id + '-' + at)}
        <div class="item">
          <input type="checkbox" aria-labelledby={id} disabled={!!why} checked={group.text[box] !== ' '} onclick={event => { if (!app.tick(at, group)) event.preventDefault() }}>
          <button {id} onclick={() => open(group, at)}>{@html html}</button>
        </div>
      {/each}
    {:else}{#if done && app.complete}<p>There are no open tasks.</p>{/if}{/each}
    {#if !done}{#key turn}<div {@attach atEnd(more)}></div>{/key}
    {:else if !app.complete}<p>Some notes are not here yet.</p>{/if}
  </div>
  {@render children()}
</dialog>

<style>
  dialog[open] { display: flex; flex-direction: column; }
  @media (width >= 40em) { dialog { max-width: 38rem; } }
  .tasks { flex: 1; overflow: hidden auto; overscroll-behavior: contain; padding: 0 1.25rem 1rem; }
  dialog > :global(.says) { position: static; } dialog :global(.toast) { margin-block: 0.5rem; } /* a message lies over no task */
  h2 { margin: 1rem 0 0.25rem; overflow-wrap: anywhere; font-size: 0.9375rem; }
  p { color: var(--secondary); margin: 1rem 0; }
  .flag { color: var(--red); margin: 0; }
  h2:not(:first-child) { padding-top: 1rem; border-top: 1px solid var(--line); }
  .near { font-weight: 400; letter-spacing: 0; white-space: normal; }
  .item { display: flex; align-items: baseline; padding-inline-start: 1.75em; font: 1rem/1.5 var(--reading); }
  .item input { flex: none; margin-inline-end: 0.875em; }
  .item input::after { inset: calc((1em - var(--control)) / 2); }
  .item button { flex: 1; min-height: var(--control); overflow-wrap: anywhere; }
  :checked + button { text-decoration: line-through; color: var(--secondary); }
  button :global(span) { color: var(--sea); }
  @media (hover: hover) { .item button:hover { color: var(--accent); } }
</style>
