import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clipping, fromForm } from '../src/lib/clip.ts'
import { summary } from '../src/lib/text.ts'

test('a draft keeps the exact words, spaces and trailing address', () => {
  const text = '  - [ ] Café ⛵  \r\n\tRead https://example.com/a'
  assert.equal(fromForm({ mode: 'draft', text }), text.replace('\r\n', '\n'))
  assert.equal(fromForm({ mode: 'draft', text: 'one  ' }), 'one  ')
  assert.equal(fromForm({ mode: 'draft', text: ' \n\t' }), '')
  assert.equal(fromForm({ mode: 'draft' }), '')
  assert.equal(fromForm({ text }), clipping({ text }))
})

test('a page becomes a link and a quote', () => {
  assert.equal(clipping({ title: 'Lighthouses', text: 'One\r\n\r\nTwo \n', url: 'https://example.com/a' }), '[Lighthouses](https://example.com/a)\n\n> One\n>\n> Two')
  assert.equal(clipping({ title: 'Lighthouses', url: 'https://example.com/a' }), '[Lighthouses](https://example.com/a)')
  assert.equal(clipping({ url: 'https://example.com/a' }), 'https://example.com/a')
  assert.equal(clipping({ text: 'only this' }), '> only this')
  assert.equal(clipping({}), '')
  assert.equal(clipping({ title: ' ', text: '\n' }), '')
})

test('the address that Android puts in the text is there once', () => {
  const link = '[Lighthouses](https://example.com/a)'
  assert.equal(clipping({ title: 'Lighthouses', text: 'https://example.com/a', url: '' }), link)
  assert.equal(clipping({ title: 'Lighthouses', text: 'https://example.com/a', url: 'https://example.com/a' }), link)
  assert.equal(clipping({ title: 'Lighthouses', text: 'Lighthouses https://example.com/a' }), link)
  assert.equal(clipping({ title: 'Lighthouses', text: '"so tall"\n https://example.com/a' }), link + '\n\n> "so tall"')
  assert.equal(clipping({ text: 'Watch this\nHTTPS://example.com/watch?v=abc_' }), '<HTTPS://example.com/watch?v=abc_>\n\n> Watch this')
  assert.equal(clipping({ url: 'https://例子.test/船' }), '<https://例子.test/船>')
  // Another address belongs to the text.
  assert.equal(clipping({ title: 'Lighthouses', text: 'see https://example.org/b', url: 'https://example.com/a' }), link + '\n\n> see https://example.org/b')
})

test('nothing in a title or an address breaks the link', () => {
  const entry = clipping({ title: 'a [b] ]( `c` <d>\n\\', url: 'https://example.com/x_(y) z' })
  assert.equal(entry, '[a \\[b\\] \\]( \\`c\\` \\<d> \\\\](https://example.com/x_%28y%29%20z)')
  assert.equal(summary(entry, 'Logs/2026-12-23-101530.md').title, 'a [b] ]( `c` <d> \\')
})
