<!-- What was deleted, and what agents replaced. Nothing is erased here. -->
<script lang="ts">
  import { untrack } from 'svelte'
  import type { Trash, Trashed, TrashedFolder } from './lib/api.ts'
  import type { App } from './lib/app.svelte.ts'
  import { fullDate, shortDate } from './lib/dates.ts'
  import { focus, Left } from './lib/focus.ts'
  import { amount, folder, isNote, same, summary, toEditor, within } from './lib/text.ts'
  import { Work } from './lib/work.svelte.ts'
  import Icon from './Icon.svelte'

  let { app, onclose }: { app: App; onclose: () => void } = $props()
  interface Row extends Trashed { text: string; title: string }
  const PAGE = 50
  let all = $state.raw<Trash | null>(null)
  let texts = $state.raw(new Map<string, string>())
  /** Only what is in this one. */
  let whole = $state.raw<TrashedFolder | null>(null)
  /** How many of the list have their text here, if they are notes, and how many that was before a folder was opened. */
  let asked = $state(0)
  let before = 0
  let shown = $state.raw<Row | null>(null)
  /** The row that was opened last. */
  const was = new Left()
  const work = new Work(untrack(() => app))
  const name = (path: string) => path.slice(path.lastIndexOf('/') + 1)

  const list = $derived.by((): (Trashed | TrashedFolder)[] => {
    const { notes, folders } = all ?? { notes: [], folders: [] }
    if (whole) return notes.filter(one => within(one.path, whole!.path))
    return [...folders, ...notes.filter(one => !folders.some(dir => within(one.path, dir.path)))].sort((a, b) => b.modified - a.modified)
  })
  const rows = $derived(list.slice(0, asked).flatMap((one): (Row | TrashedFolder)[] => {
    if ('notes' in one) return [one]
    if (!isNote(one.path)) return [{ ...one, text: '', title: name(one.from) }]
    const text = texts.get(one.path)
    return text === undefined ? [] : [{ ...one, text, title: summary(text, one.from).title }]
  }))
  const taken = $derived(shown ? app.store.paths().includes(shown.from) : whole && app.folders().some(one => same(one) === same(whole!.from)))
  const unseen = $derived(whole ? whole.notes + whole.files - list.length : 0)

  void more()

  async function more() {
    let at = whole
    await work.ask(async () => {
      if (!all) {
        all = await app.trashed()
        if (at && whole === at) {
          const path = at.path
          at = whole = all.folders.find(one => one.path === path) ?? null
          if (!whole) shown = null
        }
      }
      const next = list.slice(asked, asked + PAGE)
      const wanted = next.filter(one => isNote(one.path))
      if (!wanted.length) return { next, notes: [] }
      const { notes, done } = await app.readTrash(wanted.map(one => one.path))
      const rest = wanted[Math.max(1, done)]
      if (rest) next.splice(next.indexOf(rest))
      return { next, notes }
    }, ({ next, notes }) => {
      texts = new Map([...texts, ...notes.map(({ path, text }) => [path, text] as const)])
      if (at === whole) asked += next.length
    }, true)
    if (at !== whole && !asked) void more() // a folder was opened meanwhile
  }

  async function takeBack() {
    const one = (shown ?? whole)!
    let refresh = false
    await work.ask(() => app.takeBack(one), open => {
      if (one === (shown ?? whole)) {
        open?.()
        onclose()
      } else refresh = true
    })
    // Back may have taken the owner to another deleted note before this one came back.
    if (refresh) {
      all = null
      asked = before = 0
      await more()
    }
  }

  function look(one: TrashedFolder) {
    before = asked
    whole = one
    asked = 0
    void more()
  }

  export function back() {
    if (!shown && !whole) return false
    work.problem = ''
    was.leave((shown ?? whole)!.path)
    if (shown) shown = null
    else {
      whole = null
      asked = before
      if (!asked) void more()
    }
    return true
  }
</script>

{#snippet problem()}{#if work.problem}<p class="bad" role="alert">{work.problem}</p>{/if}{/snippet}

{#if shown || whole}
  <header>
    <button class="icon" aria-label={shown && whole ? 'Back to the folder' : 'Back to the trash'} onclick={back} {@attach focus}><Icon name="back" /></button>
    <h2>{shown?.title ?? name(whole!.from)}</h2>
  </header>
{/if}
{#if shown}
  <p>{shown.from}, in the trash since {fullDate(shown.modified)}.{#if taken}{' '}A note with this name is there now. It stays, and this one gets another name beside it.{/if}</p>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (the keys scroll it) -->
  {#if isNote(shown.from)}<pre class="raw" tabindex="0" role="region" aria-label="The note" {@attach focus}>{toEditor(shown.text)}</pre>{/if}
  {@render problem()}
  <div class="actions"><button class="button main" disabled={work.busy} onclick={takeBack}>Take it back</button></div>
{:else}
  {#if whole}
    <p>The folder {whole.from} with {amount(whole) || 'no notes'}, in the trash since {fullDate(whole.modified)}.{#if taken}{' '}A folder with this name is there now. It stays, and this one gets another name beside it.{/if}
      {#if unseen}{unseen === 1 ? 'One file is not shown here, but it comes' : `${unseen.toLocaleString()} files are not shown here, but they come`} back with the folder.{/if}</p>
    <div class="actions"><button class="button main" disabled={work.busy} onclick={takeBack}>Take back the whole folder</button></div>
  {:else}<p>Deleted notes and files.</p>{/if}
  {@render problem()}
  <div class="list">
    {#each rows as row (row.path)}
      <button class="row" {@attach was.back(row.path)} onclick={() => { if ('notes' in row) look(row); else { shown = row; work.problem = '' } }}>
        <span class="title">{'notes' in row ? name(row.from) : row.title}</span>
        <time datetime={new Date(row.modified).toISOString()} title={fullDate(row.modified)}>{shortDate(row.modified, new Date())}</time>
        <span class="place">{#if 'notes' in row}Folder with {amount(row) || 'no notes'}{folder(row.from) && ` · ${folder(row.from)}`}{:else}{folder(row.from) || 'No folder'}{/if}</span>
      </button>
    {/each}
    {#if work.busy}<p>Getting the trash.</p>
    {:else if !all || asked < list.length}<div class="actions"><button class="button" onclick={more}>{asked ? 'Show more' : 'Try again'}</button></div>
    {:else if !rows.length && !whole}<p>The trash is empty.</p>{/if}
  </div>
{/if}

<style>
  pre ~ .actions { margin-bottom: 1rem; }
  pre { flex: 1; min-height: 0; }
</style>
