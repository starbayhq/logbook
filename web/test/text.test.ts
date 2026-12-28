import assert from 'node:assert/strict'
import { test } from 'node:test'
import { when } from '../src/lib/dates.ts'
import { amount, assetName, exportName, freePath, fromEditor, frontMatter, entryName, linked, summary, toEditor, shownAt, wordAt } from '../src/lib/text.ts'

test('a file that was not edited keeps its bytes', () => {
  for (const raw of ['', '\n', 'a', 'a\n', 'a\n\n', '\uFEFFa\r\nb\r\n', 'a\rb', 'a\r\nb\nc\r\n', '\r\n\r\n', 'a\r', '\uFEFF']) {
    assert.equal(fromEditor(raw, toEditor(raw)), raw, JSON.stringify(raw))
  }
})

test('every text survives a save, whatever file it came from', () => {
  const pieces = ['', 'a', 'b', '\n', '\n\n', 'é', ' ', '# x']
  const raws = ['', '\n', 'a', 'a\n', 'a\r\nb\r\n', 'a\rb\r', '\uFEFFa\r\nb', 'a\r\nb\nc', 'a\nb\n\n']
  for (const raw of raws) for (const a of pieces) for (const b of pieces) for (const c of pieces) {
    const text = a + b + c
    const saved = fromEditor(raw, text)
    assert.equal(toEditor(saved), text, JSON.stringify([raw, text, saved]))
    assert.equal(fromEditor(saved, text), saved)
  }
})

test('lines that were not touched keep their endings', () => {
  assert.equal(fromEditor('a\r\nb\r\nc\r\n', 'a\nB\nc'), 'a\r\nB\r\nc\r\n')
  assert.equal(fromEditor('a\nb\r\nc\r\nd\r\n', 'a\nx\ny\nc\nd'), 'a\nx\r\ny\r\nc\r\nd\r\n')
  assert.equal(fromEditor('\uFEFFa\r\nb', 'a\nb\nc'), '\uFEFFa\r\nb\r\nc')
  assert.equal(fromEditor('a\nb', 'a\nbc'), 'a\nbc')
  assert.equal(fromEditor('', 'new'), 'new\n')
  assert.equal(fromEditor('old\n', ''), '')
})

test('titles', () => {
  const entry = 'Logs/2026-12-23-101530.md'
  assert.deepEqual(summary('\n  buy **milk** and eggs\n\n- [ ] first\n', entry), { title: 'buy milk and eggs', preview: 'first' })
  assert.deepEqual(summary('# Harbor\r\n\r\nLights at *dusk*\r\n', 'P/x.md'), { title: 'Harbor', preview: 'Lights at dusk' })
  assert.deepEqual(summary('Some text\n', 'Projects/Harbor.md'), { title: 'Harbor', preview: 'Some text' })
  assert.deepEqual(summary('---\ntags: [a]\n---\n# After\n', 'x.md'), { title: 'After', preview: '' })
  // Search and link suggestions need only the title of every note.
  assert.deepEqual(summary('# Harbor\n\nThe pier\n', 'P/x.md', false), { title: 'Harbor', preview: '' })
  assert.deepEqual(summary('The pier\n', 'P/x.md', false), { title: 'x', preview: '' })
  assert.deepEqual(summary('', entry), { title: '2026-12-23-101530', preview: '' })
  // A line full of brackets takes the square of its length, and the search needs the title of every note.
  assert.equal(summary('['.repeat(4000), entry).title.length, 500)
  assert.deepEqual(summary('see [the map](https://x.example)\n', entry).title, 'see the map')
  assert.equal(summary('- _The Sea_ and snake_case_name, 2 * 3 * 4\n', entry).title, 'The Sea and snake_case_name, 2 * 3 * 4')
  assert.equal(frontMatter('---\nnot closed\n'), 0)
  assert.equal(frontMatter('---\na: b\n---'), 12)
})

test('days and hours are those of where the device is now', () => {
  const at = Date.UTC(2026, 11, 27, 21, 30)
  for (const [zone, group, mark] of [['UTC', 'Yesterday', '21:30'], ['Asia/Kolkata', 'Today', '03:00'], ['America/St_Johns', 'Today', '18:00']]) {
    process.env.TZ = zone
    const now = new Date(at + 4 * 3_600_000)
    assert.deepEqual(when(at, now), { group, mark }, zone)
    assert.equal(when(at, now, true).mark, group === 'Today' ? mark : 'Sun 27', zone)
  }
  const before = Date.UTC(2027, 0, 1, 3, 29) // 23:59 in Newfoundland
  assert.equal(when(before, new Date(before + 60_000), true).mark, 'Thu 31')
  assert.equal(when(before, new Date(2027, 0, 13), true).mark, 'Thu 31')
  const later = new Date(2027, 0, 14)
  assert.equal(when(before, later, true).mark, when(before, later).mark)
})

test('names', () => {
  assert.equal(entryName(new Date(2026, 0, 2, 3, 4, 5)), '2026-01-02-030405.md')
  assert.equal(freePath('q/a.md', ['q/b.md']), 'q/a.md')
  assert.equal(freePath('q/a.md', ['q/A.md', 'q/a-2.md']), 'q/a-3.md')
  assert.equal(exportName('# What: "now"? / then\n', 'x.md'), 'What now then.md')
  assert.equal(exportName('# ...\n', 'q/a.md'), 'a.md')
})

test('names of pictures and other files', () => {
  const at = new Date(2026, 0, 2, 3, 4, 5)
  const name = (own: string, type = '') => assetName(own, type, at, 'k3f9')
  assert.equal(name('Invoice.pdf'), 'Invoice-k3f9.pdf')
  assert.equal(name('Hafen im März (1).PNG'), 'Hafen im März (1)-k3f9.PNG')
  assert.equal(name('notes.tar.gz'), 'notes.tar-k3f9.gz')
  assert.equal(name('Makefile'), 'Makefile-k3f9')
  // A pasted picture has no name of its own.
  assert.equal(name('image.png', 'image/png'), '2026-01-02-030405-k3f9.png')
  assert.equal(name('', 'image/svg+xml'), '2026-01-02-030405-k3f9.svg')
  assert.equal(name('', ''), '2026-01-02-030405-k3f9')
  // What breaks a link or a path, and what cannot be seen.
  assert.equal(name('a[[b]]|c#d^e.png'), 'a b c d e-k3f9.png')
  assert.equal(name('../..\\C:/x?*"<>%`.zip'), 'C x-k3f9.zip')
  assert.equal(name('.hidden.png'), 'hidden-k3f9.png')
  assert.equal(name('Screenshot 10.00\u202fAM.png'), 'Screenshot 10.00 AM-k3f9.png')
  assert.equal(name('a\u202egnp.\u200bexe\n\0'), 'a gnp. exe-k3f9')
  assert.equal(name('A\u0308.png'), 'Ä-k3f9.png')
  assert.equal(name('x'.repeat(59) + '🚢🚢.jpeg'), 'x'.repeat(59) + '-k3f9.jpeg')
  assert.ok(new TextEncoder().encode(name('港'.repeat(200) + '.pdf')).length <= 255)
})

test('what a link means', () => {
  const notes = ['Crew.md', 'Projects/Crew.md', 'Projects/Harbor.md', 'Logs/a.md', 'Letters/New crew.md'].map(path => ({ path }))
  const to = (target: string, from = 'Logs/a.md') => linked(target, from, notes)?.path
  assert.equal(to('Crew'), 'Crew.md')
  assert.equal(to('crew#Names'), 'Crew.md')
  assert.equal(to('Projects/Crew'), 'Projects/Crew.md')
  assert.equal(to('../Projects/Harbor.md'), 'Projects/Harbor.md')
  assert.equal(to('Harbor'), 'Projects/Harbor.md')
  assert.equal(to('Nobody'), undefined)
  assert.equal(to('rew'), undefined)
})

test('a .markdown file is a note like any other', () => {
  const notes = ['Harbor.markdown', 'Plans/Crew.markdown', 'Crew.md', 'Pier.markdown', 'Pier.md', 'Logs/a.md'].map(path => ({ path }))
  const to = (target: string, from = 'Logs/a.md') => linked(target, from, notes)?.path
  for (const target of ['Harbor', 'harbor#Lights', 'Harbor.markdown', '../Harbor.markdown', '../Harbor']) assert.equal(to(target), 'Harbor.markdown', target)
  assert.equal(to('Plans/Crew'), 'Plans/Crew.markdown')
  // A link that says how the name ends means that file, and without an end .md comes first.
  assert.equal(to('Pier'), 'Pier.md')
  assert.equal(to('Pier.md'), 'Pier.md')
  assert.equal(to('Pier.markdown'), 'Pier.markdown')
  assert.equal(to('Crew', 'Plans/x.md'), 'Crew.md')
  assert.equal(to('Harbor.md'), undefined)
  assert.equal(freePath('q/a.markdown', ['q/A.markdown']), 'q/a-2.markdown')
})

test('the place of a word in the preview', () => {
  const text = '# Pier\n\nThe [old pier](pier.md) by [[pier|the lamp]] %%pier%% and **pier 7**.\n'
  const at = (before: string, after: string) => { const i = shownAt(text, before, after); return text.slice(0, i) + '|' + text.slice(i, i + 5) }
  assert.equal(at('Pier\nThe ', 'old pier by the lamp'), '# Pier\n\nThe [|old p')
  assert.match(at('Pier\nThe old pier by the lamp  and pi', 'er 7.'), /\*\*pi\|er 7\*$/)
  assert.equal(at('Pier\nThe old pier by the lamp  and pier 7. ', ''), at('Pier\nThe old pier by the lamp  and pier 7', '')) // beside the last word
  assert.equal(at('Pier\n', '\n'), at('Pier', '\n'))
  assert.equal(shownAt(text, ' \n', '\n'), 0) // no word there
  assert.equal(shownAt(text, 'nowhere', ''), 0)
})

test('a double click in a hostile note does not take minutes', () => {
  const begun = performance.now()
  for (const part of ['a', '[', '[[a', '](', '](a', '%']) {
    const line = part.repeat(200_000)
    assert.equal(shownAt(line + '\n\nthe pier', line + '\nthe ', 'pier'), line.length + 6)
  }
  assert.ok(performance.now() - begun < 5000)
})

test('how much is in a folder', () => {
  for (const [notes, files, said] of [[12, 3, '12 notes and 3 files'], [1, 1, '1 note and 1 file'], [2, 0, '2 notes'], [0, 1, '1 file'], [0, 0, '']] as const)
    assert.equal(amount({ notes, files }), said)
})

test('a word at a place in the text, and which one of those it is', () => {
  const text = '# The pier\n\nThe old pier. [[Harbor lights|A pier]] is %%no pier%% here.\n\n- pier 7\n'
  const at = (place: number) => { const { word, at, times } = wordAt(text, place)!; return [word, text.slice(at, at + word.length), times] }
  assert.deepEqual(at(0), ['pier', 'pier', 0])
  assert.deepEqual(at(20), ['pier', 'pier', 1])
  assert.deepEqual(at(text.indexOf('[[')), ['pier', 'pier', 2]) // and not Harbor, which the preview does not show
  assert.deepEqual(at(text.indexOf('here')), ['here', 'here', 0])
  assert.equal(wordAt('...\n', 0), null)
})
