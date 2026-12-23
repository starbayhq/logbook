<!-- Two versions of one note. Nothing is lost until the owner has chosen. -->
<script lang="ts">
  import type { App } from './lib/app.svelte.ts'
  import { textOf, type Note } from './lib/model.ts'
  import { fullDate } from './lib/dates.ts'
  import { toEditor } from './lib/text.ts'

  let { app, note }: { app: App; note: Note } = $props()
  let open = $state(false)
  const other = $derived(note.conflict === 'gone' || !note.conflict ? null : note.conflict)
  const lines = $derived.by(() => {
    if (!open || !other) return []
    const mine = new Set(textOf(note).split('\n'))
    return toEditor(other.text).split('\n').map(text => ({ text, added: text.trim() !== '' && !mine.has(text) }))
  })
</script>

<section aria-label="Needs review">
  {#if other}
    <p><strong>This note was also changed somewhere else.</strong> Below is what you wrote here. Nothing is synced until you choose.</p>
    <div class="actions">
      <button class="button main" onclick={() => app.resolve('both')}>Keep both</button>
      <button class="button" aria-expanded={open} onclick={() => open = !open}>{open ? 'Hide' : 'Show'} the other version</button>
      <button class="button" onclick={() => app.resolve('mine')}>Keep only mine</button>
      <button class="button" onclick={() => app.resolve('theirs')}>Keep only the other</button>
    </div>
    {#if open}
      <p class="date">Changed {fullDate(other.modified)}. A plus marks lines that are not in yours.</p>
      <pre tabindex="-1">{#each lines as { text, added }}<span class={{ added }}>{added ? '+ ' : '  '}{text}{'\n'}</span>{/each}</pre>
    {/if}
  {:else}
    <p><strong>This note was removed somewhere else</strong> while you had changes here.{#if app.place} <strong>{app.place.path}</strong> is new and has the text it had before.{/if}</p>
    <div class="actions">
      <button class="button main" onclick={() => app.resolve('mine')}>Keep it</button>
      {#if app.place}<button class="button" onclick={() => app.resolve('there')}>It moved there</button>{/if}
      <button class="button" onclick={() => app.resolve('theirs')}>Remove it here too</button>
    </div>
  {/if}
</section>

<style>
  section { padding: 0.875rem var(--side); border-block: 1px solid var(--line); background: var(--surface); }
  strong { color: var(--heading); font-weight: 600; }
  .actions { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-top: 0.75rem; }
  .date { margin-top: 0.75rem; color: var(--secondary); }
  pre { margin: 0.5rem 0 0; padding: 0.75rem; max-height: 35vh; overflow: auto; border: 1px solid var(--line); background: var(--background);
    font: 0.875rem/1.65 var(--mono); font-variant-ligatures: none; white-space: pre-wrap; overflow-wrap: anywhere; }
  .added { display: block; color: var(--green); background: color-mix(in srgb, var(--green) 10%, transparent); }
</style>
