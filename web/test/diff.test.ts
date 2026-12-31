import assert from 'node:assert/strict'
import { test } from 'node:test'
import { caretIn, chosenIn, compare, merged, overlap, placeIn } from '../src/lib/diff.ts'

test('a repeated save can undo a restoration even when an adjacent task was ticked', () => {
  const list = '- Pay rent\n- [ ] Call Ada\n- Book hotel', sent = '- [ ] Call Ada\n- Book hotel'
  assert.ok(overlap(list, sent, sent.replace('[ ]', '[x]')))
  assert.ok(overlap(sent, list, list.replace('[ ]', '[x]')))
  assert.ok(overlap(sent, list, '- Pay rent\n- Book hotel')) // the next line went too
  assert.ok(!overlap(list, sent, list.replace('Ada', 'Ada today'))) // two independent changes
  assert.ok(!overlap(list, sent, '- Book a table\n' + list))
})

test('a repeated task is missing at opposite ends after a move', () => {
  const stretch = '- [ ] Stretch', run = '- [ ] Run', list = [stretch, run, stretch].join('\n')
  const sent = [run, stretch].join('\n')
  assert.ok(overlap(list, sent, [stretch, run].join('\n')))
  assert.ok(overlap(list, sent, [stretch, '- [x] Run'].join('\n')))
  assert.ok(overlap(list, sent, [stretch, run, '- [ ] Swim'].join('\n')))
  assert.ok(!overlap(list, sent, list + ' today'))
})

test('a repeated task can keep the words or tick that Undo took back', () => {
  const task = '- [ ] Stretch', done = '- [x] Stretch', list = task + '\n' + task
  const moved = task + '\n- [ ] Swim\n'
  assert.ok(overlap(list, done + '\n' + task, moved + '  * [X] Stretch today'))
  assert.ok(overlap(list, task + ' today\n' + task, moved + done + ' today after lunch'))
  assert.ok(!overlap(list, done + '\n' + task, moved + task + ' today'))
  assert.ok(!overlap(list, task + ' today\n' + task, task + '\n' + done))
})

test('a new task can have gained words while its neighbor went away', () => {
  const list = '- Call Ada\n- Buy milk', sent = '- Pay rent\n' + list
  assert.ok(overlap(list, sent, '- Pay rent today\n- Buy milk'))
  assert.ok(overlap(list, sent, list + '\n- Pay rent today'))
  assert.ok(overlap(list, sent, list + '\n- Pay rent today\n'))
  assert.ok(!overlap(list, sent, '- Call Ada today\n- Buy milk'))
})

/** Each line with its sign, and *stars* around the words that differ. */
const said = (mine: string, other: string) => compare(mine, other).map(({ kind, parts }) => kind + parts.map(([text, differs]) => differs ? `*${text}*` : text).join(''))

test('lines that only one version has', () => {
  assert.deepEqual(said('a\nb\nc', 'a\nc'), [' a', '-b', ' c'])
  assert.deepEqual(said('a\nc', 'a\nb\nc'), [' a', '+b', ' c'])
  assert.deepEqual(said('one\ntwo', 'three\nfour'), ['-one', '-two', '+three', '+four'])
  assert.deepEqual(said('', 'a'), ['-', '+a'])
  assert.deepEqual(said('a\na', 'a'), [' a', '-a']) // a line that is there twice
  assert.deepEqual(said('a', 'x\na\ny\na\nz'), ['+x', ' a', '+y', '+a', '+z'])
  assert.deepEqual(said('a\nb', 'x\na\nb\na\ny'), ['+x', ' a', ' b', '+a', '+y'])
  assert.deepEqual(said('a\nb', 'b\na'), ['-a', ' b', '+a']) // another order
  assert.deepEqual(said('\n\na', 'a\n\n'), ['-', '-', ' a', '+', '+']) // words stay rather than two empty lines
})

test('the words that differ in a line', () => {
  assert.deepEqual(said('The launch is on Friday.', 'The launch is on Monday, at ten.'), ['-The launch is on *Friday*.', '+The launch is on *Monday, at ten*.'])
  assert.deepEqual(said('- [ ] tell Sam', '- [x] tell Sam'), ['-- [* *] tell Sam', '+- [*x*] tell Sam'])
  assert.deepEqual(said('Übung 🚢 eins', 'Übung 🚀 eins'), ['-Übung *🚢* eins', '+Übung *🚀* eins'])
})

test('words still differ beside a line that was added or removed', () => {
  const a = 'Leave on Friday morning.', b = 'Leave on Monday morning.'
  assert.deepEqual(said(a, 'Buy tickets.\n' + b), ['-Leave on *Friday* morning.', '+Buy tickets.', '+Leave on *Monday* morning.'])
  assert.deepEqual(said(a + '\nBuy tickets.', b), ['-Leave on *Friday* morning.', '-Buy tickets.', '+Leave on *Monday* morning.'])
  assert.deepEqual(said(a + '\nAsk Sam today', b + '\nBuy tickets.\nAsk Mae today'),
    ['-Leave on *Friday* morning.', '-Ask *Sam* today', '+Leave on *Monday* morning.', '+Buy tickets.', '+Ask *Mae* today'])
})

test('a place stays at its words', () => {
  const boats = (end: string) => `Ada has ${'a boat and '.repeat(5)}oars.${end}Ben has ${'a boat and '.repeat(3)}|${'a boat and '.repeat(3)}oars.${end}Cy has oars.`
  for (const [old, next, caret = next] of [
    ['a\nb\n|c\nd', 'x\na\nb\n|c\ny'], ['a\n|b', 'a\nx\n|b'], ['a|', 'a|\nx'], ['a|', 'x\na|'], ['|a', 'x\n|a'], ['|', '|a'],
    ['The pier is o|pen.\nb', 'x\nThis pier is o|pen.\nb\nc'], ['The p|ier is open', 'The p|ier is closed'], ['The pi|er is open', 'The |quay is open'],
    ['a\nb|b\nc', 'a\n|c'], ['a\nb|', 'a|'],
    ['- [ ] a\n- b c|', '- [x] a\n- b and c|'], ['- a\n- b\n\nc\n- b c|', '- b\n- a\n\nc\n- b and c|'], // whatever else was ticked or moved
    // Only the caret goes along with a line that somebody moved, also if it says more now. But not with one of several, or an empty one.
    ['- [x] a|\n- b\n- c', '|- b\n- c\n- [ ] a', '- b\n- c\n- [ ] a|'], ['- a|\n- b\n- c', '|- b\n- c\n- big a', '- b\n- c\n- big a|'],
    ['a\nb\na|', 'a\nb|'], ['- a|\n- b\n- c', '|- b\n- a\n- c\n- a'], ['- a|\n- b\n- c a', '|- b\n- c a'], ['a\n|\nb', 'a\n|b\n\nc'],
    ['# A\na|\n# B\nb\nc\n# C\na', '# C\na|\n# B\nb\nc\n# A\na', '# C\na\n# B\nb\nc\n# A\na|'], // the same words below another heading are others
    ['- [ ] A\n  owes 1\n- [ ] B\n  owes 1|', '- [x] B\n  owes 1|\n- [x] A\n  owes 1'], // but a ticked task is the same one
    // Of several new lines, the one that has the most of it, and no other one elsewhere. Of a line that is two now, the one with the place.
    ['Ada|\n- a', 'Ben|\n- a\n- Tell Ada'], ['- Call Ada|', '- Call Ben|\n- Mail Ada'], ['- Call Ada now|\nb\nc\n- Call Ada', '- Phone Ada now|\n- Call Ada\nb\nc'], ['- Send reciept|\n- a', '- Send receipt|\n- Send eggs\n- a'], ['a b|', 'c d|\ne'],
    ['- Call Jo|\n- Call John', '- Call John tonight\n- Call Jo| tomorrow'], ['- Call Jo|\n- Milk\n- Call John', '- Call Jo|hn tonight\n- Milk\n- Call Jo tomorrow', '- Call John tonight\n- Milk\n- Call Jo| tomorrow'],
    ['- Mail rope|', '- Mail\n- rope|'], ['- Ma|il the rope', '- Ma|il\n- the rope'], ['- a\n- [ ] |\n- b', '- a\n|- b\n- [ ] x'],
    // Or the letters around it show the place, if they are there only once.
    ['One boat and one rope. Th|en rain and more. Sun.', '- One boat and one rope.\n- Th|en rain and more.\n- Sun.'], [`${'One boat and one rope. '.repeat(3)}S|un.`, `${'One boat and one rope. '.repeat(3)}\nS|un.`],
    ['Tea, milk|, bread', '- Tea\n- Milk|\n- bread'], [boats(' '), boats('\n')], ['Call Ada on Friday. |Then go home. Call Ada on Friday. Stop.', '|Then go home. Call Ada on Friday. Stop.'],
  ]) for (const [rule, there] of [[placeIn, next], [caretIn, caret]] as const) assert.equal(rule(next.replace('|', ''), old.replace('|', ''), old.indexOf('|')), there.indexOf('|'), old)
})

test('a blank line and a repeated task between changes too far apart to compare line by line', () => {
  const days = 'At sea\n'.repeat(750)
  const old = `- [ ] Rope\n${days}## Today\n\n- [ ] Rope\n${days}Home`
  const above = 'Fog\n', next = above + old + '\nRain'
  const blank = old.indexOf('\n\n') + 1, rope = old.lastIndexOf('Rope')
  assert.equal(caretIn(next, old, blank), blank + above.length)
  assert.deepEqual(chosenIn(next, old, rope, rope + 4), [rope + above.length, rope + above.length + 4])
})

test('what is chosen', () => {
  const place = (text: string) => { const from = text.search(/[<|]/); return [from, from < 0 ? -1 : Math.max(from, text.indexOf('>') - 1)] }
  for (const [old, next] of [
    ['a😀|b', 'a😄|c'], ['कि|ताब', 'कु|तुब'], // an emoji stays whole, and so does a letter with its sign
    ['a <be> c', 'x\na <be> c\nbe'], ['a <be>', 'a x be|'], ['<Ada>\n- a', 'Ben|\n- a\n- Tell Ada'], ['a|', 'a|\nb'], ['a|b\n-\ncd', 'a|xb\n-\nd'], ['on <Friday>', 'on Monday|'], ['<b> b', 'b|'], ['<all> for all', 'all|'], ['<red> apples', 'red| berries, red apples'], ['a\n|b', 'a\n|c\nd'], ['- [ ] <a>\n- b', '- [x] <a>\n- b'], ['<a>\nb', 'a|\na\nb'], ['<a\nb>', 'a\na\nb|'], ['a <b>', 'a b| b'], ['a <be> c', 'a or| c\nto be'],
    ['- <a\n- b>', '- x\n- <a\n- b>'], ['- <a\n- b>', '- a\n- x\n- b|'], ['- Call <Ada\n- b>', '- Phone Ada\n- Email Ada\n- b|'], ['- <a\n- b> c', '- a\n- b| d'], // not the same lines
    ['<- a\n>- b\n- c', '- b\n- c\n<- a>'], ['- a\n<- ada\n>- c', '- c\n- a\n- big ada|'], ['## A\n- Pay <30>\n- Send\n## B\n- Pay 20\n- Send', '## A\n- Pay 40|\n- Send\n## B\n- Pay 30\n- Send'], // a whole line, also as the last one, and never the one below it
  ]) assert.deepEqual(chosenIn(...[next, old].map(text => text.replace(/[<>|]/g, '')) as [string, string], ...place(old) as [number, number]).map(at => Math.min(at, next.replace(/[<>|]/g, '').length)), place(next), old)
})

test('the same subheadings can belong to different people', () => {
  const old = '# Ada\n## Same\n### Due\n- [ ] Pay 30\n# Bob\n## Same\n### Due\n- [ ] Pay 20'
  const theirs = old.replace('Pay 30', 'Pay 40').replace('Pay 20', 'Pay 30')
  const at = old.indexOf('30')
  assert.equal(merged(old, old.replace('[ ]', '[x]'), theirs), null)
  assert.deepEqual(chosenIn(theirs, old, at, at + 2), [at + 2, at + 2])
})

test('a change carried to the first list cannot settle a conflict in the second', () => {
  const old = '# Ada\n- Call\n# Bob\n- [ ] Milk'
  const mine = old.replace('Bob', 'Ada').replace('[ ]', '[x]')
  const theirs = old.replace('Bob', 'Ada').replace('Call', 'Calls')
  assert.equal(merged(old, mine, theirs), null)
  assert.equal(merged(old, theirs, mine), null)
})

test('adding the same task beside a change on either side', () => {
  const stretch = '- [ ] Stretch', today = stretch + ' today', run = '- [ ] Run', book = '- [ ] Book tickets'
  const list = (...lines: string[]) => lines.join('\n'), old = list(stretch, run), added = list(book, old)
  const ticked = list(book, '- [x] Stretch', run), day = '## Tuesday', next = '## Wednesday'
  for (const [base, mine, theirs, both] of [
    [old, added, list(book, today, run), null], [old, added, list(book, run), null],
    [old, list(book, stretch), list(book, today, run), null], [old, list(old, book), list(stretch, book), null],
    [old, list(today, book, run), list(stretch, book, run + ' early'), null],
    [old, added, list('- [x] Book tickets', today, run), null],
    [old, list(today, old), list(today, run), null], // the new task can also look like a longer version of the old one
    [old, added, list(today, run), list(book, today, run)],
    [old, added, ticked, ticked],
    [stretch, list(stretch, next, book), list(next, book), null],
    [list(stretch, '', run), list(stretch, '', book, run), list(stretch, '', book, run + ' early'), null],
    ...[book, today].map(task => [list(day, stretch), list(day, task), list(day, stretch, next, task), list(day, task, next, task)] as const),
  ] as const) {
    assert.equal(merged(base, mine, theirs), both, `${mine} / ${theirs}`)
    assert.equal(merged(base, theirs, mine), both, `${theirs} / ${mine}`)
  }
})

test('adjacent lines can use the same words with different meanings', () => {
  const title = 'Alpha later\n## Alpha later'
  for (const [base, mine, theirs, both] of [
    ['Alpha', title, title, title], ['Alpha', title, 'Alpha', title],
    ['Alpha\nBeta', title + '\nBeta', 'Alpha\nGamma', title + '\nGamma'],
    ['a\nb', '1 + 2\nb', 'a\n1 - 2', '1 + 2\n1 - 2'],
    ['Plan\nB', 'Plan!\nPlan\nB', 'Plan!\nB', null],
  ] as const) {
    assert.equal(merged(base, mine, theirs), both)
    assert.equal(merged(base, theirs, mine), both)
  }
})

test('two changes of one text', () => {
  const tu = '## Tu\n- [ ] a', tick = '## Tu\n- [x] a', we = '\n## We\n- [ ] a', end = '\n## Fr\n- b'
  for (const [old, mine, theirs, both] of [
    ['a\nb\nc', 'A\nb\nc', 'a\nb\nC', 'A\nb\nC'], ['a\nb', 'A\nb', 'a\nB', 'A\nB'], ['a\nb\nc', 'a\nc', 'x\na\nb\nc', 'x\na\nc'],
    ['a\nb', 'A\nb', 'A\nb\nc', 'A\nb\nc'], // one of them is the same
    ['a', 'a\n- mine', 'a\n- theirs', 'a\n- mine\n- theirs'], // both have something new at the end
    ['- a', '- a\n\nMine', '- a\n- theirs', '- a\n- theirs\n\nMine'], ['- a', '- a\n- mine', '- a\n\nTheirs', '- a\n- mine\n\nTheirs'],
    ['- a\n- b', '- a\n- mine\n- b', '- a\n  theirs\n- b', '- a\n  theirs\n- mine\n- b'], // a detail stays below its task
    ['- a\n\t- b', '- a\n\t- b\n\t- mine', '- a\n\t- b\n\t\ttheirs', '- a\n\t- b\n\t\ttheirs\n\t- mine'],
    ['- [ ] a\n- b', '- [x] a\n- b', '- [ ] a\n  theirs\n- b', '- [x] a\n  theirs\n- b'],
    ['- a\n- b\n- c', '- a\n- c', '- a\n- b\n  theirs\n- c', null], ['- a\n- b', '- a\n  mine', '- a\n- theirs\n- b', null], ['- a', '', '- a\n  theirs', null], // it would come below another one
    ['- a\n- b', '- a\n\n  - b', '- a\n- b\n  - theirs', null], ['- a\n  - b', '- a\n- b', '- a\n  - b\n  - theirs', null], ['- go a\n- b\n  b\n- go c', '- go a\n  mine\n- b\n  b\n- go c', '- go c\n- b\n  b\n- go a', null],
    ['## A\n- a', '## A\n- a\n## Mine\n- b', '## A\n- a\n- theirs', '## A\n- a\n- theirs\n## Mine\n- b'], // the same goes for a section
    ['## A\n- a\n## B\n- b', '## B\n- b\n## A\n- a', '## A\n- a\n- theirs\n## B\n- b', null], ['## A\n- a\n## B\n- b', '## A\n- a\n- mine', '## A\n- a\n## C\n## B\n- b', null],
    ['- a\n  b', '- a\n  b\n- mine', '- a at ten\n  b\n## Theirs\n- c\n  b', '- a at ten\n  b\n- mine\n## Theirs\n- c\n  b'], // also if an equal line hides it
    // Something new stays with its person when two of them change places, or the app asks. A new title or group above it does no harm.
    ['## A\na\n\n## B\nb\n\n## C\nc', '## A\na\n\n## B\nb\n\nmine\n\n## C\nc', '## B\nb\n\n## A\na\n\n## C\nc', '## B\nb\n\nmine\n\n## A\na\n\n## C\nc'],
    ...[['A:\n', '\nB:\n'], ['A: \n', 'B: \n'], ['A\n\n', '\nB\n\n'], ['**A**\n\n', '\n**B**\n\n']].map(([a, b]) => [`${a}- a\n- c\n${b}- b\n`, `${a}- a\n- c\n${b}- b\n- mine\n`, `${b}- b\n${a}- a\n- c\n`, null] as const), ['**A**\n\na\n\nc\n\n**B**\n\nb', '**A**\n\na\n\nc\n\n**B**\n\nb\n\nmine', '**B**\n\nb\n\n**A**\n\na\n\nc', null],
    ['- a\n- b', '- a\n- b\n- mine', '# Theirs\n\n- a\n\n## More\n\n- b', '# Theirs\n\n- a\n\n## More\n\n- b\n- mine'], ['## A\n- a', '## A\n- a\n- mine', '## Theirs\n- a', '## Theirs\n- a\n- mine'],
    ...[['- a', '- b'], ['- a\n- c', '- b\n- d']].map(([a, b]) => [`## A\n${a}\n## B\n${b}`, `## A\n${a}\n## B\n${b}\n- mine`, `## B\n${a}\n## A\n${b}`, null] as const), // only their names do
    ['- a', '# A\n- a\n- mine', '# A\n- a', '# A\n- a\n- mine'], // both have the same title
    ['a\n\n- b', 'a\n\n## C\n\n- b\n- mine', '# Theirs\n\na\n\n## C\n\n- b', '# Theirs\n\na\n\n## C\n\n- b\n- mine'],
    // Also if their headings look otherwise now, or say more or less. What is the same for both goes by the name above it.
    ...[['### Ada', '### Bob', 1], ['## ada', '## bob', 1], ['**Ada**', '**Bob**', 1], ['Ada:', 'Bob:'], ['## Ada (3 May)', '## Bob (3 May)'], ['## 1. Ada', '## 2. Bob']].flatMap(([a, b, sure]) => ['', '# C\n'].flatMap(top => {
      const both = (top: string, one: unknown, two: unknown) => `${top}${one}\n- [ ] Pay\n${two}\n- [ ] Pay`, was = both('', '## Ada', '## Bob'), is = both(top, b, a), tick = (text: string) => text.replace('[ ]', '[x]')
      return [[was, tick(was), is, null], [is, tick(is), was, null], ...['\n- mine', '\n  mine'].flatMap(mine => [[was, was + mine, is, sure ? is.replace('Pay', 'Pay' + mine) : null], ...sure ? [[was, was + mine, both(top, a, b), both(top, a, b) + mine]] : []])] as [string, string, string, string | null][]
    })),
    ['## A\n### T\n#### U\n- [ ] a\n## B\n### T\n#### U\n- [ ] a', '## A\n### T\n#### U\n- [x] a\n## B\n### T\n#### U\n- [ ] a', '## 1. B\n### T\n#### U\n- [ ] a\n## 2. A\n### T\n#### U\n- [ ] a', null],
    ['## A\n- [ ] Pay 30\n## B\n- [ ] Pay 20', '## A\n- [x] Pay 30\n## B\n- [ ] Pay 20', '### A\n- [ ] Pay 40\n### B\n- [ ] Pay 30', null],
    ['# A\n## T\n- [ ] a\n# B\n## T\n- [ ] a', '# A\n## T\n- [ ] a\n# B\n## T\n- [x] a', '# A\n## T\n- [x] a\n# B\n## T\n- [ ] a\n- theirs', '# A\n## T\n- [x] a\n# B\n## T\n- [x] a\n- theirs'], // each day has the same titles
    // A whole new day with the same tasks. The month tells which Tuesday it is, unless that too is there twice.
    [tu, tick, tu + we, tick + we], ['Tu:\n- a', 'Tu:', 'Tu:\n- a\nWe:\n- a', 'Tu:\nWe:\n- a'],
    ...['# May', '# June'].map(month => {
      const old = `# May\n## Tu\n### T\n- a\n${month}\n## Tu\n### T\n- a`, mine = old + '\n- mine', add = '\n## We\n### T\n- a'
      return [old, mine, old + add, month === '# May' ? null : mine + add] as const
    }),
    // No day of its own, a list split in two, or a change of the names as well.
    ['- [ ] a', '- [x] a', '- [ ] a' + we, null], [tu + '\n- b', tick + '\n- b', tu + we + '\n- b', null],
    [tu, '- [x] a', tu + we, null], [tu, tick + end, tu + we, null], [tu + end, tick + '\n## Fr\n- c', tu + we + end, null],
    [tu + end, tick + end, tu + we, null], [tu + end, tick + end, tu + we + '\n## Fr\n- c', null],
    ['A:\n- a\nB:\n- a\nC:\n- a', 'A:\n- a\nB:\n- a\nC:\n- a\n  mine', 'A:\n- a\nC:\n- a\nD:\n- a', null],
    ['A:\n  - a\n  - a', 'A:\n  - b\n  - a', 'A:\n- B\n  - a\n  - a', 'A:\n- B\n  - b\n  - a'],
    // An agent numbers the names and sorts them, or moves the days, and one task says now what the other one said. Nothing gets to the other person.
    ...['', '### T\n'].flatMap(t => ['- [x] a\n', '', '- [ ] a\n- mine\n'].map(mine => {
      const both = (a: string, b: string, one = '- [ ] a\n') => `## ${a}\n${t}Today:\n${one}## ${b}\n${t}Tomorrow:\n- [ ] a`
      return [both('A', 'B'), both('A', 'B', mine), both('1. B', '2. A'), null] as const
    })),
    ...['', '# May\n## A\nPaid\n## B\nPaid\n# June\n'].flatMap(top => [['', '', '1. ', '2. '], ['1. ', '2. ', '', '']].flatMap(([one, two, first, second]) =>
      [['Friday', 'Monday', 'Friday'], ['Friday at ten', 'Monday', 'Friday at ten'], ['Friday', 'Friday', 'Monday']].map(([day, a, b]) => {
        const both = (one: string, two: string, a: string, b: string, tick = ' ') => `${top}## ${one}A\n- [${tick}] Pay ${a}\n## ${two}B\n- [ ] Pay ${b}`
        return [both(one, two, day, 'Thursday'), both(one, two, day, 'Thursday', 'x'), both(first, second, a, b), a === day ? both(first, second, a, b, 'x') : null] as const
      }))),
    // Or her visit is off and Bob gets that time, or a label above the list changes sides. But a task can also just move, and others come, go or move on.
    ...[['Monday at noon visit', 'Buy rope'], ['Monday morning tour', 'Thursday morning tour'], ['Away', 'Thursday at noon visit'], ['', 'Thursday at noon visit'], ['Away', 'Buy rope', 'x']].flatMap(([now, gone, fine]) => ['', `\n## C\n- [ ] ${gone}`].map(c => {
      const both = (one: string, two: string, a = ' ', b = ' ') => `## A\n${one && `- [${a}] ${one}\n`}## B\n- [${b}] ${two}${c}`
      return [both('Friday morning visit', gone), both('Friday morning visit', gone, 'x'), both(now, 'Friday morning visit'), fine ? both(now, 'Friday morning visit', ' ', fine) : null] as const
    })),
    ['## A\nDue:\n- [ ] Pay 5\n## B\n- [ ] Pay 6', '## A\nDue:\n- [x] Pay 5\n## B\n- [ ] Pay 6', '## A\n- [ ] Pay 7\n## B\nDue:\n- [ ] Pay 5', null],
    ['## A\n- [ ] Read chapter 4\n## B\n- [ ] Pay 5', '## A\n- [x] Read chapter 4\n## B\n- [ ] Pay 5', '## A\n- [ ] Send invoice 20\n## B\n- [ ] Read chapter 4', '## A\n- [ ] Send invoice 20\n## B\n- [x] Read chapter 4'],
    ['## Mo\n- [ ] Call Jo at ten\n## Tu\n- b', '## Mo\n- [x] Call Jo at ten\n## Tu\n- b', '## Mo\n- [ ] Call Ben\n## Tu\n- b\n- [ ] Call Jo at ten', '## Mo\n- [ ] Call Ben\n## Tu\n- b\n- [x] Call Jo at ten'],
    ['## Mo\n- [ ] Call Jo at ten\n## Tu\n- Call Ben at two\n## We', '## Mo\n- [x] Call Jo at ten\n## Tu\n- Call Ben at two\n## We', '## Mo\n## Tu\n- [ ] Call Jo at ten\n## We\n- Call Ben at two', '## Mo\n## Tu\n- [x] Call Jo at ten\n## We\n- Call Ben at two'],
    ['## A\n- [ ] Pay 5\n## A B\n- [ ] Pay 6', '## A\n- [x] Pay 5\n## A B\n- [ ] Pay 6', '## 1. A B\n- [ ] Pay 5\n## 2. A\n- [ ] Pay 6', null], ['## A\n- [ ] Pay 5\n## B\n- [ ] b', '## A\n- [x] Pay 5\n## B\n- [ ] b', '## A\n- [ ] Pay 6\n## B\n- [ ] b\n- [ ] Pay 5', null],
    ['## A X\n- [ ] Pay 5\n## A Y\n- [ ] Pay 6', '## A X\n- [x] Pay 5\n## A Y\n- [ ] Pay 6', '## X\n- [ ] Pay 8\n## A\n- [ ] Pay 5', null], // which of the two is A now?
    ['## A\n### T\n- [ ] a\n## B\n### T\n- [ ] a', '## A\n### T\n- [x] a\n## B\n### T\n- [ ] a', '# A\n## T\n- [ ] a\n# B\n## T\n- [ ] a', '# A\n## T\n- [x] a\n# B\n## T\n- [ ] a'],
    // One of two equal tasks goes, or both sides tick one. The other one may not get that. So it is if only one person had a title, or one is called like the
    // other, or if the title went to somebody else, or the person is not there any more.
    ['## A\n### T\n- [ ] a\n## B\n### U\n- [ ] a', '## A\n### T\n- [x] a\n## B\n### U\n- [ ] a', '## 1. B\n### T\n- [ ] a\n## 2. A\n### U\n- [ ] a', null], ['## A\n\n- [ ] a\n\n## B\n\n- [ ] a', '## A\n\n- [x] a\n\n## B\n\n- [ ] a', '## 1. B\n\n- [x] a\n\n## 2. A\n\n- [ ] a', null],
    ['## A\n- [ ] a\n## B\n- [ ] b', '## A\n- [x] a\n## B\n- [ ] b', '## 1. B\n- [ ] a\n- [ ] b\n## 2. A\n- [ ] a', null], ['- a\n- b\n\nc', '- b\n\nc', '- b\n\ntheirs', '- b\n\ntheirs'],
    ['A:\n- a\nB:\n- a', 'A:\n- a\nB:', '## B\n- a\n## A\n- a', null], ['## A\n- a\n## B\n- a', '## A\n- a\n## B', '## A\n- a\n- theirs\n## B\n- a', '## A\n- a\n- theirs\n## B'], ['## B\n- p\n- a\n## A\n- a', '## B\n- p\n- a\n## A', '## A\n- [x] a\n### B\n- p\n- a', null],
    ['## A\n### T\n- [ ] a\n\n## B\n### T\n- [ ] a', '## A\n### T\n- [x] a\n\n## B\n### T\n- [ ] a', '## 1. B\n### T\n- [x] a\n\n## 2. A\n### T\n- [ ] a', null], ['## A\n### T\n- [ ] a\n## B\n- [ ] a', '## A\n### T\n- [x] a\n## B\n- [ ] a', '## 1. B\n### T\n- [ ] a\n## 2. A\n### T\n- [ ] a', null],
    ['## A\n- [ ] a\n## A B\n- [ ] a', '## A\n- [x] a\n## A B\n- [ ] a', '## 1. A B\n- [ ] a\n## 2. A\n- [ ] a', null], ['**B**\n\n- a', '**B**\n\n- mine\n- a', '# C\n\nB:\n- a', null],
    ['## A\n- [ ] a\n## C\n- c\n## B\n- [ ] a', '## A\n- [x] a\n## C\n- c\n## B\n- [ ] a', '## 1. B\n- [ ] a\n## 2. C\n- c\n## 3. A', null], ['# A\n## T\n- a\n# B\n## T\n- b', '# A\n## T\n- a\n# B\n## T\n- b\n  mine', '# 1. B\n## T\n- b\n# 2. A\n## T\n- a', '# 1. B\n## T\n- b\n  mine\n# 2. A\n## T\n- a'],
    // A new heading comes between, or new words above a list. Or an equal line comes as well.
    ['A:\n- a\nB:\n- a', 'A:\n- a\nB:\n- a\n- mine', '## B\n- a\n## A\n### Theirs\n- a', null], ['a\n- b\n- b', 'a\nmine\n- b\n- b', 'a\n- b\n- b\n- theirs', 'a\nmine\n- b\n- b\n- theirs'], ['# T\n- c\n## B\n- a', '# T\n- c\n## B\n- a\n- mine', '# T\n- c\n- d\n## B\n- a\n## C\n- a', null],
    ['# L\n## A x\na\n- b\n- b\n## B\na', '# L\n## A\na\n- b\n- b\n## B\na', '# L\na\n- b\n- b\n## A x\n## B\na', '# L\na\n- b\n- b\n## A\n## B\na'],
    // A new name for a heading, with an empty line or a title of its own below it, is still the same one. But not if somebody else has or had it, or if the old
    // name is somewhere else.
    ...['- B\n  - y\n\n- A\n  - x', 'B:\n- y\n\nA D:\n- x'].map(theirs => ['A (May):\n- x\n\nB:\n- y', 'A (May):\n- x\n- mine\n\nB:\n- y', `# C\n\n${theirs}`, null] as const), ['## 1\n- a', '## 1\n- a\n- mine', '## 2\n- a', '## 2\n- a\n- mine'],
    ['## to buy\n- a', '## to buy\n- a\n- mine', '## To buy\n\n- a', '## To buy\n\n- a\n- mine'], ...['# First day', '# Mo\n## Theirs'].map(theirs => ['# Mo\n- [ ] a\n# Tu\n- [ ] a', '# Mo\n- [x] a\n# Tu\n- [ ] a', `${theirs}\n- [ ] a\n# Tu\n- [ ] a`, `${theirs}\n- [x] a\n# Tu\n- [ ] a`] as const),
    ...[['**A**', '## A (3 May)'], ['## A (3 May)', '**A**'], ['a', 'theirs']].map(([a, theirs]) => [`${a}\n- a`, `${a}\n- a\n- mine`, `${theirs}\n- a`, `${theirs}\n- a\n- mine`] as const),
    ...[['**A**', '**B**', '## A (3 May)', '## B (3 May)'], ['## A (3 May)', '## B (3 May)', '**A**', '**B**'], ['## A', '## A B', '### A', '### A B']].map(([a, b, x, y]) => [`${a}\n- a\n\n${b}\n- b`, `${a}\n- a\n- mine\n\n${b}\n- b`, `${x}\n- a\n\n${y}\n- b`, `${x}\n- a\n- mine\n\n${y}\n- b`] as const),
    ...['C\n\n- a\n\n**A**\n\n- b', '**B**\n\n- a\n\n- b'].map(theirs => ['A\n\n- a\n\nB\n\n- b', 'A\n\n- a\n- mine\n\nB\n\n- b', theirs, null] as const), ['## A\n- a', '## A\n- a\n- mine', '## B\n- b\n## C\n- a', null], ['## A\n- a\n## B\n- a', '## A\n- a\n- mine\n## B\n- a', '## C\n- a\n## D\n- a', null],
    // A detail stays with its item, which could be another one now.
    ['- M\n- r\n- S\n- r\n- M\n- r', '- M\n- r\n- S\n- r\n- M\n  mine\n- r', '- T\n- r\n- M\n- r\n- T\n- r', null], ['- A\n  - 5\n- B\n  - 3\n- C\n  - 9', '- A\n  - 5\n- B\n  - 3\n- C\n  - 9\n    mine', '- A\n  - 7\n- B\n  - 9\n- C\n  - 5', null],
    ['- a', '- a\n  mine', '- theirs', null], ['- a', '- a\n  mine', '- a at ten', '- a at ten\n  mine'], ['- Call Ada', '- Call Ada\n  mine', '- Call Ben', null], ['- Call Ada\n  b\n\n    c', '- Call Ada\n  b\n\n    c\n  mine', '- Call Ben\n  b\n\n    c', null], ['- a\n- b\n- c', '- a\n- c', '- a\n## Theirs\n- b\n- c', '- a\n## Theirs\n- c'], ['- a', '- a\n- mine', '- a\ntheirs', '- a\ntheirs\n- mine'], ['- a\n- b\n  c', '- a\n- b\n  c\n  mine', '- theirs\n- b\n  c', '- theirs\n- b\n  c\n  mine'], ['- a\nb', '- a\nb\nmine', '- theirs\nb', '- theirs\nb\nmine'], ['- a\n  b\n  c', '- a\n  b\n  mine', '- theirs\n  b\n  c', '- theirs\n  b\n  mine'], ['A:\n- a', 'A:\n- a\n- mine', 'Theirs:\n- a', 'Theirs:\n- a\n- mine'], ['> - a', '> - a\n> - mine', '> - a\n>   theirs', '> - a\n>   theirs\n> - mine'],
    ['- a', '- a\n  mine\n- b', '- a\n  theirs', '- a\n  theirs\n  mine\n- b'], ['## A', '## A\n\n## Mine', '## A\n\nTheirs', '## A\n\nTheirs\n\n## Mine'],
    ['- a', '- a\n- mine', '- a\n\n  theirs', '- a\n\n  theirs\n- mine'], ['## A', '## A\n## Mine', '## A\n\n### Theirs', '## A\n\n### Theirs\n## Mine'],
    ['- a', '- a\n  mine\n- b', '- a\n  theirs\n- c', null], // in either order, a detail would come below the other new one
    ['a', 'a\nnew', 'a\nnew\nmore', null],
    ['a\nb\nc', 'b\nc\na', 'b\nc', null], ['- [ ] a\nb\nc', 'b\nc\n- [x] a', 'b\n- [x] a\nc', null], // one of them moved what the other took away or moved too
    ['a\nb', 'a and mine\nb', 'a or theirs\nb', null], ['a\nb', 'b', 'A\nb', null], ['a b', 'a\nb', 'a b c', null], ['a\nb\nc', 'a\nc', 'a\n\nc', null],
    ['- [ ] a\n- [ ] b', '- [ ] b', '- [ ] a\n- [x] b', '- [x] b'],
    // Two tasks begin with the same words, and one of them comes or goes. A tick must not get to the other one.
    ['- [ ] Book\n  ferry\n- [ ] Book\n  hotel', '- [ ] Book\n  hotel', '- [x] Book\n  ferry\n- [ ] Book\n  hotel', null],
    ['- [ ] Book\n  ferry', '- [ ] Book\n  hotel\n- [ ] Book\n  ferry', '- [x] Book\n  ferry', null],
    ['- [ ] Book\n  ferry', '- [ ] Book\n  ferry\n- [ ] Book\n  hotel', '- [x] Book\n  ferry', '- [x] Book\n  ferry\n- [ ] Book\n  hotel'],
    ['- [ ] Book\n  ferry', '- [ ] Book\n  mine\n  ferry', '- [ ] Book\n  hotel\n- [ ] Book\n  ferry', null], // or a detail
    ['- [ ] Book\n- [ ] Book', '- [x] Book\n- [ ] Book', '- [ ] Book\n- [x] Book', '- [x] Book\n- [x] Book'],
    // Or they change places, and nobody knows which one a tick or a new line was for.
    ...['- [x] Book\n  ferry\n  Monday\n- [ ] Book\n  hotel\n  Monday', '- [ ] Book\n  ferry\n  Monday\n  at ten\n- [ ] Book\n  hotel\n  Monday'].map(mine =>
      ['- [ ] Book\n  ferry\n  Monday\n- [ ] Book\n  hotel\n  Monday', mine, '- [ ] Book\n  hotel\n  Monday\n- [ ] Book\n  ferry\n  Monday', null] as const),
    ...[['', '  '], ['', ''], ['> ', '  '], ['', `${'  same\n'.repeat(30)}  `]].map(([all, detail]) => // below it with spaces or without, in a quote, or far down
      ['[ ] ferry hotel', '[x] ferry hotel', '[ ] hotel ferry'].map(way => way.replace(/^(...) (\w+) (\w+)/, `- $1 Book\n${detail}$2\n- c\n- [ ] Book\n${detail}$3`).replace(/^/gm, all)).concat(null!) as [string, string, string, null]),
    // The same words are below two headings or names, and these change places or get another name. No change may get to the other one.
    ['# A\nowes 1\n\n# B\nowes 1', '# A\nowes 2\n\n# B\nowes 1', '# B\nowes 1\n\n# A\nowes 1', null], ['# A\nowes 1\n\n# B\nowes 1', '# A\nowes 1\n\n# B\nowes 2', '# B\nowes 1\n\n# A\nowes 1', '# B\nowes 2\n\n# A\nowes 1'],
    ['```a```\n # A\ndue\nb\n # B\ndue\nb', '```a```\n # A\ndue at ten\nb\n # B\ndue\nb', '```a```\n # B\ndue\nb\n # A\ndue\nb', null], ['# A\n```\n# go\nrun\n```\n# B\n```\n# go\nrun\n```', '# A\n```\n# go\nrun fast\n```\n# B\n```\n# go\nrun\n```', '# B\n```\n# go\nrun\n```\n# A\n```\n# go\nrun\n```', null],
    ['- A\n  - c\n    - a\n- C\n  - a\n- B\n  - c\n    - a', '- A\n  - c\n    - a 2\n- C\n  - a\n- B\n  - c\n    - a', '- B\n  - c\n    - a\n- C\n  - a\n- A\n  - c\n    - a', null],
    // More words, or fewer, go along with a line that moved, but not if it could be another line.
    ['- [ ] Jo\n- b\n- c', '- [ ] Jo soon\n- b\n- c', '- c\n- b\n- [ ] Jo', '- c\n- b\n- [ ] Jo soon'], ['- a\n- b\n- c', '- c\n- b\n- a', '- a soon\n- b\n- c', '- c\n- b\n- a soon'], ['- Call Ada\n- b\n- c', '- Call Ben\n- b\n- c', '- c\n- b\n- Call Ada', null], ['- London to Paris', '- London to Paris\n  mine', '- Paris to London', null],
    ['- Ad\n- b\n- c', '- Ad\n  mine\n- b\n- c', '- Adam\n- b\n- c\n- Ad', null],
    ['- ☀️', '- ☀️\n  shade', '- ❄️', null], // both have an invisible sign for color
    ['- a b\n- x\n- a', '- x\n- a', '- x\n- a b', null],
    ['- Call Jo\n- Pay', '- Call Jo\n  mine\n- Pay', '- Call John\n- Call Jo soon\n- Pay now', null], ...['- Call John soon\n- Call Jo now', '- Call John soon'].map(theirs => ['- Call Jo\n- Call John', '- Call Jo\n  mine\n- Call John', theirs, null] as const), ['- Call Jo\n- Milk\n- Call John', '- Call Jo\n  mine\n- Milk\n- Call John', '- Call John tonight\n- Milk\n- Call Jo tomorrow', null], ['- Eggs\n- Eggs, milk', '- Eggs\n  mine\n- Eggs, milk', '- Eggs soon\n- Eggs, milk soon', '- Eggs soon\n  mine\n- Eggs, milk soon'], ['---\n- b\n- c', '- a\n- b\n- c', '- c\n- b\n---', null], ['> - a\n> - b\n> - c', '> - a\n>   - b d\n> - c', '> - c\n> - b\n> - a', null],
    ['- a b\n- c\n- d', '- a\n- c\n- d', '- d\n- c\n- a b', '- d\n- c\n- a'], ['- a b c', '- a c', '- a b c\n  theirs', '- a c\n  theirs'],
    // Two amounts went up, and one says now what the other one said, or what the one above it says.
    ['## A\n- [ ] Pay 9\n- [ ] Pay 8\n## B\n- [ ] Pay 7', '## A\n- [ ] Pay 9\n- [x] Pay 8\n## B\n- [ ] Pay 7', '## A\n- [ ] Pay 9\n- [ ] Pay 9\n## B\n- [ ] Pay 8', null],
    ...[['## A', '## B'], ['A:', 'B:']].map(([a, b]) => ['[ ] Pay 125 50', '[x] Pay 125 50', '[ ] Pay 200 125'].map(way => way.replace(/^(...) Pay (\d+) (\d+)/, `${a}\n- $1 Pay $2\n${b}\n- [ ] Pay $3`)).concat(null!) as [string, string, string, null]),
    ...[['$1,000', '$1,025', '$975'], ['Dec 31', 'Dec 24', 'Jan 7'], ['Due Friday', 'Due Thursday', 'due Monday'], ['Jo pays in May', 'Kim pays in June', 'Max pays in July']].map(([a, b, c]) => [`## A\n- [ ] ${a}\n## B\n- [ ] ${b}`, `## A\n- [x] ${a}\n## B\n- [ ] ${b}`, `## A\n- [ ] ${c}\n## B\n- [ ] ${a}`, null] as const),
    ['## A\n- [ ] Due Friday\n## B\n- [ ] Buy milk', '## A\n- [x] Due Friday\n## B\n- [ ] Buy milk', '## A\n- [ ] Due Monday\n## B\n- [ ] Buy milk\n- [ ] Due Friday', null],
    ['## A\n- [ ] Call Ada\n## B\n- [ ] Buy milk', '## A\n- [x] Call Ada\n## B\n- [ ] Buy milk', '## A\n- [ ] Buy milk\n## B\n- [ ] Call Ada', '## A\n- [ ] Buy milk\n## B\n- [x] Call Ada'], // and here the words tell
    // So nobody is asked in the middle of a word, or in a new task, when something comes below it.
    ['- Eg', '- Eggs\n- b', '- Eg\n  theirs', '- Eggs\n  theirs\n- b'], ['- a\n- [ ] ', '- a\n- [ ] b', '- a\n- [ ] \ntheirs', '- a\n- [ ] b\ntheirs'],
    ['- Eg\n- b', '- Eggs\n- b c\n- b', '- Eg\n- b\n  theirs', '- Eggs\n- b c\n- b\n  theirs'],
    // A tick goes along with its task, but not if somebody could mistake it.
    ...[['[ ] a x', '[ ] a x'], ['[x] a', '[x] a']].map(([mine, both]) => ['- [ ] a\n  b\n- [ ] a\n  b', `- [ ] a\n  b\n- ${mine}\n  b`, '- [x] a\n  b\n- [ ] a\n  b', `- [x] a\n  b\n- ${both}\n  b`] as const),
    ['- [ ] a\n- [ ] b\n- [ ] c', '- [x] a\n- [ ] b\n- [ ] c', '- [ ] b\n- [ ] c\n- [ ] a', '- [ ] b\n- [ ] c\n- [x] a'], ['- [ ] a\n- [ ] b', '- [x] a\n- [ ] b', '- [ ] b\n- [x] a', '- [ ] b\n- [x] a'], ['# A\n- [ ] a\n# B\n- [ ] b', '# B\n- [ ] b\n# A\n- [ ] a', '# A\n- [x] a\n# B\n- [ ] b', '# B\n- [ ] b\n# A\n- [x] a'],
    ['- [ ] a\n- [ ] b\n- [ ] a', '- [x] a\n- [ ] b\n- [ ] a', '- [ ] b\n- [ ] a\n- [ ] a', null], ['- [ ] a\n- b\n- [ ] a\n- c', '- [x] a\n- b\n- [ ] a\n- c', '- [ ] a\n- theirs\n- c\n- b\n- [ ] a', '- [x] a\n- theirs\n- c\n- b\n- [ ] a'],
    ['- A\n\n- B\n- C\n', '- A\n  a\n- B\n- C\n', '- C\n\n- B\n- A\n', null], ['- A\n\n  owes 1\n- B\n\n  owes 1', '- A\n\n  owes 2\n- B\n\n  owes 1', '- B\n\n  owes 1\n- A\n\n  owes 1', null], // also with an empty line between
    ['\na\n- b', '\nmine\n- b', '- b\n\na', '- b\n\nmine'], // which is the same everywhere
    ['- a\n- b\nText', '- a\n- b\nMine', '- b\n- a\nText', '- b\n- a\nMine'], // as is a text right below a list
    ['# A\nowes 1\n\n# B\nowes 1', '# A\nowes 1\n\n# B\nowes 2', '# A2\nowes 1\n\n# B2\nowes 1', '# A2\nowes 1\n\n# B2\nowes 2'],
    // Each day has the same heading below it, and a task goes from one day to the other.
    ['# A\n## Tasks\n- a\n- b\n# B\n## Tasks\n- c', '# A\n## Tasks\n- mine\n- b\n# B\n## Tasks\n- c', '# A\n## Tasks\n- a\n# B\n## Tasks\n- c\n- b', '# A\n## Tasks\n- mine\n# B\n## Tasks\n- c\n- b'],
    ['# A\no\ne\n- [ ] b\n  c\n  f\n# D\nd', '# A\nmine\ne\n- [ ] b\n  c\n  my own\n# D\nd', '# D\nd\n# A2\no\ne\n- [x] b\n  theirs\n  f', '# D\nd\n# A2\nmine\ne\n- [x] b\n  theirs\n  my own'],
  ] as const) assert.equal(merged(old, mine, theirs), both, `${mine} / ${theirs}`)
  const long = Array.from({ length: 150_000 }, (_, i) => i % 9).join('\n')
  assert.ok(merged(long, 'mine\n' + long, long + '\ntheirs') === 'mine\n' + long + '\ntheirs')
})

test('what is the same is shown only around it', () => {
  const lines = Array.from({ length: 30 }, (_, i) => `line ${i}`)
  const mine = lines.join('\n'), other = lines.with(10, 'x').with(20, 'y').join('\n')
  assert.deepEqual(said(mine, other), ['…8 lines are the same', ' line 8', ' line 9', '-line 10', '+x', ' line 11', ' line 12', '…5 lines are the same', ' line 18', ' line 19',
    '-line 20', '+y', ' line 21', ' line 22', '…7 lines are the same'])
  assert.deepEqual(said(lines.slice(0, 3).join('\n'), 'x\n' + lines.slice(0, 3).join('\n')), ['+x', ' line 0', ' line 1', ' line 2']) // one line is no less than what stands for it
})

test('nothing gets lost, and it is quick', () => {
  let seed = 7
  const some = (count: number, kinds: number) => Array.from({ length: count }, () => 'w' + (seed = seed * 48271 % 2147483647) % kinds)
  for (let i = 0; i < 300; i++) {
    const [a, b] = [some(i % 9, 3), some(i % 7, 3)]
    const lines = compare(a.join('\n'), b.join('\n'))
    if (lines.some(line => line.kind === '…')) continue
    const of = (kind: string) => lines.filter(line => line.kind === ' ' || line.kind === kind).map(line => line.parts.map(([text]) => text).join('')).join('\n')
    assert.deepEqual([of('-'), of('+')], [a.join('\n'), b.join('\n')])
  }
  for (const [a, b] of [[some(50_000, 1e9), some(50_000, 1e9)], [some(1400, 9), some(1400, 9)], [[some(1500, 1e9).join(' ')], [some(1500, 1e9).join(' ')]],
    [some(300, 1e9).map(word => (word + ' ').repeat(60)), some(300, 1e9).map(word => (word + ' ').repeat(60))]]) {
    const start = process.cpuUsage()
    compare(a.join('\n'), b.join('\n'))
    assert.ok(process.cpuUsage(start).user < 500_000)
  }
  const same = 'a\n'.repeat(40_000), start = process.cpuUsage()
  chosenIn(same + same, same, 0, same.length)
  const long = some(2000, 1e9).join(' ') // other words for a long paragraph, and a long list below it
  merged(`${long}\n\nend`, `${long}\n\nend\nmine`, `New\n${'- a\n'.repeat(10_000)}\nend`)
  assert.ok(process.cpuUsage(start).user < 1_000_000)
})

test('of very many changed lines, only the first', () => {
  const lines = (sign: string) => Array.from({ length: 200_000 }, () => sign).join('\n')
  const all = said('top\n' + lines('a'), 'top\n' + lines('b'))
  assert.equal(all.length, 2003)
  assert.deepEqual([all[0], all[1], all[1001], all[1002], all[2002]], [' top', '-a', '…199,000 more lines are not shown', '+b', '…199,000 more lines are not shown'])
})
