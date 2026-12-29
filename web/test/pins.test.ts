import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Note } from '../src/lib/model.ts'
import { pinned, START, toggled } from '../src/lib/pins.ts'

const note = (path: string, raw = ''): Note => ({ id: path, path, base: 'x', raw, draft: null, rev: 0, modified: 1 })
const [plan, other, log, map, sharp] = [note('Plan.md'), note('Projects/Plan.md'), note('Logs/2026-12-23-101530.md', 'Harbor | launch\n'), note('Map.png.md'), note('C#.md')]
const moved = note('Projects/Plan (2).md')
const notes = [other, sharp, map, log, plan, moved]
const from = (text: string) => pinned([...notes, note('pinned.md', text)])
const change = (text: string, one: Note) => {
  const next = toggled(text, one, notes)
  return typeof next === 'string' ? next : next.text
}

test('each line that begins with a link pins a note, in that order', () => {
  let text = START
  for (const one of [plan, other, log, map]) text = change(text, one)
  assert.equal(text, START + '\n\n- [[Plan]]\n- [[Projects/Plan]]\n- [[Logs/2026-12-23-101530|Harbor launch]]\n- [[Map.png.md]]')
  assert.deepEqual(from(text), [plan, other, log, map])
  assert.deepEqual(from(change(text, other)), [plan, log, map])
  assert.equal(change('- [[Plan]]', plan), START) // a blank note would never get to the server
  assert.match(change(text, sharp), /cannot be pinned/) // no link can say this name

  // However somebody writes it. A link in a sentence is no pin, and nor is one in code.
  text = 'Ask [[Map.png.md]] about it\n[a page](https://example.test "of [[Map.png.md]]")\n[[projects/plan]]: read this first\n1. [this](Plan.md#goals)\n2. [[Plan]]\n3. [[Nowhere]]\n```\n2. [[Plan]]'
  assert.deepEqual(from(text), [other, plan])
  assert.equal(change(text, plan), 'Ask [[Map.png.md]] about it\n[a page](https://example.test "of [[Map.png.md]]")\n[[projects/plan]]: read this first\n3. [[Nowhere]]\n```\n2. [[Plan]]')
  assert.match(change(text, other), /more in the line/) // and that is not ours to remove
  assert.match(change(text, map), /middle of code/)
  const link = '- [plan](<Projects/Plan (2).md#Next%20steps>)' // a move leaves parentheses inside <...>
  assert.deepEqual(from(link), [moved])
  assert.equal(change(link, moved), START)
  assert.match(change(link + ' read first', moved), /more in the line/)
  assert.deepEqual(from('[plan](Projects/Plan%20(2).md#Next(3))'), [moved])
  assert.deepEqual(from('[a page](other) [[Plan]] and [here](Plan.md)'), [])
  assert.deepEqual(from('[a page](Plan#other.md)'), [])
  assert.deepEqual(from(`[x](${'.md#'.repeat(1e5)}( [[Plan]]\n- [[Map.png.md]]`), [map]) // this took minutes
})
