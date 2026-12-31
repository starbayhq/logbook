import assert from 'node:assert/strict'
import { test } from 'node:test'
import { finder, named, sizeName, uses } from '../src/lib/files.ts'
import { newNote } from '../src/lib/model.ts'
import { render } from '../src/lib/preview.ts'

const asset = (path: string) => ({ path, size: 1, modified: 1 })
const here = 'Plans/Harbor.md'

test('a name means the file that the server finds', () => {
  // The same as TestFilesByName in vault_test.go, in the order of the server.
  const find = finder(['Archive/Fog.PNG', 'Deep/down/img/crane.png', 'Plans/pier.png', 'assets/pier.png', 'assets/tide.png', 'img/crane.png', 'map.png', 'pier.png', 'x/tide.png', 'ü/a.zip', 'yy/a.zip', 'zz/a.zip'].map(asset))
  for (const [name, want] of Object.entries({
    'pier.png': 'Plans/pier.png', '../pier.png': 'pier.png', '/map.png': 'map.png', '../../../map.png': 'map.png', 'tide.png': 'assets/tide.png',
    'crane.png': 'img/crane.png', 'down/img/crane.png': 'Deep/down/img/crane.png', 'fog.png': 'Archive/Fog.PNG', 'a.zip': 'ü/a.zip',
    'Plans/pier.png': 'Plans/pier.png', 'rane.png': undefined, '': undefined, '.': undefined, '..': undefined, 'map.png/x': undefined,
  })) assert.equal(find(name, here)?.path, want, name)
})

test('an imported picture has the same accent as the link, even when a shorter name looks alike', () => {
  const find = finder(['Trip/A/e\u0301.svg', 'Trip/Long/é.svg'].map(asset))
  assert.equal(find('é.svg', 'Trip/Map.md')?.path, 'Trip/Long/é.svg')
  assert.equal(find('e\u0301.svg', 'Trip/Map.md')?.path, 'Trip/A/e\u0301.svg')
})

test('a suffix ignores case one letter at a time and has the same size in bytes', () => {
  const find = finder(['A/ΟΣ.png', 'A/K.png', 'A/K/K.png', 'A/ss.png', 'Long/ος.png', 'Long/K.png'].map(asset))
  assert.equal(find('ος.png', here)?.path, 'A/ΟΣ.png')
  assert.equal(find('K.png', here)?.path, 'Long/K.png')
  assert.equal(find('K/K.png', here)?.path, 'A/K/K.png')
  assert.equal(find('ß.png', here), undefined)
})

test('a repeated slash before .. still goes up one folder', () => {
  const find = finder(['Plans/A/π.png', 'Plans/π.png', 'π.png'].map(asset))
  assert.equal(find('A//../π.png', here)?.path, 'Plans/π.png')
  assert.equal(find('/../π.png', here)?.path, 'π.png')
})

test('links to the same file name can share the work of looking up a folder', () => {
  let reads = 0
  const files = Array.from({ length: 200 }, (_, i) => {
    const path = `Archive/Trip ${i}/Charts/map.png`
    return { ...asset(path), get path() { reads++; return path } }
  })
  const find = finder(files)
  reads = 0
  for (const [i, file] of files.entries()) assert.equal(find(`trip ${i}/charts/MAP.png`, here), file)
  assert.equal(find('Missing/Charts/map.png', here), undefined)
  assert.ok(reads < files.length * 10, 'each link scanned the whole archive')
  assert.equal(find('Charts/map.png', 'Archive/Trip 41/Notes.md'), files[41])
})

test('every file that the preview shows is found', () => {
  for (const text of [
    '![[a.png]]', '[[a.png]]', 'see [[ img/a b.png |a pier]] and [[b.pdf#page=3]]', '![[a.png|300]]', '| x |\n| - |\n| ![[a.png\\|300]] |',
    '![x](a.png)', '[x](<img/a b.png>)', '[x](a%20b.png "title")', '[![x](a.png)](b.pdf)', '[x](a(1).png)', '![](a(b(c)).png)', '[x](a(b(c(d)e)f)g.zip)', '[x](a\\_b.png)', '[x](a%23b.png#top)',
    '[x][1]\n\n[1]: a.png', '![x][]\n\n[x]: <a b.png> "title"', '[x](\n  a.png\n)', '> [!tip] ![[a.png]]\n> ![[b.pdf]]', 'x[^1]\n\n[^1]: ![[a.png]]', 'x^[![[a.png]]]',
    '\\[[[a.png]]', '`[[a` ![[b.png]]', '[[a\n![[b.png]]', '[[a] [[b.png]]', '==![[a.png]]==', '[a%b](100%.png)', '- [ ] ![[a.png]]', '../[[../a.png]]', '[x]( a.zip )',
  ]) {
    const shown = new Set<string>()
    render(text, here, { find: () => undefined, text: () => '', address: name => { shown.add(name); return '' }, frames: true })
    assert.ok(shown.size, text)
    for (const name of shown) assert.ok(named(text).includes(name), `${name} in ${text}: ${named(text)}`)
  }
  // In doubt, it is used.
  for (const text of ['```\n[[a.png]]\n```', '[[unclosed ![[a.png]]', '%% [[a.png]] %%', '<img width="3" src="a.png">', '---\ncover: "[[a.png]]"\n---']) assert.ok(named(text).includes('a.png'), text)
  assert.deepEqual(named('a.png, [x] (a.png) and [[Crew]]'), ['Crew'])
})

test('a hostile note takes no long time', () => {
  const start = process.cpuUsage() // another program may keep this one waiting
  for (const part of ['[', '](', '](a', '[[a', '](\\', '](((', '](a(b(c(', '](<', ']: ', 'src="']) named(part.repeat(500_000 / part.length))
  assert.ok(process.cpuUsage(start).user < 3_000_000)
})

test('the notes that use a file', () => {
  const files = ['assets/a.png', 'assets/b.png', 'assets/c.png', 'Plans/a.png'].map(asset)
  let reads = 0
  const plan = { ...newNote('1', here, '', 1), get draft() { reads++; return '[[a.png]] ![[a.png]] [[assets/a.png]]' } }
  const theirs = { ...newNote('3', 'Crew.md', 'x', 1), conflict: { hash: 'h', text: '[[b.png]]', modified: 1 } }
  const found = uses(files, [plan, newNote('2', 'Fog.md', '![](a.png)', 1), theirs])
  assert.deepEqual([...found].map(([path, notes]) => [path, notes.map(note => note.path)]),
    [['Plans/a.png', [here]], ['assets/a.png', [here, 'Fog.md']], ['assets/b.png', ['Crew.md']]])

  // The nearby file is gone and the other version changed. The plan itself needs no second read.
  const next = uses(files.slice(0, 3), [plan, { ...theirs, conflict: { hash: 'i', text: '[[c.png]]', modified: 2 } }])
  assert.deepEqual([...next.keys()], ['assets/a.png', 'assets/c.png'])
  assert.equal(reads, 1)
})

test('sizes', () => {
  assert.deepEqual([0, 1, 1023, 1024, 3_500_000, 50 << 20, 5e12].map(sizeName), ['0 B', '1 B', '1023 B', '1.0 KB', '3.3 MB', '50 MB', '4.5 TB'])
})
