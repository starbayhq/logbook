// @ts-check
import { defineConfig, fontProviders } from 'astro/config';

/**
 * Starbay's typefaces, from our own server. Astro preloads them, fingerprints them and makes
 * a fallback with the same metrics, so text doesn't jump when a font arrives.
 * @param {string} name @param {string} folder @param {string} weight @param {string[]} fallbacks
 */
const font = (name, folder, weight, fallbacks) => ({
  provider: fontProviders.local(),
  name,
  cssVariable: `--font-${folder}`,
  fallbacks,
  options: {
    variants: /** @type {[any]} */ ([
      { src: [`./src/assets/fonts/${folder}/variable.woff2`], weight, style: 'normal' }
    ])
  }
});

export default defineConfig({
  site: 'https://logbook.starbayhq.com',
  trailingSlash: 'always',
  devToolbar: { enabled: false },
  fonts: [
    font('Fraunces', 'fraunces', '100 900', ['Georgia', 'serif']),
    font('Literata', 'literata', '200 900', ['Georgia', 'serif']),
    font('JetBrains Mono', 'jetbrains-mono', '100 800', ['ui-monospace', 'monospace']),
    font('Instrument Sans', 'instrument-sans', '400 700', ['system-ui', 'sans-serif'])
  ]
});
