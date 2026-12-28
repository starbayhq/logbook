<!-- How to put Quick Log on a key of this computer. No browser can do that itself, or tell whether it was done. -->
<script lang="ts">
  import { label } from './lib/keys.ts'
  import { DESKTOPS, setup, SYSTEMS, systemOf, type Desktop, type Step } from './lib/quick.ts'

  let system = $state(systemOf(navigator.platform))
  let desktop = $state<Desktop>()
  const how = $derived.by(() => {
    const on = system === 'Linux' ? desktop : system
    return on && setup(on, location.origin)
  })
  /** The command that was copied last, or that could not be. */
  let copied = $state('')
  let failed = $state('')
  let box: HTMLElement
  $effect(() => {
    void how
    copied = failed = ''
    box.scrollIntoView({ block: 'nearest' })
  })

  async function copy(button: HTMLElement, text: string) {
    copied = failed = ''
    try {
      await navigator.clipboard.writeText(text)
      copied = text
    } catch { // as at an address without https
      getSelection()!.selectAllChildren(button.previousElementSibling!)
      failed = text
    }
  }
</script>

{#snippet step({ text, copy: all = [] }: Step, before = '')}
  <p>{before}{text}</p>
  {#each all as one (one)}
    <div class="copy">
      <code>{one}</code>
      <button class="button" aria-label="{copied === one ? 'Copied' : 'Copy'}: {one}" onclick={event => copy(event.currentTarget, one)}>{copied === one ? 'Copied' : 'Copy'}</button>
    </div>
    {#if failed === one}<p class="bad" role="alert">This browser does not let Logbook copy. It is selected now, so press {label('mod+c')}.</p>{/if}
  {/each}
{/snippet}

<div class="setup" bind:this={box}>
  <div class="choices" role="radiogroup" aria-label="System">
    {#each SYSTEMS as one}<label><input type="radio" name="system" value={one} bind:group={system}><span>{one}</span></label>{/each}
  </div>
  {#if system === 'Linux'}
    <div class="choices" role="radiogroup" aria-label="Desktop">
      {#each DESKTOPS as one}<label><input type="radio" name="desktop" value={one} bind:group={desktop}><span>{one}</span></label>{/each}
    </div>
  {/if}
  {#if how}
    {#each how.steps as one, i}{@render step(one, how.steps.length > 1 ? `${i + 1}. ` : '')}{/each}
    {#if how.note}<p>{how.note} {#if how.read}<a class="link" href={how.read} target="_blank" rel="noopener">Read the script</a>{/if}</p>{/if}
    <p>It opens in Chrome, Chromium, Brave or Edge. If you use Logbook in another browser, sign in there once.</p>
    {#if how.undo}{@render step(how.undo)}{/if}
  {:else}<p>Choose {system ? 'your desktop' : 'your system'}.</p>{/if}
  <span class="hidden" role="status">{copied && 'Copied'}</span>
</div>

<style>
  .setup { position: relative; grid-column: 1 / -1; padding-top: 0.75rem; scroll-margin-block: 0.875rem; }
  .choices + .choices { margin-top: 0.5rem; }
  p { margin-top: 0.75rem; }
  .copy { display: grid; grid-template-columns: minmax(0, 1fr) 5rem; margin-top: 0.375rem; border: 1px solid var(--line); background: var(--surface); }
  .copy .button { border-width: 0 0 0 1px; border-color: var(--line); }
  .copy .button:focus-visible { outline-offset: -2px; }
  code { padding: 0.375rem 0.625rem; font: 0.8125rem/1.5 var(--mono); overflow-wrap: anywhere; user-select: all; }
</style>
