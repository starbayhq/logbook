<!-- Tells about Quick Log, once on each computer. It is under the list, so nothing moves in the note. -->
<script lang="ts">
  import type { App } from './lib/app.svelte.ts'

  let { app, onsetup }: { app: App; onsetup: () => void } = $props()
  // Two windows can read “unseen” before either gets the other's storage event.
  // Keep one owner until the hint leaves the screen.
  let release: (() => void) | undefined
  function seen() {
    if (document.hidden || release) return
    const closed = new Promise<void>(done => { release = done })
    void navigator.locks.request('logbook.hint', { ifAvailable: true }, lock => {
      if (!release) return
      if (!lock) { app.hint = false; return }
      app.hinted('seen')
      return closed
    })
  }
  $effect(() => {
    seen()
    return () => { release?.(); release = undefined }
  })
</script>

<svelte:document onvisibilitychange={seen} />
<section aria-label="Quick Log">
  <p>Capture a thought from anywhere with a keyboard shortcut.</p>
  <button class="link" onclick={onsetup}>Set up Quick Log</button>
  <button class="later" onclick={() => { app.hinted(); app.focusEditor() }}>Maybe later</button>
</section>

<style>
  section { padding: 0.75rem 1rem; border-top: 1px solid var(--line); }
  p { margin-bottom: 0.375rem; color: var(--secondary); }
  .later { margin-inline-start: 1rem; color: var(--secondary); }
  @media (hover: hover) { .later:hover { color: var(--heading); } }
</style>
