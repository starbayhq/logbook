<!-- The headings of the open note, to go straight to one of them. -->
<script lang="ts" module>
  export interface Heading { name: string; level: number; /** On the page. */ part: HTMLElement }
</script>

<script lang="ts">
  import { same } from './lib/text.ts'

  let { all, now, onclose }: { all: Heading[]; /** The one where the owner is. */ now: number; onclose: (to?: Heading) => void } = $props()
  let dialog: HTMLDialogElement
  let field: HTMLInputElement
  let typed = $state('')
  const words = $derived(same(typed).split(/\s+/))
  const found = $derived(all.filter(({ name }) => words.every(word => same(name).includes(word))))
  let picked = $derived(typed ? 0 : now)
  const top = $derived(Math.min(...all.map(one => one.level)))

  $effect(() => {
    field.inert = matchMedia('(pointer: coarse)').matches // it does not get the focus then, and the keyboard of a phone does not cover the list
    dialog.showModal()
    field.inert = false
    document.getElementById('heading-' + now)!.scrollIntoView({ block: 'center' })
  })
  $effect(() => { void typed; document.getElementById('heading-' + picked)?.scrollIntoView({ block: 'nearest' }) })

  function close(to?: Heading) {
    dialog.close()
    onclose(to)
  }

  function keys(event: KeyboardEvent) {
    const by = { ArrowDown: 1, ArrowUp: -1, Enter: 0 }[event.key]
    if (by === undefined || event.isComposing) return
    event.preventDefault()
    if (!found.length) return
    if (by) picked = (picked + by + found.length) % found.length
    else close(found[picked])
  }
</script>

<dialog bind:this={dialog} tabindex="-1" aria-label="Go to a heading" oncancel={event => { event.preventDefault(); close() }} onclick={event => { if (event.target === dialog) close() }}>
  <input bind:this={field} bind:value={typed} onkeydown={keys} placeholder="Go to a heading" aria-label="Heading" enterkeyhint="go" autocomplete="off" autocapitalize="off" spellcheck="false"
    role="combobox" aria-expanded="true" aria-autocomplete="list" aria-controls="headings" aria-activedescendant={found.length ? 'heading-' + picked : undefined}>
  <div class="options" id="headings" role="listbox" aria-label="Headings">
    {#each found as one, i (one)}
      <button id={'heading-' + i} role="option" tabindex="-1" aria-selected={i === picked} style:--level={typed ? 0 : one.level - top} onclick={() => close(one)}><span>{one.name}</span></button>
    {:else}<p>No heading has “{typed.trim()}”.</p>{/each}
  </div>
</dialog>

<style>
  dialog { width: min(30rem, calc(100vw - 1rem)); margin: 4rem auto auto; padding: 0; border: 1px solid transparent; color: var(--text);
    outline: 0; background: linear-gradient(var(--raised) 0 0) padding-box, var(--dawn) border-box var(--raised); box-shadow: 0 0.5rem 2rem rgb(0 0 0 / 0.25); }
  dialog::backdrop { background: none; }
  input { display: block; width: 100%; height: calc(var(--control) + 0.5rem); padding: 0 1rem; border: 0; border-bottom: 1px solid var(--line); outline: 0; background: none; }
  input::placeholder { color: var(--secondary); opacity: 1; }
  .options { max-height: min(26rem, 100dvh - 9rem); }
  button { padding-inline-start: calc(0.5rem + var(--level) * 1rem); }
  p { padding: 0.375rem 0.625rem; color: var(--secondary); overflow-wrap: anywhere; }
  @media (max-width: 639px) { dialog { width: 100vw; max-width: none; margin-top: 0; padding-top: env(safe-area-inset-top); border-width: 0 0 1px; } }
  @media (pointer: coarse) { input { font-size: max(1rem, 16px); } }
</style>
