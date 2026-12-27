<!-- Every command. Ctrl+K opens it from anywhere, and so does ? when nothing
     is being typed, or the button with the dots. A note or a folder in the list
     has a small one of its own. -->
<script lang="ts" module>
  export interface Command { key: string; name: string; run: () => unknown; /** What does the same without the menu. */ keys?: string; /** Quick Log has it too. */ quick?: boolean }
</script>

<script lang="ts">
  import { label, pressed } from './lib/keys.ts'

  /** For one row, its name and the place of the pointer. */
  interface Spot { name: string; x: number; y: number }
  let { commands, onclose, spot }: { commands: Command[]; onclose: () => void; spot?: Spot } = $props()
  let dialog: HTMLDialogElement
  $effect(() => { dialog.showModal(); dialog.focus() })

  // Not through the close event, which comes too late for a fast next key.
  function close(command?: Command) {
    dialog.close()
    const at = document.activeElement
    if (at instanceof HTMLTextAreaElement) { // after a click, Chrome gives it the keys, but no caret and no chosen words
      at.blur()
      at.focus({ preventScroll: true })
    }
    onclose()
    command?.run()
  }
  function keys(event: KeyboardEvent) {
    const key = event.key.toLowerCase()
    const row = spot || matchMedia('(width < 22rem)').matches ? 1 : 2
    const step = { arrowdown: row, arrowup: -row, arrowright: 1, arrowleft: -1 }[key]
    if (step) {
      event.preventDefault()
      const all = [...dialog.querySelectorAll('button')]
      const at = all.indexOf(document.activeElement as HTMLButtonElement)
      return all[at < 0 ? 0 : at + step]?.focus()
    }
    const command = event.ctrlKey || event.metaKey || event.altKey ? undefined : commands.find(one => one.key === key)
    if (!command && pressed(event) !== 'mod+k') return
    event.preventDefault()
    event.stopPropagation()
    close(command)
  }
</script>

<dialog bind:this={dialog} class={{ spot }} style:--x={spot && `${spot.x}px`} style:--y={spot && `${spot.y}px`} style:--rows={commands.length} tabindex="-1" oncancel={event => { event.preventDefault(); close() }} onkeydown={keys} onclick={event => { if (event.target === dialog) close() }} aria-label={spot ? `Actions for ${spot.name}` : 'Commands'}>
  {#if spot}<h2>{spot.name}</h2>{/if}
  <div class="all">
    {#each commands as command (command.key)}
      <button onclick={() => close(command)}><kbd>{command.key}</kbd>{command.name}{#if command.keys}<span>{label(command.keys)}</span>{/if}</button>
    {/each}
  </div>
  {#if !spot}<p>{label('mod+k')} opens this from anywhere. {label('alt')} with ↑ or ↓ goes through your notes.</p>{/if}
</dialog>

<style>
  dialog { width: min(34rem, calc(100vw - 1rem)); margin: auto auto 1.25rem; padding: 0; border: 1px solid transparent; color: var(--text);
    outline: 0; background: linear-gradient(var(--raised) 0 0) padding-box, var(--dawn) border-box var(--raised); box-shadow: 0 0.5rem 2rem rgb(0 0 0 / 0.25); }
  dialog::backdrop { background: none; }
  .all { display: grid; grid-template-columns: 1fr 1fr; padding: 0.375rem; }
  button { display: flex; align-items: center; gap: 0.75rem; min-height: var(--control); padding: 0 0.625rem; }
  button:focus-visible { background: var(--tint); color: var(--heading); outline-offset: -2px; }
  @media (hover: hover) { button:hover { background: var(--tint); color: var(--heading); } }
  kbd { width: 1.375rem; text-align: center; font: 600 0.875rem/1.375rem var(--mono); color: var(--accent); border: 1px solid var(--border); }
  span { margin-inline-start: auto; font-size: 0.75rem; color: var(--secondary); }
  p { padding: 0.5rem 1rem; border-top: 1px solid var(--line); font-size: 0.75rem; color: var(--secondary); }
  h2 { padding: 0.5rem 1rem 0; font-size: 0.75rem; color: var(--secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .spot .all { grid-template-columns: 1fr; }
  @media (width >= 40em) {
    .spot { width: 17rem; margin: 0; inset-inline-start: min(var(--x), 100vw - 17.5rem); top: min(var(--y), 100dvh - (var(--rows) * var(--control) + 3.5rem)); }
  }
  @media (width < 40em) { dialog { width: 100vw; max-width: none; margin-bottom: 0; padding-bottom: env(safe-area-inset-bottom); } }
  @media (width < 34em) { span, p { display: none; } }
  @media (width < 22rem) { .all { grid-template-columns: 1fr; } } /* large text */
  @media (hover: none) and (pointer: coarse) { kbd, span, p { display: none; } }
</style>
