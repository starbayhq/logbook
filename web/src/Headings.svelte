<!-- The headings of the open note, to go straight to one of them, to copy a link to it, or to select its section. -->
<script lang="ts" module>
  export interface Heading { name: string; level: number; /** On the page. */ part: HTMLElement }
</script>

<script lang="ts">
  import { keepInView } from './lib/focus.ts'
  import { label, pressed } from './lib/keys.ts'
  import { low } from './lib/search.ts'

  type How = 'copy' | 'select'
  let { all, now, writing, onclose }: { all: Heading[]; /** The one where the owner is. */ now: number; writing: boolean; onclose: (to?: Heading, how?: How) => void } = $props()
  let dialog: HTMLDialogElement
  let field: HTMLInputElement
  let list: HTMLElement
  let typed = $state('')
  const words = $derived(low(typed).split(/\s+/))
  const found = $derived(all.filter(({ name }) => words.every(word => low(name).includes(word))))
  let picked = $derived(typed ? 0 : now)
  const top = $derived(Math.min(...all.map(one => one.level)))

  $effect(() => {
    field.inert = matchMedia('(pointer: coarse)').matches // it does not get the focus then, and the keyboard of a phone does not cover the list
    dialog.showModal()
    field.inert = false
    document.getElementById('heading-' + now)!.scrollIntoView({ block: 'center' })
  })
  $effect(() => {
    void typed
    const row = document.getElementById('heading-' + picked)
    if (row) return keepInView(list, row)
  })

  function close(to?: Heading, how?: How) {
    dialog.close()
    onclose(to, how)
  }

  function keys(event: KeyboardEvent) {
    const copy = pressed(event) === 'mod+c' && field.selectionStart === field.selectionEnd
    const by = copy ? 0 : { ArrowDown: 1, ArrowUp: -1, Enter: 0 }[event.key]
    if (by === undefined || event.isComposing) return
    event.preventDefault()
    if (!found.length) return
    if (by) picked = (picked + by + found.length) % found.length
    else close(found[picked], copy ? 'copy' : writing && event.shiftKey ? 'select' : undefined)
  }
</script>

<dialog class="popup" bind:this={dialog} tabindex="-1" aria-label="Go to a heading" oncancel={event => { event.preventDefault(); close() }} onclick={event => { if (event.target === dialog) close() }}>
  <input bind:this={field} bind:value={typed} onkeydown={keys} placeholder="Go to a heading" aria-label="Heading" enterkeyhint="go" autocomplete="off" autocapitalize="off" spellcheck="false"
    role="combobox" aria-expanded="true" aria-autocomplete="list" aria-controls="headings" aria-activedescendant={found.length ? 'heading-' + picked : undefined}>
  <div bind:this={list} class="options" id="headings" role="listbox" tabindex="-1" aria-label="Headings">
    {#each found as one, i (one)}
      <button id={'heading-' + i} role="option" tabindex="-1" aria-selected={i === picked} style:--level={typed ? 0 : one.level - top} onclick={() => close(one)}><span>{one.name}</span></button>
    {:else}<p>No heading has “{typed.trim()}”.</p>{/each}
  </div>
  {#if found.length}<button class="copy" onclick={() => close(found[picked], 'copy')}><span>Copy a link to {found[picked].name}</span><small>{label('mod+c')}</small></button>{/if}
  {#if writing && found.length}<button class="copy" onclick={() => close(found[picked], 'select')}><span>Select all of {found[picked].name}</span><small>{label('shift+enter')}</small></button>{/if}
</dialog>

<style>
  dialog { width: min(30rem, calc(100vw - 1rem)); margin: min(4rem, 10dvh) auto auto; }
  input { display: block; width: 100%; height: calc(var(--control) + 0.5rem); padding: 0 1rem; border: 0; border-bottom: 1px solid var(--line); outline: 0; background: none; }
  .options { max-height: max(var(--control) + 0.75rem, min(26rem, 100dvh - 14.5rem)); }
  .options button { padding-inline-start: calc(0.5rem + var(--level) * 1rem); }
  .copy { display: flex; align-items: center; gap: 0.75rem; width: 100%; min-height: var(--control); padding: 0 1rem; border-top: 1px solid var(--line); font-size: 0.75rem; color: var(--secondary); }
  .copy span { flex: 1; overflow: hidden; text-align: start; text-overflow: ellipsis; white-space: nowrap; }
  @media (hover: hover) { .copy:hover { color: var(--accent); } }
  p { padding: 0.375rem 0.625rem; color: var(--secondary); overflow-wrap: anywhere; }
  @media (width < 40em) { dialog { width: 100vw; max-width: none; margin-top: 0; padding-top: env(safe-area-inset-top); border-width: 0 0 1px; } }
  @media (pointer: coarse) { input { font-size: max(1rem, 16px); } small { display: none; } }
</style>
