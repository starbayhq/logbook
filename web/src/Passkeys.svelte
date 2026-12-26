<!-- The passkeys that can sign in, and a way to add one for this device. -->
<script lang="ts">
  import { untrack } from 'svelte'
  import { passkeys, removePasskey, type Passkey } from './lib/api.ts'
  import type { App } from './lib/app.svelte.ts'
  import { fullDate, shortDate } from './lib/dates.ts'
  import { focus, goOn, Left } from './lib/focus.ts'
  import { deviceName, makePasskey, possible } from './lib/passkeys.ts'
  import { Work } from './lib/work.svelte.ts'
  import Icon from './Icon.svelte'

  let { app }: { app: App } = $props()
  let all = $state.raw<Passkey[] | null>(null)
  let adding = $state(false)
  let leaving = $state<string | null>(null)
  let list = $state<HTMLElement>()
  const was = new Left()
  let name = $state(deviceName())
  let access = $state('')
  const work = new Work(untrack(() => app))

  const load = () => work.ask(passkeys, found => { all = found }, true)
  void load()

  export function back() {
    if (!adding) return false
    if (work.busy) return true // the device is asking
    adding = false
    was.leave('add')
    access = work.problem = ''
    return true
  }

  function add(event: SubmitEvent) {
    event.preventDefault()
    void work.ask(() => makePasskey(app.store.server.vault!, access, name.trim(), all!), found => {
      all = found
      adding = false
      was.leave('add')
      access = ''
    })
  }

  const remove = (id: string) => work.ask(() => removePasskey(app.store.server.vault!, id), left => {
    const at = all!.findIndex(one => one.id === id)
    all = left
    leaving = null
    goOn(list, at)
  })
</script>

{#snippet date(at: string)}<time datetime={at} title={fullDate(Date.parse(at))}>{shortDate(Date.parse(at), new Date())}</time>{/snippet}

{#if adding}
  <header>
    <button class="icon" aria-label="Back to the passkeys" onclick={back}><Icon name="back" /></button>
    <h2>Add a passkey</h2>
  </header>
{/if}
<p>Sign in with your fingerprint, face or PIN. A passkey works only at the address where you add it, so keep your access key.</p>
{#if adding}
  <form onsubmit={add}>
    <label for="passkey-name">Name</label>
    <div class="field dawn"><input id="passkey-name" bind:value={name} maxlength="64" autocomplete="off" spellcheck="false"></div>
    <label for="passkey-access">Your access key</label>
    <input class="hidden" type="text" name="username" autocomplete="username" value="owner" tabindex="-1" aria-hidden="true" readonly>
    <!-- svelte-ignore a11y_autofocus -->
    <div class="field dawn"><input id="passkey-access" type="password" autocomplete="current-password" autocapitalize="none" spellcheck="false" autofocus bind:value={access} oninput={() => work.problem = ''} aria-describedby="passkey-help"></div>
    <p id="passkey-help" class={{ bad: work.problem }} role={work.problem ? 'alert' : undefined}>{work.problem || 'It shows that it is you who adds a way to sign in.'}</p>
    <div class="actions">
      <button class="button main" disabled={work.busy || !name.trim() || !access.trim()}>{work.busy ? 'Adding' : 'Add'}</button>
      <button type="button" class="button" onclick={back}>Cancel</button>
    </div>
  </form>
{:else}
  {#if work.problem}<p class="bad" role="alert">{work.problem}</p>{/if}
  <div class="list" bind:this={list}>
    {#if all}
      <ul>
        {#each all as one (one.id)}
          <li>
            <span class="title">{one.name}</span>
            {#if leaving !== one.id}<button class="link" aria-label={`Remove ${one.name}`} {@attach was.back(one.id)} onclick={() => { leaving = one.id }}>Remove…</button>{/if}
            <p class="may">Added {@render date(one.added)}. {#if one.used}Last used {@render date(one.used)}{:else}Not used yet{/if}{#if one.origin !== location.origin}. For {one.origin}{/if}</p>
            {#if leaving === one.id}
              <p class="may" id="may">It stops working at once, but a device that is signed in stays signed in. Delete the passkey on the device too, or it still offers it.</p>
              <div class="actions"><button class="button" disabled={work.busy} onclick={() => remove(one.id)}>Remove</button><button class="button cancel" aria-describedby="may" {@attach focus} onclick={() => { was.leave(one.id); leaving = null }}>Cancel</button></div>
            {/if}
          </li>
        {:else}<li class="may">There is no passkey yet.</li>{/each}
      </ul>
      {#if possible()}<div class="actions"><button class="button" disabled={work.busy} {@attach was.back('add')} onclick={() => { adding = true; leaving = null; work.problem = '' }}>Add a passkey…</button></div>
      {:else}<p>You cannot add one here. That needs a current browser, and an address with https and a name instead of numbers.</p>{/if}
    {:else if work.busy}<p>Getting the passkeys.</p>
    {:else}<div class="actions"><button class="button" onclick={load}>Try again</button></div>{/if}
  </div>
{/if}

<style>
  li { padding: 0.625rem 1.25rem; }
</style>
