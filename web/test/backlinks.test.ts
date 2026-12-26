import assert from 'node:assert/strict'
import { test } from 'node:test'
import { linkedFrom, shown, sightOf } from '../src/lib/backlinks.ts'
import type { Note } from '../src/lib/model.ts'
import { leadsTo, relinker } from '../src/lib/rename.ts'

let n = 0
const note = (path: string, raw = '', modified = ++n): Note => ({ id: path, path, base: 'x', raw, draft: null, rev: 0, modified })
const from = (path: string, all: Note[]) => linkedFrom(path, all)(1000)!
const paths = (path: string, all: Note[]) => from(path, all).map(one => one.note.path)
/** What the list says about a note with this text and a link to Projects/Crew.md. */
const told = (raw: string, path = 'Plan.md') => {
  const [one] = from('Projects/Crew.md', [note('Projects/Crew.md'), note(path, raw)])
  const { title, line } = shown(one)
  return [title, line?.join('|')]
}

test('the notes that lead to a note, the latest first', () => {
  const all = [
    note('Projects/Crew.md', 'We are [[Crew]], see [[#Names]].\n'), note('Letters/Crew.md', 'Not [[Letters/Crew]] itself.\n'),
    note('Projects/a.md', '[[Crew]]\n'), note('Letters/b.md', '[[Crew]]\n'), note('c.md', 'x\n\n- ![[projects/crew#Names|them]]\n'),
    note('Logs/d.md', 'the [team](../Projects/Crew.md#Names)\n'), note('e.md', '[x]: <Projects/Crew.md>\n'), note('f.md', '| a |\n| - |\n| [[Projects/Crew\\|us]] |\n'),
    note('g.md', '`[[Projects/Crew]]`\n\n```\n[[Projects/Crew]]\n```\n'), note('h.md', 'Projects/Crew, [[Crewman]] and [[Nobody/Crew]]\n'), note('i.md', '---\nup: "[[Projects/Crew]]"\n---\n'),
  ]
  assert.deepEqual(paths('Projects/Crew.md', all), ['f.md', 'e.md', 'Logs/d.md', 'c.md', 'Projects/a.md'])
  assert.deepEqual(paths('Letters/Crew.md', all), ['Letters/b.md'])
  assert.deepEqual(paths('Projects/a.md', all), [])
})

test('a changed note is looked at again', () => {
  const [crew, plan] = [note('Crew.md'), note('Plan.md', 'nothing\n')]
  assert.deepEqual(paths('Crew.md', [crew, plan]), [])
  assert.deepEqual(paths('Crew.md', [crew, { ...plan, draft: 'Ask [[Crew]]' }]), ['Plan.md'])
  // A new note with the name can be what the link means now.
  assert.deepEqual(paths('Crew.md', [crew, note('Old/a.md', '[[Crew]]\n'), note('Old/Crew.md')]), ['Old/a.md'])
  assert.deepEqual(paths('Old/Crew.md', [note('Old/Crew.md'), note('a.md', '[[Crew]]\n')]), ['a.md'])
})

test('nothing is missed that a move would change', () => {
  const crew = note('Projects/Crew 100%.md')
  for (const link of ['[[Crew 100%]]', '[[ Crew 100% ]]', '[[[Crew 100%]]]', '![[crew 100%|x]]', '[x](Projects/Crew%20100%25.md)', '[x](<Projects/Crew 100%25.md> "t")', '[[Projects/Crew 100%.md]]', '[x](./Projects/Crew%20100%25.md#a)', '[x]: Projects/Crew%20100%25.md', '**[[/Projects/Crew 100%#a#b]]**']) {
    const one = note('a.md', `Line\n\n${link}\n`)
    assert.ok(leadsTo(crew.path, [crew, one])(one.raw, one.path), link)
    assert.deepEqual(paths(crew.path, [crew, one]), ['a.md'], link)
  }
})

test('spaces around a Markdown address leave it a link, also after a move', () => {
  for (const target of [' Crew.md ', '\tCrew.md', ' <Crew.md> "The team"']) {
    const text = `Ask [the team](${target}).`
    const [crew, home] = [note('Crew.md'), note('Home.md', text)]
    const all = [crew, home]
    assert.deepEqual(paths(crew.path, all), ['Home.md'])
    assert.deepEqual(shown(from(crew.path, all)[0]).line, ['Ask ', 'the team', '.'])
    assert.equal(relinker(all, crew.path, 'Pilots.md')(text, home.path), text.replace('Crew.md', 'Pilots.md'))
  }
})

test('the line with the link, as it reads', () => {
  assert.deepEqual(told('# The plan\n\n- [ ] Ask **[[Projects/Crew|the crew]]** and [[Sam#Work]] *today*\n'), ['The plan', 'Ask |the crew| and Sam > Work today'])
  assert.deepEqual(told('See [the crew](Projects/Crew.md) or [this](https://a.example).\n'), ['Plan', 'See |the crew| or this.'])
  assert.deepEqual(told('![[Projects/Crew]]\n'), ['Plan', '|Projects/Crew|'])
  assert.deepEqual(told('Projects/Crew.md is [here](Projects/Crew.md)\n'), ['Plan', 'Projects/Crew.md is |here|'])
  assert.deepEqual(told('[c]: Projects/Crew.md\n'), ['Plan', '[c]: Projects/Crew.md||'])
  // An entry that is only this line says it once.
  assert.deepEqual(told('Saw [[Crew]] at the pier\n', 'Logs/2026-12-23-101530.md'), ['Saw Crew at the pier', undefined])
  assert.deepEqual(told('# About [[Crew|them]]\n'), ['About them', undefined])
  const [, line] = told(`${'word '.repeat(40)}[[Crew]]${' more'.repeat(4000)}\n`)
  assert.match(line!, /^…(?:word ){15,16}\|Crew\|(?: more){40}$/)
})

test('the place of the link in its note', () => {
  const at = (raw: string) => sightOf(from('Crew.md', [note('Crew.md'), note('a.md', raw)])[0], 7)
  assert.deepEqual(at('Crew\n\nOne [[Crew]] a\n'), { word: 'Crew', times: 1, at: 12, y: 7 })
  assert.deepEqual(at('night\n\nThe night [watch](Crew.md) is on\n'), { word: 'watch', times: 0, at: 18, y: 7 })
})

test('thousands of notes hold nothing up', () => {
  const many = Array.from({ length: 5000 }, (_, i) => note(`P${i % 40}/note ${i}.md`, `# Note ${i}\n\n${`The harbor is quiet [[note ${i % 9 ? i + 1 : 0}]] and dark.\n`.repeat(30)}`))
  let reads = 0
  const first = many[0]
  Object.defineProperty(many, 0, { get() { reads++; return first } })
  const look = linkedFrom('P0/note 0.md', many)
  let turns = 1
  while (!look(0)) turns++ // each does one of them at least
  assert.equal(turns, 5000 + 555)
  assert.equal(reads, 2) // once to find names and once to see which notes have this name
  const start = process.cpuUsage()
  for (let i = 0; i < 10; i++) assert.equal(linkedFrom('P0/note 0.md', many)(1000)!.length, 555)
  assert.ok(process.cpuUsage(start).user < 500_000)
})
