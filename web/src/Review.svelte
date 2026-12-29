<!-- Two versions of one note. Nothing is lost until the owner has chosen. -->
<script lang="ts">
  import { tick } from 'svelte'
  import type { App } from './lib/app.svelte.ts'
  import { seen, textOf, type Choice, type Note } from './lib/model.ts'
  import { fullDate } from './lib/dates.ts'
  import { toEditor } from './lib/text.ts'
  import Differences from './Differences.svelte'

  let { app, note }: { app: App; note: Note } = $props()
  let open = $state(false)
  let compare = $state<HTMLButtonElement>()
  /** What differs is below its button, also in a low window. */
  const reveal = () => { if (open) compare?.scrollIntoView() }
  $effect(reveal)

  // A sync can change either version, suggest another destination or put a different button under the finger.
  let pressed: { target: EventTarget | null; note: Note; place?: string } | undefined
  function press(event: PointerEvent | KeyboardEvent) {
    if (event instanceof KeyboardEvent && (event.repeat || event.key !== ' ' && event.key !== 'Enter')) return
    pressed = { target: event.target, note, place: app.place?.path }
  }
  function check(event: MouseEvent) {
    if (pressed && (event.target !== pressed.target || pressed.place !== app.place?.path || !seen(note, pressed.note))) event.stopPropagation()
    pressed = undefined
  }

  /** The buttons are gone afterwards, and the owner goes on in the note. */
  async function choose(choice: Choice) {
    await app.resolve(choice)
    await tick()
    if (document.activeElement === document.body && !matchMedia('(pointer: coarse)').matches) app.focusEditor()
  }
  const other = $derived(note.conflict === 'gone' || !note.conflict ? null : note.conflict)
</script>

<svelte:window onresize={reveal} />

<section class={{ open }} aria-label="Needs review" onpointerdown={press} onpointercancel={() => { pressed = undefined }}
  onkeydowncapture={press} onclickcapture={check}>
  {#if other}
    <p><strong>{other.agent ? `${other.agent} also changed this note.` : 'This note was also changed somewhere else.'}</strong> Your changes do not sync until you choose. <strong>Keep both</strong> makes yours a note of its own.</p>
    <div class="actions">
      <button class="button main" onclick={() => choose('both')}>Keep both</button>
      <button class="button" onclick={() => choose('mine')}>Keep only mine</button>
      <button class="button" onclick={() => choose('theirs')}>Keep only the other</button>
      <!-- The last one, as what is below it can come under the finger that taps twice. -->
      {#if !app.quick}<button class="button" bind:this={compare} aria-expanded={open} onclick={() => { open = !open; compare!.focus() }}>{open ? 'Hide' : 'Show'} what differs</button>{/if}
    </div>
    {#if open}
      <p class="date">Changed {fullDate(other.modified)}.<br>− Your version · + The other one</p>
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
  section { padding: min(0.875rem, 3dvh) var(--side); overflow: hidden auto; border-block: 1px solid var(--line); background: var(--surface); }
  /* Above the keyboard of a phone there is no room for both. Some lines of the note always stay. */
  section ~ :global(:is(.scroll, article)) { min-height: clamp(1.65rem, 25dvh, 6rem); }
  strong { color: var(--heading); font-weight: 600; overflow-wrap: anywhere; }
  .actions .button { padding-inline: min(0.875rem, 2.5cqi); } /* in one row, also in Quick Log */
  .date { margin-top: 0.75rem; color: var(--secondary); }
  section :global(.raw) { max-height: 35vh; background: var(--background); }
  @container (width < 38rem) { .actions:has([aria-expanded]) { display: grid; grid-template-columns: 1fr 1fr; } } /* none moves when Show becomes Hide */
  /* Let the header scroll away so the keyboard still leaves room for a whole choice. */
  @media (pointer: coarse) and (height < 20em) {
    :global(main):has(> section) { overflow: auto; scroll-padding-bottom: calc(var(--tool) + 0.25rem + 1px + env(safe-area-inset-bottom)); }
    section { min-height: calc(var(--control) + 2px); }
    @container (width < 14rem) { .actions:has([aria-expanded]) { grid-template-columns: 1fr; } }
  }
  @media screen and (width < 40em) { /* it has all the room, until the owner goes on in the note */
    .open:not(:has(~ :global(:focus-within))) {
      flex: 1; display: flex; flex-direction: column;
      :global(.raw) { flex: 1 0 5rem; max-height: none; }
      ~ :global(:is(article, .scroll)) { flex: none; height: 0; min-height: 0; padding-block: 0; }
      ~ :global(.tools) { display: none; }
    }
  }
</style>
