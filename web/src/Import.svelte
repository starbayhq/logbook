<!-- A ZIP is checked in a private folder. Only the second step puts it in the notebook. -->
<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import { finishImport, MAX_FILE, previewImport, Refused, Unreachable, type ImportPreview } from './lib/api.ts'
  import { why, type App } from './lib/app.svelte.ts'
  import { sizeName } from './lib/files.ts'
  import { focus } from './lib/focus.ts'
  import { amount } from './lib/text.ts'
  import Icon from './Icon.svelte'

  let { app, file, back, onclose, onfiles }: { app: App; file: File; back: () => void; onclose: () => void; onfiles: () => void } = $props()
  const vault = untrack(() => app.store.server.vault!)
  const stop = new AbortController()
  let plan = $state.raw<ImportPreview>()
  let folder = $state('')
  let busy = $state(false), unsure = $state(false), expired = $state(false)
  let problem = $state(''), invalid = $state(false), done = $state('')

  function explain(error: unknown) {
    if (!(error instanceof Refused)) return why(error)
    if (error.status === 404 || error.status === 405) return 'Update the Logbook server to import a ZIP.'
    if (error.status === 413) return 'Use up to 10,000 items, 50 MB per file and 250 MB unpacked. The ZIP can be up to 50 MB.'
    return {
      backup: 'This looks like a server backup. Zip just the notes and their files, without the server’s state folder.',
      body: 'The transfer stopped. Try again.',
      busy: 'Another import is open. Finish it first or try again in 15 minutes.',
      archive: 'Choose a ZIP with notes or files inside. Check for a password, damaged files or names that differ only in case.',
      full: 'There is too little space on the server.',
      name: 'This name is already in use or reserved. Choose another folder name.',
      expired: 'This preview has expired. Check for the folder before importing again.',
    }[error.reason] ?? why(error)
  }

  // At large text sizes the message can be taller than the panel.
  function show(node: HTMLElement) {
    node.focus({ preventScroll: true })
    node.scrollIntoView()
  }

  const discard = (id: string) => void finishImport(vault, id, 'discard').catch(() => {}) // otherwise it expires
  function leave(event?: PageTransitionEvent) {
    if (event?.persisted || stop.signal.aborted) return // Back may bring this preview back
    stop.abort()
    if (plan && !busy && !done && !expired) {
      // The browser can drop the last request. Let this tab try again after a reload.
      if (event) try { sessionStorage.setItem('logbook.discard', plan.id) } catch { /* otherwise it expires */ }
      discard(plan.id)
    }
  }

  onMount(() => {
    if (file.size > MAX_FILE) problem = 'Choose a ZIP up to 50 MB.'
    else void previewImport(vault, file, stop.signal).then(p => {
      if (stop.signal.aborted) return discard(p.id)
      plan = p
      folder = p.folder
    }, error => problem = explain(error))
    return leave
  })

  async function submit(event: SubmitEvent) {
    event.preventDefault()
    if (!plan || busy || expired || done) return
    const name = folder.trim()
    problem = unsure ? '' : /[/\\]/.test(name) ? 'Give the folder a single name.' : app.problem('', name, 'folder') ?? ''
    invalid = !!problem
    if (invalid) return
    busy = true
    try {
      const result = await app.importFolder(vault, plan, name, unsure)
      unsure = false
      if (!result) {
        problem = 'The folder has not been imported yet. You can try again.'
        return
      }
      done = `Imported into ${result.folder}.` + (result.checkDisk ? ' Check the folder on the server. The disk reported a problem.' : '')
      if (stop.signal.aborted) app.say(done)
    } catch (error) {
      if (error instanceof Unreachable) unsure = true
      expired = error instanceof Refused && error.status === 410
      invalid = error instanceof Refused && (error.reason === 'name' || error.reason === 'path')
      problem = unsure && !expired ? 'The server did not answer. Check whether the folder arrived before trying again.' : explain(error)
      if (stop.signal.aborted) app.say(problem)
    } finally { busy = false }
  }
</script>

{#snippet warning()}
  <p class="bad" role="alert" id="import-error" tabindex="-1" {@attach show}>{problem}</p>
{/snippet}

<svelte:window onpagehide={leave} />

<header>
  <button class="icon cancel" aria-label="Back to General" disabled={busy} {@attach focus} onclick={back}><Icon name="back" /></button>
  <h2>Import ZIP</h2>
</header>
{#if done && plan}
  <section>
    <p role="status" tabindex="-1" {@attach show}>{done}</p>
    <div class="actions">
      {#if plan.notes > plan.unreadable || plan.empty}
        <button class="button main" onclick={() => { app.setScope('all'); app.find(''); app.showList(); onclose() }}>Show notes</button>
      {/if}
      {#if plan.files}<button class="button" onclick={onfiles}>Show files</button>{/if}
      <button class="button" onclick={back}>Done</button>
    </div>
  </section>
{:else if plan}
  <form onsubmit={submit}>
    <p role="status"><strong>{file.name}</strong> · {amount(plan) || 'No files'} · {sizeName(plan.bytes)}</p>
    {#if plan.empty}<p>{plan.empty} empty {plan.empty === 1 ? 'folder' : 'folders'}.</p>{/if}
    {#if plan.skipped}<p>Skipping {plan.skipped} {plan.skipped === 1 ? 'item' : 'items'} (hidden files, system files or symbolic links).</p>{/if}
    {#if plan.unreadable}<p>{plan.unreadable} {plan.unreadable === 1 ? 'note stays' : 'notes stay'} on disk only. Logbook opens UTF-8 notes up to 2 MB.</p>{/if}
    <label for="folder">New folder</label>
    <div class="field dawn">
      <input id="folder" bind:value={folder} readonly={busy || unsure || expired} autocomplete="off" spellcheck="false"
        oninput={() => { problem = ''; invalid = false }} aria-invalid={invalid} aria-describedby={invalid ? 'import-error' : 'preview'}>
    </div>
    <p id="preview">Nothing will be replaced. If names repeat, links like [[Crew]] can point elsewhere. This preview lasts 15 minutes.</p>
    {#if problem}{@render warning()}{/if}
    <div class="actions">
      {#if !expired}<button class="button main" disabled={busy || !folder.trim()}>{unsure ? busy ? 'Checking…' : 'Check import' : busy ? 'Importing…' : 'Import'}</button>{/if}
      <button class="button" type="button" disabled={busy} onclick={back}>{expired || unsure ? 'Back' : 'Cancel'}</button>
    </div>
  </form>
{:else}
  <section>
    {#if problem}{@render warning()}
    {:else}<p role="status">Checking {file.name} on the server…</p>{/if}
    <div class="actions"><button class="button" onclick={back}>{problem ? 'Back' : 'Cancel'}</button></div>
  </section>
{/if}

<style>
  /* Scroll the whole panel so a keyboard or large text leaves room for the answer. */
  form { flex: none; overflow: visible; }
  section { display: block; }
  p { scroll-margin-top: 0.375rem; }
</style>
