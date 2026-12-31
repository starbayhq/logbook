import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newNote, type Note } from '../src/lib/model.ts'
import { above, near, rows, shownAs, type NameOrder } from '../src/lib/tree.ts'

const notes = (...paths: string[]): Note[] => paths.map((path, i) => newNote(path, path, 'x', i))
/** The rows as they look: a step in for each folder, + for a closed one and - for an open one. */
const drawn = (all: Note[], ...open: string[]) => rows(all, new Set(open), 'Logs')
  .map(({ path, depth, note, open, review }) => '  '.repeat(depth) + (note ? '' : open ? '-' : '+') + path.slice(path.lastIndexOf('/') + 1) + (review ? '!' : ''))

test('folders first, then notes, by name', () => {
  const all = notes('b.md', 'Note 10.md', 'note 2.md', 'Note.md', 'A.md', 'zoo/x.md', 'Part 10/x.md', 'part 9/x.md', 'É.md', 'f.md')
  assert.deepEqual(drawn(all), ['+part 9', '+Part 10', '+zoo', 'A.md', 'b.md', 'É.md', 'f.md', 'Note.md', 'note 2.md', 'Note 10.md'])
})

test('only what is in open folders', () => {
  const all = notes('a/b/c/deep.md', 'a/b/x.md', 'a/one.md', 'top.md')
  assert.deepEqual(drawn(all), ['+a', 'top.md'])
  assert.deepEqual(drawn(all, 'a'), ['-a', '  +b', '  one.md', 'top.md'])
  assert.deepEqual(drawn(all, 'a', 'a/b'), ['-a', '  -b', '    +c', '    x.md', '  one.md', 'top.md'])
  assert.deepEqual(drawn(all, 'a/b', 'gone'), ['+a', 'top.md']) // it stays open for when a is opened
  assert.deepEqual(drawn([]), [])
})

test('entries come latest first, below the notes with a name', () => {
  const all = notes('Logs/2026-12-23-080000.md', 'Logs/2026-12-21-080000.md', 'Logs/Plan.md', 'Logs/2026-12-22-080000.md', 'x/2026-12-22-080000.md', 'x/2026-12-21-080000.md')
  assert.deepEqual(drawn(all, 'Logs', 'x'), ['-Logs', '  Plan.md', '  2026-12-22-080000.md', '  2026-12-21-080000.md', '  2026-12-23-080000.md',
    '-x', '  2026-12-21-080000.md', '  2026-12-22-080000.md'])
  assert.deepEqual(rows(all.slice(0, 2).map(note => ({ ...note, path: note.path.slice(5) })), new Set(), '').map(row => row.path), ['2026-12-21-080000.md', '2026-12-23-080000.md'])
})

test('a note named after a moment has its place by what it is shown as', () => {
  const all = [['2026-12-21-080000', '# Zebra crossings'], ['2026-12-23-080000', 'Apples'], ['Budget', '# A plan'], ['2026-12-22-080000', '**Meetings**']]
    .map(([name, text]) => newNote(name, `Work/${name}.md`, text, 1))
  assert.deepEqual(drawn(all, 'Work'), ['-Work', '  2026-12-23-080000.md', '  Budget.md', '  2026-12-22-080000.md', '  2026-12-21-080000.md'])
})

test('saving keeps the order of names until one changes', () => {
  const order: NameOrder = new Map(), open = new Set(['Work'])
  const [ten, two, day] = notes('Work/Day 10.md', 'Work/Day 2.md', 'Work/2026-12-21-080000.md')
  const show = (...all: Note[]) => rows(all, open, 'Logs', [], order).flatMap(row => row.note ?? [])
  assert.deepEqual(show(ten, two, day), [two, ten, day])
  const first = order.get('Work'), saved = { ...two, draft: null, raw: 'x\n' }
  assert.ok(first)
  assert.equal(show(ten, saved, day)[0], saved)
  assert.equal(order.get('Work'), first)
  const early = { ...day, draft: '# Arrival' }, moved = { ...ten, path: 'Work/Boat.md' }
  assert.deepEqual(show(ten, saved, early), [early, saved, ten])
  assert.deepEqual(show(moved, saved, early), [early, moved, saved])
  assert.deepEqual(show(saved, early, moved), [early, moved, saved])
  open.clear()
  assert.deepEqual(show(saved, early, moved), [])
  assert.equal(order.size, 0)
})

test('a folder says that a note in it needs review', () => {
  const [first, ...rest] = notes('a/b/c.md', 'a/d.md', 'e/f.md')
  assert.deepEqual(drawn([{ ...first, conflict: 'gone' }, ...rest], 'a'), ['-a!', '  +b!', '  d.md', '+e'])
  assert.deepEqual(above('a/b/c.md'), ['a', 'a/b'])
  assert.deepEqual(above('c.md'), [])
})

test('folders with nothing in them', () => {
  const all = notes('a/one.md', 'top.md')
  const seen = rows(all, new Set(['a', 'b', 'b/c']), 'Logs', ['b/c', 'a', 'd', ''])
  assert.deepEqual(seen.map(({ path, empty }) => path + (empty ? ' empty' : '')), ['a', 'a/one.md', 'b', 'b/c empty', 'd empty', 'top.md'])
})

test('beside a name is the agent that wrote it last, or the folder of a pin', () => {
  const [note] = notes('Projects/Old/a.md'), by: Note = { ...note, draft: null, agent: 'pilot' }
  const pins = Map.groupBy([by, ...notes('Other/b.md')], shownAs)
  assert.deepEqual([near(by), near(by, pins), near({ ...by, draft: 'more' }, pins), near(note)], ['by pilot', 'by pilot', 'Old', ''])
  const twins = (...paths: string[]) => {
    const all = notes(...paths), groups = Map.groupBy(all, shownAs)
    return all.map(one => near(one, groups))
  }
  assert.equal(near(by, Map.groupBy([by, ...notes('Other/a.md')], shownAs)), 'Old')
  assert.deepEqual([twins('Projects/North/a.md', 'Projects/South/a.md', 'a.md'), twins('A/Work/a.md', 'B/Work/a.md', 'Work/a.md')], [['North', 'South', ''], ['A/Work', 'B/Work', 'Work']])
})
