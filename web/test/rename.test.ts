import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { newNote, sending } from '../src/lib/model.ts'
import { carry, changeLinks, folders, keepLinks, leadsTo, limited, linkChanges, linkLines, meant, moved, pathFor, pathProblem, relinker, spelled, suggested } from '../src/lib/rename.ts'

test('only unsent drafts with room at the destination follow a folder after a lost reply', () => {
  const draft = newNote('1', 'Old/a.md', 'mine', 1)
  const folder = { from: 'Old', to: 'New' }, server = { empty: ['New'], logs: 'Logs', skipped: [] }
  assert.deepEqual(carry([draft], folder, server), [draft])
  const nested = { ...draft, path: 'Old/Maps/a.md' }
  assert.deepEqual(carry([nested], folder, server, [{ path: 'New/maps/legend.txt' }]), [])
  assert.deepEqual(carry([nested], folder, { ...server, skipped: [{ path: 'New/maps/old.md', reason: 'encoding' }] }), [])
  assert.deepEqual(carry([nested], folder, server, [{ path: 'New/Maps/legend.txt' }]), [nested])
  assert.deepEqual(carry([draft], folder, { ...server, empty: ['New', 'Old'] }), [])
  assert.deepEqual(carry([draft], folder, { ...server, skipped: [{ path: 'New/', reason: 'busy' }] }), [])
  assert.deepEqual(carry([sending(draft, '#mine')], folder, server), [])
  const other = newNote('2', 'New/A.md', 'other', 2)
  for (const base of [null, '#other']) {
    const notes = [{ ...other, base }]
    const otherDraft = newNote('3', 'Old/b.md', 'See [mine](a.md)', 3)
    assert.deepEqual(carry([...notes, draft, otherDraft], folder, server), [])
    assert.deepEqual(carry([...notes, { ...draft, path: 'Old/A.md/b.md' }], folder, server), [])
  }
  assert.deepEqual(carry([draft], { ...folder, to: 'old' }, { ...server, empty: ['old'] }), [draft])
})

test('Undo can bring back another note with the name a link would use', () => {
  const plan = newNote('1', 'New/Plan.md', 'phone', 1)
  const root = { ...newNote('2', 'Plan.md', 'older', 1), trashed: 2 }
  const links = newNote('3', 'Links.md', '[[Old/Plan]] and [[Plan]]', 1)
  const move = { key: 'm', from: 'Old', to: 'New', links: true, files: [], changed: [] }
  const drafts = new Map([[plan.id, 'Old/Plan.md']])
  const [change] = linkChanges(move, [plan, root, links], drafts)
  assert.equal(change.after, '[[New/Plan]] and [[Plan]]')
})

test('Undo restores each note’s own spelling and keeps edits made since the move', () => {
  const move = { key: 'm', from: 'Old', to: 'New', links: true, files: [], changed: [] }
  const plan = newNote('1', 'New/Plan.md', 'notes', 1)
  const first = newNote('2', 'A.md', '[[Old/Plan]]', 1)
  const second = newNote('3', 'B.md', '[[Old/Plan.md]]', 1)
  const edited = newNote('4', 'C.md', '[[Old/Plan]]', 1)
  const changed = linkChanges(move, [plan, first, second, edited])
  const undo = { ...move, from: 'New', to: 'Old', undone: { ...move, changed } }
  const back = linkChanges(undo, [
    { ...plan, path: 'Old/Plan.md' }, { ...edited, draft: 'See [[New/Plan]] again' },
    { ...second, draft: '[[Plan]]' }, { ...first, draft: '[[Plan]]' },
  ])
  assert.deepEqual(back.map(one => one.after), ['See [[Plan]] again', '[[Old/Plan.md]]', '[[Old/Plan]]'])
})

test('a period beside a link leaves it pointing at the same plan', () => {
  const draft = newNote('1', 'New/Plan.md', 'phone', 1)
  const raw = 'Here: [[Plan]] and there: [[Plan]]'
  const note = { ...newNote('2', 'Links.md', raw + '.', 1, raw), base: '#links', rev: 2 }
  const refs = { [note.id]: { rev: 1, at: [0], base: note.base } }
  const relink = relinker([note, draft], draft.path, 'New/Plan-2.md')
  const keep = keepLinks({ ...draft, refs }, note)
  assert.equal(relink(note.draft!, note.path, undefined, { keep }), 'Here: [[Plan-2]] and there: [[Plan]].')
})

test('a draft remembers link positions saved when web links beginning with // were counted', () => {
  const raw = '[site](//example.org/read.md)\n[mine](New/Plan.md)\n[theirs](New/Plan.md)'
  const note = { ...newNote('2', 'Links.md', raw, 1, raw), base: '#links', rev: 2 }
  const refs = { [note.id]: { rev: 2, at: [1], base: note.base } }
  const draft = { ...newNote('1', 'New/Plan.md', 'mine', 1), refs }
  const relink = relinker([note, draft], draft.path, 'New/Plan-2.md')
  const keep = keepLinks(draft, note)
  assert.equal(relink(raw, note.path, undefined, { keep }), raw.replace('New/Plan.md', 'New/Plan-2.md'))
})

test('the name that is offered', () => {
  assert.equal(suggested('Projects/Harbor.md', '# Something else\n', []), 'Projects/Harbor')
  assert.equal(suggested('Logs/2026-12-23-101530.md', 'Fog until ten: no/yes\n', []), 'Logs/Fog until ten no yes')
  assert.equal(suggested('2026-12-23-101530.md', '# Fog\n', ['fog.md', 'Trips/Fog-2.md']), 'Fog-2')
  assert.equal(suggested('2026-12-23-101530.md', '# Fog\n', ['fog.md', 'Trips/Fog-2.md'], true), 'Fog-3') // it is a new note, and gets no links
  for (const title of ['for my agents', 'for my agents.', 'for my agents.md', 'for my agents.md .Markdown.']) assert.equal(suggested('2026-12-23-101530.md', `# ${title}\n`, []), 'for my agents-2') // an agent can write that too
  assert.equal(suggested('2026-12-23-101530.md', '# Pinned\n', [], true), 'Pinned-2')
  assert.equal(suggested('2026-12-23-101530.md', '## Seal #2 for [[Fuel pump]]\n', []), 'Seal 2 for Fuel pump')
  assert.equal(suggested('2026-12-23-101530.md', '## 1. #.Ferry [ ] #\n', []), '1. .Ferry')
  assert.equal(suggested('2026-12-23-101530.md', 'x'.repeat(59) + '🐟 soup\n', []), 'x'.repeat(59)) // and not half of it
  for (const nothing of ['', '[#]\n']) assert.equal(suggested('Logs/2026-12-23-101530.md', nothing, []), 'Logs/2026-12-23-101530')
  assert.equal(suggested('2026-12-23 1015 Meeting.md', 'x\n', []), '2026-12-23 1015 Meeting')
})

test('the path for what was written', () => {
  assert.equal(pathFor('Projects/Harbor', 'a.md'), 'Projects/Harbor.md')
  assert.equal(pathFor(' / Projects / New pier.md ', 'a.md'), 'Projects/New pier.md')
  assert.equal(pathFor('b', 'a.markdown'), 'b.markdown')
  assert.equal(pathFor('b.markdown', 'a.markdown'), 'b.markdown')
  assert.equal(pathFor('v1.2', 'a.md'), 'v1.2.md')
  assert.equal(pathFor('For my agents.md', 'For my agents.md.md'), 'For my agents.md.md') // an agent can make that one
})

test('names that cannot be had', () => {
  const others = ['Projects/Crew.md', 'Letters/2026/a.md']
  const problem = (path: string, old = 'Logs/a.md', Logs = 'Logs') => pathProblem(path, old, others, Logs)
  for (const fine of ['b.md', 'New/folder/b.md', 'Projects/Harbor.md', 'trash.md', 'x/trash/a.md', 'नोट.md']) assert.equal(problem(fine), null, fine)
  assert.match(problem('.md')!, /Give the note a name/)
  assert.match(problem('Projects/.md')!, /Give the note a name/)
  assert.match(problem('Projects//a.md')!, /too many/)
  assert.equal(problem('.git/a.md'), 'A name cannot start with a dot.')
  assert.match(problem('../a.md')!, /dot/)
  assert.match(problem('a\tb.md')!, /character/)
  assert.match(problem('न'.repeat(90) + '.md')!, /too long/)
  assert.match(problem('d/'.repeat(32) + 'a.md')!, /too long/)
  assert.equal(problem('trash/a.md'), 'This folder is the trash. Choose another one.')
  assert.match(problem('logs/Trash/a.md')!, /trash/)
  assert.match(problem('projects/crew.md')!, /Another note/)
  assert.equal(problem('projects/new.md'), 'There is a folder called Projects already. Write it with the same capitals.')
  assert.match(problem('Letters/2026/A.md')!, /Another note/)
  assert.match(problem('logs/b.md')!, /called Logs already/)
  assert.equal(problem('Logs/A.md'), null) // only the capitals are new
  assert.deepEqual(folders([...others, 'x.md']), ['Letters', 'Letters/2026', 'Projects'])
})

const notes = ['Crew.md', 'Projects/Crew.md', 'Projects/Harbor.md', 'Letters/Crew.md', 'Letters/Ines.md', 'Logs/a.md'].map(path => ({ path }))

test('links still lead to a note with a new name', () => {
  const to = relinker(notes, 'Projects/Harbor.md', 'Garden/New pier (2).md')
  const a = (text: string) => to(text, 'Logs/a.md')
  assert.equal(a('See [[Harbor]] and [[projects/harbor#Lights|the lights]].'), 'See [[New pier (2)]] and [[New pier (2)#Lights|the lights]].')
  assert.equal(a('[plan](../Projects/Harbor.md#Lights%20out "Plan") ![x](Harbor.md)'), '[plan](../Garden/New%20pier%20%282%29.md#Lights%20out "Plan") ![x](New%20pier%20%282%29.md)')
  assert.equal(a('[plan]( <../Projects/Harbor.md> )'), '[plan]( <../Garden/New pier (2).md> )')
  const odd = relinker(notes, 'Projects/Harbor.md', 'Garden/9\u202fAM: tea?.md') // a Mac has this space in the names of screenshots
  assert.equal(odd('[a](../Projects/Harbor.md) [b](<Harbor.md>) [[Harbor]]', 'Logs/a.md'), '[a](../Garden/9%E2%80%AFAM%3A%20tea%3F.md) [b](<9\u202fAM%3A tea%3F.md>) [[9\u202fAM: tea?]]')
  const same = 'Harbor, [[Crew]], [[Harbors]], [[Nobody]], [Harbor](https://x.example/Harbor.md), [[#Harbor]] and [Harbor](Harbor.txt)'
  assert.equal(a(same), same)
})

test('a link that still leads there stays as it is', () => {
  const to = relinker(notes, 'Projects/Harbor.md', 'Garden/Harbor.md')
  assert.equal(to('[[Harbor]] [[Projects/Harbor]] [x](Harbor.md)', 'Logs/a.md'), '[[Harbor]] [[Harbor]] [x](Harbor.md)')
  assert.equal(to('- [[Harbor]]', 'Pinned.md'), '- [[Garden/Harbor]]') // or another Harbor could take its place later
  // An agent can have named the folder, and its words do not get in here.
  assert.equal(to('[[Harbor]] [[Projects/Harbor]]', 'For my agents.md'), '[[Harbor]] [[Garden/Harbor]]')
  assert.equal(relinker(notes, 'Projects/Harbor.md', 'Garden/Pier.md')('[[Harbor]]', 'For my agents.md'), '[[Pier]]')
})

test('what a link means', () => {
  const notes = ['Crew.md', 'Projects/Crew.md', 'Projects/Harbor.md', 'Logs/a.md', 'Letters/New crew.md'].map(path => ({ path }))
  const find = limited()
  const to = (target: string, from = 'Logs/a.md') => find(meant(target, false), from, notes)?.path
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
  const find = limited()
  const to = (target: string, from = 'Logs/a.md') => find(meant(target, false), from, notes)?.path
  for (const target of ['Harbor', 'harbor#Lights', 'Harbor.markdown', '../Harbor.markdown', '../Harbor']) assert.equal(to(target), 'Harbor.markdown', target)
  assert.equal(to('Plans/Crew'), 'Plans/Crew.markdown')
  // A link that says how the name ends means that file, and without an end .md comes first.
  assert.equal(to('Pier'), 'Pier.md')
  assert.equal(to('Pier.md'), 'Pier.md')
  assert.equal(to('Pier.markdown'), 'Pier.markdown')
  assert.equal(to('Crew', 'Plans/x.md'), 'Crew.md')
  assert.equal(to('Harbor.md'), undefined)
})

test('a link that other apps can follow stays one', () => {
  const away = relinker(notes, 'Projects/Harbor.md', 'Garden/Beds/Harbor.md')
  assert.equal(away('[a](Crew.md) [b](../Letters/Ines.md#Top) [c](./Harbor.md)', 'Projects/Harbor.md'), '[a](../../Projects/Crew.md) [b](../../Letters/Ines.md#Top) [c](./Harbor.md)')
  assert.equal(away('[a](Harbor.md)', 'Projects/Crew.md'), '[a](../Garden/Beds/Harbor.md)')
  // In every app, Crew.md is the one in the same folder, and not the one at the top.
  const find = limited()
  assert.equal(find('Crew.md', 'Letters/Ines.md', notes)?.path, 'Letters/Crew.md')
  assert.equal(find('../Crew.md', 'Letters/Ines.md', notes)?.path, 'Crew.md')
  // Thousands of links with a long way would take all the memory, and no note can have that much.
  const deep = 'd/'.repeat(1000)
  assert.ok(relinker(['Crew.md', 'Home.md'].map(name => ({ path: deep + name })), deep + 'Home.md', 'Home.md')('[x](Crew.md)'.repeat(20_000), deep + 'Home.md').length < 3 << 20)
  const full = '[[Crew]]' + 'é'.repeat((1 << 20) - 4) // one byte more, and the server does not take it
  assert.equal(relinker([{ path: 'Crew.md' }], 'Crew.md', 'Barge.md')(full, 'Home.md'), full)
})

test('the shortest form that leads there', () => {
  // Crew alone is another note.
  const to = relinker(notes, 'Projects/Harbor.md', 'Garden/Beds/Crew.md')
  assert.equal(to('[[Harbor]]', 'Logs/a.md'), '[[Beds/Crew]]')
  // A name with # or ] cannot be said in a link.
  assert.equal(relinker(notes, 'Projects/Harbor.md', 'C#.md')('[[Harbor]]', 'Logs/a.md'), '[[Harbor]]')
  assert.equal(relinker(notes, 'Projects/Harbor.md', 'a]b.md')('[[Harbor]]', 'Logs/a.md'), '[[Harbor]]')
})

test('a text from after the move', () => {
  const some = ['A/Crew.md', 'B/Harbor.md', 'A/Home.md'].map(path => ({ path }))
  const to = relinker(some, 'A/Crew.md', 'A/Harbor.md')
  assert.equal(to('[[Crew]] [[Harbor]]', 'A/Home.md'), '[[Harbor]] [[B/Harbor]]')
  // Somebody corrected them by hand, or wrote new ones. What leads nowhere now is never right.
  const then = 'one\nSee [[Crew]] and [[Harbor]]\nthree'
  const later = (text: string) => to(text, 'A/Home.md', then)
  assert.equal(later('one\nSee [[Harbor]] and [[B/Harbor]]\nthree'), 'one\nSee [[Harbor]] and [[B/Harbor]]\nthree')
  assert.equal(later('one\nNow see [[Crew]].\nthree'), 'one\nNow see [[Harbor]].\nthree')
  assert.equal(later('[[Harbor]]\none\nSee [[Crew]] and [[Harbor]]\nthree [[Harbor]] [[Crew]]'), '[[Harbor]]\none\nSee [[Harbor]] and [[B/Harbor]]\nthree [[Harbor]] [[Harbor]]')
  assert.equal(to('[[Crew]] [[Harbor]]', 'A/Home.md', ''), '[[Harbor]] [[Harbor]]') // nothing else is called Crew
  // The old name is that of another note now.
  const taken = relinker(some, 'A/Crew.md', 'A/Harbor.md', [], ['A/Harbor.md', 'B/Harbor.md', 'A/Home.md', 'A/Crew.md'].map(path => ({ path })))
  assert.equal(taken('[[Crew]] [c](Crew.md)\nnew [[Crew]] [c](Crew.md)', 'A/Home.md', '[[Crew]] [c](Crew.md)'), '[[Harbor]] [c](Harbor.md)\nnew [[Crew]] [c](Crew.md)')
  // A note that moved has other links to what is around it.
  const away = relinker(some.concat({ path: 'B/Home.md' }), 'A/Crew.md', 'B/Crew.md')
  assert.equal(away('[h](Home.md)\nnew [h](Home.md)', 'A/Crew.md', '[h](Home.md)'), '[h](../A/Home.md)\nnew [h](Home.md)')
})

test('a number sign in a name stays separate from a heading', () => {
  const from = 'Trip#2/Plan#3.md', to = 'Archive#4/Plan#3.md', home = 'Logs/Home.md'
  const notes = [from, 'Plan.md', 'Logs/Plan#3.md', 'example.org/Plan#3.md', home].map(path => ({ path }))
  const keep = '[[Plan#3]] [local](Plan%233.md) [site](//example.org/Plan%233.md) '
  const link = '[plan](../Trip%232/Plan%233.md#Deck)'
  assert.ok(leadsTo(from, notes)(link, home))
  assert.ok(!leadsTo(from, notes)(keep, home))
  assert.ok(!leadsTo('example.org/Plan#3.md', notes)(keep, home))
  assert.equal(relinker(notes, from, to)(keep + link, home), keep + '[plan](../Archive%234/Plan%233.md#Deck)')
})

test('a shorter folder can take a Markdown link even if its name needs escaping', () => {
  const notes = ['Longer/Plan#3.md', 'BBB/Plan#3.md'].map(path => ({ path }))
  const move = relinker(notes, 'Longer', 'A#')
  for (const from of ['Home.md', 'Pinned.md']) {
    assert.equal(move('[dock](Plan%233.md#Old%20pier)', from), '[dock](BBB/Plan%233.md#Old%20pier)')
  }
})

test('links to a .markdown file go along too', () => {
  const some = ['Projects/Harbor.markdown', 'Letters/Crew.md', 'Logs/a.md'].map(path => ({ path }))
  const to = relinker(some, 'Projects/Harbor.markdown', 'Garden/Pier.markdown')
  assert.equal(to('[[Harbor]] [[Harbor.markdown#Top|x]] [a](../Projects/Harbor.markdown#Top) [b](Harbor.markdown)', 'Logs/a.md'),
    '[[Pier]] [[Pier#Top|x]] [a](../Garden/Pier.markdown#Top) [b](Pier.markdown)')
  assert.equal(leadsTo('Projects/Harbor.markdown', some)('[[Harbor]]', 'Logs/a.md'), true)
  // Beside a .md file with the same name, only the whole name leads there.
  assert.equal(relinker(some, 'Projects/Harbor.markdown', 'Letters/Crew.markdown')('[[Harbor]]', 'Logs/a.md'), '[[Crew.markdown]]')
  assert.equal(relinker(some, 'Letters/Crew.md', 'Projects/Harbor.md')('[[Harbor]] [[Crew]]', 'Logs/a.md'), '[[Harbor.markdown]] [[Harbor]]')
})

test('links to other notes do not begin to mean this one, and its own still work', () => {
  const some = notes.filter(note => note.path !== 'Crew.md')
  // Without Crew.md at the top, [[Crew]] is the one in the same folder.
  const to = relinker(some, 'Projects/Harbor.md', 'Crew.md')
  assert.equal(to('[[Crew]]', 'Projects/x.md'), '[[Projects/Crew]]')
  const away = relinker(some, 'Projects/Harbor.md', 'Letters/Harbor.md')
  assert.equal(away('[[Crew]] and [[Harbor#Top]]', 'Projects/Harbor.md'), '[[Projects/Crew]] and [[Harbor#Top]]')
})

test('a note that moves alone still shows the same files', () => {
  const files = ['A/map.png', 'B/map.png', 'B/A/map.png', 'C# 100%/map.png', 'assets/pier.png'].map(path => ({ path, size: 1, modified: 1 }))
  const to = (from: string, to: string) => (text: string) => relinker([{ path: from }], from, to, files)(text, from)
  assert.equal(to('B/a.md', 'C/a.md')('![](map.png) ![[map.png|300]] ![[map.png\\|30]] [[pier.png]] [[none.png]]'),
    '![](../B/map.png) ![[B/map.png|300]] ![[B/map.png\\|30]] [[pier.png]] [[none.png]]')
  // From B, A/map.png is the one in B/A.
  assert.equal(to('A/a.md', 'B/a.md')('![[map.png]]'), '![[../A/map.png]]')
  assert.equal(to('C# 100%/a.md', 'B/a.md')('![](map.png) ![](<map.png>)'), '![](../C%23%20100%25/map.png) ![](<../C%23 100%25/map.png>)')
})

test('the first of two files with equally long paths may come last after a move', () => {
  const files = ['A/plan.zip', 'B/plan.zip'].map(path => ({ path, size: 1, modified: 1 }))
  const notes = [{ path: 'Home.md' }]
  assert.equal(relinker(notes, 'A', 'C', files)('[[plan.zip]]', 'Home.md'), '[[C/plan.zip]]')
  assert.equal(relinker(notes, 'B', '0', files)('[[plan.zip]]', 'Home.md'), '[[A/plan.zip]]')
})

test('the lines that say where a [name] leads are links too', () => {
  const to = relinker(notes, 'Projects/Harbor.md', 'Garden/New pier.md')
  const text = (path: string, angle: string) => `[plan][p], ![x][q] and [r]\n\n[p]: ${path} "Plan"\n> [q]:<${angle}>\n- [r]:  ${path}#Lights\n`
  assert.equal(to(text('../Projects/Harbor.md', '../Projects/Harbor.md'), 'Logs/a.md'), text('../Garden/New%20pier.md', '../Garden/New pier.md'))
  const same = '[^1]: Projects/Harbor.md\n[p]: https://x.example/Harbor.md\n[p]: Harbor.md is ours\nsee [p]: Harbor.md\n\n    [p]: Harbor.md\n'
  assert.equal(to(same, 'Logs/a.md'), same)
  assert.equal(to('[p]: [[Harbor]]', 'Logs/a.md'), '[p]: [[New pier]]')
  assert.equal(leadsTo('Projects/Harbor.md', notes)('[p]: ../Projects/Harbor.md', 'Logs/a.md'), true)
})

test('a % in a wiki link is a part of the name', () => {
  const files = ['A/map%20a.png', 'A/map a.png', 'B/map%20a.png', 'B/map a.png'].map(path => ({ path, size: 1, modified: 1 }))
  const all = [{ path: 'A/a.md' }, { path: 'C/100%25.md' }, { path: 'C/100%.md' }]
  assert.equal(relinker(all, 'A/a.md', 'B/a.md', files)('![[map%20a.png]] ![](map%20a.png)', 'A/a.md'), '![[A/map%20a.png]] ![](../A/map%20a.png)')
  assert.equal(relinker(all, 'C/100%25.md', 'C/x.md')('[[100%25]] [[100%]] [a](100%25.md) [b](100%2525.md)', 'A/a.md'), '[[x]] [[100%]] [a](100%25.md) [b](x.md)')
  assert.equal(leadsTo('C/100%.md', all)('[[100%25]]', 'A/a.md'), false)
})

test('code is left alone', () => {
  const to = relinker(notes, 'Projects/Harbor.md', 'Pier.md')
  const a = (text: string) => to(text, 'Logs/a.md')
  const code = '---\nup: [[Harbor]]\nx: "to [[Harbor]]"\n---\n`[[Harbor]]` and ``[[Harbor]] ` ``\n\n```\n[[Harbor]]\n```\n~~~md\n[x](Harbor.md)\n~~~\n\n    [[Harbor]]\n\n    [[Harbor]]\n'
  assert.equal(a(code), code)
  const example = '> ```md\n> [[Harbor]]\n> [a](Harbor.md)\n> ```\n'
  assert.equal(a(example + '> [[Harbor]]'), example + '> [[Pier]]')
  assert.equal(a('`x` [[Harbor]] `y`'), '`x` [[Pier]] `y`')
  assert.equal(a('---\nup: "[[Harbor#Top|x]]"\nall: ["[[Harbor]]", "[[Crew]]"]\n---\n'), '---\nup: "[[Pier#Top|x]]"\nall: ["[[Pier]]", "[[Crew]]"]\n---\n') // as Obsidian has them
  for (const name of ['The "Pier"', 'The \\pier']) assert.equal(relinker(notes, 'Projects/Harbor.md', name + '.md')('---\nup: "[[Harbor]]"\n---\n[[Harbor]]', 'Logs/a.md'), `---\nup: "[[Harbor]]"\n---\n[[${name}]]`)
  assert.equal(a('- one\n\n    [[Harbor]]\ntext\n    [[Harbor]]\n`x` [[Harbor]]'), '- one\n\n    [[Pier]]\ntext\n    [[Pier]]\n`x` [[Pier]]')
})

// The server reads the same two files in backlinks_test.go.
const page = (name: string) => readFileSync(new URL(`fixtures/${name}.md`, import.meta.url), 'utf8')

test('a note about links keeps its examples, and its links go along', () => {
  const before = page('links'), after = page('links-moved')
  const some = ['Home.md', 'Projects/Harbor.md'].map(path => ({ path }))
  assert.equal(relinker(some, 'Projects/Harbor.md', 'Garden/Pier.md')(before, 'Home.md'), after)
  const back = [{ path: 'Home.md' }, { path: 'Garden/Pier.md' }]
  const again = relinker(back, 'Garden/Pier.md', 'Projects/Harbor.md')(after, 'Home.md')
  assert.equal(again.replaceAll('[[Harbor', '[[Projects/Harbor'), before) // the shortest form that leads there
})

test('code ends with its item, its quote and its paragraph', () => {
  const to = relinker(notes, 'Projects/Harbor.md', 'Pier.md')
  const a = (text: string) => to(text, 'Logs/a.md')
  assert.equal(a('- ```\n  [[Harbor]]\n\n[[Harbor]]'), '- ```\n  [[Harbor]]\n\n[[Pier]]')
  assert.equal(a('- one\n\n> - ```\n>   [[Harbor]]\n\n    [[Harbor]]'), '- one\n\n> - ```\n>   [[Harbor]]\n\n    [[Harbor]]')
  assert.equal(a('- one\n  > two\n\n    [[Harbor]]'), '- one\n  > two\n\n    [[Pier]]')
  assert.equal(a('> - one\n\n>     [[Harbor]]'), '> - one\n\n>     [[Harbor]]')
  for (const next of ['- ', '> ', '# ', '| ', '\n', '[q]: Crew.md\n']) assert.equal(a(`one \`\n${next}[[Harbor]] \``), `one \`\n${next}[[Pier]] \``)
  assert.equal(a('1. one\n   - two\n\n     [[Harbor]]\n\n         [[Harbor]]'), '1. one\n   - two\n\n     [[Pier]]\n\n         [[Harbor]]')
})

test('every way to write an address, and every name in one', () => {
  const some = ['Home.md', 'A/Plan (old (v1)).md', 'A/my_note.md', 'A/Plan.md', 'B/Plan.md'].map(path => ({ path }))
  const to = relinker(some, 'A', 'C')
  assert.equal(to('[a](A/Plan%20\\(old%20\\(v1\\)\\).md) [b](A/Plan%20(old%20(v1)).md) [c](A/my\\_note.md#so\\_it)', 'Home.md'),
    '[a](C/Plan%20%28old%20%28v1%29%29.md) [b](C/Plan%20%28old%20%28v1%29%29.md) [c](C/my_note.md#so\\_it)')
  assert.equal(to('[p]: A/my\\_note.md\n[a](B/Plan\\.md)', 'Home.md'), '[p]: C/my_note.md\n[a](B/Plan\\.md)')
  // A | would end the cell of a table, and a \\ before a sign would be gone.
  for (const [name, said] of [['a|b', 'a%7Cb'], ['a\\(b', 'a%5C%28b'], ['a [1]', 'a%20[1]']]) {
    const move = relinker(some, 'A/Plan.md', `C/${name}.md`)
    assert.equal(move('| [a](A/Plan.md) |', 'Home.md'), `| [a](C/${said}.md) |`)
    assert.equal(move('[a](Plan.md)', 'A/../D/x.md'), `[a](${said}.md)`)
  }
  assert.equal(relinker(some, 'A/Plan.md', 'C/a > b.md')('[a](<A/Plan.md>)', 'Home.md'), '[a](<C/a %3E b.md>)')
})

test('a link never says a folder that it cannot, and an embed stays one', () => {
  const some = ['Trip#2/Route.md', 'Trip#2/Plan.md', 'Trip#2/North/Plan.md', 'Trip#2/North/Route.md', 'Other/Plan.md', 'Trip.md'].map(path => ({ path }))
  const files = ['Trip#2/map.png', 'Trip#2/North/map.png', 'Other/map.png'].map(path => ({ path, size: 1, modified: 1 }))
  const text = '![[map.png|300]] ![[Plan#^lamp|the plan]] ![a](map.png) [p](Plan.md\\#Pier)'
  const to = (from: string, to: string) => relinker(some, from, to, files)(text, from)
  assert.equal(to('Trip#2/Route.md', 'Trip#2/North/Go.md'), '![[../map.png|300]] ![[../Plan#^lamp|the plan]] ![a](../map.png) [p](../Plan.md\\#Pier)')
  assert.equal(to('Trip#2/North/Route.md', 'Other/Route.md'), '![[North/map.png|300]] ![[North/Plan#^lamp|the plan]] ![a](../Trip%232/North/map.png) [p](../Trip%232/North/Plan.md\\#Pier)')
  // [[Trip#2/map.png]] would be a heading in Trip.
  assert.equal(to('Trip#2/Route.md', 'Other/Route.md'), '![[map.png|300]] ![[Plan#^lamp|the plan]] ![a](../Trip%232/map.png) [p](../Trip%232/Plan.md\\#Pier)')
})

test('the lines a device keeps tell links from code as the whole note does', () => {
  assert.equal(linkLines('- [ ] Pack\n\n- [x] Ask [[Sam'), undefined)
  assert.equal(linkLines('[crew]: Map.md'), '[crew]: Map.md')
  const text = 'one\n\n```\n[[Plan]]\nx\n```\ntwo\n[[Old/Crew]] `a\nb`'
  const crew = newNote('1', 'New/Crew.md', 'mine', 1), other = newNote('2', 'Old/Crew.md', 'theirs', 1)
  const follows: string[] = []
  const to = relinker([{ path: 'Old/Crew.md' }, { path: 'Home.md' }], 'Old', 'New', [], [crew, other])
  const now = text.replace('`a', 'now `a')
  assert.equal(to(now, 'Home.md', linkLines(text), { follows: goal => follows.push(goal) }), now.replace('Old/Crew', 'Crew'))
  assert.deepEqual(follows, ['Old/Crew.md'])
})

test('which notes link here', () => {
  const leads = (text: string, path = 'Projects/Harbor.md') => leadsTo(path, notes)(text, 'Logs/a.md')
  assert.equal(leads('[[harbor#Top|x]]'), true)
  assert.equal(leads('[x](../Projects/Harbor.md)'), true)
  assert.equal(leads('`[[Harbor]]`'), false)
  assert.equal(leads('[[Crew]]', 'Projects/Crew.md'), false)
  assert.equal(leads('[[Crew]]', 'Crew.md'), true)
  // However many link here, the other notes are looked through only once.
  let looks = 0
  const many = Array.from({ length: 1000 }, (_, i) => ({ get path() { looks++; return `Fleet/Boat ${i}.md` } }))
  const here = leadsTo('Fleet/Boat 7.md', many)
  for (let i = 0; i < 1000; i++) assert.equal(here(`[[Boat 7]] and [[Boat ${i}]]`, 'Logs/a.md'), true)
  assert.ok(looks < 20_000, `${looks} looks`)
})

test('where a folder can go', () => {
  const others = ['Projects/Crew.md', 'Projects/Old/a.md', 'Bu\u0308ro/b.md', 'Garden/c.md']
  const problem = (path: string, old = 'Projects', logs = 'Logs') => pathProblem(path, old, others, logs, [...folders(others), 'Empty'], 'folder')
  for (const fine of ['Work', 'projects', 'Garden/Projects', 'Projects2', 'Empty/Projects', 'Garden/trash']) assert.equal(problem(fine), null, fine)
  assert.match(problem('')!, /Give the folder a name/)
  assert.equal(problem('.hidden'), 'A name cannot start with a dot.')
  assert.match(problem('Garden/')!, /Give the folder a name/)
  assert.match(problem('garden')!, /There is a folder called Garden already/)
  assert.match(problem('Empty', '')!, /There is a folder called Empty already/)
  assert.match(problem('B\u00fcro')!, /There is a folder/)
  assert.match(problem('Projects/Old/x')!, /into itself/)
  assert.match(problem('projects/x')!, /called Projects already/)
  assert.match(problem('garden/x')!, /called Garden already/)
  for (const trash of ['trash', 'Trash/x', 'logs/trash']) assert.match(problem(trash)!, /is the trash/, trash)
  assert.match(problem('Old', 'Logs')!, /keeps its name/)
  assert.match(problem('Logs', 'Garden')!, /keeps its name/)
  assert.match(problem('b', 'a', 'a/Logs')!, /keeps its name/)
  assert.equal(problem('b', 'Garden', ''), null)
  assert.match(problem('d/'.repeat(31) + 'a')!, /too long/)
  // The folder that is there already is used, however its name was typed.
  assert.equal(spelled('B\u00fcro/New/\u00fc.md', ['B', 'Bu\u0308ro']), 'Bu\u0308ro/New/\u00fc.md')
  assert.equal(spelled('Garden/x.md', ['Gard']), 'Garden/x.md')
  assert.deepEqual(['a', 'a/b.md', 'ab/c.md', 'c.md'].map(path => moved(path, 'a', 'x/y')), ['x/y', 'x/y/b.md', 'ab/c.md', 'c.md'])
})

test('links when a folder gets another name or place', () => {
  const file = (path: string) => ({ path, size: 1, modified: 1 })
  const files = ['Projects/pier.png', 'assets/map.png', 'Garden/bed.png'].map(file)
  const all = [...notes, { path: 'Projects/Old/Plan.md' }]
  const to = relinker(all, 'Projects', 'Work', files)
  // By name only, or within the folder: nothing to do.
  const same = '[[Harbor]] [[Old/Plan]] [x](Old/Plan.md) [[Ines]] [i](../Letters/Ines.md) ![[pier.png]] ![](pier.png) ![](../assets/map.png) [[Nobody]] ![](gone.png) [w](https://x.example/Projects/pier.png)'
  assert.equal(to(same, 'Projects/Harbor.md'), same)
  assert.equal(to('[[Harbor]] [[pier.png]] [[Crew]] `[[Projects/Harbor]]`', 'Logs/a.md'), '[[Harbor]] [[pier.png]] [[Crew]] `[[Projects/Harbor]]`')
  // With the old name in it.
  assert.equal(to('[[Projects/Harbor#Lights|x]] [h](../Projects/Harbor.md) [[Projects/Crew]] ![[Projects/pier.png]] ![](../Projects/pier.png) ![](Projects/pier.png)', 'Logs/a.md'),
    '[[Harbor#Lights|x]] [h](../Work/Harbor.md) [[Work/Crew]] ![[Work/pier.png]] ![](../Work/pier.png) ![](../Work/pier.png)')
  // Deeper, so that the ways out of it are longer.
  const deep = relinker(all, 'Projects', 'Garden/Projects', files)
  assert.equal(deep('[i](../Letters/Ines.md) [p](Old/Plan.md) ![](../assets/map.png) ![](../Garden/bed.png) ![](pier.png)', 'Projects/Harbor.md'),
    '[i](../../Letters/Ines.md) [p](Old/Plan.md) ![](../../assets/map.png) ![](../bed.png) ![](pier.png)')
  // Another note with the same name is nearer to the top now.
  const up = relinker([{ path: 'a/b/Crew.md' }, { path: 'x/Crew.md' }, { path: 'n.md' }], 'a/b', 'b')
  assert.equal(up('[[x/Crew]] [[Crew]]', 'n.md'), '[[x/Crew]] [[x/Crew]]')
})

test('nobody can hold the app up with backticks, or with links to notes that have the same name', () => {
  let line = ''
  for (let i = 1; line.length < 200_000; i++) line += '`'.repeat(i) + 'a'
  const lines = ('\n' + line.slice(0, 5000)).repeat(380), start = process.cpuUsage()
  assert.equal(changeLinks(line + lines + ' [[a]]', () => 'b'), line + lines + ' [[b]]')
  const same = Array.from({ length: 5000 }, (_, i) => ({ path: `F${i}/x/a.md` })), links = '[[x/a]]\n'.repeat(20_000)
  assert.equal(leadsTo('F1/x/a.md', same)(links, 'b.md'), false)
  assert.equal(leadsTo('a.md', [{ path: 'a.md' }])(`[x](<${'a.md#'.repeat(80_000)}\u2028b>) [[a]]`, 'b.md'), true)
  assert.equal(relinker(same, 'F1/x/a.md', 'F1/c.md')(links, 'b.md'), links)
  const plans = Array.from({ length: 1000 }, (_, i) => ({ path: `F${i}/Work/Plan.md` })), index = plans.map(({ path }) => `[x](./${path})`).join('\n') // this is no attack
  assert.equal(leadsTo('F999/Work/Plan.md', plans)(index, 'b.md'), true)
  assert.equal(relinker(plans, 'F999/Work/Plan.md', 'F999/Old.md')(index, 'b.md'), index.replace('./F999/Work/Plan', 'F999/Old'))
  assert.ok(process.cpuUsage(start).user < 10_000_000) // one or two seconds
  assert.equal(changeLinks('`[[a]]` ``[[a]] ` `` [[a]] ```[[a]]``', () => 'b'), '`[[a]]` ``[[a]] ` `` [[b]] ```[[b]]``')
})

test('a new neighbour can hide even the whole path of a note', () => {
  const all = ['A/Home.md', 'A/Crew.md', 'B/Crew.md', 'Other/Crew.md'].map(path => ({ path }))
  for (const move of [relinker(all, 'Other/Crew.md', 'A/B/Crew.md'), relinker(all, 'Other', 'A/B')]) {
    assert.equal(move('[team](B/Crew.md#Night)', 'A/Home.md'), '[team](../B/Crew.md#Night)')
  }
})

test('a note named like a picture, a PDF or another note keeps its ending in a link', () => {
  for (const name of ['Map.png', 'Plan.pdf', 'Plan.md']) {
    const change = relinker([{ path: 'Monday.md' }, { path: 'Plan.md' }], 'Monday.md', name + '.md')
    assert.equal(change('See [[Monday#Start]]', 'Home.md'), `See [[${name}.md#Start]]`)
  }
})
