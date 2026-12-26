import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Note } from '../src/lib/model.ts'
import { pinned, START, toggled } from '../src/lib/pins.ts'

const note = (path: string, raw = ''): Note => ({ id: path, path, base: 'x', raw, draft: null, rev: 0, modified: 1 })
const [plan, other, log, map, sharp] = [note('Plan.md'), note('Projects/Plan.md'), note('Logs/2026-12-23-101530.md', 'Harbor | launch\n'), note('Map.png.md'), note('C#.md')]
const notes = [other, sharp, map, log, plan]
const from = (text: string) => pinned([...notes, note('pinned.md', text)])

test('each line with a link pins a note, in that order', () => {
  let text = START
  for (const one of [plan, other, log, map]) text = toggled(text, one, notes)!.text
  assert.equal(text, START + '\n\n- [[Plan]]\n- [[Projects/Plan]]\n- [[Logs/2026-12-23-101530|Harbor launch]]\n- [[Map.png.md]]')
  assert.deepEqual(from(text), [plan, other, log, map])
  assert.deepEqual(from(toggled(text, other, notes)!.text), [plan, log, map])
  assert.equal(toggled(text, sharp, notes), undefined) // no link can say this name

  // However somebody writes it. The first link of a line counts, and code is none.
  text = 'Soon [[projects/plan]], then [[Map.png.md]]\n1. [this](Plan.md#goals)\n2. [[Plan]]\n3. [[Nowhere]]\n```\n[[Map.png.md]]\n```'
  assert.deepEqual(from(text), [other, plan])
  assert.equal(toggled(text, plan, notes)!.text, 'Soon [[projects/plan]], then [[Map.png.md]]\n3. [[Nowhere]]\n```\n[[Map.png.md]]\n```')
})
