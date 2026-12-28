<!-- What brings a thought or a page into Logbook from elsewhere on this computer. -->
<script lang="ts">
  import type { App } from './lib/app.svelte.ts'
  import { bookmark } from './lib/clip.ts'
  import { label } from './lib/keys.ts'
  import { tryIt } from './lib/quick.ts'
  import page from '../extension/page.js?raw'
  import Setup from './Setup.svelte'

  let { app }: { app: App } = $props()
  let quick = $state(false)
  let clipper = $state(false)
</script>

<section aria-labelledby="quick-log">
  <h2 id="quick-log">Quick Log</h2>
  <button class="button" aria-expanded={quick} onclick={() => { app.hinted(); quick = !quick }}>Set up shortcut</button>
  <p>A small window for a thought that comes while you do something else. A keyboard shortcut opens it from anywhere. <button class="link" onclick={() => { app.hinted(); tryIt() }}>Try it</button></p>
  {#if quick}<Setup />{/if}
</section>

<section aria-labelledby="web-pages">
  <h2 id="web-pages">Web pages</h2>
  <button class="button" aria-expanded={clipper} onclick={() => { clipper = !clipper }}>Add to browser</button>
  <p>Saves the article you read as a note in Clippings. If you select something in it first, only that is saved, as a log.</p>
  {#if clipper}
    <div class="steps" {@attach node => node.scrollIntoView({ block: 'nearest' })}>
      <a class="button" href="/desktop/extension.zip" download="save-to-logbook.zip">Download for Chrome, Edge or Brave</a>
      <p>1. Open <code>chrome://extensions</code> and turn on <b>Developer mode</b>.</p>
      <p>2. Drop the downloaded file on that page.</p>
      <p>3. Press the puzzle icon beside the address and pin <b>Save to Logbook</b>.</p>
      <p>Then press it on any page, or {label('alt+shift+l')}.</p>
      <p>In another browser, drag <a class="link" href={bookmark(page)} onclick={event => event.preventDefault()}>Save to Logbook</a> to the bookmarks bar instead. Some sites, such as GitHub, give a bookmark only the title and the address.</p>
    </div>
  {/if}
</section>

<style>
  .steps { padding-top: 0.75rem; }
  .steps p { margin-top: 0.5rem; }
  .steps .button { text-decoration: none; }
  a[href^='javascript:'] { cursor: grab; }
  code { font: 0.8125rem/1.5 var(--mono); user-select: all; }
</style>
