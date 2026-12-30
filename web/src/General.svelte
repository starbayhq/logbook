<script lang="ts">
  import Import from './Import.svelte'
  import { build } from './lib/api.ts'
  import type { App } from './lib/app.svelte.ts'
  import { focus, Left } from './lib/focus.ts'

  let { app, onclose, onfiles }: { app: App; onclose: () => void; onfiles: () => void } = $props()
  let picker = $state<HTMLInputElement>()
  let zip = $state<File>()
  let theme = $state(window.logbookTheme())
  let kept = $state<boolean | null>(null)
  let refused = $state(false)
  const was = new Left()
  $effect(() => () => app.askOut(false))

  void navigator.storage?.persisted?.().catch(() => false).then(yes => { kept = yes })

  async function protect() {
    kept = await navigator.storage.persist().catch(() => false)
    refused = !kept
  }

  /** What the server does not have yet: 2 notes and 1 file. */
  const left = $derived(([[app.counts.waiting - app.counts.files, 'note'], [app.counts.files, 'file']] as const)
    .filter(([count]) => count).map(([count, one]) => `${count} ${one}${count === 1 ? '' : 's'}`).join(' and '))

  const source = 'https://github.com/starbayhq/logbook'
  const { version: running, commit } = build
  // The 0.3.0 tag added only documentation and release instructions to this build.
  const version = running.endsWith('-8cd2a1b1b0c4') ? '0.3.0' : /^v?(\d+\.\d+\.\d+)$/.exec(running)?.[1]
  const releases = version ? `Logbook v${version}` : running ? 'Development build' : 'Releases'
  const short = /^[0-9a-f]{40}$/.test(commit) ? commit.slice(0, 8) : ''

  const THEMES = [['system', 'System'], ['day', 'Day'], ['dawn', 'Dawn']] as const
  const SYNC: Record<string, string> = {
    idle: 'Everything is synced', busy: 'Syncing', offline: 'No connection', trouble: 'The server has a problem',
    'signed-out': 'Signed out', 'other-vault': 'This address has another notebook now',
  }
  const skipped = $derived(app.skipped)
  const WHY: Record<string, string> = { large: 'over 2 MB', encoding: 'not in UTF-8', path: 'a very long path', name: 'a name with strange characters', read: 'cannot be opened' }
</script>

{#if zip}
  <Import {app} file={zip} {onclose} {onfiles} back={() => { was.leave('import'); zip = undefined }} />
{:else}
<section>
  <h2 id="theme">Theme</h2>
  <div class="choices" role="radiogroup" aria-labelledby="theme">
    {#each THEMES as [value, label]}
      <label><input type="radio" name="theme" {value} checked={theme === value} onchange={() => { theme = window.logbookTheme(value) }}><span>{label}</span></label>
    {/each}
  </div>
</section>

<section class="notes">
  <header>
    <h2>Your notes</h2>
    <div class="actions">
      <input hidden type="file" accept=".zip,application/zip,application/x-zip-compressed" bind:this={picker} onchange={event => zip = event.currentTarget.files?.[0]}>
      <button class="button" disabled={!app.loaded || !app.store.server.vault || !!app.out} {@attach was.back('import')} onclick={() => picker?.click()}>Import</button>
      <button class="button" onclick={() => { onclose(); void app.exportAll() }}>Export</button>
    </div>
  </header>
  <p>{app.counts.all.toLocaleString()} {app.counts.all === 1 ? 'note' : 'notes'}{app.complete ? '' : ' known so far'}.{#if app.store.server.folder} Server folder <code>{app.store.server.folder}</code>.{/if} Import a ZIP of notes and files into a new folder. Export saves what the server has in a ZIP, without trash, history or hidden files.</p>
  {#if skipped.length}
    <p>Logbook leaves out {skipped.slice(0, 5).map(one => `${one.path} (${WHY[one.reason] ?? one.reason})`).join(', ')}{skipped.length > 5 ? ` and ${skipped.length - 5} more` : ''}.</p>
  {/if}
</section>

<section>
  <h2>This device</h2>
  {#if !app.out}<button class="button" disabled={!app.loaded} {@attach was.back('out')} onclick={() => app.askOut(true)}>Sign out…</button>{/if}
  <p>{#if !app.loaded}Reading the notes on this device{:else if left && app.sync === 'idle'}{left} waiting to be sent{:else if app.sync === 'idle' && !app.complete}Getting notes{:else}{SYNC[app.sync]}{#if left}, {left} waiting to be sent{/if}{/if}.
    {#if app.shell === false}The browser could not save Logbook for offline use. Check that it trusts the server’s certificate.
    {:else if !app.complete}Not ready offline yet.
    {:else if app.shell}Ready offline.
    {:else}Getting the app ready for offline.{/if}</p>
  {#if kept === false}<p>The browser may clear the notes on this device when space runs out. <button class="link" onclick={protect}>Ask it not to</button>
    <span role="status">{#if refused}It said no. {#if app.tab}Installing Logbook as an app may help. Look in your browser’s menu.{:else}Wait for Synced before closing Logbook.{/if}{/if}</span></p>{/if}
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
  <div class="about">
    <p>
      <a class={['link', { version: running }]} href="{source}/releases" target="_blank" rel="noopener noreferrer" title={version ? 'Release notes' : running || undefined}>{releases}</a>
      {#if short}
        <a class="link" href="{source}/commit/{commit}" target="_blank" rel="noopener noreferrer" title={commit} aria-label="Commit {short}"><code>{short}</code></a>
        {#if running.endsWith('+dirty')}<span>+ local changes</span>{/if}
      {/if}
    </p>
    <p>
      <a class="link" href="https://logbook.starbayhq.com/" target="_blank" rel="noopener noreferrer">Website</a> ·
      <a class="link" href={source} target="_blank" rel="noopener noreferrer">Source code</a>
    </p>
  </div>
</section>

{/if}

<style>
  .notes { display: block; }
  .notes header { margin: 0 0 0.375rem; justify-content: space-between; flex-wrap: wrap; }
  .notes .actions { margin: 0; }
  section:first-of-type { display: flex; flex-wrap: wrap; justify-content: space-between; row-gap: 0.5rem; }
  .choices { width: 14rem; }
  .warn { grid-column: 1 / -1; margin-top: 0.5rem; }
  code { font: 0.8125rem/1.5 var(--mono); }
  .about { display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 0.625rem; margin-inline: -0.5rem; padding-inline: 0.25rem; overflow-x: clip; }
  /* The dot sits in the gap, outside the row when the website links wrap. */
  .about p + p::before { content: '·'; display: inline-block; width: 0.625rem; margin-inline-start: -0.625rem; text-align: center; }
  .version:not(:hover, :focus-visible) { color: inherit; text-decoration: none; }
  .about span { white-space: nowrap; }
  .about a, .about span { display: inline-block; padding-inline: 0.25rem; margin: 0; }
  @media (pointer: coarse) { .about { margin-block: -0.75rem; } }
  @media (width < 40em) { .choices { width: 12.5rem; } }
</style>
