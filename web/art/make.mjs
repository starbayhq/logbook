// Makes the icons from the two drawings. Needs rsvg-convert.
//   node art/make.mjs
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

const here = new URL('.', import.meta.url)
const out = new URL('../public/icons/', here)
const read = name => readFileSync(new URL(name, here), 'utf8')
const shapes = svg => svg.replace(/<style>.*?<\/style>/s, '').match(/<path[^>]*>/g).join('')
const dark = '.shape{fill:#fff1d8}.light{fill:#ffab73}.edge{fill:#e7a0af}.facet{fill:#80c1b2}'
const light = '.shape{fill:#11181a}.light{fill:#e1662d}.edge{fill:#d66382}.facet{fill:#23665c}'

const page = (body, style) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><style>${style}</style>${body}</svg>`
writeFileSync(new URL('favicon.svg', out), page(shapes(read('small.svg')), `${light}@media (prefers-color-scheme:dark){${dark}}`) + '\n')

function icon(name, size, scale) {
  const move = 48 * (1 - scale)
  const svg = page(`<rect width="96" height="96" fill="#1e282b"/><g transform="translate(${move} ${move}) scale(${scale})">${shapes(read('logo.svg'))}</g>`, dark)
  execFileSync('rsvg-convert', ['-w', size, '-h', size, '-o', new URL(name, out).pathname], { input: svg })
}
icon('icon-180.png', 180, 0.72)
icon('icon-192.png', 192, 0.72)
icon('icon-512.png', 512, 0.72)
icon('icon-maskable-512.png', 512, 0.56) // whole inside a circle
