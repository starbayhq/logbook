<script lang="ts">
  import { running } from './lib/api.ts'
  import type { App } from './lib/app.svelte.ts'
  import { bookmark } from './lib/clip.ts'
  import { focus, Left } from './lib/focus.ts'
  import { label } from './lib/keys.ts'
  import { tryIt } from './lib/quick.ts'
  import page from '../extension/page.js?raw'
  import Setup from './Setup.svelte'

  let { app, onclose }: { app: App; onclose: () => void } = $props()
  let theme = $state(window.logbookTheme())
  let kept = $state<boolean | null>(null)
  let refused = $state(false)
  let quick = $state(false)
  let clipper = $state(false)
  const was = new Left()
  $effect(() => () => app.askOut(false))

  void navigator.storage?.persisted?.().then(yes => { kept = yes })

  async function protect() {
    kept = await navigator.storage.persist()
    refused = !kept
  }

  /** What the server does not have yet: 2 notes and 1 file. */
  const left = $derived(([[app.counts.waiting - app.counts.files, 'note'], [app.counts.files, 'file']] as const)
    .filter(([count]) => count).map(([count, one]) => `${count} ${one}${count === 1 ? '' : 's'}`).join(' and '))

  const THEMES = [['system', 'System'], ['day', 'Day'], ['dawn', 'Dawn']] as const
  const SYNC: Record<string, string> = {
    idle: 'Everything is synced', busy: 'Syncing', offline: 'No connection', trouble: 'The server has a problem',
    'signed-out': 'Signed out', 'other-vault': 'This address has another notebook now',
  }
  const skipped = $derived(app.store.server.skipped)
  const WHY: Record<string, string> = { large: 'over 2 MB', encoding: 'not in UTF-8', path: 'a very long path', name: 'a name with strange characters', read: 'cannot be opened' }
</script>

<section>
  <h2 id="theme">Theme</h2>
  <div class="choices" role="radiogroup" aria-labelledby="theme">
    {#each THEMES as [value, label]}
      <label><input type="radio" name="theme" {value} checked={theme === value} onchange={() => { theme = window.logbookTheme(value) }}><span>{label}</span></label>
    {/each}
  </div>
</section>

<section>
  <h2>Your notes</h2>
  <button class="button" onclick={() => { onclose(); void app.exportAll() }}>Export</button>
  <p>Export saves all notes and files that the server has as one ZIP file, without the trash, the history and hidden files.</p>
  <p>{app.counts.all.toLocaleString()} {app.counts.all === 1 ? 'note' : 'notes'}{#if app.store.server.folder}, on the server in <code>{app.store.server.folder}</code>{/if}</p>
  {#if skipped.length}
    <p>Logbook leaves out {skipped.slice(0, 5).map(one => `${one.path} (${WHY[one.reason] ?? one.reason})`).join(', ')}{skipped.length > 5 ? ` and ${skipped.length - 5} more` : ''}.</p>
  {/if}
</section>

{#if !matchMedia('(pointer: coarse)').matches}
  <section id="quick-log" tabindex="-1" aria-labelledby="quick-name">
    <h2 id="quick-name">Quick Log</h2>
    <p>A small window to write down a thought, whatever else you are doing. A keyboard shortcut can open it from anywhere on this computer.</p>
    <div class="actions">
      <button class="button" onclick={() => { app.hinted(); tryIt() }}>Try Quick Log</button>
      <button class="button" aria-expanded={quick} onclick={() => { app.hinted(); quick = !quick }}>Set up keyboard shortcut</button>
    </div>
    {#if quick}<Setup />{/if}
  </section>

  <section>
    <h2>Save web pages</h2>
    <button class="button" aria-expanded={clipper} onclick={() => { clipper = !clipper }}>Add to browser</button>
    <p>The article of a page becomes a note in Clippings. If you select something in it first, only that is saved, as a log.</p>
    {#if clipper}
      <div class="actions"><a class="button" href="/desktop/extension.zip" download="save-to-logbook.zip">Download for Chrome</a></div>
      <p>Also for Edge and Brave. Open <code>chrome://extensions</code>, turn on <b>Developer mode</b> and drop the file there. The button is then behind the puzzle icon beside the address. Or press {label('alt+shift+l')} on a page.</p>
      <p>In another browser, drag <a class="link" href={bookmark(page)} onclick={event => event.preventDefault()}>Save to Logbook</a> to the bookmarks bar and press it there. Some sites, such as GitHub, give it only the title and the address.</p>
    {/if}
  </section>
{/if}

<section>
  <h2>This device</h2>
  {#if !app.out}<button class="button" disabled={!app.loaded} {@attach was.back('out')} onclick={() => app.askOut(true)}>Sign out…</button>{/if}
  <p>{#if !app.loaded}Reading the notes on this device{:else if left && app.sync === 'idle'}{left} waiting to be sent{:else}{SYNC[app.sync]}{#if left}, {left} waiting to be sent{/if}{/if}.
    {#if app.shell === false}The browser could not save Logbook for offline use. Check that it trusts the server’s certificate.
    {:else if !app.complete}Not ready offline yet.
    {:else if app.shell}Ready offline.
    {:else}Getting the app ready for offline.{/if}</p>
  {#if kept === false}<p>The browser may clear the notes on this device when space runs out. <button class="link" onclick={protect}>Ask it not to</button>
    <span role="status">{#if refused}It said no. It says yes more easily once Logbook is installed as an app.{/if}</span></p>{/if}
  {#if app.out}
    <p class="warn" id="out">{left ? `${left} ${app.counts.waiting === 1 ? 'is' : 'are'} not on the server yet and would be lost.` : app.unsure ? '' : 'Every note is on the server.'}
      {app.newer ? 'Some of it is newer than a moment ago.' : ''}
      {app.unsure ? 'Logbook could not read everything on this device or in its other windows, so more may be lost.' : ''} Signing out removes all notes from this device.</p>
    <div class="actions">
      <button class="button" disabled={app.early} onclick={() => app.signOut()}>Sign out</button>
      {#if app.counts.waiting}<button class="button" onclick={() => app.downloadWaiting()}>Download {app.counts.waiting === 1 ? 'it' : 'them'}</button>{/if}
      {#key app.again}<button class="button cancel" aria-describedby="out" {@attach focus} onclick={() => { was.leave('out'); app.askOut(false) }}>Cancel</button>{/key}
    </div>
  {/if}
</section>

<section>
  <h2>About</h2>
  {#if running}<p>Version {running.replace(/^v/, '')}, see <a class="link" href="https://github.com/starbayhq/logbook/releases" target="_blank" rel="noopener noreferrer">what is new</a></p>{/if}
  <p><a class="link" href="https://logbook.starbayhq.com" target="_blank" rel="noopener noreferrer">logbook.starbayhq.com</a> and the <a class="link" href="https://github.com/starbayhq/logbook" target="_blank" rel="noopener noreferrer">source code</a></p>
</section>

<style>
  section { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 0.125rem 1.5rem; padding-block: 0.875rem; }
  section:first-of-type { display: flex; flex-wrap: wrap; justify-content: space-between; row-gap: 0.5rem; padding-top: 0.25rem; }
  section + section { border-top: 1px solid var(--line); }
  section > :is(h2, p) { grid-column: 1; }
  section > :is(.button, .choices) { grid-column: 2; grid-row: 1 / span 2; align-self: start; }
  section > :is(.warn, .actions) { grid-column: 1 / -1; }
  h2 { font-size: inherit; }
  /* As wide as the panel, like a row in a list. */
  section:focus-visible { outline: 0; background: var(--tint); box-shadow: -1.25rem 0 var(--tint), 1.25rem 0 var(--tint); }
  section:focus-visible h2 { color: var(--accent); }
  section > .choices { grid-row: 1; width: 14rem; }
  .warn { margin-top: 0.5rem; }
  a.button { text-decoration: none; }
  a[href^='javascript:'] { cursor: grab; }
  code { font: 0.8125rem/1.5 var(--mono); }
  @media (width < 40em) { section > .choices { width: 12.5rem; } }
</style>
