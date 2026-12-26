<!-- Two versions of one note. Nothing is lost until the owner has chosen. Without that, it shows what an agent changed. -->
<script lang="ts">
  import { tick } from 'svelte'
  import type { App } from './lib/app.svelte.ts'
  import { textOf, type Choice, type Note } from './lib/model.ts'
  import { fullDate } from './lib/dates.ts'
  import { toEditor } from './lib/text.ts'
  import Differences from './Differences.svelte'

  let { app, note }: { app: App; note: Note } = $props()
  let open = $state(false)

  /** The buttons are gone afterwards, and the owner goes on in the note. */
  async function press(act: () => unknown) {
    await act()
    await tick()
    if (document.activeElement === document.body && !matchMedia('(pointer: coarse)').matches) app.focusEditor()
  }
  const choose = (choice: Choice) => press(() => app.resolve(choice))
  const other = $derived(note.conflict === 'gone' || !note.conflict ? null : note.conflict)
  const before = $derived(note.conflict ? null : app.before)
</script>

<section aria-label={before ? 'What an agent changed' : 'Needs review'}>
  {#if before}
    <p><strong>{before.by.agent} changed this note</strong> on {fullDate(Date.parse(before.by.at))}. A minus marks what you had before, a plus what is there now.</p>
    <Differences from={before.text} to={textOf(note)} />
    <div class="actions">
      <button class="button" onclick={() => press(() => app.putBack())}>Take my version back</button>
      <button class="button" onclick={() => press(() => { app.before = null })}>Close</button>
    </div>
  {:else if other}
    <p><strong>This note was also changed somewhere else.</strong> Below is what you wrote here. Nothing is synced until you choose.</p>
    <div class="actions">
      <button class="button main" onclick={() => choose('both')}>Keep both</button>
      {#if !app.quick}<button class="button" aria-expanded={open} onclick={() => open = !open}>{open ? 'Hide' : 'Show'} what differs</button>{/if}
      <button class="button" onclick={() => choose('mine')}>Keep only mine</button>
      <button class="button" onclick={() => choose('theirs')}>Keep only the other</button>
    </div>
    {#if open}
      <p class="date">Changed {fullDate(other.modified)}. A minus marks what only yours has, a plus what only the other has.</p>
      <Differences from={textOf(note)} to={toEditor(other.text)} />
    {/if}
  {:else}
    <p><strong>This note was removed somewhere else</strong> while you had changes here.{#if app.place}{' '}<strong>{app.place.path}</strong> is new and has the text it had before.{/if}</p>
    <div class="actions">
      <button class="button main" onclick={() => choose('mine')}>Keep it</button>
      {#if app.place}<button class="button" onclick={() => choose('there')}>It moved there</button>{/if}
      <button class="button" onclick={() => choose('theirs')}>Remove it here too</button>
    </div>
  {/if}
</section>

<style>
  section { padding: 0.875rem var(--side); overflow: hidden auto; border-block: 1px solid var(--line); background: var(--surface); }
  /* Above the keyboard of a phone there is no room for both. Some lines of the note always stay. */
  section ~ :global(:is(.scroll, article)) { min-height: 6rem; }
  strong { color: var(--heading); font-weight: 600; }
  .actions { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-top: 0.75rem; }
  .date { margin-top: 0.75rem; color: var(--secondary); }
  section :global(.raw) { max-height: 35vh; background: var(--background); }
</style>
