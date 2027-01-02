import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blocks, continueList, insertLinks, linkAt, paint, shiftLines, tasks, toggleBullet, toggleMarker, toggleTask, typedBox, type Change } from '../src/lib/markdown.ts'
import { closest, parts, pattern, search, snippet, tags, words } from '../src/lib/search.ts'
import { toEditor } from '../src/lib/text.ts'
import { newNote } from '../src/lib/model.ts'

const bare = (html: string) => html.replace(/<button.*?<\/button>/g, '').replace(/<[^>]*>/g, '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')

const SAMPLE = `---
title: x
---
# Heading **bold** <b>
- [ ] task with \`code\` & more
- [x] done *it*
> quote ~~no~~ [a](https://x.example/?a=1&b=2) [[Harbor]]
\`\`\`js
# not a heading
\`\`\`
snake_case_name and __bold__ हिन्दी **हिन्दी**
67 miles to km
67 miles to km = 107.83 km
---
2 + 12 * 3 =`

test('the painted copy has the same characters', () => {
  assert.equal(paint('Sam & Lee <now>'), 'Sam &amp; Lee &lt;now&gt;')
  assert.match(paint('See HTTPS://example.com'), /class="md-url"/)
  assert.equal(bare(paint(SAMPLE, 'top')), SAMPLE)
  const html = paint(SAMPLE, 'top')
  assert.match(html, /<button[^>]*class="hint">107\.83 km<\/button>/)
  assert.match(html, /<span class="md-answer">107\.83 km<\/span>/)
  assert.match(html, /class="hint">38</)
  assert.doesNotMatch(html, /<b>/)
  assert.match(html, /md-bold md-wide/)
  assert.equal(html.match(/class="hint"/g)!.length, 2)
})

test('painting in blocks is the same as painting it all', () => {
  const alphabet = ['# h', '```', '---', 'text', '', '- a', '~~~', '5 kg to lb', '> q']
  let seed = 7
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
  let text = Array.from({ length: 200 }, () => alphabet[random(alphabet.length)]).join('\n')
  let now = blocks(text)
  for (let i = 0; i < 400; i++) {
    const at = random(text.length + 1)
    const cut = random(4) ? 0 : random(60)
    text = text.slice(0, at) + (random(3) ? alphabet[random(alphabet.length)] + (random(2) ? '\n' : '') : '') + text.slice(at + cut)
    now = blocks(text, now)
    assert.equal(now.map(b => b.text).join(''), text)
    const whole = paint(text, blocks(text)[0].inside)
    const inParts = now.map(b => b.text.endsWith('\n') ? paint(b.text.slice(0, -1), b.inside) + '\n' : paint(b.text, b.inside)).join('')
    assert.equal(inParts, whole)
  }
})

test('one keystroke changes one block', () => {
  const text = Array.from({ length: 1000 }, (_, i) => `line ${i}`).join('\n')
  const before = blocks(text)
  const next = blocks(text.replace('line 500', 'line 500!'), before)
  assert.equal(next.filter(b => !before.includes(b)).length, 1)
})

const apply = (value: string, change: Change | null) => change && value.slice(0, change.from) + change.insert + value.slice(change.to)
/** The text with the caret written as |. */
function edit(marked: string, change: (value: string, start: number, end: number) => Change | null): string | null {
  const start = marked.indexOf('|')
  const end = marked.lastIndexOf('|') - (marked.indexOf('|') === marked.lastIndexOf('|') ? 0 : 1)
  const value = marked.replaceAll('|', '')
  const made = change(value, start, end)
  const out = apply(value, made)
  if (!made || out === null) return null
  const [a, b] = made.select
  return a === b ? out.slice(0, a) + '|' + out.slice(a) : out.slice(0, a) + '|' + out.slice(a, b) + '|' + out.slice(b)
}

test('lists go on', () => {
  assert.equal(edit('- a|', continueList), '- a\n- |')
  assert.equal(edit('  9. a|\nb', continueList), '  9. a\n  10. |\nb')
  assert.equal(edit('- [x] a|', continueList), '- [x] a\n- [ ] |')
  assert.equal(edit('x\n- |', continueList), 'x\n|')
  assert.equal(edit('> a|', continueList), '> a\n> |')
  assert.equal(edit('- a|b', continueList), null)
  assert.equal(edit('a|', continueList), null)
})

test('tasks, bullets and indents', () => {
  assert.equal(edit('- [ ] a|', toggleTask), '- [x] a|')
  assert.equal(edit('- [X] a|', toggleTask), '- [ ] a|')
  assert.equal(edit('- a|', toggleTask), '- [ ] a|')
  assert.equal(edit('  |a', toggleTask), '  - [ ] |a')
  assert.equal(edit('|', toggleTask), '- [ ] |')
  assert.equal(edit('a|b', toggleBullet), '- a|b')
  assert.equal(edit('- a|b', toggleBullet), 'a|b')
  assert.equal(edit('|- [ ] ab', toggleBullet), '|ab')
  assert.equal(edit('- a|', (v, s, e) => shiftLines(v, s, e, false)), '  - a|')
  assert.equal(edit('  - a|', (v, s, e) => shiftLines(v, s, e, true)), '- a|')
  assert.equal(edit('|- a\n | - b', (v, s, e) => shiftLines(v, s, e, true)), '|- a\n|- b')
})

test('bold and italic', () => {
  const bold = (v: string, s: number, e: number) => toggleMarker(v, s, e, '**')
  const italic = (v: string, s: number, e: number) => toggleMarker(v, s, e, '*')
  assert.equal(edit('a |word| b', bold), 'a **|word|** b')
  assert.equal(edit('a **|word|** b', bold), 'a |word| b')
  assert.equal(edit('a |**word**| b', bold), 'a |word| b')
  assert.equal(edit('a| word |b', bold), 'a **|word|** b')
  assert.equal(edit('**|word|**', italic), '***|word|***')
  assert.equal(edit('|', bold), '**|**')
  assert.equal(edit('**|**', bold), '|')
})

test('search', () => {
  const notes = [
    newNote('1', 'Logs/2026-12-23-101530.md', 'Buy rope\nfor the Harbor', 3),
    newNote('2', 'Projects/Harbor.md', 'Lights and rope', 2),
    newNote('3', 'Projects/Other.md', 'nothing', 1),
    newNote('4', 'Logs/2026-12-24-101530.md', 'rope to buy', 4),
  ]
  assert.deepEqual(search(notes, 'buy rope').map(n => n.id), ['1', '4']) // the words in a row come first
  for (const query of ['"buy ro', '"buy rope"', '“Buy rope”']) assert.deepEqual(search([newNote('5', 'Plan.md', 'Buy rope', 1), ...notes], query).map(n => n.id), ['1', '5'])
  assert.deepEqual(words('5" pipe don"t "two  words" "'), ['5"', 'pipe', 'don"t', 'two  words', '"'])
  assert.deepEqual(closest(notes, '"buy rope" paint'), [notes[0]])
  const both = 'buy\nrope, buy rope'
  assert.deepEqual(both.match(pattern('buy rope', 'row')!(both)), ['buy rope']) // and only in one line, as in the list
  assert.deepEqual(search(notes, 'harbor').map(n => n.id), ['2', '1'])
  assert.deepEqual(search(notes, 'ROPE  har').map(n => n.id), ['1', '2'])
  assert.deepEqual(search(notes, 'projects').map(n => n.id), ['2', '3'])
  // The most of the words, and in the title rather than in the text. One of many says nothing.
  for (const [query, ids] of [['harbor paint', ['2', '1']], ['harbour rope', ['1', '4', '2']], ['rope by pier paint', []], ['paint', []], ['#sea rope', []]] as const) assert.deepEqual(closest(notes, query).map(n => n.id), ids, query)
  const harbor = pattern('harbor')
  assert.equal(snippet('Buy rope\nfor the Harbor\nx', harbor), 'for the Harbor')
  assert.equal(snippet('# The **Harbor**\n\n- [ ] ask the [harbor](https://harbor.example) office', harbor, 'The Harbor'), 'ask the harbor office')
  assert.equal(snippet('# Harbor\n\nnothing', harbor, 'Harbor'), '') // the title is there already
  for (const [room, shown] of [[0, 57], [60, 200]]) assert.equal(snippet('wide '.repeat(16) + 'harbor ' + 'y '.repeat(200), harbor, '', room), '…' + 'wide '.repeat(2) + 'harbor ' + 'y '.repeat(shown).trim())
  assert.equal(snippet('wide '.repeat(16) + 'harbor', harbor, '', 60), '…' + 'wide '.repeat(11) + 'harbor') // room for more of what is before it
  assert.deepEqual(parts('a.b a+b', pattern('A+B', 'list')).map(p => p.hit), [false, true])
  // With accents or without, in the search and in the text.
  const crew = newNote('6', 'Crew.md', 'Then José Ağaoğlu and Zoë', 1)
  for (const query of ['jose agaoglu', '"JOSÉ Agaoglu"', 'zoe José', 'Jose\u0301']) assert.deepEqual(search([crew], query), [crew], query)
  const [plain, city, exact] = ['Jose', 'City/İstanbul', 'José'].map(name => newNote(name, name + '.md', '', 1))
  assert.deepEqual(search([plain, city], 'İSTANBUL'), [city])
  assert.deepEqual(search([plain, exact], 'José'), [exact, plain])
  assert.deepEqual(parts(snippet(crew.draft!, pattern('jose zoë')), pattern('jose zoë')).map(p => p.text), ['Then ', 'José', ' Ağaoğlu and ', 'Zoë'])
  const line = 'Jose\u0301 in Le\u0301on'
  assert.equal(snippet(line, pattern('in leon', 'row')), line)
  assert.deepEqual(parts(line, pattern('José leon')).filter(p => p.hit).map(p => p.text), ['Jose\u0301', 'Le\u0301on'])
  assert.equal(pattern('\u0301'), undefined) // no letter yet
  assert.equal(parts('a', pattern('#' + 'a'.repeat(100_000), 'list')).length, 1) // a link in a note can ask for it
})

test('words are marked on the page as in the list, and a tag alone marks nothing', () => {
  const query = 'port PORTER #bay [ *', line = 'Porter [* at the port'
  const matches = [...line.matchAll(pattern(query)!(line))].map(one => one[0])
  assert.deepEqual(matches, ['Porter', '[', '*', 'port'])
  assert.deepEqual(parts(line, pattern(query, 'list')).filter(part => part.hit).map(part => part.text), matches)
  assert.equal(pattern('#bay'), undefined)
  const mark = pattern('port')
  for (const _ of 'ab') assert.equal(snippet('Chart\nThe port at night', mark), 'The port at night')
})

test('a note that is called what was searched comes before a folder that is', () => {
  const notes = [
    newNote('meeting', 'Harbor/Meeting.md', 'x', 9), newNote('text', 'Tides.md', 'The harbor', 8), newNote('word', 'Old harbor.md', 'x', 7),
    newNote('start', 'Harbor lights.md', 'x', 6), newNote('entry', 'Logs/2026-12-23-101530.md', '# Harbor launch', 5), newNote('it', 'Projects/Harbor.md', 'x', 1),
  ]
  assert.deepEqual(search(notes, 'harbor').map(note => note.id), ['it', 'start', 'entry', 'word', 'meeting', 'text'])
  assert.deepEqual(search(notes, 'harbor meeting').map(note => note.id), ['meeting'])
})

test('adding letters ranks matches anew and keeps ties in list order', () => {
  const recent = newNote('1', 'Trip.md', 'harbor', 3)
  const old = newNote('2', 'Har.md', 'harbor', 2)
  const other = newNote('3', 'Hats.md', 'x', 1)
  const notes = [recent, old, other]
  assert.deepEqual(search(notes, 'har'), [old, recent])
  assert.deepEqual(search(notes, 'harbor'), [recent, old])
  assert.deepEqual(search(notes, 'ha'), [old, other, recent])
  const added = newNote('4', 'Harbor.md', 'x', 4)
  assert.deepEqual(search([added, ...notes], 'harbor'), [added, recent, old])
})

test('a longer word can match only the body, and close matches still see the whole list', () => {
  const map = newNote('1', 'Maps.md', 'A maple tree', 1)
  const coast = newNote('2', 'Coast.md', 'Salt water', 2)
  const notes = [map, coast]
  assert.deepEqual(search(notes, 'map'), [map])
  assert.deepEqual(search(notes, 'maple'), [map])
  assert.deepEqual(search(notes, 'maple coast'), [])
  assert.deepEqual(closest(notes, 'maple coast'), [coast, map])
  assert.deepEqual(search(notes, 'coast'), [coast])
})

test('close matches favor more words, then more in the name, then list order', () => {
  const query = 'harbor light fog rain'
  const fewer = newNote('1', 'Harbor light.md', '', 1)
  const body = newNote('2', 'Plan.md', 'harbor light fog', 1)
  const tied = ['3', '4', '5', '6'].map(id => newNote(id, `Harbor ${id}.md`, 'light fog', 1))
  const notes = [fewer, body, ...tied]
  assert.deepEqual(closest(notes, query), tied.slice(0, 3))
  const added = newNote('7', 'Fog light.md', 'harbor', 1)
  assert.deepEqual(closest([...notes, added], query), [added, tied[0], tied[1]])
})

test('a longer tag can switch to other matches and a new draft can join a search', () => {
  const a = newNote('1', 'A.md', 'harbor #sea', 3)
  const b = newNote('2', 'B.md', 'harbor #seaside', 2)
  const c = newNote('3', 'C.md', 'x', 1)
  const notes = [a, b, c]
  assert.deepEqual(search(notes, 'har #sea'), [a])
  assert.deepEqual(search(notes, 'harb #seas'), [b])
  assert.deepEqual(search(notes, 'harbor x'), [])
  const draft = { ...c, draft: 'harbor xy' }
  assert.deepEqual(search([a, b, draft], 'harbor xy'), [draft])
})

test('tags', () => {
  const texts = {
    a: 'Fuel #Sea/Fish, and #sea-', b: '---\r\ntitle: x\r\ntags:\r\n  - land\r\n  - "Sea"\r\n---\r\ntext #land',
    c: '---\ntags: [seaside, air]\n---\n#seaside https://a.example/#x [[x#y|at #code]] a#z #12 (#air) #A7c489 #12ab34ff #facade',
    d: '`#code` and\n```sh\n#code\n```\n#नमस्ते', e: '---\n#sea #2026-12\n~~~\n#code\n~~~',
  }
  const notes = Object.entries(texts).map(([id, text]) => newNote(id, `${id}.md`, toEditor(text), 1))
  const found = (query: string) => search(notes, query).map(note => note.id).join('')
  assert.deepEqual(['#sea', '#SEA fuel', '#sea/fish', '#seas', '#air #seaside', '#नमस्ते', '#', '#12', '#code', '#x', '#title', '#a7c489', '#facade'].map(found),
    ['abe', 'a', 'a', 'c', 'c', 'd', 'abcde', 'c', '', '', '', 'c', 'c'])
  const all = (query: string) => tags(notes, query).map(({ tag, count }) => tag + count).join(' ')
  const earlier = { ...newNote('f', 'f.md', '', 1), raw: '\uFEFF---\r\ntags: [Lake]\r\n---\r\n## Day one\r\n', base: '1', draft: null }
  assert.deepEqual(tags([earlier], '#'), [{ tag: 'lake', count: 1 }])
  assert.deepEqual(tags([{ ...earlier, draft: '## Day two' }], '#'), [])
  assert.equal(found('"#sea"'), 'ace')
  assert.equal(all('"fuel #se'), '')
  assert.equal(snippet('Fuel\nfrom [a](b) #sea', pattern('"#sea"')), 'from a #sea')
  assert.equal(all('fuel #'), 'sea3 2026-121 air1 facade1 land1 sea/fish1 seaside1 नमस्ते1')
  assert.deepEqual(['#SEA', '#sea ', 'sea', '#12', ''].map(all), ['sea/fish1 seaside1', '', '', '', ''])
  assert.equal(search([...notes, newNote('f', 'f.md', '( #/etc )', 1)], '#').length, 6) // not only the one that begins with a /
  assert.equal(snippet('Fuel\nfrom [a](b) #sea', pattern('#sea')), '')
  assert.match(paint('- a #sea/fish, b#no'), /<span class="md-tag">#sea\/fish<\/span>, b#no/)
  assert.match(paint('https://a.example/#x'), /md-url/)
})

test('a block of code can begin with its item', () => {
  assert.deepEqual(tasks('- ```\n  - [ ] x\n  ```\n1. ~~~\n   - [ ] x\n   ~~~\n- [ ] y'), [47])
})

test('code in one line opens nothing', () => {
  assert.deepEqual(tasks('```code``` start\n- [ ] a\n~~~ `x`\n- [ ] b\n~~~\n- [ ] c'), [17, 45])
  assert.match(paint('```code``` start\n# Title'), /md-heading/)
})

test('the places of tasks', () => {
  const text = '---\n- [ ] x\n---\n- [ ] one\ntext - [ ] no\n> 1. [x] two\n```\n- [ ] code\n```\n  * [ ] three'
  assert.deepEqual(tasks(text).map(at => text.slice(at).split('\n')[0]), ['- [ ] one', '> 1. [x] two', '  * [ ] three'])
})

test('links to files that were added', () => {
  const put = (text: string, links: string[]) => {
    const at = text.indexOf('^')
    const value = text.replace('^', '')
    const { from, to, insert, select } = insertLinks(value, at, links)
    assert.equal(from, to) // nothing is replaced
    const next = value.slice(0, from) + insert + value.slice(to)
    assert.equal(select[0], select[1])
    return next.slice(0, select[0]) + '^' + next.slice(select[0])
  }
  assert.equal(put('^', ['[[a.png]]']), '[[a.png]]\n^')
  assert.equal(put('see^', ['[[a.png]]']), 'see\n[[a.png]]\n^')
  assert.equal(put('one^two', ['[[a.png]]', '[[b.zip]]']), 'one\n[[a.png]]\n[[b.zip]]\n^two')
})

test('a quick box', () => {
  const put = (text: string) => {
    const change = typedBox(text, text.length)
    return change && text.slice(0, change.from) + change.insert
  }
  for (const [text, want] of [['[]', '- [ ] '], ['one\n  - []', 'one\n  - [ ] '], ['a []', null], ['[] ', null], ['- [ ]', null], ['[] a', null]]) assert.equal(put(text!), want)
})

test('the link at a place, with the rest of its line', () => {
  const at = (text: string) => linkAt(text.replace('^', ''), text.indexOf('^'))
  const link = (text: string) => at(text)?.[0]
  assert.equal(link('one\nsee [[A^#b|c]] and [[D]]\ntwo'), '[[A#b|c]] and [[D]]')
  assert.equal(link('see [[A]] and ^[[D]]'), '[[D]]')
  assert.equal(link('![[pi^c.png]]'), '![[pic.png]]')
  assert.equal(link('[a](b.m^d), c'), '[a](b.md), c')
  assert.equal(link('at https://a.ex^ample/b_(c).'), 'https://a.example/b_(c).')
  assert.equal(link('<https://a.ex^ample>, c'), '<https://a.example>, c')
  assert.equal(link('| a | [[B\\|^b]] | c |'), '[[B|b]] ')
  assert.equal(link('|https://a.ex^ample|c|'), 'https://a.example')
  assert.equal(at('see [[A^|b]] and [[D]]')?.[1], ' and [[D]]')
  assert.equal(at('| a | [[B\\|^b]] c | [[D]] |')?.[1], ' c ')
  for (const none of ['^see [[A]]', 'see^ [[A]]', '[[A]]^', '[[A]] ^', 'one^\n[[A]]', '^', '\n^\n']) assert.equal(link(none), undefined, none)
})
