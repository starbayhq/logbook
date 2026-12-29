<!-- The agents that may use the notes, and what they changed. The key of a new
     one is in this panel and nowhere else, until it closes. -->
<script lang="ts">
  import { untrack } from 'svelte'
  import { fileAddress, type Agent, type Agents, type Change } from './lib/api.ts'
  import { updated, type App } from './lib/app.svelte.ts'
  import { fullDate, shortDate } from './lib/dates.ts'
  import { focus, goOn, Left } from './lib/focus.ts'
  import { titleOf } from './lib/model.ts'
  import { FOR_AGENTS } from './lib/rename.ts'
  import { fileName, folder, isTimed } from './lib/text.ts'
  import { Work } from './lib/work.svelte.ts'
  import Icon from './Icon.svelte'
  import type { Edit } from './Settings.svelte'

  let { app, onclose, ontrash }: { app: App; onclose: (change?: Edit) => void; ontrash: () => void } = $props()
  const DID = { wrote: 'Written', edited: 'Edited', added: 'File added', moved: 'Moved', trashed: 'Moved to the trash', restored: 'Taken back from the trash', made: 'Folder made', removed: 'Empty folder removed', 'trashed folder': 'Folder moved to the trash' }
  /** The folders to choose from, also the one with the files that the owner added. */
  const every = untrack(() => [...new Set(['assets', ...app.folders()])])
  let all = $state.raw<Agents | null>(null)
  let view = $state<'list' | 'add' | 'key'>('list')
  let leaving = $state<string | null>(null)
  let list = $state<HTMLElement>()
  const was = new Left()
  const work = new Work(untrack(() => app))

  let name = $state('')
  // An agent gets no more than what was chosen for it.
  let writes = $state(false)
  let some = $state<boolean | null>(null)
  let only = $state.raw<string[]>([])
  let access = $state('')
  let made = $state('')
  let copied = $state('')
  const taken = $derived(all?.agents.some(one => one.name === name.trim()))
  const within = (path: string, top: string) => path.startsWith(top + '/')

  /** No agent has this name. */
  const ADD = '/add'
  const load = () => work.ask(() => app.agents(), found => { all = found }, true)
  void load()

  export function back() {
    if (view === 'list') return false
    if (adding) return true // the key is on its way
    view = 'list'
    was.leave(ADD)
    name = access = made = copied = work.problem = ''
    writes = false
    some = null
    only = []
    void load()
    return true
  }

  /** A folder brings those inside it along. */
  function choose(one: string) {
    work.problem = ''
    only = only.includes(one) ? only.filter(old => old !== one) : [...only.filter(old => !within(old, one)), one].sort()
  }

  let adding = false
  async function add(event: SubmitEvent) {
    event.preventDefault()
    if (some === null) return void (work.problem = 'Choose which notes it can use.')
    if (some && !only.length) return void (work.problem = 'Choose at least one folder.')
    adding = true
    await work.ask(() => app.addAgent(access, { name: name.trim(), readOnly: !writes, only: some ? only : null }), key => {
      made = key
      access = ''
      view = 'key'
    })
    adding = false
  }

  const remove = (one: string) => work.ask(() => app.removeAgent(one), left => {
    const at = all!.agents.findIndex(agent => agent.name === one)
    all = left
    leaving = null
    goOn(list, at)
  })

  const address = location.origin + '/mcp'
  const forClaude = () => `claude mcp add --transport http logbook ${address} --header "Authorization: Bearer ${made}"`
  const forCodex = () => `[mcp_servers.logbook]\nurl = "${address}"\nhttp_headers = { Authorization = "Bearer ${made}" }\n`
  const forOthers = () => JSON.stringify({ mcpServers: { logbook: { type: 'http', url: address, headers: { Authorization: 'Bearer ' + made } } } }, null, 2)
  async function copy(text: string) {
    work.problem = ''
    try {
      await navigator.clipboard.writeText(text)
      copied = text
    } catch { work.problem = 'This browser does not let Logbook copy. Select the key and copy it yourself.' }
  }

  const may = ({ readOnly, only }: Agent) => `${readOnly ? 'Can only read' : 'Can read and change'} ${only ? only.join(', ') : 'all notes'}`

  function title(path: string) {
    const note = isTimed(path) && app.store.all().find(note => note.path === path)
    return note ? titleOf(note) : fileName(path)
  }

  function tell() {
    if (app.tellAgents()) onclose()
    else work.problem = 'Your notes are still on their way. Try again in a moment.'
  }

  function visit({ path, did, at }: Change, row: HTMLButtonElement) {
    work.problem = ''
    const problem = (text: string) => { work.problem = text }
    if (did === 'added') open(fileAddress(path, ''), '_blank', 'noopener')
    else if (app.visit(path)) onclose(did === 'edited' && app.page?.path === path ? { at: Date.parse(at), row, problem } : undefined) // it can be still to come
    else if (did.startsWith('trashed')) ontrash()
    else work.problem = `${path} is not there any more. It may have another name now, or be in the trash.`
  }

  function move(event: KeyboardEvent & { currentTarget: HTMLButtonElement }) {
    const row = event.currentTarget
    const to = event.key === 'ArrowDown' ? row.nextElementSibling : event.key === 'ArrowUp' ? row.previousElementSibling : null
    if (to instanceof HTMLButtonElement) { event.preventDefault(); to.focus() }
  }
</script>

{#if view !== 'list'}
  <header>
    <button class="icon" aria-label="Back to the agents" onclick={back}><Icon name="back" /></button>
    <h2>{view === 'add' ? 'Add an agent' : `The key for ${name.trim()}`}</h2>
  </header>
{/if}
{#if view === 'key'}
  <p>Copy it now, because it is not shown again. Give it to this agent only.</p>
  <code class="key">{made}</code>
  {#if work.problem}<p class="bad" role="alert">{work.problem}</p>{/if}
  <div class="actions">
    {#each [['Copy for Claude Code', forClaude()], ['Copy for Codex', forCodex()], ['Copy as JSON for others', forOthers()]] as [label, text]}
      <button class="button" {@attach label.endsWith('Code') && focus} onclick={() => copy(text)}>{copied === text ? 'Copied' : label}</button>
    {/each}
  </div>
  <p class="after">For Claude Code it is a command to run in a terminal. For Codex it goes at the end of ~/.codex/config.toml. Most other agents take the JSON in their settings.</p>
{:else if view === 'add'}
  <form onsubmit={add}>
    <label for="agent-name">Name</label>
    <!-- svelte-ignore a11y_autofocus -->
    <div class="field dawn"><input id="agent-name" bind:value={name} oninput={() => work.problem = ''} maxlength="64" autocomplete="off" autocapitalize="off" spellcheck="false" autofocus></div>
    {#if taken}<p>There is an agent with this name. It is replaced, and its old key stops working.</p>{/if}
    <h3 id="agent-writes">What it can do</h3>
    <div class="choices" role="radiogroup" aria-labelledby="agent-writes">
      {#each [[false, 'Only read'], [true, 'Read and change']] as const as [value, label]}
        <label><input type="radio" name="writes" bind:group={writes} {value}><span>{label}</span></label>
      {/each}
    </div>
    <h3 id="agent-some">Which notes</h3>
    <div class="choices" role="radiogroup" aria-labelledby="agent-some">
      {#each [[false, 'All notes'], [true, 'Only some folders']] as const as [value, label]}
        <label><input type="radio" name="some" bind:group={some} {value} onchange={() => work.problem = ''}><span>{label}</span></label>
      {/each}
    </div>
    {#if some}
      <div class="folders" role="group" aria-label="Folders">
        {#each every.filter(one => !only.some(top => within(one, top))) as one (one)}
          <button type="button" aria-pressed={only.includes(one)} onclick={() => choose(one)}>{one}</button>
        {/each}
      </div>
      <p>Choosing assets gives the agent the whole folder, including files from notes it cannot read.</p>
    {/if}
    <label for="agent-access">Your access key</label>
    <input class="hidden" type="text" name="username" autocomplete="username" value="owner" tabindex="-1" aria-hidden="true" readonly>
    <div class="field dawn"><input id="agent-access" type="password" autocomplete="current-password" autocapitalize="none" spellcheck="false" bind:value={access} oninput={() => work.problem = ''} aria-describedby="agent-help"></div>
    <p id="agent-help" class={{ bad: work.problem }} role={work.problem ? 'alert' : undefined}>{work.problem || 'The one you sign in with. It shows that it is you who lets the agent in.'}</p>
    <div class="actions">
      <button class="button main" disabled={work.busy || !name.trim() || !access.trim()}>{work.busy ? 'Adding' : 'Add'}</button>
      <button type="button" class="button" onclick={back}>Cancel</button>
    </div>
  </form>
{:else}
  <section>
    <p>Each has its own key. What an agent reads goes to whoever runs its model.</p>
    <button class="button" {@attach was.back(ADD)} onclick={() => { view = 'add'; leaving = null; work.problem = '' }}>Add an agent…</button>
  </section>
  {#if work.problem}<p class="bad" role="alert">{work.problem}</p>{/if}
  <div class="list" bind:this={list}>
    {#if all}
      <ul>
        {#each all.agents as one (one.name)}
          <li>
            <span class="title">{one.name}</span>
            {#if leaving !== one.name}<button class="link" aria-label={`Remove ${one.name}`} {@attach was.back(one.name)} onclick={() => leaving = one.name}>Remove…</button>{/if}
            <span class="may">{may(one)}. {#if one.used}Last used <time datetime={one.used} title={fullDate(Date.parse(one.used))}>{shortDate(Date.parse(one.used), new Date())}</time>{:else}Not used yet{/if}</span>
            {#if leaving === one.name}
              <p class="may" id="may">Its key stops working at once.</p>
              <div class="actions"><button class="button" disabled={work.busy} onclick={() => remove(one.name)}>Remove</button><button class="button cancel" aria-describedby="may" {@attach focus} onclick={() => { was.leave(one.name); leaving = null }}>Cancel</button></div>
            {/if}
          </li>
        {:else}<li class="may">No agent can use your notes yet.</li>{/each}
      </ul>
      <section>
        <h2>A note for all agents</h2>
        <button class="button" onclick={tell}>{app.store.paths().includes(FOR_AGENTS) ? 'Open this note' : 'Write this note'}</button>
        <p>Who you are, where things are and where new ones go. Every agent is told to read it first, also one that gets only some folders. None can change it.</p>
      </section>
      <section>
        <h2>What agents changed</h2>
        <p>{#if !all.changes.length}Nothing yet.{:else if all.changes.some(one => one.did === 'edited')}Open an edited note to see what differs, and to bring an earlier version back.{/if}</p>
      </section>
      {#each all.changes as one}
        <button class="row" title={one.path} onclick={event => visit(one, event.currentTarget)} onkeydown={move}>
          <span class="title">{title(one.path)}</span>
          <time datetime={one.at} title={fullDate(Date.parse(one.at))}>{shortDate(Date.parse(one.at), new Date())}</time>
          <span class={{ place: true, move: one.from }}>
            {DID[one.did]} by {one.agent}{one.from ? ` from ${one.from} to ${one.path}${one.links ? '.' + updated(one.links) : ''}` : folder(one.path) && `, ${folder(one.path)}`}
          </span>
        </button>
      {/each}
    {:else if work.busy}<p>Getting the agents.</p>
    {:else}<div class="actions"><button class="button" onclick={load}>Try again</button></div>{/if}
  </div>
{/if}

<style>
  .row:focus { background: var(--tint); border-inline-start-color: var(--accent); }
  .place.move { grid-column: 1 / -1; white-space: normal; overflow-wrap: anywhere; }
  .key { margin-top: 0.75rem; padding: 0.75rem; border: 1px solid var(--line); background: var(--surface); font: 0.875rem/1.65 var(--mono); overflow-wrap: anywhere; user-select: all; }
  .after { margin-top: 0.75rem; }
</style>
