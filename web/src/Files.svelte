<!-- The files that are not notes, the largest first, and which notes use them. -->
<script lang="ts">
  import { untrack } from 'svelte'
  import { fileAddress, type Inventory } from './lib/api.ts'
  import type { App } from './lib/app.svelte.ts'
  import { atEnd } from './lib/atEnd.ts'
  import { fullDate } from './lib/dates.ts'
  import { sizeName, uses } from './lib/files.ts'
  import { focus, goOn, Left } from './lib/focus.ts'
  import { titleOf } from './lib/model.ts'
  import { low, words } from './lib/search.ts'
  import { folder, PDF, PICTURE } from './lib/text.ts'
  import { Work } from './lib/work.svelte.ts'

  let { app, onclose }: { app: App; onclose: () => void } = $props()
  const PAGE = 80
  let list = $state<HTMLElement>()
  let inventory = $state.raw<Inventory>()
  const all = $derived(inventory?.files)
  const used = $derived.by(() => {
    if (!all) return uses([], [])
    void app.counts // another window may have changed a note since this list opened
    return uses(all, app.store.all().filter(note => note.trashed === undefined).sort((a, b) => b.modified - a.modified))
  })
  let unused = $state(false)
  let typed = $state('')
  let limit = $state(PAGE)
  let leaving = $state.raw<{ path: string; notes: Set<string> } | null>(null)
  const was = new Left()
  const work = new Work(untrack(() => app))
  const terms = $derived(words(typed.normalize()))
  const largest = $derived(all?.toSorted((a, b) => b.size - a.size) ?? [])
  const paths = $derived(largest.map(file => low(file.path.normalize())))
  const rows = $derived(largest.filter(({ path }, i) => (!unused || !used.has(path)) && terms.every(word => paths[i].includes(word))))
  const skipped = $derived(app.skipped.length)

  const load = () => work.ask(() => app.files(), files => {
    inventory = files
    queueMicrotask(() => goOn(list, -1)) // Try again is gone.
  }, true)
  void load()

  function filter(only: boolean, text = typed) {
    unused = only
    typed = text
    leaving = null
    limit = PAGE
    list!.scrollTop = 0
  }

  export function back() {
    if (!typed) return false
    filter(unused, '')
    return true
  }

  function remove(path: string) {
    work.problem = ''
    leaving = { path, notes: new Set(used.get(path)?.map(note => note.id)) }
  }

  function trash(path: string) {
    const position = () => rows.slice(0, limit).findIndex(one => one.path === path)
    const at = position()
    return work.ask(async () => {
      const base = await app.trashFile(inventory!, path, leaving!.notes)
      if (base) return { files: all!.filter(one => one.path !== path), base }
      leaving = null
      // Keep the search field and scroll position while the buttons are disabled.
      const fresh = await app.files().catch(error => { inventory = undefined; throw error })
      work.problem = 'Files or notes may have changed. Review the updated list before removing a file.'
      return fresh
    }, files => {
      inventory = files
      leaving = null
      // Only a successful removal hands the keyboard to the next file.
      queueMicrotask(() => goOn(list, work.problem ? position() : at))
    })
  }

  const name = (path: string) => path.slice(path.lastIndexOf('/') + 1)
  function user(path: string): string {
    const [note, ...others] = used.get(path) ?? []
    if (!note) return ''
    return titleOf(note) + (others.length ? ` and ${others.length} other ${others.length === 1 ? 'note' : 'notes'}` : '')
  }

  /** To the note that uses it. The browser opens a file that no note uses. */
  function visit(event: MouseEvent, path: string) {
    const [note] = used.get(path) ?? []
    if (!note) return
    event.preventDefault()
    if (app.visit(app.store.note(note.id)?.path ?? note.path)) onclose()
    else work.problem = 'This note is not there any more.'
  }
</script>

{#if all}
  <p role="status">{rows.length.toLocaleString()} {rows.length === 1 ? 'file' : 'files'}{unused ? ' that no note uses' : ''}, {sizeName(rows.reduce((sum, one) => sum + one.size, 0))}.
    {#if unused && skipped}Logbook could not read {skipped === 1 ? 'one note or folder' : `${skipped} notes or folders`}, which may use some of them.{/if}
    {#if unused && all.some(({ path }) => /\.canvas$/i.test(path))}A canvas may use some of them too.{/if}</p>
  <div class="choices" role="radiogroup" aria-label="Which files">
    {#each [[false, 'All files'], [true, 'Not used']] as const as [value, label]}
      <label><input type="radio" name="unused" checked={unused === value} onchange={() => filter(value)}><span>{label}</span></label>
    {/each}
  </div>
  {#if all.length > 10 || typed}
    <div class="field dawn">
      <input type="search" value={typed} oninput={event => filter(unused, event.currentTarget.value)} placeholder="Find a file by name or folder" aria-label="Find a file" autocomplete="off" autocapitalize="off" spellcheck="false">
    </div>
  {/if}
{:else}<p>Pictures, PDFs and everything else that is not a note.</p>{/if}
{#if all?.length && !inventory?.base}<p>The server did not send a version of this list. Update the server and reopen Files to remove a file.</p>{/if}
{#if work.problem}<p class="bad" role="alert">{work.problem}</p>{/if}
<div class="list" bind:this={list}>
  {#if all}
    <ul>
      {#each rows.slice(0, limit) as { path, size, modified } (path)}
        {const preview = $derived(PICTURE.test(path) || PDF.test(path))}
        {const place = $derived(folder(path))}
        <li>
          <a class="row" href={fileAddress(path, '')} title={`${path}, ${fullDate(modified)}`} onclick={event => visit(event, path)}
            target={preview ? '_blank' : undefined} rel={preview ? 'noopener' : undefined} download={preview ? undefined : name(path)}>
            <span class="title">{name(path)}</span><span>{sizeName(size)}</span>
            <span class="place">{used.has(path) ? `Used in ${user(path)}` : 'Not used'}{place && ` · ${place}`}</span>
          </a>
          {#if leaving?.path !== path}<button class="link" disabled={work.busy || !inventory?.base} aria-label={`Remove ${name(path)}${place && ` in ${place}`}`} {@attach was.back(path)} onclick={() => remove(path)}>Remove…</button>
          {:else}
            <p class="may" id="may">{used.has(path) ? `${user(path)} would not show it any more. ` : ''}You can take it back from the trash.</p>
            <div class="actions"><button class="button" disabled={work.busy} aria-label={`Move to trash (${path})`} onclick={() => trash(path)}>Move to trash</button><button class="button cancel" disabled={work.busy} aria-describedby="may" {@attach focus} onclick={() => { was.leave(path); leaving = null }}>Cancel</button></div>
          {/if}
        </li>
      {/each}
    </ul>
    {#if limit < rows.length}{#key limit}<div {@attach atEnd(() => { limit += PAGE })}></div>{/key}{/if}
    {#if !rows.length}<p>{terms.length ? 'No matching files.' : all.length ? 'Every file is used in a note.' : 'There are no files yet. What you add to a note is kept here.'}</p>{/if}
  {:else if work.busy}<p>Getting the files.</p>
  {:else}<div class="actions"><button class="button" onclick={load} {@attach node => { if (document.activeElement === document.body) node.focus() }}>Try again</button></div>{/if}
</div>

<style>
  .choices, .field { margin-top: 0.75rem; }
  .field { --control: var(--tool); }
  .field input { scroll-margin-block: 1px 8.5rem; } /* Keep room above the keyboard for a match, even with its size on the next line. */
  .field input::-webkit-search-cancel-button { filter: grayscale(1); }
  a { color: inherit; text-decoration: none; }
  .row .title { white-space: normal; overflow-wrap: anywhere; }
  .place { grid-column: 1 / -1; }
  ul li { padding: 0; padding-inline-end: 1.25rem; }
  li > :is(.may, .actions) { margin-inline-start: 1.25rem; }
  .actions { margin-block: 0.5rem 0.75rem; }
  /* The list already leaves room at the end of a row. */
  .row:has(+ .link) { padding-inline-end: 0; }
  .row:has(+ .may) { grid-column: 1 / -1; width: auto; margin-inline-end: -1.25rem; }
  @media (width < 22rem) { li > .link { margin-inline-start: 1.25rem; padding-inline-start: 0; } }
</style>
