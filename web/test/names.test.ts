import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Note } from '../src/lib/model.ts'
import { Files, headings, names, putName, ROWS, typedName } from '../src/lib/names.ts'

const note = (path: string, modified: number, raw = ''): Note => ({ id: path, path, base: 'x', raw, draft: null, rev: 0, modified })
const notes = [
  note('Projects/Harbor.md', 10), note('Old harbor.md', 90), note('Unharbored.md', 99), note('Harbor lights.md', 20),
  note('Projects/Crew.md', 5), note('Letters/Crew.md', 6), note('Garden/x.md', 1, '# The harbor wall\n'),
  note('Logs/2026-12-23-101530.md', 100, 'Harbor launch\n'), note('Logs/Tides.md', 2), note('C#.md', 3, '# Harbor music\n'),
]
const found = (typed: string, from = 'Logs/a.md', all = notes) => names(all, typed, from, 'Logs')

test('the names that fit best come first, then the latest, and entries last', () => {
  // C# cannot be said in a link.
  assert.deepEqual(found('harb').map(one => one.link), ['Harbor lights', 'Harbor', 'Old harbor', 'x', 'Unharbored', '2026-12-23-101530'])
  assert.deepEqual(found('').map(one => one.link), ['Unharbored', 'Old harbor', 'Harbor lights', 'Harbor', 'Crew', 'Projects/Crew', 'Tides'])
  assert.deepEqual(found('', 'Unharbored.md')[0].link, 'Old harbor') // not the note itself
  assert.deepEqual(found('2026').map(one => one.title), ['Harbor launch'])
  assert.match(found('2026')[0].more, /\d\d:\d\d$/) // when it was written, not 2026-12-23-101530
  const twins = [note('Logs/2026-12-23-101530.md', 0, 'Shop\n'), note('Logs/2026-12-23-101541.md', 9, 'Shop\n')]
  assert.deepEqual(found('shop', 'a.md', twins).map(one => one.more), ['Logs/2026-12-23-101541', 'Logs/2026-12-23-101530']) // unless that is the same
  let read = false
  const entry = { ...twins[0], get raw() { read = true; return 'Shop\n' } }
  const shops = [entry, ...Array.from({ length: ROWS }, (_, i) => note(`Shop ${i}.md`, i))]
  const more = [...shops, note('Shop today.md', 100)]
  assert.equal(found('shop', 'a.md', more).length, ROWS)
  assert.equal(read, false) // no need to read every entry if the list is full
  assert.equal(found('shop 0', 'a.md', more)[0].link, 'Shop 0') // outside the first seven
  shops[1] = { ...shops[1], path: 'Shop#.md' } // now one cannot be linked
  assert.equal(found('shop', 'a.md', shops).at(-1)?.label, 'Shop')
  shops[0] = { ...entry, draft: 'Market\n' }
  assert.equal(found('market', 'a.md', shops)[0].label, 'Market')
  assert.deepEqual(found('projects/').map(one => one.link), ['Harbor', 'Projects/Crew'])
  assert.deepEqual(found('zzz'), [])
  const spelled = [note('Jose.md', 9), note('José.md', 1), note('City/İstanbul.md', 1)]
  const links = (typed: string) => found(typed, 'a.md', spelled).map(one => one.link)
  assert.deepEqual(links(''), ['Jose', 'José', 'İstanbul'])
  assert.deepEqual(links('jose'), ['Jose', 'José'])
  assert.deepEqual(links('José'), ['José', 'Jose'])
  assert.deepEqual(links('City'), [])
  assert.deepEqual(links('City/İ'), ['İstanbul']) // the slash starts looking in folders
  assert.equal(found('\u0301', 'a.md', [note('Recent.md', 9), note('Jose\u0301.md', 1)])[0].link, 'Jose\u0301')
})

test('a .markdown file is offered by its name too', () => {
  const some = [note('Harbor.markdown', 3), note('Pier.markdown', 2), note('Pier.md', 1)]
  assert.deepEqual(found('', 'Logs/a.md', some).map(one => one.link), ['Harbor', 'Pier.markdown', 'Pier'])
})

test('thousands of names that no link can say do not hold up a letter', () => {
  for (const name of ['harbor#1', 'harbor ']) {
    const many = Array.from({ length: 5000 }, (_, i) => note(`P${i}/${name}.md`, i))
    const start = process.cpuUsage()
    assert.deepEqual(found('harb', 'a.md', many), [])
    assert.ok(process.cpuUsage(start).user < 500_000) // it took 3 seconds
  }
})

test('what tells two notes apart, and a name that is not the title', () => {
  assert.deepEqual(found('crew').map(({ title, more, link }) => [title, more, link]), [['Crew', 'Letters', 'Crew'], ['Crew', 'Projects', 'Projects/Crew']])
  assert.deepEqual(found('crew', 'Projects/Harbor.md').map(one => one.link), ['Letters/Crew', 'Crew']) // Crew is the one beside it
  assert.deepEqual(found('wall').map(({ title, more }) => [title, more]), [['The harbor wall', 'x']])
})

test('a note that is named after a moment is linked with its title', () => {
  assert.deepEqual(found('launch').map(({ link, label }) => [link, label]), [['2026-12-23-101530', 'Harbor launch']])
  assert.equal(found('wall')[0].label, undefined) // its name says enough
  const at = 'Work/2026-12-23-101530.md'
  const label = (raw: string) => found('', 'Logs/a.md', [note(at, 1, raw)])[0].label
  assert.equal(label('# Tiles | [[Colours]]\n'), 'Tiles Colours') // none of these can be in a label
  assert.equal(label(''), undefined)
})

test('files come after the notes, and first after ![[', () => {
  const files = new Files([
    { path: 'Projects/pier.png', size: 1, modified: 9 }, { path: 'assets/Harbor plan.pdf', size: 1, modified: 5 }, { path: 'assets/pier.png', size: 1, modified: 7 },
    { path: 'assets/a#b.png', size: 1, modified: 8 }, { path: 'assets/Makefile', size: 1, modified: 8 },
  ])
  const some = (typed: string, shown = false, from = 'Logs/a.md') => names(notes, typed, from, 'Logs', files, shown).map(one => one.link)
  assert.deepEqual(some('harbor p'), ['Harbor plan.pdf'])
  assert.deepEqual(some('harb'), ['Harbor lights', 'Harbor', 'Old harbor', 'x', 'Unharbored', '2026-12-23-101530', 'Harbor plan.pdf'])
  assert.deepEqual(some('harb', true), ['Harbor plan.pdf', 'Harbor lights', 'Harbor', 'Old harbor', 'x', 'Unharbored', '2026-12-23-101530'])
  assert.deepEqual(some('', true).slice(0, 4), ['Projects/pier.png', 'pier.png', 'Harbor plan.pdf', 'Unharbored']) // no link can say a#b, and Makefile would be a note
  assert.equal(some('').length, 7)
  assert.deepEqual(some('pier'), ['Projects/pier.png', 'pier.png'])
  assert.deepEqual(some('pier', false, 'Projects/Harbor.md'), ['pier.png', 'assets/pier.png']) // the one beside the note is the short one
  assert.deepEqual(some('assets/'), ['pier.png', 'Harbor plan.pdf'])
  assert.deepEqual(names(notes, 'pier', 'a.md', 'Logs', files).map(({ title, more }) => [title, more]), [['pier.png', 'Projects'], ['pier.png', 'assets']])
  const paths = [...Array.from({ length: ROWS }, (_, i) => `pier#${i}.png`), 'frontpier.png', 'old pier.png', 'pier.png']
  const many = new Files(paths.map((path, i) => ({ path, modified: 100 - i, size: 1 })))
  assert.deepEqual(names([], 'pier', 'a.md', '', many).map(one => one.link), ['pier.png', 'old pier.png', 'frontpier.png'])
})

test('the headings of a note come after its name and a #', () => {
  const text = '---\n# no\n---\n# The harbor\n## Old **pier**\n```\n# code\n```\n## See [[Crew|the crew]] #1\n### Pier\n## Pier\n## \nx # y\n'
  const harbor = note('Harbor.md', 1, text)
  const some = (typed: string) => headings(harbor, typed).map(one => one.link)
  assert.deepEqual(some('harbor#'), ['harbor#The harbor', 'harbor#Old pier', 'harbor#See the crew 1', 'harbor#Pier'])
  assert.deepEqual(some('#pi'), ['#Pier', '#Old pier'])
  assert.deepEqual(some('#The harbor#see the crew 1#p'), ['#The harbor#see the crew 1#Pier'])
  assert.deepEqual(some('Harbor#Old pier#'), [])
  assert.deepEqual(headings({ ...harbor, draft: '## Old pier\n### New\n' }, 'Harbor#Old pier#n').map(one => one.link), ['Harbor#Old pier#New'])
})

test('where a name is being typed', () => {
  const typed = (text: string) => typedName(text, text.length)
  assert.equal(typed('see [['), '')
  assert.equal(typed('`a` and ![[Old har'), 'Old har')
  assert.equal(typed('See `a`\nAsk [[Har'), 'Har')
  assert.equal(typed('~~~\n[[Har'), null)
  assert.equal(typed('See \\[[Har'), null)
  assert.equal(typed('- one\n\n    [[Har#Old p'), 'Har#Old p')
  for (const text of ['', '[', '[[Har]]', '[[Har|', '[[Har\n', '`[[Har', '``[[Har', '``a` [[Har', '```\n[[Har', '\n    [[Har']) {
    assert.equal(typed(text), null, text)
  }
  assert.equal(typedName('---\nup: [[Har\n---\n', 13), null)
  assert.equal(typedName('`[[Har`', 6), null)
})

test('the text that goes in', () => {
  const put = (text: string, label?: string) => {
    const caret = text.indexOf('^')
    const old = text.replace('^', '')
    const { from, to, insert, select } = putName(old, old.lastIndexOf('[[', caret) + 2, caret, { link: 'Crew', label })
    const next = old.slice(0, from) + insert + old.slice(to)
    assert.equal(select[0], select[1])
    return next.slice(0, select[0]) + '^' + next.slice(select[0])
  }
  assert.equal(put('a [[cr^ b'), 'a [[Crew]]^ b')
  assert.equal(put('[[^'), '[[Crew]]^')
  assert.equal(put('[[^]] b'), '[[Crew]]^ b')
  assert.equal(put('[[Ha^rbor|the place]] b'), '[[Crew|the place]]^ b')
  assert.equal(put('[[cr^ and [[Harbor]]'), '[[Crew]]^ and [[Harbor]]')
  assert.equal(put('[[cr^\n]]'), '[[Crew]]^\n]]')
  assert.equal(put('a [[cr^ b', 'All of us'), 'a [[Crew|All of us]]^ b')
  assert.equal(put('[[^]] b', 'All of us'), '[[Crew|All of us]]^ b')
  assert.equal(put('[[Ha^rbor|the place]] b', 'All of us'), '[[Crew|the place]]^ b')
  assert.equal(put('[[Ha^rbor#Pier]] b', 'All of us'), '[[Crew#Pier]]^ b')
  assert.equal(put('| a | [[cr^ |', 'All of us'), '| a | [[Crew\\|All of us]]^ |')
})
