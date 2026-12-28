<script lang="ts">
  import { askPasskey } from './lib/api.ts'
  import type { App } from './lib/app.svelte.ts'
  import { possible } from './lib/passkeys.ts'

  let { app }: { app?: App } = $props()
  let key = $state('')
  let problem = $state('')
  let busy = $state(false)

  let passkeys = $state(false)
  $effect(() => { if (app && possible() && app.sync !== 'offline') void askPasskey().then(some => { passkeys = Boolean(some) }, () => {}) })

  function submit(event: SubmitEvent) {
    event.preventDefault()
    if (key.trim()) void signIn(key)
  }

  async function signIn(key?: string) {
    if (!app || busy) return
    busy = true
    problem = ''
    problem = await app.signIn(key) ?? ''
    busy = false
  }
</script>

<main>
  <form onsubmit={submit}>
    <img src="/icons/icon-192.png" alt="" width="56" height="56">
    <h1><span>Starbay</span> Logbook</h1>
    {#if !app}
      <p>Open Logbook at an address that starts with <code>https://</code>. On the computer running Logbook, you can also use <code>localhost</code>.</p>
      <a class="link" href="https://github.com/starbayhq/logbook/blob/main/docs/server.md#https">How to set up HTTPS</a>
    {:else}
      {#if app.sync === 'offline' && !problem}<p>There is no connection to the server. Signing in needs one.</p>
      {:else}<p>Enter the access key once on each device. If you lost it, <code>logbook key --state DIR</code> on the server makes a new one, signs out all devices and removes all passkeys.</p>{/if}
      <label for="key">Access key</label>
      <input class="hidden" type="text" name="username" autocomplete="username" value="owner" tabindex="-1" aria-hidden="true" readonly>
      <!-- svelte-ignore a11y_autofocus -->
      <input id="key" type="password" name="password" autocomplete="current-password" autocapitalize="none" spellcheck="false" autofocus bind:value={key}
        aria-invalid={problem ? 'true' : undefined} aria-describedby="problem">
      <p id="problem" class="problem" role="alert">{problem}</p>
      <button class="button main" disabled={busy}>{busy ? 'Signing in' : 'Sign in'}</button>
      {#if passkeys}<button type="button" class="button" disabled={busy} onclick={() => signIn()}>Sign in with a passkey</button>{/if}
      {#if app.store.server.vault}<button type="button" class="button" onclick={() => { app.phase = 'ready' }}>Back to your notes</button>{/if}
    {/if}
  </form>
</main>

<style>
  main { height: 100%; display: grid; place-items: center; padding: 1.5rem; overflow: auto; }
  form { width: 100%; max-width: 21rem; display: grid; gap: 0.75rem; }
  h1 { font-size: 1.125rem; margin-top: 0.5rem; }
  h1 span { font-weight: 400; color: var(--secondary); }
  p { color: var(--secondary); }
  code { font-family: var(--mono); color: var(--text); white-space: nowrap; }
  label { margin-top: 0.75rem; font-weight: 600; color: var(--heading); }
  #key { width: 100%; min-height: 2.75rem; padding: 0 0.75rem; border: 1px solid var(--secondary); background: var(--raised); font: 1rem var(--mono); }
  .problem { color: var(--red); min-height: 1.5em; }
</style>
