<!-- What the open note said before. On a phone, first all versions and then the one that was chosen. -->
<script lang="ts">
  import { tick, untrack } from 'svelte'
  import { MediaQuery } from 'svelte/reactivity'
  import type { Past } from './lib/api.ts'
  import { why, type App } from './lib/app.svelte.ts'
  import { atEnd } from './lib/atEnd.ts'
  import { fullDate, when } from './lib/dates.ts'
  import { focus, Left } from './lib/focus.ts'
  import { isEmptied, textOf, titleOf } from './lib/model.ts'
  import { folder } from './lib/text.ts'
  import { Work } from './lib/work.svelte.ts'
  import Differences from './Differences.svelte'
  import Icon from './Icon.svelte'

  /** At is when an agent changed the note, if that is what the owner wants to see. */
  let { app, at, onclose, onrestore }: { app: App; at?: number; onclose: () => void; onrestore?: () => void } = $props()
  const note = untrack(() => app.page!)
  const work = new Work(untrack(() => app))
  const wide = new MediaQuery('width >= 40em')
  const was = new Left()
  const PAGE = 100
  let limit = $state(PAGE)
  let dialog: HTMLDialogElement
  let all = $state.raw<Past[]>([])
  let chosen = $state('')
  type Version = Past & { text: string }
  /** The one that was chosen, as soon as its text is here, and the one after it to compare with. Without that one it is the note now. */
  let loaded = $state.raw<Version & { after?: Version }>()
  // Only keep the previous version in sight while the list is beside it.
  const shown = $derived(wide.current || loaded?.id === chosen ? loaded : undefined)
  /** What took the place of that one, if it was kept. */
  const follower = (at: number) => at > 1 && all[at - 1].hash === all[at].next ? all[at - 1] : undefined
  /** Settings asks for one change of an agent, without what came after it. */
  let step = $state(untrack(() => Boolean(onrestore)))
  let whole = $state(false)
  let leaving = $state(false)
  const current = $derived.by(() => { void app.counts; return app.store.note(note.id) ?? note })
  const now = $derived(textOf(current))
  const agent = $derived(shown?.after ? shown.after.agent : current.draft === null && current.agent)
  const rows = $derived(all.slice(0, limit).map((one, i) => ({ ...one, ...when(one.modified, new Date()), more: one.lines - (all[i + 1] ?? one).lines })))
  const by = (one: Past) => one.owner ? 'You' : one.agent ?? ''

  void work.ask(() => app.versions(note.id), async found => {
    if (!matches(found)) return
    all = found
    // A move can change links long after the time in the list.
    const older = at && at !== note.modified ? found.filter(one => one.until! <= at) : found.slice(1)
    const first = at && !step && older.find(one => !one.agent) || older[0] // all that agents changed since the owner wrote
    if (first && (at || wide.current)) {
      chosen = first.id!
      limit += found.indexOf(first)
    }
    await tick()
    dialog.querySelector<HTMLElement>(':checked')?.focus()
  }, true)

  $effect(() => {
    const at = all.findIndex(one => one.id && one.id === chosen)
    if (at < 0) return void (loaded = undefined)
    let here = true
    const get = async (one: Past) => ({ ...one, text: await app.version(note.path, one.id!) })
    const next = step ? follower(at) : undefined
    const ready = untrack(() => loaded?.id === chosen ? loaded : undefined)
    if (ready && !next) return void (loaded = { ...ready, after: undefined })
    work.problem = ''
    Promise.all([ready ?? get(all[at]), next && get(next)]).then(([one, after]) => {
      if (here) loaded = { ...one, after }
    }, error => {
      if (!here) return
      work.problem = why(error)
      if (ready) step = false
      else chosen = '' // Another press on the same row can try again.
    })
    return () => { here = false }
  })

  /** When the list comes back beside the text or changes size, keep the
   *  chosen version in sight without taking the keys out of the text. */
  function open(sheet: HTMLDialogElement) {
    sheet.showModal()
    const watch = new ResizeObserver(() => {
      if (wide.current) sheet.querySelector(':checked')?.scrollIntoView({ block: 'nearest' })
      sheet.querySelector('section :focus')?.scrollIntoView({ block: 'nearest' })
    })
    watch.observe(sheet)
    return () => watch.disconnect()
  }

  function back(event: Event) {
    event.preventDefault()
    if (shown && !wide.current && (!onrestore || event.type === 'click')) {
      const row = dialog.querySelector<HTMLElement>(':checked')
      chosen = ''
      void tick().then(() => row?.focus())
    } else if (leaving) cancel()
    else onclose()
  }
  function cancel() {
    was.leave('forget')
    leaving = false
  }
  function matches(versions = all) {
    const here = app.store.note(note.id)
    if (here?.path === note.path && here.trashed === undefined && here.base === versions[0]?.hash &&
      (here.draft === null || here.draft === note.draft && isEmptied(here))) return true
    work.problem = 'This note changed. Open its history again.'
    return false
  }
  function bringBack() {
    if (!matches()) return
    void work.ask(() => app.bringBack(note, shown!.id!), onrestore ?? onclose)
  }
  const forget = () => matches() && work.ask(() => app.forget(note.path, all[1].id!), () => {
    app.say('The earlier versions are deleted.')
    onclose()
  })
</script>

<dialog class={['sheet', { one: shown, none: !chosen && !work.busy }]} bind:this={dialog} {@attach open} aria-labelledby="history" {onclose} oncancel={back}
  onkeydown={event => { if (event.key === 'Escape' && !event.isComposing) /* see Settings */ back(event) }} onclick={event => { if (event.target === dialog) onclose() }}>
  <header>
    <button class="icon back" aria-label="Back to all versions" onclick={back}><Icon name="back" /></button>
    <h1 id="history">History of {titleOf(note)}</h1>
    <button class="icon" aria-label="Close" onclick={onclose}><Icon name="close" /></button>
  </header>
  {#if work.problem}<p class="bad" role="alert">{work.problem}</p>{/if}
  <div class="all">
    <div role="radiogroup" aria-label="Versions">
      {#each rows as one, i (one.id ?? '')}
        {#if one.group !== rows[i - 1]?.group}<h2>{one.group}</h2>{/if}
        <label title={fullDate(one.modified)}>
          <input type="radio" name="version" value={one.id ?? ' '} bind:group={chosen} disabled={!one.id}>
          <time datetime={new Date(one.modified).toISOString()}>{one.mark}</time>
          <span>{by(one) || (one.id ? 'As it was' : 'As it is')}</span>
          <small>{one.id ? '' : 'now '}{one.more > 0 ? '+' + one.more : one.more ? '−' + -one.more : ''}</small>
        </label>
      {/each}
      {#if limit < all.length}{#key limit}<div {@attach atEnd(() => { limit += PAGE })}></div>{/key}{/if}
    </div>
    {#if !rows.length && work.busy}<p role="status">Getting the versions.</p>
    {:else if rows.length === 1}<p>{folder(note.path) === app.store.server.logs ? 'A log has no history. Only what an agent replaces is kept.' : 'There are no earlier versions yet.'}{rows[0].agent ? ' If you do not want this note, move it to the trash.' : ''}</p>
    {:else if leaving}
      <p id="forget">All earlier versions of this note are deleted for good. Those in your backups stay.</p>
      <div class="actions"><button class="button" disabled={work.busy} aria-describedby="forget" onclick={forget}>Delete them</button><button class="button" {@attach focus} onclick={cancel}>Cancel</button></div>
    {:else if rows.length}<p><button class="link" {@attach was.back('forget')} onclick={() => leaving = true}>Delete earlier versions…</button></p>{/if}
  </div>
  {#if shown}
    <section {@attach node => { if (!wide.current && !node.contains(document.activeElement)) node.querySelector<HTMLElement>('.raw')?.focus() }}>
      <p><strong>{by(shown) ? `${by(shown)} wrote this version` : 'This version is'}</strong> {by(shown) ? 'on' : 'from'} {fullDate(shown.modified)}. Bringing it back undoes every change since then.{#if !whole}<br>− This version · + {shown.after ? 'The next one' : 'The note now'}{#if agent}, by <strong>{agent}</strong>{/if}{/if}</p>
      {#if whole}
        <!-- svelte-ignore a11y_no_noninteractive_tabindex (the keys scroll it) -->
        <pre class="raw" tabindex="0" role="region" aria-label="All of this version">{shown.text}</pre>
      {:else}<Differences from={shown.text} to={shown.after?.text ?? now} />{/if}
      <div class="actions">
        <button class="button main" disabled={work.busy || shown.id !== chosen} onclick={bringBack}>Bring this version back</button>
        <button class="button" onclick={() => whole = !whole}>{whole ? 'Show what differs' : 'Show all of it'}</button>
        {#if !whole && follower(all.findIndex(one => one.id === shown!.id))}<button class="button compare" disabled={shown.id !== chosen} onclick={() => step = !step}>Compare with {step ? 'now' : 'the next one'}</button>{/if}
      </div>
    </section>
  {/if}
</dialog>

<style>
  dialog[open] { display: grid; grid-template: auto auto minmax(0, 1fr) / min(14rem, 50%) minmax(0, 1fr); }
  dialog > header, .all { --control: var(--tool); }
  .back { margin-inline-start: -0.75rem; }
  h1 { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  dialog > p { grid-column: 1 / -1; padding: 0.75rem 1.25rem; color: var(--red); }
  .all { grid-row: 3; display: flex; flex-direction: column; overflow: auto; padding-bottom: 1rem; background: var(--surface); border-inline-end: 1px solid var(--line); }
  [role="radiogroup"] { min-height: var(--control); overflow: hidden auto; overscroll-behavior: contain; }
  h2 { padding: 0.75rem 1rem 0.125rem; font-size: 0.75rem; color: var(--secondary); }
  label { position: relative; display: grid; grid-template-columns: 3.75rem minmax(0, 1fr) auto; align-items: center; min-height: var(--control); padding-inline: 0.875rem 1rem; border-inline-start: 2px solid var(--unseen); }
  label:has(:checked) { background: var(--tint); border-color: var(--accent); }
  label:has(:focus-visible) { outline: 2px solid var(--accent); outline-offset: -2px; }
  @media (hover: hover) { label:has(:enabled):hover { background: var(--tint); } }
  input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
  :disabled { cursor: default; }
  :is(time, small) { font-size: 0.75rem; font-variant-numeric: tabular-nums; color: var(--secondary); }
  label span { margin-inline-end: 0.5rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 560; color: var(--heading); }
  .all :is(p, .actions) { margin: 0.75rem 1rem 0; color: var(--secondary); }
  section { grid-row: 3; display: flex; flex-direction: column; min-width: 0; padding: 0.875rem 1.25rem; overflow: auto; }
  section :global(.raw) { flex: 1 0 clamp(3.25rem, 20dvh, 5rem); }
  .compare { width: 13rem; } /* Leave room for both labels, or a second tap can bring a version back. */
  strong { overflow-wrap: anywhere; color: var(--heading); font-weight: 600; }
  @media (width >= 40em) { dialog { width: min(60rem, calc(100vw - 2rem)); height: min(42rem, calc(100dvh - 2rem)); } .back { display: none; }
    .none[open] { width: 24rem; height: fit-content; grid-template-columns: minmax(0, 1fr); } }
  @media (width < 40em) {
    dialog[open] { grid-template-columns: minmax(0, 1fr); }
    .all { border: 0; background: none; }
    .one .all, dialog:not(.one) .back { display: none; }
  }
</style>
