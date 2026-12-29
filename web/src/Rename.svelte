<!-- One field with the whole path of a note or a folder. A new folder is made by naming it. -->
<script lang="ts" module>
  /** What gets a path. Without a note, it is a folder. For a new one, path is the folder that it goes in. A copy is a new note. */
  export interface Named { path: string; note?: Note; make?: boolean; copy?: boolean; /** Chosen in the list, where the keys go on afterwards. */ row?: boolean }
</script>

<script lang="ts">
  import { untrack } from 'svelte'
  import { on } from 'svelte/events'
  import type { App } from './lib/app.svelte.ts'
  import { bytesOf, textOf, type Note } from './lib/model.ts'
  import { leadsTo, pathFor, spelled, suggested } from './lib/rename.ts'
  import { folder, within } from './lib/text.ts'
  import Icon from './Icon.svelte'

  let { app, named, onclose }: { app: App; named: Named; onclose: (path: string) => void } = $props()
  let dialog: HTMLDialogElement
  let field: HTMLInputElement
  const { note, make, copy, path: from } = untrack(() => named)
  const fresh = make || copy
  const id = note?.id
  const kind = note ? 'note' : 'folder'
  /** Where it is now. A note can move while this is open. */
  const now = () => fresh ? '' : id && app.store.note(id)?.path || from
  const notes = untrack(() => app.store.all())
  const paths = untrack(() => app.store.paths(notes))
  let written = $state(untrack(() => {
    if (!note) return from + (make && from ? '/' : '')
    const current = now()
    return suggested(from, bytesOf(note), copy ? paths : paths.filter(path => path !== current), copy)
  }))
  let links = $state(true)
  let problem = $state('')
  let busy = $state(false)

  const complete = untrack(() => app.complete) // or the links cannot be counted
  const leading = untrack(() => {
    if (!note || !complete || fresh) return 0
    const all = notes.filter(one => one.trashed === undefined)
    const leads = leadsTo(from, all)
    let count = 0
    for (const one of all) if (one.id !== id && leads(textOf(one), one.path)) count++
    return count
  })

  // Another folder can take the name. Look for a note still in the same folder.
  // Without one, we lose track if the row goes away or the window sleeps through a move.
  const contents = note || make ? undefined : notes.filter(one => one.trashed === undefined && within(one.path, from))
  let gone = false
  $effect(() => {
    if (contents?.length !== 0 || gone) return
    if (!app.rows?.some(row => !row.note && row.path === from)) gone = true
    else return on(document, 'freeze', () => { gone = true })
  })

  const every = untrack(() => app.folders(paths)).filter(one => note || make || !within(one, from))
  const here = $derived(folder(written))
  /** Every folder, or those that fit what is written before the last slash. */
  const offered = $derived(['', ...every.includes(here) ? every : every.filter(one => one.toLowerCase().includes(here.toLowerCase()))].filter(one => one !== here))

  $effect(() => { dialog.showModal(); mark() })

  // The dialog is only taken away. After its own close(), Chrome loses the
  // caret of the note behind it.
  let open = true
  $effect(() => () => { open = false }) // Back can take it away before the server answers
  function close(path = from) {
    if (open) onclose(path)
  }

  /** Selects the name, without the folder. */
  function mark() {
    field.focus()
    field.setSelectionRange(field.value.lastIndexOf('/') + 1, field.value.length)
    field.scrollLeft = field.scrollWidth
  }

  function put(into: string) {
    field.value = written = (into && into + '/') + written.slice(written.lastIndexOf('/') + 1)
    problem = ''
    mark()
  }

  async function save(event: SubmitEvent) {
    event.preventDefault()
    if (busy) return
    const to = spelled(pathFor(written, note ? from : ''), every)
    if (!fresh && to === now()) return close()
    if (contents) {
      const there = app.folders()
      if (!there.includes(from) && there.includes(to)) return close(to) // the first try worked, but the answer got lost
      const same = contents.length ? contents.some(({ id, path }) => {
        const now = app.store.note(id)
        return now && now.trashed === undefined && folder(now.path) === folder(path)
      }) : !gone
      if (!same) {
        problem = 'This folder may have moved. Choose it again.'
        return
      }
    }
    problem = app.problem(now(), to, kind) ?? ''
    if (problem) return field.focus()
    busy = true
    problem = await (make ? app.makeFolder(to) : copy ? app.copy(note!, to) : app.rename(from, to, links, id)) ?? ''
    busy = false
    if (!problem) close(to)
    else if (!open) app.say(problem) // it was closed before the answer came
  }
</script>

<dialog bind:this={dialog} oncancel={event => { event.preventDefault(); close() }} onclick={event => { if (event.target === dialog) close() }} aria-labelledby="rename">
  <form class="body" onsubmit={save}>
    <header><h1 id="rename">{make ? 'New folder' : copy ? 'Make a copy' : note ? 'Rename or move' : 'Rename or move the folder'}</h1><button type="button" class="icon" aria-label="Close" onclick={() => close()}><Icon name="close" /></button></header>
    <div class="field dawn"><input bind:this={field} bind:value={written} oninput={() => problem = ''} aria-label="Folder and name" aria-describedby="rename-help" aria-invalid={Boolean(problem)}
      enterkeyhint="done" autocomplete="off" autocapitalize="off" spellcheck="false"></div>
    <p id="rename-help" class={{ bad: problem }} role={problem ? 'alert' : undefined}>{problem || (note ? 'Folder/Name puts it in a folder, also a new one.' : app.sync === 'offline' ? 'This needs a connection, and there is none now.' : make ? 'A / puts it in another folder.' : 'Everything in it goes along. A / puts it in another folder.')}</p>
    {#if every.length}
      <div class="folders" role="group" aria-label={fresh ? 'Put it in a folder' : 'Move to a folder'}>
        {#each offered as one (one)}<button type="button" onclick={() => put(one)}>{one || 'No folder'}</button>{/each}
      </div>
    {/if}
    {#if leading && /[#|[\]]/.test(written)}
      <p>{leading === 1 ? 'Another note links' : `${leading} other notes link`} to this one. A wiki link cannot have # | [ or ] in the name, so it would lead nowhere.</p>
    {:else if !fresh && !(note && complete)}
      <label><input type="checkbox" bind:checked={links}><span>Update links {note ? 'in other notes ' : ''}that would lead nowhere.</span></label>
    {:else if leading}
      <label><input type="checkbox" bind:checked={links}><span>{leading === 1 ? 'Another note links' : `${leading} other notes link`} to this one. Update the links.</span></label>
    {/if}
    <div class="actions">
      <button class="button main" disabled={busy}>{busy ? 'Saving' : make ? 'Make folder' : copy ? 'Make copy' : 'Save'}</button>
      <button type="button" class="button" onclick={() => close()}>Cancel</button>
    </div>
  </form>
</dialog>

<style>
  dialog { width: min(32rem, calc(100vw - 2rem)); max-height: calc(100dvh - 2rem); }
  /* In a low window, or with the keyboard of a phone, the folders scroll and Save stays in sight. */
  dialog[open], .body { display: flex; flex-direction: column; }
  .body { min-height: 0; padding: 0.75rem 1.25rem 1.25rem; }
  .folders { min-height: calc(var(--control) - 0.25rem); }
  header { display: flex; align-items: center; justify-content: space-between; margin-inline-end: -0.5rem; }
  h1 { font-size: 1.125rem; }
  .field { margin-top: 0.5rem; }
  .field input { font: 0.875rem var(--mono); }
  p { margin-top: 0.375rem; font-size: 0.875rem; color: var(--secondary); }
  p.bad { color: var(--red); }
  label { display: flex; align-items: center; gap: 0.625rem; margin-top: 0.75rem; min-height: var(--control); cursor: pointer; }
  label input { appearance: none; width: 1rem; height: 1rem; flex: none; border: 1px solid var(--accent); cursor: pointer; }
  label input:checked { padding: 0.1875rem; background: linear-gradient(var(--accent) 0 0) content-box; }
  @media (forced-colors: active) { label input { appearance: auto; } }
  .actions { flex-wrap: nowrap; }
  /* At the top of a phone, so that the keyboard never covers it. */
  @media (width < 40em) {
    dialog { width: 100vw; max-width: none; margin: 0 0 auto; max-height: 100dvh; border-width: 0 0 1px; }
    .body { padding-top: calc(0.5rem + env(safe-area-inset-top)); }
  }
  @media (pointer: coarse) { .field input { font-size: max(1rem, 16px); } }
</style>
