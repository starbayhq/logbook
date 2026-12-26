<!-- One window for the settings and for all that belongs to the notes, with a section for each. -->
<script lang="ts" module>
  const SECTIONS = ['General', 'Files', 'Trash', 'Agents', 'Passkeys'] as const
  export type Section = typeof SECTIONS[number]
</script>

<script lang="ts">
  import { untrack } from 'svelte'
  import type { App } from './lib/app.svelte.ts'
  import Agents from './Agents.svelte'
  import Files from './Files.svelte'
  import General from './General.svelte'
  import Icon from './Icon.svelte'
  import Passkeys from './Passkeys.svelte'
  import Trash from './Trash.svelte'

  /** At is the part of the section to show first, by its id. */
  let { app, section, at, onclose }: { app: App; section: Section; at?: string; onclose: () => void } = $props()
  let dialog: HTMLDialogElement
  let open = $derived(section)
  /** A section with more than one view goes one back, or tells that it is at its first. */
  let inner = $state<{ back: () => boolean }>()

  $effect(() => { dialog.showModal() })
  let part = untrack(() => at)
  $effect(() => {
    const tab = 'section-' + open
    const to = document.getElementById(part ?? tab)!
    to.focus({ preventScroll: true })
    to.scrollIntoView({ block: part ? 'start' : 'nearest', inline: 'nearest' })
    part = undefined
  })

  /** One step back, or out. */
  function back(event: Event) {
    event.preventDefault()
    if (!inner?.back()) onclose()
  }

  function keys(event: KeyboardEvent) {
    const by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key]
    if (!by) return
    event.preventDefault()
    open = SECTIONS[(SECTIONS.indexOf(open) + by + SECTIONS.length) % SECTIONS.length]
  }
</script>

<!-- After a few Esc the browser closes it, whatever oncancel says, so it never hears of them. Back on Android is
     not a key. If it does close, nothing of it may stay, such as the key of an agent. -->
<dialog bind:this={dialog} {onclose} oncancel={back} onkeydown={event => { if (event.key === 'Escape' && !event.isComposing) back(event) }}
  onclick={event => { if (event.target === dialog) onclose() }} aria-labelledby="settings">
  <header><h1 id="settings">Settings</h1><button class="icon" aria-label="Close" onclick={onclose}><Icon name="close" /></button></header>
  <div class="sections" role="tablist" aria-label="Sections" tabindex="-1" onkeydown={keys}>
    {#each SECTIONS as one (one)}
      <button id="section-{one}" role="tab" aria-selected={one === open} aria-controls="section" tabindex={one === open ? 0 : -1} onclick={() => open = one}>{one}</button>
    {/each}
  </div>
  <div class="panel" id="section" role="tabpanel" aria-labelledby="section-{open}">
    {#if open === 'General'}<General {app} {onclose} />
    {:else if open === 'Files'}<Files {app} {onclose} />
    {:else if open === 'Trash'}<Trash {app} {onclose} bind:this={inner} />
    {:else if open === 'Agents'}<Agents {app} {onclose} ontrash={() => open = 'Trash'} bind:this={inner} />
    {:else}<Passkeys {app} bind:this={inner} />{/if}
  </div>
</dialog>

<style>
  dialog { width: min(46rem, calc(100vw - 2rem)); height: min(36rem, calc(100dvh - 2rem)); padding: 0; border: 1px solid transparent; color: var(--text); overflow: hidden;
    background: linear-gradient(var(--background) 0 0) padding-box, var(--dawn) border-box var(--background); box-shadow: 0 1rem 3rem rgb(0 0 0 / 0.25); }
  dialog[open] { display: grid; grid-template: auto minmax(0, 1fr) / 9rem minmax(0, 1fr); }
  dialog::backdrop { background: rgb(17 24 26 / 0.45); }
  dialog > header { grid-column: 1 / -1; display: flex; align-items: center; justify-content: space-between; padding: 0.5rem 0.75rem 0.5rem 1.25rem; border-bottom: 1px solid var(--line); }
  h1 { font-size: 1.125rem; }
  .sections { display: flex; flex-direction: column; gap: 0.125rem; padding: 0.5rem 0; background: var(--surface); border-inline-end: 1px solid var(--line); }
  .sections button { min-height: var(--control); padding-inline: 1.125rem; border: 0 solid var(--unseen); border-inline-start-width: 2px; color: var(--secondary); }
  @media (hover: hover) { .sections button:hover { color: var(--heading); } }
  .sections [aria-selected="true"] { background: var(--tint); border-color: var(--accent); color: var(--heading); font-weight: 600; }
  .sections button:focus-visible { outline-offset: -2px; }
  @media (max-width: 639px) {
    dialog { width: 100vw; max-width: none; height: 90dvh; margin: auto 0 0; border-width: 1px 0 0; padding-bottom: env(safe-area-inset-bottom); }
    dialog[open] { grid-template: auto auto minmax(0, 1fr) / minmax(0, 1fr); }
    .sections { flex-direction: row; gap: 0; padding: 0 0.25rem; border: 0; border-bottom: 1px solid var(--line); overflow: auto hidden; }
    .sections button { flex: 1; padding-inline: 0.5rem; text-align: center; border-width: 0 0 2px; }
  }
</style>
