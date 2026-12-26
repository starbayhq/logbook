<!-- The lines and words that differ between two texts. -->
<script lang="ts">
  import { compare } from './lib/diff.ts'

  let { from, to }: { from: string; to: string } = $props()
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex (the keys scroll it) -->
<pre class="raw" tabindex="0" role="region" aria-label="What differs">{#each compare(from, to) as { kind, parts }}<span class={{ gone: kind === '-', new: kind === '+', same: kind === '…' }}>{kind === '-' ? '−' : kind}&nbsp;{#each parts as [text, differs]}{#if differs}<b>{text}</b>{:else}{text}{/if}{/each}{'\n'}</span>{/each}</pre>

<style>
  span { display: block; padding-inline-start: 2ch; text-indent: -2ch; }
  .gone { color: var(--red); background: color-mix(in srgb, var(--red) 8%, transparent); }
  .new { color: var(--green); background: color-mix(in srgb, var(--green) 8%, transparent); }
  .same { color: var(--secondary); }
  /* With more color behind them, the words would be hard to read. */
  b { font-weight: 700; text-decoration: underline 1px; text-underline-offset: 0.2em; background: color-mix(in srgb, currentcolor 8%, transparent); }
</style>
