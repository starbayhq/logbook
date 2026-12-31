import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blocks, paint, tasks } from '../src/lib/markdown.ts'
import { newNote, textOf } from '../src/lib/model.ts'
import { openTasks, render, source } from '../src/lib/preview.ts'
import { limited, meant, relinker } from '../src/lib/rename.ts'
import { shownAt } from '../src/lib/text.ts'

const notes = [
  newNote('1', 'Plans/Crew.md', '---\ntags: [x]\n---\n# Crew\n![[Harbor]] Sam[^1]\n\n## Names\n\n- [ ] Ines\n\n### More\n\nBo\n\n## Boats\n\nThree\n\n[^1]: Keeps the books', 1),
  newNote('2', 'Plans/Harbor.md', 'The harbor', 1),
  newNote('3', 'v1.2.beta.md', 'x', 1),
]
const around = {
  find: (target: string, from: string) => limited()(meant(target, false) || from, from, notes),
  text: textOf,
  address: (name: string, from: string) => `/file/${name}?${from}`,
}
const show = (text: string, frames = true) => render(text, 'Plans/Harbor.md', { ...around, frames }).trim()
/** The words that are left, and nothing of how they look. */
const words = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()

test('pictures', () => {
  const picture = (name: string, alt: string, width = '', href = '', label = href ? alt : '') =>
    `<p><a href="/file/${name}?Plans/Harbor.md" target="_blank" rel="noopener"><img src="/file/${name}?Plans/Harbor.md" data-name="${name}"${href ? ` data-link="${href}"` : ''} data-label="${label}" alt="${alt}"${width} loading="lazy"></a></p>`
  let revision = 0
  const image = render('![[photo.png]]', 'Plans/Harbor.md', { ...around, frames: true, address: () => '/file?name=photo.png&revision=' + ++revision })
  assert.deepEqual(image.match(/&amp;revision=\d+/g), ['&amp;revision=1', '&amp;revision=1'])
  assert.equal(show('![[photo.png]]'), picture('photo.png', 'photo.png'))
  assert.equal(show('![[img/Photo.JPG|300]]'), picture('img/Photo.JPG', 'Photo.JPG', ' width="300"', '', '300'))
  assert.equal(show('![[photo.png|The pier|300x200]]'), picture('photo.png', 'The pier', ' width="300"', '', 'The pier|300x200'))
  // A line of its own is enough. In a sentence, in a list and in code it is what it was.
  assert.equal(show('[[photo.png]]'), picture('photo.png', 'photo.png'))
  assert.equal(show('one\n[[photo.png|300]] \ntwo').match(/<img [^>]*width="300"/g)!.length, 1)
  assert.match(show('> [[photo.png]]'), /<blockquote>\s*<p><a [^>]*><img/)
  for (const text of ['see [[photo.png]]', '[[photo.png]] is it', '- [[photo.png]]', '```\n[[photo.png]]\n```', '`a\n[[photo.png]]\n`', '[[Crew]]', '[[photo.zip]]']) {
    assert.doesNotMatch(show(text), /<img|!/, text)
  }
  assert.equal(show('![a "b"](../img/a%20b.png)'), picture('../img/a b.png', 'a &quot;b&quot;', '', '../img/a%20b.png'))
  assert.equal(show('![2024](photo.png)'), picture('photo.png', '2024', '', 'photo.png'))
  assert.equal(show('![100%](100%.png)'), picture('100%.png', '100%', '', '100%.png'))
  assert.match(show('[![x](a.png)](https://x.example)'), /^<p><a href="https:\/\/x\.example"[^>]*><img [^>]*><\/a><\/p>$/)
  // An address can break after a slash, and its words cannot.
  assert.match(show('https://x.example/a/b and [c/d](https://x.example/a/b)'), />https:\/\/x\.example\/<wbr>a\/<wbr>b<\/a> and <a href="https:\/\/x\.example\/a\/b"[^>]*>c\/d<\/a>/)
  assert.match(show('[https://x.example/a ![[pics/a.png]]](https://x.example)'), /src="\/file\/pics\/a\.png/)
  assert.doesNotMatch(show('![map](https://x.example/a.png) ![b](data:image/png;base64,AA) ![c](javascript:a.png)'), /<img/)
})

test('other files', () => {
  const link = '<a href="/file/plan.pdf?Plans/Harbor.md#page=3" target="_blank" rel="noopener"'
  assert.equal(show('![[plan.pdf#page=3]]'), `<p><span class="pdf">${link} data-name="plan.pdf#page=3" data-label="">plan.pdf</a><iframe title="plan.pdf" loading="lazy"></iframe></span></p>`)
  assert.equal(show('![[plan.pdf#page=3]]', false), `<p><span class="pdf">${link} data-name="plan.pdf#page=3" data-label="">plan.pdf</a></span></p>`)
  assert.equal(show('See [[plan.pdf#page=3|The plan]]'), `<p>See ${link} data-name="plan.pdf#page=3">The plan</a></p>`)
  assert.equal(show('[The **plan**](plan.pdf#page=3)'), `<p>${link} data-link="plan.pdf#page=3">The <strong>plan</strong></a></p>`)
  for (const text of ['![[horn.mp3]]', '[[horn.mp3]]', '[horn.mp3](horn.mp3)']) {
    const original = text.includes('](') ? ' data-link="horn.mp3"' : ' data-name="horn.mp3"' + (text.startsWith('!') ? ' data-label=""' : '')
    assert.equal(show(text), `<p><a href="/file/horn.mp3?Plans/Harbor.md" download="horn.mp3"${original}>horn.mp3</a></p>`)
  }
  assert.match(show('[[v1.2.beta]] [[2026.12.23]] [[v1.2]]'), /^<p>(?:<a href="\/" data-note="[^"]*">[^<]*<\/a> ?){3}<\/p>$/)
})

test('a .markdown file is a note, and no other file', () => {
  for (const [text, target] of [['[a](Pier.markdown)', 'Pier.markdown'], ['[a](../Pier.markdown#Top)', '../Pier.markdown#Top'], ['[[Pier.markdown|a]]', 'Pier.markdown'], ['[a](Pier.md)', 'Pier.md']]) {
    const original = text.includes('](') ? ` data-link="${target}"` : ''
    assert.equal(show(text), `<p><a href="/" data-note="${target}"${original}>a</a></p>`)
  }
})

test('embedded notes', () => {
  const whole = show('before\n![[Crew]]\nafter')
  assert.match(whole, /^<p>before<\/p>\s*<section class="embed" data-from="Plans\/Crew.md"><a href="\/" data-note="Crew">Crew<\/a><h1>/)
  assert.equal(words(whole), 'before Crew Crew Harbor Sam 1 Names Ines More Bo Boats Three Keeps the books ↑ after')
  assert.equal(whole.match(/<section/g)!.length, 1) // the note in it is only a link
  assert.match(whole, /<input type="checkbox" disabled/)
  assert.equal(words(show('![[Crew#names]]')), 'Crew &gt; names Names Ines More Bo')
  assert.equal(words(show('Log\n## Today\nAt noon\n#sea\n![[Crew#Boats|Crew]]')), 'Log Today At noon #sea Crew Boats Three')
  assert.equal(words(show('![[Crew#Nothing]]')), 'Crew &gt; Nothing')
  assert.equal(words(show('![[Crew#Crew#More]]')), 'Crew &gt; Crew &gt; More More Bo')
  assert.equal(words(show('![[Crew#Names#Boats]]')), 'Crew &gt; Names &gt; Boats')
  assert.equal(words(show('![[Crew#Names#Crew#More]]')), 'Crew &gt; Names &gt; Crew &gt; More')
  notes.push(newNote('4', 'Tides.md', '# Tides\n## **Blue** [[Harbor|pier]]\nNoon', 1)) // as the page shows it, or as Obsidian writes it
  for (const name of ['Blue pier', 'Blue Harbor pier']) assert.equal(words(show(`![[Tides#${name}]]`)), `Tides &gt; ${name} Blue pier Noon`)
  notes.pop()
  // One block of a note, by the mark at its end or on the line below it.
  notes.push(newNote('4', 'Watch.md', '# Fog\nAt **noon**\ntoday ^high-1\n\n1. Sam\n2. [ ] Ines ^crew\n   - Bo ^mate\n3. Al\n\n> [!tip] Fog\n> Wait. ^wait\n\nDock | Time\n--- | ---\nWest | 12\n\n^dock\nThe tide is out. ^tide\n\n![[pier.png]] ^pier\n\n- Al\n  > Bye ^bye', 1))
  for (const [id, text] of [['high-1', 'At noon today'], ['HIGH-1', 'At noon today'], ['mate', 'Bo'], ['wait', 'Fog Wait.'], ['dock', 'Dock Time West 12'], ['tide', 'The tide is out.'], ['bye', 'Bye'], ['Fog', '']]) {
    assert.equal(words(show(`![[Watch#^${id}]]`)), `Watch &gt; ^${id} ${text}`.trim())
  }
  assert.match(show('![[Watch#^crew]]'), /<ol start="2">\s*<li><input type="checkbox" disabled[^>]*> Ines<ul>\s*<li>Bo<\/li>\s*<\/ul>\s*<\/li>\s*<\/ol>/)
  assert.match(show('![[Watch#^pier]]'), /<img /)
  notes.pop()
  assert.equal(show('![[Nobody]]'), '<p><span class="missing">Nobody</span></p>')
  assert.doesNotMatch(show('- [ ] see ![[Crew]] here'), /<section/)
  assert.equal(show('![[Harbor]]').match(/<section/g)!.length, 1)
})

test('underlined headings, also inside a list or a footnote', () => {
  assert.equal(show('Deck\n=\t'), '<h1>Deck</h1>')
  assert.equal(show('Tide\n-  %% comment %%'), '<h2>Tide</h2>')
  assert.match(show('- Watch\n  ---'), /<h2>Watch<\/h2>/)
  assert.match(show('A note^[Map\n===]'), /<h1>Map<\/h1>/)
})

test('callouts', () => {
  assert.equal(show('> [!note] The **title**\n> text'), '<div class="callout "><p class="title">The <strong>title</strong></p><p>text</p></div>')
  assert.equal(show('> [!tip]\n> - a'), '<div class="callout good"><p class="title">Tip</p><ul>\n<li>a</li>\n</ul>\n</div>')
  assert.match(show('> [!WARNING]- Fog\n> text'), /^<details class="callout warning"><summary>Fog<\/summary>/)
  assert.match(show('> [!bug]+\n> text'), /^<details class="callout danger" open><summary>Bug<\/summary>/)
  assert.match(show('> [!a"b] x'), /^<div class="callout "><p class="title">x</)
  assert.match(show('> [!a"b]'), /<p class="title">A&quot;b</)
  assert.match(show('> [!note] a\n> > [!danger] b\n> > c'), /callout ".*callout danger"/s)
  assert.match(show('> [x] y'), /^<blockquote>/)
})

test('stars after punctuation can open or close emphasis', () => {
  assert.equal(show('a:**b c:**d'), '<p>a:**b c:**d</p>')
  assert.equal(show('a:**b!**'), '<p>a:<strong>b!</strong></p>')
  assert.equal(show('a:**b**c'), '<p>a:<strong>b</strong>c</p>')
})

test('highlights, comments and block marks', () => {
  assert.equal(show('a ==b **c**== d'), '<p>a <mark>b <strong>c</strong></mark> d</p>')
  assert.equal(show('if a == b or c == d'), '<p>if a == b or c == d</p>')
  assert.equal(show('a %%b%% c'), '<p>a  c</p>')
  assert.equal(words(show('a\n%%\nb\n\n- c\n\n```\nd\n```\n%%\ne %%f\n\ng%% h')), 'a e h')
  assert.equal(show('100%% sure'), '<p>100%% sure</p>')
  assert.match(show('[[Half%%]] goes to [[Half%%]]'), / goes to /)
  const mark = (id: string) => `<span data-mark="${id}"></span>` // a link finds the text by it
  assert.equal(show('a **b** ^abc-1\nc ^d'), `<p>a <strong>b</strong>${mark('abc-1')}\n<br>c${mark('d')}</p>`)
  assert.equal(show('- a ^abc'), `<ul>\n<li>a${mark('abc')}</li>\n</ul>`)
  assert.equal(show('a &#94;abc'), `<p>a${mark('abc')}</p>`)
  assert.equal(show('2 ^3 is 8'), '<p>2 ^3 is 8</p>')
})

test('tags', () => {
  const tag = (name: string) => `<a href="/" data-tag="${name}">#${name}</a>`
  assert.equal(show('#sea, **#Sea/fish** (#नमस्ते) &amp; <b>\n#12 a#no it\'s'), `<p>${tag('sea')}, <strong>${tag('Sea/fish')}</strong> (${tag('नमस्ते')}) &amp; &lt;b&gt;\n<br>#12 a#no it&#39;s</p>`)
  assert.doesNotMatch(show('`#a` [x #b](https://a.example/#c) [[Crew#d]] https://a.example/#e #A7C489\n\n    #f'), /data-tag/)
  assert.match(show('- [ ] #sea'), /data-at="0".*data-tag="sea"/)
  // At the top there are links to notes only in quotes, and nothing looks other than it is written.
  const top = show('---\nTags: [sea, "Sea/fish"]\ncrew: "[[Crew#Names|Who <comes>]]" [[Crew]]\ncover: "[[pier.png]]"\nsource: "https://a.example/?b&c"\n---\n#a')
  assert.deepEqual([...top.matchAll(/data-(?:tag|note)="[^"]*"/g)].join(), 'data-tag="sea",data-tag="Sea/fish",data-note="Crew#Names",data-tag="a"')
  assert.match(top, /^<pre class="front">Tags: \[<a [^>]*>sea<\/a>, &quot;.*crew: &quot;\[\[<a [^>]*>Crew#Names\|Who &lt;comes&gt;<\/a>\]\]&quot; \[\[Crew\]\]\ncover: &quot;\[\[pier\.png\]\]&quot;\nsource: &quot;<a href="https:\/\/a\.example\/\?b&amp;c" target="_blank"[^>]*>https:\/\/a\.example\/\?b&amp;c<\/a>&quot;<\/pre>/s)
})

test('footnotes', () => {
  const html = show('a[^1] b^[in *it*] c[^1] d[^x]\n[^1]: one\n[^2]: never used\n\nend')
  assert.equal(words(html), 'a 1 b 2 c 1 d[^x] end one ↑ in it ↑')
  assert.match(html, /<a href="#foot-0-1" id="foot-0-1-from">1<\/a>/)
  assert.match(html, /<a href="#foot-0-1-from" id="foot-0-1"/)
  assert.equal(html.match(/id="foot-0-1-from"/g)!.length, 1)
  assert.equal(words(show('a[^1]\n\n[^1]: one\n    two\n\n    three[^1]\n\nend')), 'a 1 end one two three 1 ↑')
})

test('nothing of this inside code', () => {
  const text = '==a== %%b%% [^1] ^[c] [[d]] ![[e.png]] ^f'
  assert.equal(show('`' + text + '`'), `<p><code>${text}</code></p>`)
  assert.equal(show('``` \n' + text + '\n```'), `<pre><code>${text}\n</code></pre>`)
  assert.equal(show('> ~~~\n> ' + text + '\n> ~~~'), `<blockquote>\n<pre><code>${text}\n</code></pre>\n</blockquote>`)
  assert.equal(show('x\n\n    ' + text), `<p>x</p>\n<pre><code>${text}\n</code></pre>`)
})

test('a word in Preview leads to its place in the file', () => {
  const text = '[here](target) &amp; `[there](target)`\n\n~~~md\n%%target%%\n~~~\n\nTake a look.'
  const seen = source(text)
  assert.equal(shownAt(seen, 'here & [there](', 'target)'), text.indexOf('target)`'))
  assert.equal(shownAt(seen, 'here & [there](target) %%', 'target%%'), text.lastIndexOf('target'))
  assert.equal(shownAt(seen, 'here & [there](target) %%target%% Take ', 'a look.'), text.lastIndexOf('a look'))
  const items = show('1. [x] Find x\n1. Repeat 1\n\n- [X] Find X\n- [ ] Find x')
  assert.deepEqual([...items.matchAll(/data-marker="([^"]*)"/g)].map(one => one[1]), ['1 x', '1', 'X'])
})

test('each box knows its own line', () => {
  const text = '---\n- [ ] no\n---\n- [ ] one\n- [ ]\n%%\n- [ ] hidden\n%%\n> [!todo]\n> - [x] two\n\na[^1]\n[^1]: note\n\n    - [ ] three\n\n![[Crew]]\n\n```\n- [ ] code\n```\n> ```\n> - [ ] quoted code\n> ```\n\n- [ ] four'
  const html = show(text)
  const at = [...html.matchAll(/data-at="(\d+)"/g)].map(one => Number(one[1]))
  assert.deepEqual(at.map(place => text.slice(place).split('\n')[0]), ['- [ ] one', '- [ ]', '> - [x] two', '- [ ] four', '    - [ ] three'])
  assert.ok(at.every(place => tasks(text).includes(place)))
  assert.equal(html.match(/<input/g)!.length, 6) // and the one in the embedded note
  assert.match(html, /<code>- \[ \] quoted code\n/)
  assert.doesNotMatch(html, /[\ufdd0\ufdd1]/)
})

test('each box is called what stands beside it', () => {
  const names = (text: string) => [...show(text).matchAll(/<input [^>]*aria-label="([^"]*)"/g)].map(one => one[1])
  assert.deepEqual(names('- [ ] Clean the **deck** with [[Crew|Sam]]\n  - [x] Polish `the <glass>`\n- [ ] Say "hi" & go https://x.example/a/b\n'),
    ['Clean the deck with Sam', 'Polish the &lt;glass&gt;', 'Say &quot;hi&quot; &amp; go https://x.example/a/b'])
  assert.deepEqual(names('- [ ] one\n\n  more of it\n\n- [x] two\n\n  - [ ] three $& $1\n'), ['one', 'two', 'three $&amp; $1'])
  assert.deepEqual(names('- [ ] ![[pier.png]]\n- not a task\n- [ ] #tag\n'), ['Done', '#tag'])
  assert.deepEqual(names('![[Crew]]'), ['Ines'])
  assert.match(show('- [x] a\n- [ ] b'), /checked data-at="0" aria-label="a"> a<[^]* data-at="8" aria-label="b"> b</)
})

test('a note cannot bring its own HTML', () => {
  const bad = '"><script>x</script><img src=x onerror=y>'
  for (const text of [bad, `![[${bad}.png|${bad}]]`, `[[${bad}]]`, `![[${bad}.pdf#${bad}]]`, `==${bad}==`, `^[${bad}]`, `[^1]\n\n[^1]: ${bad}`, `> [!${bad}]- ${bad}`,
    `![${bad}](<${bad}.png>)`, `[a](<${bad}.zip>)`, `![[${bad}]]`, `<div>\n${bad}\n</div>`, `[a](<#${bad}>)`, 'a <kbd> <img src=x onerror=y ']) {
    const html = show(text)
    for (const [tag] of html.matchAll(/<[^>]*>/g)) {
      const bare = tag.replace(/"[^"]*"/g, '""')
      assert.match(bare, /^<\/?(?:p|a|img|span|iframe|mark|sup|ol|li|div|blockquote|details|summary)(?: (?:href|src|target|rel|class|id|title|alt|loading|width|open|download|data-note|data-name|data-link|data-label|aria-label)(?:="")?)*>$/, text)
    }
  }
})

test('a note that is shown in another one cannot pretend to have its tasks', () => {
  const trick = newNote('t', 'Trick.md', '', 1)
  for (const place of ['\ufdd00\ufdd1', '&#xfdd0;0&#64977;', '&#x%% a comment %%fdd0;0&#xfdd1;']) {
    const html = render('one\n\n![[Trick]]\n', 'a.md', { find: () => trick, text: () => `- [ ] ${place} tick me`, frames: false, address: String })
    assert.match(html, /disabled aria-label="[^"]*tick me"/)
    assert.doesNotMatch(html, /data-at|[\ufdd0\ufdd1]/)
  }
})

test('a note cannot stop the app', () => {
  assert.match(show('>'.repeat(9000)), /&gt;/) // too deep to be shown as it is meant
  for (const part of ['[', '![', '[[', '[[a|', '[a](', '<', '` ``', '[[a.png#', '[[a.png']) {
    const start = process.cpuUsage() // another program may keep this one waiting
    for (const { text, inside } of blocks(part.repeat(500_000 / part.length))) paint(text, inside)
    show(part.repeat(100_000 / part.length))
    relinker(notes, 'v1.2.beta.md', 'v2.md')(part.repeat(500_000 / part.length), 'a.md')
    assert.ok(process.cpuUsage(start).user < 5_000_000, part) // about one second
  }
  // What begins and never ends, and long lists and quotes. After a while the rest is shown as it is written.
  const end = '<img src=x onerror=y>'
  for (const text of ['0:**a'.repeat(5000), '**a '.repeat(3000) + ' a**'.repeat(3000), ' - ' + '&#\n '.repeat(24_000), '> a\nword\n'.repeat(11_000)]) {
    const start = process.cpuUsage()
    const html = show(text + end)
    assert.ok(process.cpuUsage(start).user < 10_000_000, text.slice(0, 9)) // one or two seconds, up to three on a slow machine
    assert.ok(html.includes('&lt;img src=x onerror=y&gt;') && !html.includes('<img'))
  }
  // Short texts for more work or a longer page than any browser can take.
  const long = 'https://a.example/' + 'b'.repeat(200_000)
  for (const text of ['`'.repeat(160_000) + ' a`', '|a'.repeat(1200) + '|\n' + '|-'.repeat(1200) + '|\n' + '|\n'.repeat(1200), '-\n'.repeat(400_000), '#a '.repeat(200_000),
    'https://a.example/' + 'b/'.repeat(400_000), `[x]: ${long}\n\n` + '[x] ![x] '.repeat(5000), '![[Crew]]\n\n'.repeat(5000), Array.from({ length: 60_000 }, (_, i) => `^[${i}] `).join(''), '> [!' + 'a'.repeat(100_000)]) {
    const start = process.cpuUsage()
    const html = show(text)
    assert.ok(process.cpuUsage(start).user < 5_000_000, text.slice(0, 9))
    assert.ok(html.length < 20_000_000 && html.split('<').length < 500_000, text.slice(0, 9))
  }
})

test('a plain checklist has the same boxes, labels and headings as the full preview', () => {
  const text = '# Port\n\n- [x] Fuel\n- [ ] Call José at "Noon"  \nMore detail\n## Dock\n+ [ ]\n* [ ] Buy rope'
  const rows = (body: string) => [...openTasks([newNote('1', 'Port.md', body, 1)], [])][0].rows
  const tasks = rows(text)
  assert.deepEqual(tasks, rows(text + '\n\n**More**'))
  assert.deepEqual(tasks.map(row => [row.heading, row.words, text[row.box]]), [
    ['Port', 'call jose at "noon"', ' '], ['Dock', 'untitled task', ' '], ['Dock', 'buy rope', ' '],
  ])
  assert.equal(tasks[0].html, 'Call José at &quot;Noon&quot;')
  assert.equal(rows('- [ ] Visit www.example.com')[0].html, 'Visit <span>www.example.com</span>')
})

test('open tasks follow pins, then the latest notes, with each box in its own place', () => {
  const pinned = newNote('p', 'Home.md', '---\n- [ ] no\n---\n- [x] done\n> 1. [ ] Call **Sam**\n\n## **Boats** & nets\n\n~~~\n# Hidden\n- [ ] code\n~~~\n\n    - [ ] code\n\n- [ ] See [[Port|the pier]]', 1)
  const recent = newNote('r', 'Port.md', '- [ ] Paint', 3)
  const old = newNote('o', 'Deck.md', '- [ ] Sand', 2)
  const gone = { ...old, id: 'g', trashed: 4 }
  const all = [...openTasks([old, recent, gone, pinned], [{ ...pinned, draft: '- [ ] before the edit' }])]
  assert.deepEqual(all.map(({ note }) => note.id), ['p', 'r', 'o'])
  assert.deepEqual(all[0].rows.map(row => [row.heading, row.words]), [['', 'call sam'], ['Boats & nets', 'see the pier']])
  assert.deepEqual(all[0].rows.map(({ at, html }) => [all[0].text.slice(at).split('\n')[0], html]), [
    ['> 1. [ ] Call **Sam**', 'Call <strong>Sam</strong>'], ['- [ ] See [[Port|the pier]]', 'See <span>the pier</span>'],
  ])
  const kept = new Map(all.map(group => [group.note.id, group]))
  const [changed, same] = openTasks([{ ...recent, draft: '- [ ] Buy paint' }, old], [], kept)
  assert.equal(changed.rows[0].words, 'buy paint')
  assert.equal(same.rows, all[2].rows)
  const table = '|a|b|c|d|\n|-|-|-|-|\n' + '|1|2|3|4|\n'.repeat(18_000) // it is shown, with what comes after it
  const [big, cut] = openTasks([newNote('b', 'B.md', table + `\n- [ ] Sort **it**\n- [ ] ${'m'.repeat(20_000)}`, 2), newNote('c', 'C.md', '%%\n- [ ] no\n%%\n\n    - [ ] no\n\n- [ ] a\n' + '- b\n'.repeat(120_000) + '- [x] no\n- [ ] Not <b>', 1)], [])
  assert.deepEqual([big, cut].map(({ rows }) => rows.map(({ html }) => html)), [['Sort <strong>it</strong>', 'm'.repeat(2000)], ['a', 'Not &lt;b&gt;']])
})
