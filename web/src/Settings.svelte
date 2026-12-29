<!-- One window for the settings and for all that belongs to the notes, with a section for each. -->
<script lang="ts" module>
  const SECTIONS = ['General', 'Capture', 'Files', 'Trash', 'Agents', 'Passkeys'] as const
  export type Section = typeof SECTIONS[number]
  export interface Edit { at: number; row: HTMLButtonElement; problem: (text: string) => void }
</script>

<script lang="ts">
  import type { App } from './lib/app.svelte.ts'
  import { keepInView } from './lib/focus.ts'
  import Agents from './Agents.svelte'
  import Capture from './Capture.svelte'
  import Files from './Files.svelte'
  import General from './General.svelte'
  import Icon from './Icon.svelte'
  import Passkeys from './Passkeys.svelte'
  import Trash from './Trash.svelte'

  let { app, section, onclose }: { app: App; section: Section; onclose: (change?: Edit) => void } = $props()
  let dialog: HTMLDialogElement
  let open = $derived(section)
  /** What catches a thought or a page from elsewhere does not work on a phone. */
  const sections = SECTIONS.filter(one => one !== 'Capture' || !matchMedia('(pointer: coarse)').matches)
  /** A section with more than one view goes one back, or tells that it is at its first. */
  let inner = $state<{ back: () => boolean }>()

  $effect(() => { dialog.showModal() })
  $effect(() => {
    const tab = document.getElementById('section-' + open)!
    tab.focus({ preventScroll: true })
    return keepInView(tab.parentElement!, tab)
  })

  /** One step back, or out. */
  function back(event: Event) {
    event.preventDefault()
    const cancel = dialog.querySelector<HTMLButtonElement>('.cancel')
    if (cancel) cancel.click()
    else if (!inner?.back()) onclose()
  }

  function keys(event: KeyboardEvent) {
    const by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key]
    if (!by) return
    event.preventDefault()
    open = sections[(sections.indexOf(open) + by + sections.length) % sections.length]
  }
</script>

<!-- After a few Esc the browser closes it, whatever oncancel says, so it never hears of them. Back on Android is
     not a key. If it does close, nothing of it may stay, such as the key of an agent. -->
<dialog class="sheet" bind:this={dialog} onclose={() => onclose()} oncancel={back} onkeydown={event => { if (event.key === 'Escape' && !event.isComposing) back(event) }}
  onclick={event => { if (event.target === dialog) onclose() }} aria-labelledby="settings">
  <header><h1 id="settings">Settings</h1><button class="icon" aria-label="Close" onclick={() => onclose()}><Icon name="close" /></button></header>
  <div class="sections" role="tablist" aria-label="Sections" tabindex="-1" onkeydown={keys}>
    {#each sections as one (one)}
      <button id="section-{one}" role="tab" aria-selected={one === open} aria-controls="section" tabindex={one === open ? 0 : -1} onclick={() => open = one}>{one}</button>
    {/each}
  </div>
  <div class="panel" id="section" role="tabpanel" aria-labelledby="section-{open}">
    {#if open === 'General'}<General {app} {onclose} onfiles={() => open = 'Files'} />
    {:else if open === 'Capture'}<Capture {app} />
    {:else if open === 'Files'}<Files {app} {onclose} bind:this={inner} />
    {:else if open === 'Trash'}<Trash {app} {onclose} bind:this={inner} />
    {:else if open === 'Agents'}<Agents {app} {onclose} ontrash={() => open = 'Trash'} bind:this={inner} />
    {:else}<Passkeys {app} bind:this={inner} />{/if}
  </div>
</dialog>

<style>
  dialog[open] { display: grid; grid-template: auto minmax(0, 1fr) / 9rem minmax(0, 1fr); }
  .sections { display: flex; flex-direction: column; gap: 0.125rem; padding: 0.5rem 0; background: var(--surface); border-inline-end: 1px solid var(--line); overflow: hidden auto; }
  .sections button { min-height: var(--control); padding-inline: 1.125rem; border: 0 solid var(--unseen); border-inline-start-width: 2px; color: var(--secondary); }
  @media (hover: hover) { .sections button:hover { color: var(--heading); } }
  .sections [aria-selected="true"] { background: var(--tint); border-color: var(--accent); color: var(--heading); font-weight: 600; }
  .sections button:focus-visible { outline-offset: -2px; }
  @media (width < 40em) {
    /* Use the space above Settings as the keyboard comes up. */
    dialog[open] {
      grid-template: auto auto minmax(0, 1fr) / minmax(0, 1fr);
      height: max(90dvh, 24rem); max-height: calc(100dvh - env(safe-area-inset-top));
    }
    dialog > header, .sections { --control: var(--tool); }
    dialog > header { padding-block: clamp(0px, 50dvh - 12rem, 0.5rem); }
    .sections { flex-direction: row; gap: 0; padding: 0 0.25rem; border: 0; border-bottom: 1px solid var(--line); overflow: auto hidden; }
    .sections button { flex: 1; padding-inline: 0.5rem; text-align: center; border-width: 0 0 2px; }
    @media (height < 22em) {
      /* With the keyboard up, leave just one row above the panel. */
      dialog[open] { grid-template: auto minmax(0, 1fr) / minmax(0, 1fr) auto; }
      dialog > header { grid-area: 1 / 2; padding-inline: 0 0.25rem; }
      h1 { position: absolute; inset-inline-start: 0; clip-path: inset(50%); }
      .panel { grid-column: 1 / -1; }
    }
  }
</style>
