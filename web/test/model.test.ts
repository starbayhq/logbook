import assert from 'node:assert/strict'
import { test } from 'node:test'
import { accepted, bytesOf, compare, discarded, doubles, edited, followed, freeName, isDue, isWaiting, joined, newNote, received, refuse, removed, resolved, seen, sending, settled, textOf, TRASH_DELAY, untrashed, unwritten, whole, type Move, type Note } from '../src/lib/model.ts'

let n = 0
const id = () => `id-${++n}`
const none = () => []
const synced = (path: string, raw: string, more: Partial<Note> = {}): Note =>
  ({ id: id(), path, base: `#${raw}`, raw, draft: null, rev: 3, modified: 1, ...more })
const version = (text: string, modified = 9) => ({ hash: `#${text}`, text, modified })

test('typing, saving and typing more', () => {
  let note: Note = { ...newNote(id(), 'q/a.md', 'one', 1), source: 'b' }
  assert.equal(bytesOf(note), 'one\n')
  note = edited(note, { text: 'one two', at: 2, from: note }, id, none)[0]
  assert.equal(note.rev, 1)
  // The server took the first text only after more was written.
  note = accepted({ ...note, sent: ['x'] }, '#one\n', 'one\n')
  assert.deepEqual([note.base, note.draft, note.sent, note.source, note.rev], ['#one\n', 'one two', undefined, undefined, 1])
  note = accepted(note, '#one two\n', 'one two\n')
  assert.deepEqual([note.draft, note.modified, textOf(note)], [null, 2, 'one two'])
  // Writing something and taking it back needs no save.
  note = edited(note, { text: 'one two!', at: 3, from: note }, id, none)[0]
  note = edited(note, { text: 'one two', at: 4, from: note }, id, none)[0]
  assert.equal(note.draft, null)
})

test('undo keeps the original bytes with mixed line endings', () => {
  const note = synced('Log.md', '\uFEFFone\r\ntwo\nthree\r')
  const change = (from: Note, text: string) => edited(from, { from, text, at: 2 }, id, none)[0]
  const more = change(note, 'one\nTWO\nthree')
  assert.equal(bytesOf(more), '\uFEFFone\r\nTWO\r\nthree\r')
  assert.equal(change(more, textOf(note)).draft, null)
  assert.equal(change(synced('Old.md', 'one\rtwo'), 'one\rtwo').draft, null)
})

test('only links changed until the owner writes, in either order', () => {
  const note = synced('Plan.md', '[[Crew]]\n')
  const change = (from: Note, text: string, at: number, links?: boolean) => edited(from, { from, text, at, links }, id, none)[0]
  const moved = change(note, '[[Team]]', 2, true)
  assert.deepEqual([moved.modified, moved.typed, moved.links], [1, 2, true])
  const more = change(moved, '[[Team]] at dawn', 3)
  const again = change(more, '[[Crew]] at dawn', 4, true)
  assert.deepEqual([more.links, more.modified, again.links, again.modified], [undefined, 3, undefined, 4])
  const saved = (note: Note) => accepted(note, '#team', '[[Team]]\n', 1.5) // the server has its own time for new links
  const undo = change(saved(moved), '[[Crew]]', 5, true)
  assert.deepEqual([saved(more).modified, undo.modified, undo.links], [3, 1.5, true])
})

test('only one note is a file', () => {
  const [quiet, same, mine, more] = [synced('a.md', 'a\n'), synced('a.md', 'a\n'), synced('a.md', 'b\n', { draft: 'mine' }), synced('a.md', 'c\n', { draft: 'more' })]
  assert.deepEqual(doubles([quiet, synced('b.md', 'a\n'), newNote(id(), 'a.md', 'new', 1)]), [])
  assert.deepEqual(doubles([quiet, same]), [same.id])
  for (const both of [[quiet, mine], [mine, quiet]]) assert.deepEqual(doubles(both), [mine.id])
  assert.deepEqual(doubles([mine, more, quiet]), [more.id, mine.id])
  const gone: Partial<Note> = { draft: 'words', conflict: 'gone' }, [one, two] = [synced('a.md', 'a\n', gone), synced('a.md', 'a\n', gone)]
  assert.deepEqual([doubles([one, two]), doubles([one, two, quiet])], [[], [one.id]])
})

test('a change from elsewhere', () => {
  const quiet = received(synced('a.md', 'a\n'), { ...version('b\n'), agent: 'pilot' })
  assert.deepEqual([quiet.raw, quiet.draft, quiet.conflict, quiet.rev, quiet.agent], ['b\n', null, undefined, 4, 'pilot'])
  for (const own of [received(quiet, version('c\n')), accepted({ ...quiet, draft: 'mine' }, '#mine\n', 'mine\n')]) assert.equal(own.agent, undefined)

  const busy = received(synced('a.md', 'a\n', { draft: 'mine' }), version('b\n'))
  assert.deepEqual([busy.raw, busy.draft, busy.conflict], ['a\n', 'mine', version('b\n')])
  assert.equal(isDue(busy, 1e9), false)
  assert.equal(received(busy, version('c\n')).conflict !== 'gone' && (received(busy, version('c\n')).conflict as { text: string }).text, 'c\n')
  assert.equal(received(busy, version('a\n')).conflict, undefined, 'put back as it was')
  assert.equal(received(busy, version('mine\n')).draft, null, 'the same change was made twice')

  // The owner has other lines, so nobody has to choose. That ends as soon as somebody was asked, or if a save got no answer.
  const [mine, theirs, both] = ['A\nb', { ...version('a\nb\n\nc\n'), agent: 'pilot' }, 'A\nb\n\nc']
  const apart = synced('a.md', 'a\nb\n', { draft: mine }), one = received(apart, theirs)
  assert.deepEqual([one.base, one.draft, one.conflict, one.agent, one.rev, one.modified], [theirs.hash, both, undefined, 'pilot', 4, 9])
  assert.deepEqual([received({ ...apart, sent: ['x'] }, theirs, { open: false }).draft, received({ ...apart, sent: ['x'] }, theirs, { open: false }).sent], [both, undefined])
  for (const more of [{ sent: ['x'] }, { trashed: 5 }, { conflict: version('b\n') }, { conflict: 'gone' }, { draft: ' ' }] satisfies Partial<Note>[]) {
    const asks = received({ ...apart, ...more }, theirs)
    assert.deepEqual([asks.draft, asks.conflict], ['draft' in more ? more.draft : mine, theirs])
  }
  assert.deepEqual([received({ ...apart, draft: '' }, version('a\r\nb\r\n'))].map(({ draft, conflict }) => [draft, conflict]), [['', undefined]]) // the same words

  // The answer to a save got lost, and more was written since.
  const lost = received(synced('a.md', 'a\n', { draft: 'mine and more', sent: ['#mine\n', '#other\n'] }), version('mine\n'), { saved: '#mine\n' })
  assert.deepEqual([lost.base, lost.draft, lost.conflict, lost.sent], ['#mine\n', 'mine and more', undefined, undefined])
})

test('a new note that one window emptied and another one sent is not forgotten', () => {
  const page = newNote(id(), 'a.md', 'one', 1)
  const stored = accepted({ ...edited(page, { text: 'one two', at: 2, from: page }, id, none)[0], sent: ['x'] }, '#one two\n', 'one two\n')
  const [note] = edited(stored, { text: '', at: 3, from: page }, id, none)
  assert.deepEqual([note.draft, note.conflict], ['', { ...version('one two\n', 2), agent: undefined }])
  assert.notEqual(discarded(note, 4), null)
})

test('writing while a change comes in', () => {
  const before = synced('a.md', 'a\n')
  const now = received(before, { ...version('b\n'), agent: 'pilot' })
  const [note, copy] = edited(now, { text: 'mine', at: 5, from: before }, id, none)
  assert.equal(copy, undefined)
  assert.deepEqual([note.base, note.raw, note.draft, note.conflict], ['#a\n', 'a\n', 'mine', { hash: '#b\n', text: 'b\n', modified: 9, agent: 'pilot' }])
  // In other lines, both stay. What is typed before this page has heard of it goes on from its own words, and
  // in the line of the other one there is something to choose, but no copy.
  const page = synced('a.md', 'a\nb\n'), other = version('a\nB\n'), typed = { ...page, draft: 'a 1\nb' }
  const [both] = edited(received(page, other), { text: 'a 1\nb', at: 5, from: page }, id, none)
  assert.deepEqual([both.base, both.draft, both.conflict], [other.hash, 'a 1\nB', undefined])
  assert.deepEqual(edited(both, { text: 'a 1 2\nb', at: 6, from: typed }, id, none).map(textOf), ['a 1 2\nB'])
  const clash = edited(both, { text: 'a 1\nb 2', at: 6, from: typed }, id, none)
  assert.deepEqual(clash.map(one => [one.draft, one.conflict]), [['a 1\nb 2', { ...other, modified: 5, agent: undefined }]])
  // Meanwhile a save brings both to the server. That settles nothing, and the next list neither.
  const saved = version('a 1\nB\n', 5), late = accepted(clash[0], saved.hash, saved.text)
  for (const asks of [late, received(late, saved)]) assert.deepEqual([asks.draft, asks.conflict], ['a 1\nb 2', saved])
  // The same, but the change was this device's own save.
  const own = accepted({ ...before, draft: 'x', rev: 4 }, '#x\n', 'x\n')
  assert.equal(edited(own, { text: 'x y', at: 5, from: { ...before, draft: 'x', rev: 4 } }, id, none)[0].conflict, undefined)
})

test('what a closed window left is written only once', () => {
  const page = synced('a.md', 'a\n'), edit = { text: 'a\n- mine', at: 5.1, from: page }
  const [both] = edited(received(page, version('a\n- theirs\n')), edit, id, none)
  assert.equal(textOf(both), 'a\n- mine\n- theirs')
  assert.equal(unwritten(both, edit), null)
  assert.equal(unwritten(page, edit), edit)
  // Then the owner took it back, and that was only in memory.
  const back = { text: 'a', at: 5.2, from: page }
  assert.deepEqual(edited(both, unwritten(both, back, edit)!, id, none).map(textOf), ['a\n- theirs'])
  // Another window took over something newer before this one was heard of.
  const later = received(both, version('a\n- theirs\n- more\n', 99))
  assert.equal(unwritten(later, edit), null)
  assert.deepEqual(edited(later, unwritten(later, back, edit)!, id, none).map(textOf), ['a\n- theirs\n- more'])
  // A later local edit can replace the time on the note, or remove it altogether.
  assert.equal(unwritten({ ...later, typed: 6 }, edit, undefined, edit.at), null)
  assert.equal(unwritten(undefined, edit, undefined, edit.at), null)
  assert.equal(unwritten(undefined, edit), edit)
})

test('two windows of one device', () => {
  const before = synced('a.md', '\uFEFFa\r\nb')
  const other = edited(before, { text: 'other', at: 5, from: before }, id, none)[0]
  const [kept, copy] = edited(other, { text: 'mine\nb', at: 6, from: before }, id, () => ['a.md', 'Old/A-2.markdown'])
  assert.equal(textOf(kept), 'other')
  assert.deepEqual([copy.path, copy.base, textOf(copy)], ['a-3.md', null, 'mine\nb']) // a link to the one in the other folder still leads there
  assert.equal(bytesOf(copy), '\uFEFFmine\r\nb')
  // In different lines, one note has both.
  const list = synced('b.md', 'a\nb\n'), [top] = edited(list, { text: 'A\nb', at: 5, from: list }, id, none)
  assert.deepEqual(edited(top, { text: 'a\nB', at: 6, from: list }, id, none).map(textOf), ['A\nB'])
  // The note is at another place now, which this window did not hear of. Its words stay where they were written.
  const first = newNote('new', 'Logs/a.md', 'one', 1)
  const [, stays] = edited({ ...other, id: 'new', path: 'Projects/b.md' }, { text: 'mine', at: 6, from: { ...first, rev: 9 } }, id, () => ['Projects/b.md'])
  assert.deepEqual([stays.path, textOf(stays)], ['Logs/a.md', 'mine'])
})

test('a note that is gone', () => {
  assert.equal(removed(synced('a.md', 'a\n')), null)
  assert.equal(removed(synced('a.md', 'a\n', { draft: 'mine' }))!.conflict, 'gone')
  assert.equal(removed(synced('a.md', 'a\n', { draft: '  ' })), null)
  assert.equal(removed(synced('a.md', 'a\n', { trashed: 5 })), null)
  // Words that were never sent stay, and can be seen.
  const kept = removed(synced('a.md', 'a\n', { trashed: 5, draft: 'mine' }))!
  assert.deepEqual([kept.draft, kept.trashed, kept.conflict], ['mine', undefined, 'gone'])
  const before = synced('a.md', 'a\n')
  assert.equal(edited(undefined, { text: 'mine', at: 5, from: before }, id, none)[0].conflict, 'gone')
  const [back] = resolved({ ...before, draft: 'mine', conflict: 'gone' }, 'mine', id, none, 7)
  assert.deepEqual([back!.base, back!.draft, back!.conflict], [null, 'mine', undefined])
  assert.deepEqual(resolved({ ...before, draft: 'mine', conflict: 'gone' }, 'theirs', id, none, 7), [null])
})

test('back to the old text while a save is under way', () => {
  const start = synced('a.md', 'a\n')
  const type = (note: Note, text: string) => edited(note, { text, at: 5, from: note }, id, none)[0]
  const asked = sending(type(start, 'b'), '#b\n')
  const back = type(asked, 'a')
  assert.deepEqual([back.draft, isWaiting(back), isDue(back, 9)], ['a', true, true])
  const stays = (note: Note) => assert.deepEqual([note.base, note.draft, note.conflict, note.sent], ['#b\n', 'a', undefined, undefined])
  stays(accepted(back, '#b\n', 'b\n'))
  stays(received(back, version('b\n'), { saved: '#b\n' })) // a receipt confirms the earlier write
  for (const other of [received(back, version('b\n')), accepted(back, '#b\n', 'b\n', 2, false)]) {
    assert.equal(other.draft, 'a')
    assert.ok(other.conflict) // another device may have made the same change
  }
  // It was taken back in the moment before the save went out.
  stays(accepted(sending(type(type(start, 'b'), 'a'), '#b\n'), '#b\n', 'b\n'))
  // The save never arrived. Sending the old text again settles it.
  assert.equal(accepted(back, '#a\n', 'a\n').draft, null)
})

test('someone else edited what a repeated save may have written before an undo', () => {
  const sent = 'intermediate\ntide', other = version('intermediate\nnew tide\n')
  for (const draft of ['original\ntide', 'original\ntide\nlast']) {
    const mine = synced('a.md', 'original\ntide\n', { draft, sent: ['#' + sent + '\n'] })
    const now = received(mine, other, { open: false, retry: sent })
    assert.deepEqual([now.draft, now.conflict], [draft, other])
  }
})

test('when a repeated task moves, one copy cannot stand for the one restored by Undo', () => {
  const first = '- Stretch\n- Run\n- Swim\n- Stretch', sent = '- Run\n- Swim\n- Stretch'
  const mine = synced('a.md', first + '\n', { draft: first, sent: ['#' + sent + '\n'] })
  const other = version('- Stretch\n- Run\n- Swim\n')
  const now = received(mine, other, { open: false, retry: sent })
  assert.deepEqual([now.draft, now.conflict], [first, other])
})

test('Undo keeps a tick off a repeated task moved and extended during a retry', () => {
  const task = '- [ ] Stretch', done = '- [x] Stretch'
  const first = task + '\n' + task, sent = done + '\n' + task
  const mine = synced('a.md', first + '\n', { draft: first, sent: ['#' + sent + '\n'] })
  const other = version(task + '\n' + done + ' today\n- [ ] Bike\n')
  const now = received(mine, other, { open: false, retry: sent })
  assert.deepEqual([now.draft, now.conflict], [first, other])
  assert.equal(received(mine, other, { open: false }).draft, null) // a checked turn ruled out a successful first save
  assert.equal(received(mine, version(first + ' today\n'), { open: false, retry: sent }).draft, null) // neither copy is ticked
})

test('deleting a repeated task next to a new one while a save is unanswered', () => {
  const task = '- [ ] Stretch', first = task + '\n' + task
  const sent = '- [ ] Book tickets\n' + first, draft = '- [ ] Book tickets\n' + task
  const mine = synced('a.md', first + '\n', { draft, sent: ['#' + sent + '\n'] })
  const other = version(sent + ' today\n')
  const now = received(mine, other, { open: false, retry: sent })
  assert.deepEqual([now.draft, now.conflict], [draft, other])
})

test('Undo and an independent deletion beside it still merge', () => {
  const first = '- Book tickets\n- Stretch\n- Run', sent = '- Stretch\n- Run'
  const mine = synced('a.md', first + '\n', { draft: first, sent: ['#' + sent + '\n'] })
  const other = version('- Book tickets\n- Run\n')
  const now = received(mine, other, { open: false, retry: sent })
  assert.deepEqual([now.draft, now.raw, now.conflict], [null, other.text, undefined])
})

test('back to the old text while there is something to choose', () => {
  for (const conflict of ['gone' as const, version('b\n')]) {
    const asked = synced('a.md', 'a\n', { draft: 'mine', conflict })
    const [back] = edited(asked, { text: 'a', at: 5, from: asked }, id, none)
    assert.deepEqual([back.draft, back.conflict, isWaiting(back)], ['a', conflict, true])
    // The next list changes nothing about it.
    assert.equal(removed(back)!.draft, 'a')
    assert.deepEqual([received(back, version('c\n')).draft, received(back, version('c\n')).conflict], ['a', version('c\n')])
    // It goes to the trash with these words, and nobody has chosen yet.
    assert.equal(discarded(back, 9)!.draft, 'a')
    // The server has just this text again, so there is nothing left to choose.
    for (const over of [received(back, version('a\n')), settled(back)]) assert.deepEqual([over.draft, over.conflict], [null, undefined])
  }
  const asked = synced('a.md', 'a\n', { draft: 'mine', conflict: version('b\n') })
  const [same] = edited(asked, { text: 'b', at: 5, from: asked }, id, none)
  assert.deepEqual([same.base, same.draft, same.conflict], ['#b\n', null, undefined])
})

test('emptied and put in the trash while a save is under way', () => {
  const start = synced('a.md', 'a\n')
  assert.equal(discarded({ ...start, draft: ' ' }, 5)!.draft, null)
  const asked = sending({ ...start, draft: 'b' }, '#b\n')
  const [empty] = edited(asked, { text: '', at: 5, from: asked }, id, none)
  const kept = discarded(empty, 5)!
  // The trash gets the last words, not the ones before them.
  for (const note of [accepted(kept, '#b\n', 'b\n'), received(kept, version('b\n'))]) {
    assert.deepEqual([note.base, note.raw, note.draft, note.trashed], ['#b\n', 'b\n', '', 5])
    const back = untrashed(note, 6)
    assert.deepEqual([back.base, textOf(back), back.draft, back.trashed], ['#b\n', 'b', null, undefined])
  }
  // What Undo shows stays, whatever the late answer says.
  const stays = (note: Note) => assert.deepEqual([note.base, textOf(note), note.draft, note.trashed], ['#b\n', 'a', 'a', undefined])
  stays(accepted(untrashed(kept, 6), '#b\n', 'b\n'))
  stays(received(untrashed(kept, 6), version('b\n'), { saved: '#b\n' })) // the receipt confirms the earlier save
  for (const now of [6, 5 + TRASH_DELAY]) {
    const waiting = received(untrashed(kept, now), version('b\n'))
    assert.deepEqual([textOf(waiting), waiting.conflict], ['a', version('b\n')])
  }
})

test('a matching edit can arrive before Undo reaches storage', () => {
  const task = '- [ ] Buy tickets', done = '- [x] Buy tickets'
  for (const [old, sent, mine, ask] of [
    [task, done, task, true],
    ['Call Jo', 'Call', 'Call Jo later', true],
    ['A\nB', 'A', 'A\nB\nC', true],
    ['a', 'a little', 'a little longer', false],
    [task + '\nCall Jo', done + '\nCall Jo', done + '\nCall Sam', false],
    ['A\nB', 'A\nAdded\nB', 'A\nAdded\nB later', false],
  ] as const) {
    const other = version(sent + '\n')
    const note = sending(synced('a.md', old + '\n', { draft: sent }), other.hash)
    const edit = { from: note, text: mine, at: 3 }
    const reply = (note: Note) => accepted(note, other.hash, other.text, 2, false)
    for (const next of [
      received({ ...note, draft: mine }, other), reply({ ...note, draft: mine }),
      edited(reply(note), edit, id, none)[0], edited(received(note, other), edit, id, none)[0],
    ]) assert.deepEqual([next.draft, !!next.conflict], [mine, ask], mine)
    assert.equal(edited(accepted(note, other.hash, other.text), edit, id, none)[0].conflict, undefined)
  }
})

test('a matching edit in the trash cannot turn Undo into an overwrite', () => {
  const note = sending(synced('a.md', 'a\n', { draft: 'b' }), '#b\n')
  const kept = discarded({ ...note, draft: 'a' }, 4)!
  for (const next of [accepted(kept, '#b\n', 'b\n', 5, false), received(kept, version('b\n'))]) {
    assert.ok(next.conflict)
    assert.equal(next.draft, 'a')
    assert.equal(isDue(untrashed(next, 6), 7), false)
  }
})

test('a draft that the server will never take', () => {
  // Something else has its name now, so it is a new note, and the owner can give it another.
  const note = refuse(synced('a.md', 'a\n', { draft: 'mine', trashed: 5, sent: ['x'] }), 'path')
  assert.deepEqual([note.trashed, note.draft, note.base, note.refused, isDue(note, 1e9)], [undefined, 'mine', null, 'path', false])
  // It can be made shorter, and then it is still the same note.
  const long = refuse(synced('a.md', 'a\n', { draft: 'mine', trashed: 5 }), 'text')
  assert.deepEqual([long.trashed, long.draft, long.base, long.refused], [undefined, 'mine', '#a\n', 'text'])
})

test('the clock was ahead when a note went to the trash', () => {
  const note = synced('a.md', 'a', { trashed: 90_000_000 })
  assert.equal(isDue(note, 1000), true) // or it would stay on the server until tomorrow
  assert.equal(untrashed(note, 1000).base, null) // the server may have been asked
  assert.equal(isDue({ ...note, trashed: 500 }, 1000), false)
})

test('nobody knows what is in a folder that the server cannot read', () => {
  const [inside, beside, moved] = [synced('Dark/Deep/a.md', 'a'), synced('Darker.md', 'b'), synced('Dark/c.md', 'c')]
  const plan = compare([{ path: 'New.md', hash: '#c', modified: 1 }], ['Dark/'], [inside, beside, moved])
  assert.deepEqual([plan.gone, plan.moved, plan.fetch], [[beside.id], [], [{ path: 'New.md', hash: '#c', modified: 1 }]])
})

test('taken back while nobody knows whether the server has it in the trash', () => {
  const note = synced('a.md', 'a\r\n', { trashed: 1000 })
  const soon = untrashed(note, 1001)
  assert.deepEqual([soon.base, soon.draft, soon.trashed], [note.base, null, undefined])
  const late = untrashed(note, 1000 + TRASH_DELAY)
  assert.deepEqual([late.base, bytesOf(late), late.trashed, isDue(late, 0)], [null, 'a\r\n', undefined, true])
  assert.equal(removed(late), late, 'the answer comes after all')
  const [listed] = [{ path: 'a.md', hash: note.base!, modified: 1 }]
  assert.deepEqual(compare([listed], [], [late]).clash, [])
  const there = received(late, version('a\r\n'))
  assert.deepEqual([there.base, there.draft, there.sent, there.conflict], [note.base, null, undefined, undefined])
})

test('a choice is only for what was seen', () => {
  const note = synced('a.md', 'a\n', { draft: 'mine', conflict: version('b\n') })
  assert.equal(seen(structuredClone(note), note), true)
  assert.equal(seen({ ...note, draft: 'more' }, note), false)
  assert.equal(seen({ ...note, conflict: version('c\n') }, note), false)
  assert.equal(seen({ ...note, conflict: 'gone' }, note), false)
  assert.equal(seen({ ...note, path: 'b.md' }, note), false)
})

test('the owner says where a removed note is now', () => {
  const note = removed(synced('a.md', 'a\n', { draft: 'mine' }), 'b.md')!
  assert.deepEqual([note.path, note.place], ['a.md', 'b.md'])
  assert.equal(removed(note)!.place, 'b.md', 'the next list does not tell it again')
  const there = joined(note, synced('b.md', 'a\n'))!
  assert.deepEqual([there.id, there.path, there.base, there.draft, there.conflict, there.place], [note.id, 'b.md', '#a\n', 'mine', undefined, undefined])
  assert.equal(joined({ ...note, draft: 'a' }, synced('b.md', 'a\n'))!.draft, null)
  // It was changed there since, or it is another one.
  assert.equal(joined(note, synced('b.md', 'c\n')), null)
  assert.equal(joined(note, synced('c.md', 'a\n')), null)
  // Something is being done with that one here.
  for (const more of [{ draft: 'x' }, { trashed: 5 }, { conflict: 'gone' as const }]) assert.equal(joined(note, synced('b.md', 'a\n', more)), null)
})

test('choosing a version', () => {
  const note = synced('a.md', 'a\r\n', { draft: 'mine', conflict: version('b\r\n') })
  const [mine] = resolved(note, 'mine', id, none, 7)
  assert.deepEqual([mine!.base, bytesOf(mine!), mine!.conflict], ['#b\r\n', 'mine\r\n', undefined])
  const [theirs, nothing] = resolved(note, 'theirs', id, none, 7)
  assert.deepEqual([theirs!.draft, theirs!.raw, nothing], [null, 'b\r\n', undefined])
  const [left, right] = resolved(note, 'both', id, () => ['Trips/A.markdown', 'Old/a-2.md'], 7) // these keep the links to them
  assert.deepEqual([left!.raw, right!.path, textOf(right!)], ['b\r\n', 'a-3.md', 'mine'])
  assert.equal(bytesOf(right!), 'mine\r\n')
})

test('a second note gets a name that fits in the same folder', () => {
  assert.equal(freeName('a/Tide.md', ['b/Tides.md']), 'a/Tide.md')
  assert.equal(freeName('a/Tide.MD', ['b/tide.markdown', 'tide-2.md']), 'a/Tide-3.MD')
  assert.equal(freeName('J\u030c.md', ['\u01f0.md', 'j\u030c-2.md']), 'J\u030c-3.md') // only the small one is also a single letter
  const long = 'a/' + '🌊'.repeat(62) + 'abcd.md' // 255 bytes
  assert.equal(freeName(long, []), long)
  assert.equal(freeName(long, [long]), 'a/' + '🌊'.repeat(62) + 'ab-2.md')
  const waves = 'a/' + '🌊'.repeat(63) + '.md'
  assert.equal(freeName(waves, [waves]), 'a/' + '🌊'.repeat(62) + '-2.md')
  // A path has 3000 bytes at most, and here one is left for the name.
  const deep = ('d'.repeat(249) + '/').repeat(11) + 'p'.repeat(245) + '/'
  assert.equal(freeName(deep + 'a.md', [deep + 'a.md', 'b/0.md']), deep + '1.md')
  const full = Array.from({ length: 36 }, (_, i) => i.toString(36) + '.md')
  assert.equal(freeName(deep + 'a.md', full), deep + '10.md') // too long, so the server says no
})

test('the trash waits a little and an emptied note is not sent', () => {
  const note = synced('a.md', 'a\n', { trashed: 1000 })
  assert.equal(isDue(note, 1000 + TRASH_DELAY - 1), false)
  assert.equal(isDue(note, 1000 + TRASH_DELAY), true)
  assert.equal(isDue(synced('a.md', 'a\n', { draft: ' ' }), 0), false)
  // Somebody changed it after it was put in the trash here.
  assert.equal(received(note, version('b\n')).trashed, undefined)
})

test('comparing with the list', () => {
  const same = synced('same.md', 'same')
  const older = synced('older.md', 'older')
  const gone = synced('gone.md', 'gone')
  const moved = synced('from.md', 'moved')
  const hidden = synced('hidden.md', 'hidden')
  const clash = { ...newNote(id(), 'clash.md', 'x', 1) }
  const own = { ...newNote(id(), 'own.md', 'x', 1), sent: ['#own'] }
  const listed = [
    { path: 'same.md', hash: '#same', modified: 1 }, { path: 'older.md', hash: '#newer', modified: 1 },
    { path: 'to.md', hash: '#moved', modified: 1 }, { path: 'new.md', hash: '#new', modified: 1 },
    { path: 'clash.md', hash: '#other', modified: 1 }, { path: 'own.md', hash: '#own', modified: 1 },
  ]
  const plan = compare(listed, ['hidden.md'], [same, older, gone, moved, hidden, clash, own])
  assert.deepEqual(plan.fetch, [listed[1], listed[3], listed[4], listed[5]])
  assert.deepEqual(plan.gone, [gone.id])
  assert.deepEqual(plan.moved, [{ id: moved.id, ...listed[2], sure: false }])
  assert.deepEqual(plan.clash, [clash.id])
  assert.deepEqual(plan.over, [])
})

test('a list from an older one and what is different since', () => {
  const [a, b, c] = ['0000000a', '0000000b', 'ffffffff'].map((hash, i) => ({ path: i + '.md', hash: hash + '0'.repeat(56), modified: i }))
  const changed = { ...b, hash: c.hash }
  assert.deepEqual(whole([a, b], [changed, c], ['0.md', 'never here.md'], 2 * 0xffffffff), [changed, c])
  assert.equal(whole([a, b], [changed, c], [], 2 * 0xffffffff), null)
  assert.equal(whole('[', [c], [], 0xffffffff), null)
})

test('a folder that was moved elsewhere, with notes that have the same text', () => {
  const listed = ['New/a/index.md', 'New/b/index.md', 'New/x.md', 'New/y.md', 'New/z.md'].map(path => ({ path, hash: '#same', modified: 1 }))
  const notes = ['Old/b/index.md', 'Old/a/index.md', 'Old/x.md', 'Old/y.md', 'Other/w.md'].map(path => synced(path, 'same'))
  const plan = compare(listed, [], notes)
  assert.deepEqual(plan.moved.map(one => one.path), ['New/b/index.md', 'New/a/index.md', 'New/x.md', 'New/y.md', 'New/z.md'])
  const two = compare(listed.slice(2, 4), [], [synced('Old/q.md', 'same', { draft: 'mine' })])
  assert.deepEqual([two.moved.length, two.gone.length], [0, 1]) // it could be either
})

test('each copy can move only once, and equal endings stay ambiguous', () => {
  const listed = ['New/North/Map.md', 'New/South/Map.md', 'New/Log.md'].map(path => ({ path, hash: '#', modified: 1 }))
  const notes = ['Old/Map.md', 'Old/North/Map.md', 'Other/Map.md', 'Old/Log.md', 'Last/Log.md'].map(path => synced(path, ''))
  const { gone, moved, fetch } = compare(listed, [], notes)
  assert.deepEqual(gone, [notes[0].id, notes[4].id])
  assert.deepEqual(moved, listed.map((one, i) => ({ ...one, id: notes[i + 1].id, sure: false })))
  assert.deepEqual(fetch, [])
})

test('a window that did not hear that a note may have moved', () => {
  const before = synced('from.md', 'a\n')
  const guessed = followed(before, { path: 'to.md', sure: false })!
  assert.deepEqual([guessed.id, guessed.path, guessed.draft], [before.id, 'to.md', null])
  const write = (stored: Note, from: Note) => edited(stored, { text: 'mine', at: 5, from }, id, none)
  for (const stored of [guessed, received(guessed, version('b\n')), { ...write(guessed, guessed)[0], draft: 'other' }]) {
    const [there, mine] = write(stored, before)
    assert.equal(there, stored)
    assert.notEqual(mine.id, before.id)
    assert.deepEqual([mine.path, mine.base, mine.draft, mine.conflict, mine.place], ['from.md', '#a\n', 'mine', 'gone', 'to.md'])
  }
  // Who has seen where it is now writes there.
  assert.deepEqual(write(guessed, guessed).map(note => [note.id, note.path, note.draft]), [[before.id, 'to.md', 'mine']])
  // The owner did ask for this move, so the words go along.
  assert.deepEqual(write(followed(before, { path: 'to.md', sure: true })!, before).map(note => [note.id, note.path, note.draft]), [[before.id, 'to.md', 'mine']])
})

test('the first few words can match another note without the rest belonging to it', () => {
  const monday = synced('Monday.md', 'template\n')
  const tuesday = received(followed(monday, { path: 'Tuesday.md', sure: false })!, version('template!\n'))
  const [there, copy] = edited(tuesday, { text: 'template!', at: 10, from: monday }, id, none)
  const from = copy ?? there
  const [next] = edited(from, { text: 'template! for Monday', at: 11, from }, id, none)
  assert.deepEqual([next.path, next.draft, next.conflict], ['Monday.md', 'template! for Monday', 'gone'])
  assert.equal(there, tuesday)
})

test('words in a note only go to another place if this device moved it there', () => {
  const listed = [{ path: 'to.md', hash: '#a', modified: 1 }]
  const after = (more: Partial<Note>, moving?: Move) => {
    const note = synced('from.md', 'a', more)
    const { moved: [one], gone } = compare(listed, [], [note], moving)
    const next = one ? followed(note, one) : removed(note)
    return [gone.length, next && next.path, next?.conflict, next?.place]
  }
  const move = { from: 'from.md', to: 'to.md' }
  assert.deepEqual(after({}), [0, 'to.md', undefined, undefined])
  assert.deepEqual(after({ draft: 'mine' }), [0, 'from.md', 'gone', 'to.md'])
  assert.deepEqual(after({ draft: 'mine' }, move), [0, 'to.md', undefined, undefined])
  assert.deepEqual(after({ draft: 'mine' }, { from: 'from.md', to: 'other.md' }), [0, 'from.md', 'gone', 'to.md'])
  assert.deepEqual(after({ draft: 'mine', trashed: 5 }), [0, 'from.md', 'gone', 'to.md'])
  assert.deepEqual(after({ draft: 'mine', trashed: 5 }, move), [0, 'to.md', undefined, undefined])
  assert.deepEqual(after({ trashed: 5 }), [1, null, undefined, undefined])
  // In a folder, each note has its own place, also if they all have the same text.
  const all = ['New/a.md', 'New/b/a.md', 'c.md'].map(path => ({ path, hash: '#a', modified: 1 }))
  const notes = ['Old/b/a.md', 'Old/a.md'].map(path => synced(path, 'a', { draft: path }))
  assert.deepEqual(compare(all, [], notes, { from: 'Old', to: 'New' }).moved,
    [{ id: notes[0].id, ...all[1], sure: true }, { id: notes[1].id, ...all[0], sure: true }])
})

test('two windows can have the same revision of a removed note with different words', () => {
  const first = synced('one.md', 'one\n')
  const later = received(first, version('one two\n'))
  const [back] = edited(undefined, { from: first, text: 'one and a half', at: 10 }, id, none)
  assert.equal(back.rev, later.rev)
  const both = edited(back, { from: later, text: 'one two three', at: 11 }, id, () => ['one.md'])
  assert.deepEqual(both.map(textOf), ['one and a half', 'one two three'])
})
