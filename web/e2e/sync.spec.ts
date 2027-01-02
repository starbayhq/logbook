import { createHash } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { AUTOSAVE, command, ENTRY, expect, field, finishAutosave, hold, holdFile, holdNotes, kept, newNote, readAll, safari, saveOffline, status, stopClock, test, wake, type Harbor } from './harbor.ts'

/** How many notes there are in each list that the server sends to this page. The last one can come while the page closes. */
function listed(page: Page): number[] {
  const all: number[] = []
  page.on('response', answer => {
    if (answer.url().endsWith('/api/notes') && answer.status() === 200) answer.json().then(({ notes }) => all.push(notes.length), () => {})
  })
  return all
}

test('an entry becomes a file', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  await page.keyboard.type('Harbor launch moved to Friday\nAsk Sam')
  await expect(status(page)).toHaveText('Synced')
  const [file] = harbor.files()
  expect(file).toMatch(/^Logs\/\d{4}-\d\d-\d\d-\d{6}\.md$/)
  expect(harbor.read(file)).toBe('Harbor launch moved to Friday\nAsk Sam\n')
  const save = hold(harbor, '/api/save')
  await page.keyboard.type('!')
  expect(await page.locator('.sync').textContent()).not.toBe('Synced')
  save.go()
  await expect.poll(() => harbor.read(file)).toBe('Harbor launch moved to Friday\nAsk Sam!\n')
  expect(harbor.files()).toHaveLength(1)
})

test('visiting makes no files', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  await newNote(page)
  await page.keyboard.type('x')
  await page.keyboard.press('Backspace')
  await expect(status(page)).toHaveText('')
  await page.waitForTimeout(300)
  await page.reload() // closed on an empty page
  await expect(page.locator('.sync')).toHaveText('Synced')
  await expect(page.locator('.row')).toHaveCount(0)
  await page.keyboard.type('y')
  await page.keyboard.press('Backspace')
  await newNote(page)
  await page.waitForTimeout(1500)
  // A letter that was there while the app synced went out, and then to the trash.
  await expect.poll(() => harbor.files().filter(file => !file.startsWith('trash/')), { timeout: 15_000 }).toEqual([])
  await expect(page.locator('.row')).toHaveCount(0)
})

test('writing without a connection, and the app is killed', async ({ persistent: harbor }) => {
  // Signed in some time ago. Chrome takes half a minute to write a new cookie down.
  const before = await harbor.device('phone')
  await before.signIn()
  await before.readyOffline()
  await before.context.close()
  harbor.wire = 'cut'
  const first = await harbor.device('phone')
  await first.page.goto('/log')
  await expect(field(first.page)).toBeFocused()
  await first.page.keyboard.type('Written in a tunnel\n67 miles to km')
  await expect(status(first.page)).toHaveText('Saved on device')
  await first.killed()

  const second = await harbor.device('phone')
  await second.page.goto('/log')
  await expect(field(second.page)).toHaveValue('Written in a tunnel\n67 miles to km')
  await expect(status(second.page)).toHaveText('Saved on device')
  await expect(second.page.locator('.hint')).toHaveText('107.83 km')
  await field(second.page).press('Control+End')
  await second.page.keyboard.type('\nand after it')
  expect(harbor.files()).toEqual([])

  harbor.wire = 'fine'
  await expect(status(second.page)).toHaveText('Synced', { timeout: 18_000 }) // without any hint that the connection is back
  expect(harbor.files()).toHaveLength(1)
  expect(harbor.read(harbor.files()[0])).toBe('Written in a tunnel\n67 miles to km\nand after it\n')
})

test('the waiting dots catch up between saves while a new note is written', async ({ harbor }) => {
  const { laptop, page } = await harbor.signedIn()
  await laptop.readyOffline()
  harbor.cut()
  const notes = ['Boat', 'Pier', 'Tide', 'Crew']
  for (const text of notes) {
    await newNote(page)
    await page.keyboard.type(text)
    await expect(status(page)).toHaveText('Saved on device')
  }
  await page.reload()
  await expect(page.locator('.row .dot')).toHaveCount(4)
  const other = await laptop.window()
  await expect(other.locator('.row .dot')).toHaveCount(4)
  const resume = Promise.withResolvers<void>()
  let sent = 0
  harbor.before = url => {
    if (url === '/api/save' && ++sent > 1) return resume.promise
  }
  harbor.wire = 'fine'
  try {
    await wake(page)
    await expect.poll(() => sent).toBe(2)
    for (const view of [page, other]) await expect(view.locator('.row .dot')).toHaveCount(3)
    await newNote(other)
    await other.keyboard.type('Arrived')
    await expect(other.locator('.row .dot')).toHaveCount(4)
  } finally { resume.resolve() }
  for (const view of [page, other]) {
    await expect(view.locator('.sync')).toHaveText('Synced')
    await expect(view.locator('.row .dot')).toHaveCount(0)
  }
  expect(harbor.files().map(path => harbor.read(path)).sort()).toEqual([...notes, 'Arrived'].map(text => text + '\n').sort())
})

test('closing before a full device can say no warns about the last words', async ({ harbor }) => {
  test.skip(safari, 'WebKit does not show a beforeunload dialog here.')
  harbor.write(ENTRY, 'one\n')
  const { page } = await harbor.signedIn()
  await field(page).click()
  const left = Promise.race([
    page.waitForEvent('dialog').then(async dialog => { await dialog.dismiss(); return dialog.type() }),
    page.waitForEvent('load').then(() => 'reloaded'),
  ])
  await field(page).evaluate((box: HTMLTextAreaElement) => {
    const full = () => { throw new DOMException('No room', 'QuotaExceededError') }
    IDBObjectStore.prototype.put = Storage.prototype.setItem = full
    box.value = 'one last thought'
    box.dispatchEvent(new InputEvent('input', { bubbles: true }))
    location.reload() // in the same turn, before the database answers
  }).catch(() => {})
  expect(await left).toBe('beforeunload')
  await expect(field(page)).toHaveValue('one last thought')
  for (const one of [status(page), footer(page)]) await expect(one).toHaveText('Not saved')
})

test('the last letters are there when the page goes away while they are typed', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  let all = ''
  // Before the first write, in the middle of one, and after it.
  for (const pause of [0, 1, 3, 8, 20, 60]) {
    const back = page.waitForEvent('load') // Safari's engine goes on in the old page for a moment
    await field(page).evaluate(async (box: HTMLTextAreaElement, pause) => {
      const type = (letters: string) => { box.setRangeText(letters, box.value.length, box.value.length, 'end'); box.dispatchEvent(new InputEvent('input', { bubbles: true })) }
      type('H')
      await new Promise(resolve => setTimeout(resolve, pause))
      for (const letter of 'alf a thought. ') type(letter)
      location.reload()
    }, pause).catch(() => {}) // the page went away
    await back
    all += 'Half a thought. '
    await expect(field(page)).toHaveValue(all)
    await expect(page.locator('.row')).toHaveCount(1)
    expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('logbook.left')))).toEqual([])
  }
  await expect(status(page)).toHaveText('Synced')
  expect(harbor.files().map(file => harbor.read(file))).toEqual([all + '\n'])
})

for (const hidden of [false, true]) test(`words typed before all notes were read are ${hidden ? 'sent when the window is hidden by then' : 'there when the page goes away'}`, async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  await page.keyboard.type('One')
  await expect(status(page)).toHaveText('Synced')
  await holdNotes(page)
  await page.reload()
  await expect(field(page)).toHaveValue('One')
  await expect(page.getByRole('button', { name: 'Write your first entry' })).toHaveCount(0)
  await field(page).press('Control+End')
  await page.keyboard.type(' and two')
  if (hidden) {
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden' })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await readAll(page, 'notes')
    await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('logbook.left')))).toEqual([]) // they are in the note
    expect(harbor.read(harbor.files()[0])).toBe('One\n')
  } else {
    await page.reload()
    await expect(field(page)).toHaveValue('One and two')
  }
  await readAll(page)
  await expect.poll(() => harbor.files().map(file => harbor.read(file))).toEqual(['One and two\n'])
})

test('a line break in Quick Log starts an entry even before the logs arrive', async ({ harbor }) => {
  harbor.write(ENTRY, 'earlier\n')
  harbor.write('Pier.md', 'a note\n')
  const { laptop, page } = await harbor.signedIn('/note/Pier.md') // the last page was not a log
  await laptop.smallWindows()
  await holdNotes(page)
  await page.goto('/log?small')
  await expect(field(page)).toBeFocused()
  await page.keyboard.press('Enter')
  await readAll(page)
  await expect(page.locator('.row')).toContainText('earlier')
  await page.keyboard.type('a thought')
  await expect(status(page)).toHaveText('Synced')
  expect(harbor.read(ENTRY)).toBe('earlier\n')
  const added = harbor.files().filter(path => path !== ENTRY && path !== 'Pier.md')
  expect(added.map(path => harbor.read(path))).toEqual(['\na thought\n'])
})

test('what a window left does not come back over what was written later', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  await page.keyboard.type('One')
  await expect(status(page)).toHaveText('Synced')
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = () => { throw new DOMException('Full', 'QuotaExceededError') }
    addEventListener('room', () => { IDBObjectStore.prototype.put = put })
  })
  await page.keyboard.type(' two')
  await expect(status(page)).toHaveText('Not saved')
  await page.evaluate(() => dispatchEvent(new Event('pagehide')))
  await page.waitForTimeout(300) // the window stays after all
  await page.evaluate(() => dispatchEvent(new Event('room')))
  await page.keyboard.type(' three')
  await expect(status(page)).toHaveText('Synced', { timeout: 10_000 })
  await page.reload()
  await expect(field(page)).toHaveValue('One two three')
  await expect(status(page)).toHaveText('Synced')
})

test('what a window left while the device was full becomes one note, and only once', async ({ harbor }) => {
  harbor.write('Logs/2026-12-01-080000.md', 'start\n')
  const laptop = await harbor.device()
  await laptop.context.addInitScript(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if (window.name === 'full' && this.name === 'notes') throw new DOMException('No room', 'QuotaExceededError')
      return put.apply(this, args)
    }
  })
  const a = await laptop.signIn()
  const b = await laptop.window()
  await expect(field(b)).toHaveValue('start')
  await laptop.readyOffline()
  harbor.cut()
  await b.evaluate(() => { window.name = 'full' })
  await field(b).fill('start and more here')
  await expect(status(b)).toHaveText('Not saved')
  await field(a).fill('start and more there')
  await expect(status(a)).toHaveText('Saved on device')
  await b.reload() // it takes over what it left, and has no room for it yet
  await expect(status(b)).toHaveText('Not saved')
  await b.evaluate(() => { window.name = '' })
  await expect(status(b)).toHaveText('Saved on device') // if the server had the other words by now, the owner would be asked
  const files = () => harbor.files().map(file => harbor.read(file)).sort()
  harbor.wire = 'fine'
  await expect.poll(files, { timeout: 20_000 }).toEqual(['start and more here\n', 'start and more there\n'])
  const c = await laptop.window()
  await expect(c.locator('.sync')).toHaveText('Synced')
  await expect(c.locator('.row')).toHaveCount(2)
  expect(await c.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('logbook.left')))).toEqual([])
  expect(files()).toHaveLength(2)
})

test('what a window left and nobody can read does not keep Logbook from starting', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  await page.evaluate(() => ['{', 'null', '[{"id":"a","text":"x"}]'].forEach((value, i) => localStorage.setItem('logbook.left.' + i, value)))
  await page.reload()
  await page.locator('main').waitFor()
  await page.keyboard.type('Still here')
  await expect(status(page)).toHaveText('Synced')
})

test('a file that another program changes shows up by itself', async ({ harbor }) => {
  harbor.write(ENTRY, 'start\n')
  const { page } = await harbor.signedIn()
  await expect.poll(() => harbor.waits).toBe(1)
  harbor.write(ENTRY, 'from an editor\n')
  await expect(field(page)).toHaveValue('from an editor')
  // What is being typed stays, whatever comes in.
  await field(page).press('Control+End')
  await page.keyboard.type('x')
  harbor.write(ENTRY, 'theirs\n')
  for (let i = 0; i < 39; i++) { await page.keyboard.type('x'); await page.waitForTimeout(50) }
  await expect(status(page)).toHaveText('Needs review')
  await expect(field(page)).toHaveValue('from an editor' + 'x'.repeat(40))
  expect(harbor.read(ENTRY)).toBe('theirs\n')
})

const turn = (page: Page, state: string) => page.evaluate(state => {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true })
  document.dispatchEvent(new Event('visibilitychange'))
}, state)

test('one window waits for all, and none that is hidden', async ({ harbor }) => {
  harbor.write(ENTRY, 'start\n')
  const { laptop, page: a } = await harbor.signedIn()
  const b = await laptop.window('/log')
  await expect.poll(() => harbor.waits).toBe(1)
  await a.waitForTimeout(1000)
  expect(harbor.waits).toBe(1)
  await turn(a, 'hidden')
  await expect.poll(() => harbor.waits).toBe(1) // the other one took over
  // A frozen window still hears of a change. Reading it before it wakes would block the next write.
  await a.evaluate(() => document.dispatchEvent(new Event('freeze')))
  await field(b).fill('next')
  await expect.poll(() => harbor.read(ENTRY)).toBe('next\n')
  expect(await field(a).inputValue()).toBe('start')
  let checked = false
  a.on('request', request => { if (request.url().endsWith('/api/notes')) checked = true })
  await a.evaluate(() => document.dispatchEvent(new Event('resume')))
  await expect(field(a)).toHaveValue('next')
  await turn(b, 'hidden')
  await expect.poll(() => harbor.waits).toBe(0)
  await a.waitForTimeout(1000)
  expect(harbor.waits).toBe(0)
  expect(checked).toBe(false) // still hidden, it only needed what the other window wrote here
  await turn(b, 'visible')
  await expect.poll(() => harbor.waits).toBe(1)
})

test('waiting starts again after a cut and after a restart', async ({ harbor }) => {
  harbor.write(ENTRY, 'start\n')
  const laptop = await harbor.device()
  await laptop.page.clock.install()
  const page = await laptop.signIn()
  await expect.poll(() => harbor.waits).toBe(1)
  let asked = 0
  page.on('request', () => { asked++ })
  harbor.cut()
  await expect(page.locator('.sync')).toHaveText('No connection')
  await page.clock.runFor(4000)
  expect(asked).toBeLessThan(6)
  harbor.wire = 'fine'
  await page.clock.fastForward(8000)
  await expect(page.locator('.sync')).toHaveText('Synced', { timeout: 10_000 })
  await expect.poll(() => harbor.waits).toBe(1)

  await harbor.restart()
  await expect.poll(() => harbor.waits, { timeout: 10_000 }).toBe(1)
  harbor.write(ENTRY, 'after it\n')
  await expect(field(page)).toHaveValue('after it')
  await expect(page.locator('.sync')).toHaveText('Synced')
})

test('after a quiet spell two edits arrive together, then the listener rests', async ({ harbor }) => {
  const key = harbor.agent('pilot')
  const laptop = await harbor.device()
  await laptop.page.clock.install()
  const page = await laptop.signIn('/')
  await expect.poll(() => harbor.waits).toBe(1)
  await stopClock(page)
  let waits = 0
  harbor.before = path => { if (path === '/api/wait') waits++ }
  for (const name of ['Pier', 'Crew']) {
    await harbor.use(key, 'write', { path: name + '.md', text: 'x' })
    await expect.poll(async () => {
      await page.clock.runFor(1) // let a scheduled sync start, without passing the half-second pause
      return page.locator('.row .name').allTextContents()
    }, { intervals: [20, 50, 100] }).toContain(name)
  }
  expect(waits).toBe(1)
  await page.clock.fastForward(500)
  await expect.poll(() => harbor.waits).toBe(1)
})

test('a proxy that changes every tag does not keep a device asking', async ({ harbor }) => {
  const laptop = await harbor.device()
  await laptop.page.clock.install()
  let asked = 0
  harbor.before = (path, _, reply) => {
    if (path === '/api/wait') reply.writeHead(204, { etag: `"${asked++}"` }).end()
  }
  const checked = laptop.page.waitForResponse(r => asked === 2 && r.url().endsWith('/api/notes'))
  const page = await laptop.signIn()
  await checked // the first change might have been undone
  await page.clock.fastForward(4000)
  await page.evaluate(() => navigator.locks.request('logbook.wait', () => {})) // any third request has finished
  expect(asked).toBe(2)
})

test('a change that was undone before this device asked for it does not end the waiting', async ({ harbor }) => {
  const key = harbor.agent('pilot')
  const { page } = await harbor.signedIn('/')
  const names = page.locator('.row .name')
  await expect.poll(() => harbor.waits).toBe(1)
  const { asked, go } = hold(harbor, '/api/notes')
  await harbor.use(key, 'write', { path: 'Pier.md', text: 'x' })
  await asked
  await harbor.discard(key, 'Pier.md')
  go()
  await expect.poll(() => harbor.waits).toBe(1)
  // The list becomes what it was once more, and the next change is still seen at once.
  await harbor.use(key, 'write', { path: 'Crew.md', text: 'x' })
  await expect(names).toHaveText(['Crew'])
  await harbor.discard(key, 'Crew.md')
  await expect(names).toHaveCount(0)
  await harbor.use(key, 'write', { path: 'Oak.md', text: 'x' })
  await expect(names).toHaveText(['Oak'])
})

for (const how of ['closed', 'frozen']) test(`a save from a ${how} window cannot arrive over an undo`, async ({ harbor }) => {
  harbor.write(ENTRY, 'original\n')
  const { laptop, page } = await harbor.signedIn('/log')
  const { asked, go } = hold(harbor, '/api/save')
  let other: Page
  try {
    await field(page).fill('intermediate')
    await page.keyboard.press('Control+s')
    await asked
    harbor.before = () => {} // only the first save is late
    // Open it after the request starts, or it can send the save we mean to freeze.
    other = await laptop.window()
    await expect(field(other)).toHaveValue('intermediate')
    await field(other).fill('original')
    await expect(status(other)).toHaveText('Saved on device')
    if (how === 'closed') await page.close()
    else await page.evaluate(() => document.dispatchEvent(new Event('freeze')))
    await other.keyboard.press('Control+s')
    await expect(status(other)).toHaveText('Synced')
    expect(harbor.saves.at(-1)?.text).toBe('original\n')
  } finally { go() }
  if (how === 'closed') await expect.poll(() => harbor.saves.at(-1)?.text).toBe('intermediate\n')
  else {
    await page.evaluate(() => document.dispatchEvent(new Event('resume')))
    await expect(field(page)).toHaveValue('original')
    await expect(status(page)).toHaveText('Synced')
  }
  await other.reload()
  await expect(status(other)).toHaveText('Synced')
  expect(harbor.read(ENTRY)).toBe('original\n')
  await expect(field(other)).toHaveValue('original')
})

test('after a restart only the latest draft goes to the server', async ({ harbor }) => {
  harbor.write(ENTRY, 'crew\n\nrope\n')
  const agent = harbor.agent('pilot')
  const { page } = await harbor.signedIn('/log')
  const { asked, go } = hold(harbor, '/api/save')
  try {
    await field(page).fill('crew\n\nrope and a lamp')
    await page.keyboard.press('Control+s')
    await asked
    await harbor.restart()
    await field(page).fill('crew\n\nrope and a sail')
    await expect(status(page)).toHaveText('Saved on device')
    expect(await harbor.use(agent, 'edit', { path: ENTRY, edits: [{ find: 'crew', replace: 'three people' }] })).toContain('Changed')
  } finally { go() }
  await expect(status(page)).toHaveText('Synced')
  expect(harbor.saves[1].text).toBe('crew\n\nrope and a sail\n')
  expect(harbor.read(ENTRY)).toBe('three people\n\nrope and a sail\n')
  await expect(field(page)).toHaveValue('three people\n\nrope and a sail')
})

test('the server saves, but its answers get lost', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  harbor.wire = 'lose answers'
  await page.keyboard.type('one')
  await expect.poll(() => harbor.files().length).toBe(1)
  await page.keyboard.type(' two')
  await expect.poll(() => harbor.saves.length, { timeout: 15_000 }).toBeGreaterThan(1)
  await page.keyboard.type(' three')
  await page.waitForTimeout(300)
  harbor.wire = 'fine'
  await wake(page)
  await expect(status(page)).toHaveText('Synced')
  expect(harbor.files()).toHaveLength(1)
  expect(harbor.read(harbor.files()[0])).toBe('one two three\n')
  await expect(field(page)).toHaveValue('one two three')
  await expect(page.locator('.row')).toHaveCount(1)
})

test('two devices at the same time: nothing is lost', async ({ harbor }) => {
  const path = 'Logs/2026-12-01-080000.md'
  harbor.write(path, 'start\n')
  const [laptop, phone] = await Promise.all([harbor.device('laptop'), harbor.device('phone')])
  const [a, b] = await Promise.all([laptop.signIn(), phone.signIn()])
  await field(a).press('Control+End')
  await field(b).press('Control+End')
  const saves = hold(harbor, '/api/save')
  await Promise.all([a.keyboard.type(' laptop'), b.keyboard.type(' phone')])
  saves.go()
  // One of them was first. The other one has to choose.
  await expect.poll(async () => (await status(a).textContent())! + (await status(b).textContent()), { timeout: 15_000 }).toMatch(/Needs review/)
  const [won, lost] = (await status(a).textContent()) === 'Needs review' ? [b, a] : [a, b]
  const mine = lost === a ? 'start laptop' : 'start phone'
  let theirs = lost === a ? 'start phone' : 'start laptop'
  await expect(status(won)).toHaveText('Synced')
  await expect(field(lost)).toHaveValue(mine)
  expect(harbor.read(path)).toBe(theirs + '\n')
  await lost.getByRole('button', { name: 'Show what differs' }).click()
  await expect(lost.locator('pre')).toHaveText(`−\u00a0${mine}\n+\u00a0${theirs}\n`)
  await expect(lost.locator('pre b')).toHaveText([mine, theirs].map(text => text.slice(6)))
  // A change that arrives while the button is down was not part of the choice.
  await lost.getByRole('button', { name: 'Keep only mine' }).hover()
  await lost.mouse.down()
  theirs += ' again'
  await field(won).fill(theirs)
  await won.keyboard.press('Control+s')
  await expect(lost.locator('pre')).toContainText(theirs)
  await lost.mouse.up()
  // Writing goes on, and still nothing is sent.
  await field(lost).press('Control+End')
  await lost.keyboard.type('!')
  await lost.waitForTimeout(1500)
  expect(harbor.read(path)).toBe(theirs + '\n')
  await lost.keyboard.press('ArrowLeft')
  await lost.getByRole('button', { name: 'Keep both' }).click()
  await expect(status(lost)).toHaveText('Synced')
  await lost.keyboard.type('?') // where the caret was
  await expect(field(lost)).toHaveValue(mine + '?!')
  await expect(status(lost)).toHaveText('Synced')
  expect(harbor.files()).toEqual(['Logs/2026-12-01-080000-2.md', path])
  expect(harbor.read('Logs/2026-12-01-080000-2.md')).toBe(mine + '?!\n')
  expect(harbor.read(path)).toBe(theirs + '\n')
})

test('the owner and an agent write in one note at the same time, and nobody is asked', async ({ harbor }) => {
  const FILE = 'Trip.md', WORDS = ' and a rope, and a map of the island, and enough to eat for three days'
  harbor.write(FILE, '# Trip\n\nPack a torch\n\n## Crew\n\nAda\n')
  harbor.write('Other.md', 'other\n')
  const laptop = await harbor.device(), pilot = harbor.agent('pilot')
  const page = await laptop.signIn('/note/' + FILE)
  await page.keyboard.press('Control+e')
  await field(page).evaluate((node: HTMLTextAreaElement) => { const at = node.value.indexOf('torch') + 5; node.setSelectionRange(at, at) })
  const told = page.getByRole('button', { name: 'See what changed' }), shown = told.hover() // it stays as long as the mouse is there
  let writing = true
  const typing = page.keyboard.type(WORDS, { delay: 60 }).then(() => { writing = false })
  let said = ''
  for (let i = 0; writing; i++) {
    expect(await harbor.use(pilot, 'edit', { path: FILE, edits: [{ find: '# Trip\n', replace: `# Trip\nBuy ${i}\n` }], append: `Crew ${i}` })).toContain('Changed')
    said += `\nCrew ${i}\n`
    await page.waitForTimeout(150)
  }
  await typing
  await expect(status(page)).toHaveText(/^(Synced|by pilot)$/) // whoever was the last
  const text = harbor.read(FILE)!
  expect(text).toContain(`\nPack a torch${WORDS}\n`)
  expect(text.slice(text.indexOf('Ada\n') + 4)).toBe(said)
  await expect(field(page)).toHaveValue(text.trimEnd())
  await shown
  await expect(page.locator('.toast')).toContainText('pilot wrote in this note too.')
  await page.keyboard.press('Alt+ArrowUp')
  await expect(field(page)).toHaveValue('other')
  await told.click() // it is still about the note where that was said
  await expect(page.getByRole('region', { name: 'What differs' })).toContainText('+\u00a0Crew 0')
})

test('a note is removed somewhere else while it is written, and the next words do not go into another one', async ({ harbor }) => {
  harbor.write('Logs/2026-11-01-080000.md', 'other\n')
  const entry = 'Logs/2026-12-01-080000.md'
  harbor.write(entry, '\uFEFFone\r\ntwo\r\n')
  utimesSync(join(harbor.notes, 'Logs/2026-11-01-080000.md'), 1, 1)
  const { page } = await harbor.signedIn()
  await expect(field(page)).toHaveValue('one\ntwo')
  await field(page).press('Control+End')
  await page.clock.install()
  await page.keyboard.type(' and after')
  await finishAutosave(page)
  expect(harbor.read(entry)).toBe('\uFEFFone\r\ntwo and after\r\n')
  rmSync(join(harbor.notes, entry))
  await wake(page)
  await expect(page.locator('.row')).toHaveCount(1)
  await page.clock.fastForward(500)
  await page.keyboard.type('my next words')
  await finishAutosave(page)
  expect(harbor.files().map(file => harbor.read(file)).sort()).toEqual(['my next words\n', 'other\n'])
  // Somebody who reads gets another note, but the commands that were there already do not mean that one.
  for (const key of ['d', 'u']) {
    harbor.write('Trip.md', 'Pack the ropes.\n')
    await page.goto('/note/Trip.md')
    await expect(page.locator('article')).toContainText('Pack the ropes.')
    await page.keyboard.press('Control+k')
    rmSync(join(harbor.notes, 'Trip.md'))
    await wake(page)
    await expect(page.locator('main > header .path')).toContainText('Logs/')
    await page.keyboard.press(key)
    await expect(page.locator('.toast')).toHaveText('This note was removed or renamed somewhere else.')
    expect(harbor.files()).toHaveLength(2)
  }
})

test('two windows of one device', async ({ harbor }) => {
  harbor.write('Logs/2026-12-01-080000.md', 'start\n')
  const { laptop, page: a } = await harbor.signedIn()
  const b = await laptop.window('/')
  await expect(field(b)).toHaveValue('start')
  await field(a).press('Control+End')
  await a.keyboard.type(' one')
  await expect(field(b)).toHaveValue('start one')
  await expect(status(b)).toHaveText('Synced')
  // Both at once, faster than they can tell each other.
  await Promise.all([a, b].map((page, i) => page.evaluate(text => {
    const field = document.querySelector('textarea')!
    field.value += text
    field.dispatchEvent(new InputEvent('input', { bubbles: true }))
  }, i ? ' BBB' : ' AAA')))
  await expect.poll(() => harbor.files().map(file => harbor.read(file)).join(''), { timeout: 15_000 }).toMatch(/AAA[^]*BBB|BBB[^]*AAA/)
})

for (const [where, at] of [['', '/'], [' in Quick Log', '/log?small']]) test('the storage of the device is full' + where, async ({ harbor }) => {
  const laptop = await harbor.device()
  await laptop.smallWindows()
  await laptop.context.addInitScript(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if ('full' in window) throw new DOMException('No room', 'QuotaExceededError')
      return put.apply(this, args)
    }
  })
  const page = await laptop.signIn(at)
  await page.keyboard.type('before')
  await expect(status(page)).toHaveText('Synced')
  await page.evaluate(() => Object.assign(window, { full: true }))
  await page.keyboard.type(' and after')
  await expect(status(page)).toHaveText('Not saved')
  await expect(page.getByText('This device did not save the last change')).toBeVisible()
  // Looking at another page does not lose it.
  await newNote(page)
  await page.locator('.row').first().click()
  await expect(field(page)).toHaveValue('before and after')
  expect(await status(page).textContent()).toBe('Not saved')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download' }).first().click()
  expect((await download).suggestedFilename()).toMatch(/^before[ _]and[ _]after\.md$/) // Safari's engine on Linux writes _

  await page.getByRole('button', { name: 'Try again' }).evaluate((button: HTMLElement) => { Reflect.deleteProperty(window, 'full'); button.click() }) // at once, as the app tries again by itself too
  await expect(status(page)).toHaveText('Synced')
  expect(harbor.read(harbor.files()[0])).toBe('before and after\n')
})

test('signed out from the server while writing', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  await page.keyboard.type('one')
  await expect(status(page)).toHaveText('Synced')
  harbor.newKey()
  await page.keyboard.type(' two')
  await expect(page.getByText('Sign in to sync. Your notes stay on this device.')).toBeVisible()
  await page.keyboard.type(' three')
  await expect(status(page)).toHaveText('Saved on device')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.getByLabel('Access key').fill('wrong')
  await page.keyboard.press('Enter')
  await expect(page.getByText('That is not the access key.')).toBeVisible()
  await page.getByLabel('Access key').fill(harbor.key)
  await page.keyboard.press('Enter')
  await expect(field(page)).toHaveValue('one two three')
  await expect(status(page)).toHaveText('Synced')
  expect(harbor.read(harbor.files()[0])).toBe('one two three\n')
})

test('the clock goes back while the server takes long', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  const save = hold(harbor, '/api/save')
  await page.keyboard.type('One')
  await save.asked
  await page.evaluate(() => {
    const now = Date.now
    Date.now = () => now() - 3_600_000
  })
  await page.keyboard.insertText(' and two') // at once, or a slow machine makes two steps of it
  await expect(status(page)).toHaveText('Saved on device') // it does not wait for an hour
  save.go()
  await expect(status(page)).toHaveText('Synced')
  expect(harbor.files().map(file => harbor.read(file))).toEqual(['One and two\n'])
  await page.keyboard.press('Control+z') // takes back what came after the rest, and no more
  await expect(field(page)).toHaveValue('One')
})

test('a note that the server cannot write holds up no other', async ({ harbor }) => {
  harbor.write('Shut/Plan.md', 'one\n')
  harbor.write('Shut/Old.md', 'old\n')
  const { page } = await harbor.signedIn('/note/Shut/Plan.md')
  await page.clock.install()
  await page.keyboard.press('Control+e')
  const shut = join(harbor.notes, 'Shut')
  chmodSync(shut, 0o555) // somebody made it with sudo
  let tries = 0
  page.on('request', request => { if (request.url().endsWith('/api/save') && request.postData()?.includes('one two')) tries++ })
  try {
    await field(page).fill('one two')
    await expect(page.getByText('The server did not take Shut/Plan.md. This device still has it')).toBeVisible()
    // Let the first retry fail while the folder is still read-only.
    await Promise.all([page.waitForResponse('**/api/save'), page.clock.fastForward(5000)])
    await page.locator('.scopes').getByRole('button', { name: /^Logs/ }).click()
    await newNote(page)
    await page.keyboard.type('a new one')
    await expect(status(page)).toHaveText('Synced')
    await page.locator('.scopes').getByRole('button', { name: /^Notes/ }).click()
    harbor.write('From elsewhere.md', 'x\n')
    await wake(page)
    await expect(page.locator('.row', { hasText: 'From elsewhere' })).toBeVisible()
    await expect(page.locator('.sync')).toHaveText('1 waiting to sync')
    // The trash must not get the text from before.
    await page.locator('.row[title="Shut"]').hover()
    await page.locator('.row[title="Shut"]').click({ button: 'right' })
    await page.getByRole('button', { name: 'Move to trash' }).click()
    await expect(page.getByText('The server has a problem. Try again later.')).toBeVisible()
    expect(harbor.read('Shut/Plan.md')).toBe('one\n')
    await page.clock.runFor(3000)
    if (!safari) expect(tries).toBeLessThan(4) // the waits grow
  } finally { chmodSync(shut, 0o755) }
  await page.getByRole('button', { name: 'Try now' }).click()
  await expect.poll(() => harbor.read('Shut/Plan.md')).toBe('one two\n')
  await expect(page.locator('.sync')).toHaveText('Synced')
  await expect(page.getByText('The server did not take')).toBeHidden()
})

test('a note that the server takes after all does not keep its folder from the trash', async ({ harbor }) => {
  harbor.write('Shut/Plan.md', 'one\n')
  harbor.write('Home.md', 'home\n')
  const { page } = await harbor.signedIn('/note/Shut/Plan.md')
  await page.keyboard.press('Control+e')
  const shut = join(harbor.notes, 'Shut')
  chmodSync(shut, 0o555)
  try {
    await field(page).fill('one two')
    await expect(page.getByText('The server did not take Shut/Plan.md. This device still has it')).toBeVisible()
  } finally { chmodSync(shut, 0o755) }
  // A new name saves the text first, before it is time to try that again.
  await page.keyboard.press('F2')
  await page.getByRole('textbox', { name: 'Folder and name' }).fill('Shut/Route')
  await page.keyboard.press('Enter')
  await expect.poll(() => harbor.read('Shut/Route.md')).toBe('one two\n')
  await expect(page.getByText('The server did not take')).toBeHidden()
  await page.locator('.row[title="Shut"]').click({ button: 'right' })
  await page.getByRole('button', { name: 'Move to trash' }).click()
  await expect(page.getByText('Moved to trash with 1 note.')).toBeVisible()
})

test('a new list that was taken over only in part is asked for again, also if the old one is back', async ({ harbor }) => {
  harbor.write('One.md', 'one\n')
  harbor.write('Two.md', 'two\n')
  const { page } = await harbor.signedIn('/note/One.md')
  const aside = join(harbor.dir, 'aside')
  mkdirSync(aside)
  harbor.before = path => { if (path === '/api/read') harbor.cut() }
  for (const name of ['One.md', 'Two.md']) renameSync(join(harbor.notes, name), join(aside, name))
  harbor.write('Three.md', 'three\n')
  await wake(page)
  await expect(page.locator('.sync')).toHaveText('No connection, some notes are missing')
  await expect(page.locator('.row .name')).toHaveText(['Three']) // both went, and only the name of the third arrived
  expect(await kept(page)).toEqual([])
  rmSync(join(harbor.notes, 'Three.md'))
  for (const name of ['One.md', 'Two.md']) renameSync(join(aside, name), join(harbor.notes, name))
  harbor.before = () => {}
  harbor.wire = 'fine'
  await wake(page)
  await expect(page.locator('.row .name')).toHaveText(['One', 'Two'])
  await expect(page.locator('.sync')).toHaveText('Synced')
})

test('a folder that the server cannot read holds up nothing, and its notes stay here', async ({ harbor }) => {
  harbor.write('Dark/Deep/Plan.md', 'the plan\n')
  harbor.write('Home.md', 'home\n')
  const { page } = await harbor.signedIn('/note/Dark/Deep/Plan.md')
  const dark = join(harbor.notes, 'Dark')
  chmodSync(dark, 0)
  try {
    harbor.write('Late.md', 'late\n')
    await wake(page)
    await expect(page.locator('.row', { hasText: 'Late' })).toBeVisible()
    await expect(page.getByText('The server may not open the file of this note now, so Logbook cannot read it. This is the text it had before.')).toBeVisible()
    await expect(page.locator('article')).toHaveText('the plan')
    await page.reload()
    await expect(page.locator('.sync')).toHaveText('Synced')
    await expect(page.locator('article')).toHaveText('the plan')
    await page.getByRole('button', { name: 'Settings' }).first().click()
    await expect(page.getByText('Logbook leaves out Dark/ (cannot be opened).')).toBeVisible()
    await page.keyboard.press('Escape')
  } finally { chmodSync(dark, 0o755) }
  await wake(page)
  await expect(page.getByText('The server may not open')).toBeHidden({ timeout: 25_000 })
  expect(harbor.read('Dark/Deep/Plan.md')).toBe('the plan\n')
})

test('a note went to the trash while the clock was a month ahead', async ({ harbor }) => {
  harbor.write('Logs/2026-12-01-080000.md', 'one\n')
  harbor.write('Logs/2026-12-01-090000.md', 'two\n')
  const { page } = await harbor.signedIn()
  await page.evaluate(() => {
    const now = Date.now
    Object.assign(window, { now })
    Date.now = () => now() + 30 * 86_400_000
  })
  await command(page, 'd')
  await expect(page.locator('.row')).toHaveCount(1)
  await page.evaluate(() => { Date.now = (window as unknown as { now: () => number }).now })
  await page.evaluate(() => dispatchEvent(new Event('focus')))
  await expect.poll(() => harbor.files().filter(file => !file.startsWith('trash/'))).toHaveLength(1)
  let asked = 0
  page.on('request', () => asked++)
  await page.waitForTimeout(2000)
  expect(asked).toBeLessThan(10)
})

test('the trash, and taking it back', async ({ harbor }) => {
  harbor.write('Logs/2026-12-01-080000.md', 'older\n')
  const { page } = await harbor.signedIn()
  await newNote(page)
  await page.keyboard.type('newer')
  await expect(status(page)).toHaveText('Synced')
  const file = harbor.files().find(name => name !== 'Logs/2026-12-01-080000.md')!
  await field(page).press('Control+End')
  await page.keyboard.type(' still')
  await field(page).press('Control+a') // Undo of the trash brings back the selection too
  await command(page, 'd')
  await expect(field(page)).toHaveValue('older')
  await page.getByRole('button', { name: 'Undo' }).last().click()
  await expect(field(page)).toHaveValue('newer still')
  // Undo should send the last words without waiting out the ten seconds for Trash.
  await expect.poll(() => harbor.read(file), { timeout: 5000 }).toBe('newer still\n')
  // An emptied note goes to the trash with what was in it.
  await field(page).press('Delete')
  await page.waitForTimeout(1500)
  expect(harbor.read(file)).toBe('newer still\n')
  await page.keyboard.press('Alt+ArrowDown')
  await expect(page.getByText('Empty note moved to trash')).toBeVisible()
  await expect(page.locator('.row')).toHaveCount(1)
  await command(page, 'r') // opening the trash sends it at once
  await expect.poll(() => harbor.files()).toEqual([ENTRY, 'trash/' + file])
  expect(harbor.read('trash/' + file)).toBe('newer still\n')
})

const review = (page: Page) => page.getByRole('region', { name: 'Needs review' })

/** Another window. While it is busy, it hears of nothing from the first one, and leaves the sync to it. */
async function deaf(laptop: Awaited<ReturnType<Harbor['device']>>) {
  await laptop.context.addInitScript(() => {
    if (location.href === 'about:blank') return // the empty window has no LockManager
    const heard: (() => void)[] = [], waiting: (() => void)[] = []
    const ask = fetch, { request } = LockManager.prototype
    let busy = false, away = false
    // Its own sync would find on this device what the first window did.
    LockManager.prototype.request = async function (...what: unknown[]) {
      if (away && what[0] === 'logbook.sync') await new Promise<void>(resolve => { waiting.push(resolve) })
      return request.apply(this, what as never)
    }
    globalThis.fetch = async (...what) => {
      const answer = away ? null : await ask(...what)
      if (!answer || away) throw new TypeError('busy') // also for what it asked before
      return answer
    }
    globalThis.BroadcastChannel = class extends BroadcastChannel {
      set onmessage(work: (event: MessageEvent) => void) { super.onmessage = event => { busy ? heard.push(() => work(event)) : work(event) } }
    }
    Object.assign(globalThis, {
      busy: (now: boolean) => { busy = away = now; while (!busy && heard.length) heard.shift()!(); while (!away && waiting.length) waiting.shift()!() },
      online: () => { away = false; while (waiting.length) waiting.shift()!() },
    })
  })
  const b = await laptop.window()
  return { b, busy: (now: boolean) => b.evaluate(now => (globalThis as unknown as { busy: (now: boolean) => void }).busy(now), now) }
}

for (const lost of [false, true]) test(`writing in one window while the other moves the note to the trash${lost ? ', and the answer gets lost' : ''}`, async ({ harbor }) => {
  harbor.write(ENTRY, 'before\n')
  const { laptop, page: a } = await harbor.signedIn()
  const b = await laptop.window()
  await expect(field(b)).toHaveValue('before')
  const { asked, go } = hold(harbor, '/api/trash')
  await command(a, 'd')
  await expect(a.getByText('Moved to trash')).toBeVisible()
  await command(a, 'r') // looking at the trash sends it at once
  await asked
  await field(b).fill('last words')
  await expect(status(b)).toHaveText('Saved on device')
  if (lost) harbor.wire = 'lose answers'
  go()
  await expect.poll(() => harbor.files()).toEqual(['trash/' + ENTRY])
  harbor.wire = 'fine'
  await wake(b)
  await expect(status(b)).toHaveText('Needs review')
  await b.reload()
  await expect(field(b)).toHaveValue('last words')
  await review(b).getByRole('button', { name: 'Keep it' }).click()
  await expect.poll(() => harbor.read(ENTRY)).toBe('last words\n')
  expect(harbor.read('trash/' + ENTRY)).toBe('before\n')
})

for (const how of ['the server puts it there', 'the server puts it there and the answer gets lost', 'the server never hears of it', 'the server restarts during the last save']) test(`Undo of the trash while ${how}`, async ({ harbor }) => {
  harbor.write(ENTRY, 'before\n')
  const { page } = await harbor.signedIn()
  const restart = how.includes('restarts')
  const { asked, go } = hold(harbor, restart ? '/api/save' : '/api/trash')
  const words = restart ? 'edited' : 'before'
  if (restart) await field(page).fill(words)
  await command(page, 'd')
  await expect(page.getByText('Moved to trash')).toBeVisible()
  await command(page, 'r')
  await asked
  if (restart) await harbor.restart()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Undo' }).last().click()
  await expect(field(page)).toHaveValue(words)
  if (how.includes('lost')) harbor.wire = 'lose answers'
  if (how.includes('never')) {
    harbor.cut()
    await expect(page.locator('.sync')).toContainText('No connection')
  }
  go()
  if (how.includes('puts')) await expect.poll(() => harbor.files().includes('trash/' + ENTRY)).toBe(true)
  harbor.wire = 'fine'
  await wake(page)
  await expect(status(page)).toHaveText('Synced')
  await expect(field(page)).toHaveValue(words)
  expect(harbor.read(ENTRY)).toBe(words + '\n')
  expect(harbor.files()).toHaveLength(how.includes('puts') ? 2 : 1)
  await expect(page.locator('.row')).toHaveCount(1)
})

test('more is written while the last words are saved for the trash', async ({ harbor }) => {
  harbor.write(ENTRY, 'before\n')
  const { laptop, page: a } = await harbor.signedIn()
  const b = await laptop.window()
  await expect(field(b)).toHaveValue('before')
  harbor.cut()
  await field(a).fill('some words')
  await expect(field(b)).toHaveValue('some words')
  await command(a, 'd')
  await expect(a.getByText('Moved to trash')).toBeVisible()
  const { asked, go } = hold(harbor, '/api/save')
  harbor.wire = 'fine'
  await command(a, 'r')
  await asked
  await field(b).fill('some more words')
  await expect(status(b)).toHaveText('Saved on device')
  go()
  await expect.poll(() => harbor.files()).toEqual(['trash/' + ENTRY])
  expect(harbor.read('trash/' + ENTRY)).toBe('some more words\n')
})

test('a text that is too large is made short while the server looks at it', async ({ harbor }) => {
  harbor.write(ENTRY, 'before\n')
  const { page } = await harbor.signedIn()
  const { promise: held, resolve: go } = Promise.withResolvers<void>()
  const asked = Promise.withResolvers<void>()
  harbor.before = async (path, _, reply) => {
    if (path !== '/api/save') return
    harbor.before = undefined
    asked.resolve()
    await held
    reply.writeHead(422, { 'Content-Type': 'application/json' }).end('{"error":"text"}') // a text of 2 MB takes a test too long
  }
  await field(page).fill('too many words')
  await asked.promise
  await field(page).fill('few words')
  await expect(status(page)).toHaveText('Saved on device')
  go()
  await expect.poll(() => harbor.read(ENTRY)).toBe('few words\n')
  await expect(status(page)).toHaveText('Synced')
})

async function checkSignOutDownload(page: Page, text: string) {
  await page.keyboard.press('Control+,')
  await page.getByRole('button', { name: 'Sign out…' }).click()
  await expect(page.locator('p.warn')).toContainText('1 note is not on the server yet and would be lost.')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download it' }).click()
  expect(readFileSync((await (await download).path())!, 'utf8')).toContain(text)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape') // and out of the settings
}

test('two devices move a note to the trash, and one had written in it', async ({ harbor }) => {
  harbor.write(ENTRY, 'before\n')
  const { page } = await harbor.signedIn()
  await saveOffline(harbor, page, 'new words')
  await command(page, 'd')
  await expect(page.getByText('Moved to trash')).toBeVisible()
  // Signing out would lose them, and says so.
  await checkSignOutDownload(page, 'new words')

  harbor.write('trash/' + ENTRY, 'before\n')
  rmSync(join(harbor.notes, ENTRY))
  harbor.wire = 'fine'
  await wake(page)
  await page.locator('.row', { hasText: 'Needs review' }).click()
  await expect(field(page)).toHaveValue('new words')
  // Now it goes to the trash with these words.
  await command(page, 'd')
  await expect(page.locator('.row')).toHaveCount(0)
  await command(page, 'r')
  await expect.poll(() => harbor.files().map(file => harbor.read(file)).sort()).toEqual(['before\n', 'new words\n'])
})

test('unsent words do not go into another note that begins with the same text', async ({ harbor }) => {
  harbor.write(ENTRY, '# Daily template\n')
  const { page } = await harbor.signedIn()
  await saveOffline(harbor, page, '# Daily template\nNotes for Monday')
  rmSync(join(harbor.notes, ENTRY))
  harbor.write('Tuesday.md', '# Daily template\n')
  harbor.wire = 'fine'
  await wake(page)
  await expect(status(page)).toHaveText('Needs review')
  await expect(review(page)).toContainText(/This note was removed somewhere else.*Tuesday\.md is new/)
  await expect(field(page)).toHaveValue('# Daily template\nNotes for Monday')
  await review(page).getByRole('button', { name: 'Keep it' }).click()
  await expect(status(page)).toHaveText('Synced')
  expect(harbor.read('Tuesday.md')).toBe('# Daily template\n')
  expect(harbor.read(ENTRY)).toBe('# Daily template\nNotes for Monday\n')
})

for (const moved of [false, true]) test(moved ? 'Quick Log does not write to a note outside Logs that a log may have become' : 'Quick Log asks which version to keep, and does not compare them', async ({ harbor }) => {
  harbor.write(ENTRY, 'one\n')
  const laptop = await harbor.device()
  await laptop.smallWindows()
  const page = await laptop.signIn('/log?small')
  await page.locator('.row').first().click()
  await expect(field(page)).toHaveValue('one')
  await saveOffline(harbor, page, 'one two')
  if (moved) rmSync(join(harbor.notes, ENTRY))
  harbor.write(moved ? 'Projects/One.md' : ENTRY, moved ? 'one\n' : 'one three\n')
  harbor.wire = 'fine'
  await wake(page)
  await expect(review(page).getByRole('button')).toHaveText(moved ? ['Keep it', 'Remove it here too'] : ['Keep both', 'Keep only mine', 'Keep only the other'])
  if (!moved) {
    await page.setViewportSize({ width: 420, height: 300 })
    await expect(review(page).getByRole('button', { name: 'Keep only the other' })).toBeInViewport({ ratio: 1 })
    return
  }
  await expect(page.locator('.scopes button', { hasText: 'Notes' })).toHaveText('Notes 2')
  // A full window can.
  const full = await laptop.context.newPage()
  await full.goto('/log')
  await full.locator('.row', { hasText: 'Needs review' }).click()
  await review(full).getByRole('button', { name: 'It moved there' }).click()
  await expect.poll(() => harbor.read('Projects/One.md')).toBe('one two\n')
  expect(harbor.files()).toEqual(['Projects/One.md'])
})

for (const restart of [false, true]) test(`Undo cannot take back the same tick made on another device${restart ? ' across a restart' : ''}`, async ({ harbor }) => {
  const task = '- [ ] Buy tickets', done = '- [x] Buy tickets'
  harbor.write(ENTRY, task + '\n')
  const { laptop, page } = await harbor.signedIn()
  const { asked, go } = hold(harbor, '/api/save')
  try {
    await field(page).fill(done)
    await page.keyboard.press('Control+s')
    await asked
    await page.keyboard.press('Control+z')
    await expect(field(page)).toHaveValue(task)
    await expect(status(page)).toHaveText('Saved on device')
    harbor.before = () => {}
    harbor.cut()
  } finally { go() }
  await expect(page.locator('.sync')).toHaveText(/No connection/)
  await page.close()
  expect(harbor.read(ENTRY)).toBe(task + '\n')

  harbor.wire = 'fine'
  const phone = await harbor.device('phone')
  const other = await phone.signIn()
  await field(other).fill(done)
  await other.keyboard.press('Control+s')
  await expect(status(other)).toHaveText('Synced')
  expect(harbor.read(ENTRY)).toBe(done + '\n')
  await phone.context.close()
  if (restart) await harbor.restart()

  const again = await laptop.window()
  await expect(status(again)).toHaveText('Needs review')
  await expect(field(again)).toHaveValue(task)
  expect(harbor.read(ENTRY)).toBe(done + '\n')
})

for (const how of ['the answer arrives late', 'the browser sends it twice', 'the browser sends it twice without a turn', 'the browser sends it twice across a restart',
  'the same edit is already there', 'the browser sends it twice and the same edit is already there', 'the answer gets lost', 'the answer gets lost and the page is loaded again', 'it is Undo after the note was emptied, and the answer gets lost']) test(`taking a change back while it is being saved: ${how}`, async ({ harbor }) => {
  harbor.write(ENTRY, 'original\n')
  const { page } = await harbor.signedIn()
  const older = how.includes('without a turn'), same = how.includes('already there')
  if (how.includes('twice')) await page.evaluate(older => {
    const send = window.fetch
    window.fetch = async (url, init) => {
      if (url === '/api/save') {
        window.fetch = send
        const first = await send(url, init) // only the retry gets an answer
        if (older) {
          // The old server checks the contents again and returns no turn.
          const body = JSON.stringify({ ...JSON.parse(String(init?.body)), turn: first.headers.get('X-Logbook-Save') })
          const answer = await send(url, { ...init, body })
          return new Response(answer.body, { status: answer.status })
        }
      }
      return send(url, init)
    }
  }, older)
  const { asked, go } = hold(harbor, '/api/save')
  await page.clock.install()
  await field(page).fill('intermediate')
  await page.keyboard.press('Control+s')
  await asked
  const other = older ? 'intermediate\nother\n' : 'intermediate\n'
  if (same) harbor.write(ENTRY, other) // the server says yes without writing anything
  if (older || how.includes('restart')) harbor.before = url => {
    if (url !== '/api/save') return
    harbor.before = () => {}
    if (older) return harbor.write(ENTRY, other)
    return harbor.restart()
  }
  await field(page).fill(how.includes('Undo') ? '' : 'original')
  if (how.includes('Undo')) {
    await page.keyboard.press('Control+Shift+o')
    await page.getByRole('button', { name: 'Undo' }).last().click()
    await expect(field(page)).toHaveValue('original')
  }
  await page.clock.fastForward(500)
  await expect(status(page)).toHaveText('Saved on device')
  if (how.includes('lost')) harbor.wire = 'lose answers'
  go()
  if (how.includes('lost')) await expect.poll(() => harbor.read(ENTRY)).toBe('intermediate\n')
  if (how.includes('again')) await page.reload()
  harbor.wire = 'fine'
  await wake(page)
  if (same || older || how.includes('restart')) {
    // Without a receipt someone else could have written the same words.
    await expect(status(page)).toHaveText('Needs review')
    await expect(field(page)).toHaveValue('original')
    expect(harbor.read(ENTRY)).toBe(other)
    await review(page).getByRole('button', { name: 'Keep only mine' }).click()
  }
  await expect(status(page)).toHaveText('Synced')
  await expect(field(page)).toHaveValue('original')
  expect(harbor.read(ENTRY)).toBe('original\n')
  expect(harbor.saves[0].text).toBe('intermediate\n')
  if (how.includes('twice')) expect(harbor.saves[1].text).toBe('intermediate\n')
  expect(harbor.files()).toEqual([ENTRY])
})

for (const how of ['changed', 'removed']) test(`typing the old text again while the owner is asked about a note that was ${how} elsewhere`, async ({ harbor }) => {
  harbor.write(ENTRY, 'original\n')
  const { page } = await harbor.signedIn()
  await saveOffline(harbor, page, 'mine')
  if (how === 'removed') rmSync(join(harbor.notes, ENTRY))
  else harbor.write(ENTRY, 'another version\n')
  harbor.wire = 'fine'
  await wake(page)
  await expect(status(page)).toHaveText('Needs review')
  await field(page).fill('original')
  await expect(page.locator('.sync')).toHaveText('1 waiting to sync')
  await checkSignOutDownload(page, 'original')
  // The next list changes nothing about it.
  harbor.write('Logs/other.md', 'other\n')
  await wake(page)
  await expect(page.locator('.row')).toHaveCount(2)
  await expect(field(page)).toHaveValue('original')
  await review(page).getByRole('button', { name: how === 'removed' ? 'Keep it' : 'Keep only mine' }).click()
  await expect.poll(() => harbor.read(ENTRY)).toBe('original\n')
  await expect(status(page)).toHaveText('Synced')
})

for (const lost of [false, true]) test(`a note that is emptied during a save goes to the trash with its last words${lost ? ', also if the answer gets lost' : ''}`, async ({ harbor }) => {
  harbor.write(ENTRY, 'original\n')
  const { page } = await harbor.signedIn()
  const { asked, go } = hold(harbor, '/api/save')
  await field(page).fill('original and new words')
  await asked
  await field(page).fill('')
  await page.keyboard.press('Control+Shift+o')
  await expect(page.getByRole('button', { name: 'Undo' }).last()).toBeVisible()
  if (lost) harbor.wire = 'lose answers'
  go()
  await expect.poll(() => harbor.read(ENTRY)).toBe('original and new words\n')
  harbor.wire = 'fine'
  await command(page, 'r') // looking at the trash sends it at once
  await expect.poll(() => harbor.files()).toEqual(['trash/' + ENTRY])
  expect(harbor.read('trash/' + ENTRY)).toBe('original and new words\n')
})

for (const moved of [false, true]) test(`a window cannot trash ${moved ? 'a note that may have moved' : 'words'} without having heard of it`, async ({ harbor }) => {
  harbor.write(ENTRY, 'template\n')
  const { laptop, page: a } = await harbor.signedIn()
  const { b, busy } = await deaf(laptop)
  await expect(field(b)).toHaveValue('template')
  await busy(true)
  if (moved) renameSync(join(harbor.notes, ENTRY), join(harbor.notes, 'Tuesday.md'))
  else harbor.write(ENTRY, 'Meeting with the team\n')
  const now = harbor.files()
  await wake(a)
  if (moved) await expect(a.locator('main > header .path')).toHaveText('Tuesday.md')
  else await expect(field(a)).toHaveValue('Meeting with the team')
  await command(b, 'd')
  await expect(b.locator('.toast')).toContainText(moved ? 'removed or renamed' : 'changed')
  await busy(false)
  await command(a, 'r') // sends anything that is on its way to the trash
  await expect(a.getByText('The trash is empty.')).toBeVisible()
  expect(harbor.files()).toEqual(now)
})

test('a window that did not hear of it does not write into the note that another may have become', async ({ harbor }) => {
  harbor.write(ENTRY, 'template\n')
  const { laptop, page: a } = await harbor.signedIn()
  const { b, busy } = await deaf(laptop)
  await expect(field(b)).toHaveValue('template')
  await expect(b.locator('.sync')).toHaveText('Synced')
  await busy(true)
  await a.bringToFront()
  harbor.cut() // or a list could see one half of this
  rmSync(join(harbor.notes, ENTRY))
  harbor.write('Projects/Tuesday.md', 'template\n')
  harbor.wire = 'fine'
  await wake(a)
  await expect(a.locator('main > header .path')).toHaveText('Projects/Tuesday.md')
  await expect(b.locator('main > header .path')).toHaveText(ENTRY)
  await field(b).fill('Words for Monday')
  await expect(status(b)).toHaveText('Needs review')
  await busy(false)
  await expect(b.locator('main > header .path')).toHaveText(ENTRY)
  await expect(field(b)).toHaveValue('Words for Monday')
  await expect(field(a)).toHaveValue('template')
  await review(b).getByRole('button', { name: 'Keep it' }).click()
  await expect.poll(() => harbor.read(ENTRY)).toBe('Words for Monday\n')
  expect(harbor.read('Projects/Tuesday.md')).toBe('template\n')
})

test('a page that shows nothing does not take a note to the trash that nobody emptied', async ({ harbor }) => {
  harbor.write('Logs/2026-12-02-080000.md', 'other\n')
  harbor.write(ENTRY, ' \n')
  utimesSync(join(harbor.notes, 'Logs/2026-12-02-080000.md'), 1, 1)
  const { laptop, page: a } = await harbor.signedIn()
  const blank = a.locator('main > header .path')
  await expect(blank).toHaveText(ENTRY)
  await a.keyboard.press('Alt+ArrowDown')
  await expect(field(a)).toHaveValue('other')
  await a.keyboard.press('Alt+ArrowUp')
  await expect(blank).toHaveText(ENTRY) // it was only looked at

  // Another window has words in it by now, and this one did not hear of that.
  const { b, busy } = await deaf(laptop)
  await expect(b.locator('main > header .path')).toHaveText(ENTRY)
  await expect(b.locator('.sync')).toHaveText('Synced')
  await busy(true)
  await a.bringToFront()
  await field(a).fill('Important words')
  await expect(status(a)).toHaveText('Synced')
  await b.bringToFront()
  await newNote(b)
  await busy(false)
  await expect(a.locator('.row')).toHaveCount(2)
  await expect(b.locator('.row')).toHaveCount(2)
  await expect(field(a)).toHaveValue('Important words')
  await expect(b.getByText('moved to trash')).toHaveCount(0)
  expect(harbor.read(ENTRY)).toBe('Important words\n')
})

async function conflict(harbor: Harbor, page: Page, mine: string, theirs: string, path = ENTRY) {
  await saveOffline(harbor, page, mine)
  harbor.write(path, theirs + '\n')
  harbor.wire = 'fine'
  await wake(page)
  await expect(status(page)).toHaveText('Needs review')
}

/** During review the status stays the same. Wait for the device to announce the edit. */
async function writeDraft(page: Page, text: string) {
  const written = page.evaluate(() => new Promise<void>(resolve => {
    const channel = new BroadcastChannel('logbook')
    channel.onmessage = ({ data }) => { if (data.ids?.length) { channel.close(); resolve() } }
  }))
  await field(page).fill(text)
  await written
}

test('a window that did not hear of a choice does not settle the next one', async ({ harbor }) => {
  harbor.write(ENTRY, 'first\n')
  const { laptop, page: a } = await harbor.signedIn()
  await conflict(harbor, a, 'mine', 'second')
  const { b, busy } = await deaf(laptop)
  await expect(status(b)).toHaveText('Needs review')
  await expect(b.locator('.sync')).toHaveText('1 waiting to sync')
  await busy(true)
  await a.bringToFront()
  await review(a).getByRole('button', { name: 'Keep only the other' }).click()
  await expect(status(a)).toHaveText('Synced')
  await conflict(harbor, a, 'mine again', 'first') // which is what the other window started from
  await writeDraft(a, 'second')
  await expect(a.locator('.row')).toContainText('second')
  await expect(a.locator('.sync')).toHaveText('1 waiting to sync')
  // The other window takes over the list, and only then hears of all that.
  const list = b.waitForResponse(one => one.url().endsWith('/api/notes'))
  await b.bringToFront()
  await b.evaluate(() => (globalThis as unknown as { online: () => void }).online())
  await wake(b)
  await list // the list may already be on this device
  await expect(field(b)).toHaveValue('second')
  await busy(false)
  await expect(status(b)).toHaveText('Needs review')
  await expect(field(b)).toHaveValue('second')
  harbor.write('Logs/other.md', 'other\n')
  await a.bringToFront()
  await wake(a)
  await expect(a.locator('.row')).toHaveCount(2)
  await expect(field(a)).toHaveValue('second')
  await expect(a.locator('.sync')).toHaveText('1 waiting to sync')
  await review(a).getByRole('button', { name: 'Keep only mine' }).click()
  await expect.poll(() => harbor.read(ENTRY)).toBe('second\n')
})

test('Keep both finds a free name also for the longest one', async ({ harbor }) => {
  const stem = 'Plans/' + '🌊'.repeat(62), path = stem + 'abcd.md', copy = (n: number) => `${stem}ab-${n}.md`
  harbor.write(path, 'first\n')
  harbor.write(copy(2), 'here before\n')
  const { page } = await harbor.signedIn('/note/' + path)
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await conflict(harbor, page, 'mine', 'theirs', path)
  // This device does not know of the next two, and must not go back and forth between them.
  harbor.before = url => {
    if (url === '/api/save') for (const n of [3, 4]) harbor.write(copy(n), `new ${n}\n`)
  }
  const before = harbor.saves.length
  await review(page).getByRole('button', { name: 'Keep both' }).click()
  await expect.poll(() => harbor.read(copy(5))).toBe('mine\n')
  expect(harbor.saves).toHaveLength(before + 3)
  expect([path, copy(2), copy(3), copy(4)].map(one => harbor.read(one))).toEqual(['theirs\n', 'here before\n', 'new 3\n', 'new 4\n'])
  await page.reload()
  await expect(status(page)).toHaveText('Synced')
  await expect(field(page)).toHaveValue('mine')
})

test('Keep both leaves the next words where they were written', async ({ harbor }) => {
  harbor.write(ENTRY, 'first\n')
  const { page } = await harbor.signedIn()
  await conflict(harbor, page, 'mine', 'theirs')
  const both = review(page).getByRole('button', { name: 'Keep both' })
  // In the same turn, before the device can read the versions to keep.
  await both.evaluate((button: HTMLButtonElement) => {
    button.click()
    const note = document.querySelector('textarea')!
    note.value += ' again'
    note.dispatchEvent(new InputEvent('input', { bubbles: true }))
  })
  await expect(field(page)).toHaveValue('mine again')
  await expect(status(page)).toHaveText('Needs review')
  await both.evaluate((button: HTMLButtonElement) => {
    button.click()
    document.querySelector<HTMLButtonElement>('button[aria-label="New note"]')!.click()
  })
  const copy = ENTRY.replace('.md', '-2.md')
  await expect.poll(() => harbor.files()).toContain(copy)
  expect(harbor.read(copy)).toBe('mine again\n')
  expect(harbor.read(ENTRY)).toBe('theirs\n')
  await expect(field(page)).toHaveValue('')
  await page.keyboard.type('new words')
  await expect(field(page)).toHaveValue('new words')
  await expect(status(page)).toHaveText('Synced')
  expect(harbor.read(copy)).toBe('mine again\n')
})

test('another program takes a note out of the trash before this device looks', async ({ harbor }) => {
  harbor.write(ENTRY, 'one\n')
  harbor.write('Logs/2026-12-02-080000.md', 'two\n')
  const { page } = await harbor.signedIn()
  harbor.after = path => {
    if (path === '/api/trash') renameSync(join(harbor.notes, 'trash', ENTRY), join(harbor.notes, ENTRY)) // so the list is the one from before
  }
  await page.locator('.row', { hasText: 'one' }).click()
  const trashed = page.waitForResponse('**/api/trash')
  await command(page, 'd')
  await expect(page.locator('.row')).toHaveCount(1)
  await command(page, 'r')
  await trashed
  await page.keyboard.press('Escape')
  await wake(page) // the server may not have seen that the note was away, and then says nothing
  await expect(page.locator('.row')).toHaveCount(2)
  await expect(page.locator('.sync')).toHaveText('Synced')
  expect(harbor.files()).toEqual([ENTRY, 'Logs/2026-12-02-080000.md'])
})

test('a note that Logbook cannot read any more says so', async ({ harbor }) => {
  harbor.write(ENTRY, 'one\n')
  const { laptop, page } = await harbor.signedIn()
  await expect(field(page)).toHaveValue('one')
  const other = await laptop.window()
  for (const [file, why] of [['x'.repeat(2_100_000), 'over 2 MB'], [Buffer.from([0xe9, 0x74, 0xe9]), 'not in UTF-8']] as const) {
    writeFileSync(join(harbor.notes, ENTRY), file)
    await wake(page)
    await expect(status(page)).toHaveText('Not up to date')
    await expect(page.getByRole('alert').filter({ hasText: why })).toBeVisible()
    await expect(other.getByRole('alert').filter({ hasText: why })).toBeVisible()
    await expect(field(page)).toHaveValue('one')
  }
  await page.reload()
  await expect(status(page)).toHaveText('Not up to date')
  await other.getByRole('button', { name: 'Settings' }).first().click()
  const skipped = other.getByText('Logbook leaves out')
  await expect(skipped).toContainText('not in UTF-8')
  harbor.write(ENTRY, 'two\n')
  await wake(page)
  await expect(field(page)).toHaveValue('two')
  await expect(skipped).toHaveCount(0)
  await expect(status(page)).toHaveText('Synced')
})

test('a draft in the trash that the server never takes can be saved under another name', async ({ harbor }) => {
  harbor.write('Logs/2026-11-01-080000.md', 'older\n')
  utimesSync(join(harbor.notes, 'Logs/2026-11-01-080000.md'), 1, 1)
  harbor.write(ENTRY, 'original\n')
  const { page } = await harbor.signedIn()
  await expect(field(page)).toHaveValue('original')
  await saveOffline(harbor, page, 'last words')
  await command(page, 'd')
  await expect(page.getByText('Moved to trash', { exact: true })).toBeVisible()
  writeFileSync(join(harbor.notes, ENTRY), Buffer.from([0xff, 0xfe, 0x41, 0])) // no text, so it is no note
  harbor.wire = 'fine'
  await command(page, 'r') // looking at the trash sends it at once
  await expect(page.locator('.row')).toHaveCount(2)
  await page.keyboard.press('Escape')
  await page.locator('.row', { hasText: 'last words' }).click()
  await expect(status(page)).toHaveText('Cannot sync this name')
  await page.keyboard.press('F2')
  await page.getByRole('textbox', { name: 'Folder and name' }).fill('Logs/Last words')
  await page.keyboard.press('Enter')
  await expect.poll(() => harbor.read('Logs/Last words.md')).toBe('last words\n')
  await expect(status(page)).toHaveText('Synced')
  await expect(page.locator('.row')).toHaveCount(2)
})

test('a note is only said to have moved to a place that still has its old text', async ({ harbor }) => {
  harbor.write(ENTRY, 'original\n')
  const { page } = await harbor.signedIn()
  await saveOffline(harbor, page, 'mine')
  rmSync(join(harbor.notes, ENTRY))
  harbor.write('Next.md', 'original\n')
  harbor.wire = 'fine'
  await wake(page)
  const there = review(page).getByRole('button', { name: 'It moved there' })
  await expect(there).toBeVisible()
  await there.dispatchEvent('pointerdown', { pointerType: 'touch' })
  harbor.write('Next.md', 'something else\n')
  await wake(page)
  await expect(there).toBeHidden()
  await expect(review(page)).not.toContainText('Next.md')
  // Chrome sends the click to the button now under the finger.
  await review(page).getByRole('button', { name: 'Remove it here too' }).dispatchEvent('click')
  harbor.write('Next.md', 'original\n')
  await wake(page)
  await there.click()
  await expect.poll(() => harbor.read('Next.md')).toBe('mine\n')
  expect(harbor.files()).toEqual(['Next.md'])
})

test('the app starts when the browser cannot read its own copy of it', async ({ harbor }) => {
  // At each start the first look fails.
  harbor.rewrite = (path, body) => path !== '/sw.js' ? body : `const { open } = CacheStorage.prototype
    let fails = false
    addEventListener('fetch', event => { if (event.request.mode === 'navigate') fails = true })
    CacheStorage.prototype.open = function (name) {
      if (!fails) return open.call(this, name)
      fails = false
      return Promise.reject(new TypeError('Internal error'))
    }\n${body}`
  const { laptop, page } = await harbor.signedIn()
  await laptop.readyOffline()
  await page.goto('/log')
  await expect(field(page)).toBeFocused()
  await page.keyboard.type('It started')
  await expect(field(page)).toHaveValue('It started')
  await expect(status(page)).toHaveText('Synced')
  harbor.cut()
  await page.goto('/log')
  await expect(field(page)).toHaveValue('It started')
})

test('an update that gets the page of a different build leaves the app ready offline', async ({ persistent: harbor }) => {
  const { laptop, page } = await harbor.signedIn()
  await laptop.readyOffline()
  const other = await laptop.window()
  // The server changed again between downloading the worker and fetching its page.
  let changed = false
  harbor.rewrite = (path, body) => {
    if (path === '/sw.js') return body.replace(/logbook-[0-9a-f]+/, 'logbook-next')
    if (path !== '/index.html') return body
    const later = body.replace(/\/assets\/index-[^"]+\.js/, '/assets/index-later.js')
    changed = later !== body
    return later
  }
  const waiting = await other.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready
    await registration.update()
    while (registration.installing) await new Promise(resolve => setTimeout(resolve, 20))
    return Boolean(registration.waiting)
  })
  expect(changed).toBe(true)
  expect(waiting).toBe(false)
  await saveOffline(harbor, page, 'still on this device')
  await laptop.context.close() // a waiting version takes over when the last window closes
  const again = await harbor.device()
  await again.page.goto('/log')
  await expect(field(again.page)).toHaveValue('still on this device')
  harbor.wire = 'fine'
  await wake(again.page)
  await expect(status(again.page)).toHaveText('Synced')
  expect(harbor.read(harbor.files()[0])).toBe('still on this device\n')
})

test('coming back online after an hour finds an update, and a picture arrives before it takes over', async ({ harbor }) => {
  const { laptop, page } = await harbor.signedIn()
  await laptop.readyOffline()
  harbor.cut()
  await field(page).fill('a night in port')
  await expect(page.locator('.sync')).toContainText('No connection')
  await page.evaluate(() => { const now = Date.now; Date.now = () => now() + 3_601_000 })
  harbor.rewrite = (path, body) => path === '/sw.js' ? body.replace(/logbook-[0-9a-f]+/, 'logbook-next') : body
  harbor.wire = 'fine'
  await wake(page)
  await expect(status(page)).toHaveText('Synced')
  const update = page.getByRole('button', { name: 'Update' })
  await expect(update).toBeVisible()
  await expect.poll(() => harbor.waits).toBe(1)
  const read = await holdFile(page)
  await update.evaluate((button: HTMLElement) => new Promise<void>(resolve => {
    navigator.serviceWorker.addEventListener('controllerchange', () => resolve())
    const data = new DataTransfer()
    data.items.add(new File(['lights'], 'pier.png'))
    button.click()
    document.querySelector('main')!.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true }))
  }))
  await expect(status(page)).toHaveText('Saving')
  await read()
  await expect(field(page)).toHaveValue(/^a night in port\n\[\[pier-\w{4}\.png\]\]\n$/)
  const text = await field(page).inputValue()
  await Promise.all([page.waitForEvent('load'), update.click()])
  await expect(field(page)).toHaveValue(text)
  await expect(page.locator('.sync')).toHaveText('Synced')
  expect(harbor.read('assets/' + /\[\[(.*)\]\]/.exec(text)![1])).toBe('lights')
})

test('an update takes over while two windows take turns to wait for news', async ({ harbor }) => {
  const { laptop, page: first } = await harbor.signedIn()
  await laptop.readyOffline()
  const page = await laptop.window()
  await first.reload() // now it is the turn of the other one, which gets the update
  await expect(first.locator('.sync')).toHaveText('Synced')
  await expect.poll(() => harbor.waits).toBe(1)
  harbor.rewrite = (path, body) => path === '/sw.js' ? body.replace(/logbook-[0-9a-f]+/, 'logbook-next') : body
  await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update() })
  await page.getByRole('button', { name: 'Update' }).click()
  await expect(first.getByRole('button', { name: 'Reload' })).toBeVisible()
})

for (const full of ['Update', 'Reload']) test(`a new version of the app arrives while a note is not synced and ${full} cannot save it`, async ({ harbor }) => {
  const { laptop, page: first } = await harbor.signedIn()
  await laptop.readyOffline()
  const page = await laptop.window()
  const current = await page.request.get('/index.html')
  const next = (await current.text()).replace('<title>Logbook</title>', '<title>Logbook</title><meta name="next">')
  const integrity = 'sha256-' + createHash('sha256').update(next).digest('base64')
  harbor.rewrite = (path, body) => path === '/sw.js' ? body.replace(/logbook-[0-9a-f]+/, 'logbook-next').replace(/sha256-[\w+/=]+/, integrity)
    : path === '/index.html' ? next : body
  await page.keyboard.type('unsynced')
  harbor.wire = 'fine'
  await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update() })
  await expect(page.getByRole('button', { name: 'Update' })).toBeVisible()
  await page.keyboard.type(' text')
  harbor.wire = 'cut'
  const install = async (tab: Page, name: string, more: string) => {
    const button = tab.getByRole('button', { name })
    const text = await field(tab).inputValue() + more
    if (name === full) {
      await button.evaluate((button: HTMLElement, text) => {
        const { put } = IDBObjectStore.prototype, { setItem } = Storage.prototype
        IDBObjectStore.prototype.put = Storage.prototype.setItem = () => { throw new DOMException('No room', 'QuotaExceededError') }
        addEventListener('room', () => { IDBObjectStore.prototype.put = put; Storage.prototype.setItem = setItem })
        const box = document.querySelector('textarea')!
        box.value = text
        box.dispatchEvent(new InputEvent('input', { bubbles: true }))
        button.click() // before the device answers
      }, text)
      if (tab === page) await expect(first.getByRole('button', { name: 'Reload' })).toBeVisible() // the new worker took over
      await expect(tab.getByText('This device did not save the last change')).toBeVisible()
      await expect(field(tab)).toHaveValue(text)
      await tab.getByRole('button', { name: 'Try again' }).evaluate((button: HTMLElement) => { dispatchEvent(new Event('room')); button.click() })
    } else await field(tab).fill(text)
    await button.click()
    await expect(tab.locator('meta[name=next]')).toBeAttached()
    await expect(field(tab)).toHaveValue(text)
  }
  await install(page, 'Update', ' more')
  await first.locator('.row').click()
  await expect(field(first)).toHaveValue('unsynced text more')
  await install(first, 'Reload', ' here')
  harbor.wire = 'fine'
  await wake(first)
  await expect(status(first)).toHaveText('Synced')
  expect(harbor.files().map(file => harbor.read(file))).toEqual(['unsynced text more here\n'])
})

test('the address has another notebook', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  await page.keyboard.type('mine')
  await expect(status(page)).toHaveText('Synced')
  // The same sessions, but another vault.
  const file = harbor.state + '/state.json'
  writeFileSync(file, readFileSync(file, 'utf8').replace(/"vault": "\w+"/, '"vault": "ANOTHERVAULTALTOGETHER"'))
  await page.keyboard.type(' and more')
  await expect(page.getByText('This address has another notebook now')).toBeVisible()
  expect(harbor.read(harbor.files()[0])).toBe('mine\n')
})

test('what one device writes is on the other at once', async ({ harbor }) => {
  harbor.write('Logs/2026-12-01-080000.md', 'start\n')
  harbor.write('Logs/2026-11-01-080000.md', 'older\n')
  utimesSync(join(harbor.notes, 'Logs/2026-11-01-080000.md'), 1e9, 1e9) // the list has it below
  const [laptop, phone] = await Promise.all([harbor.device('laptop'), harbor.device('phone')])
  const [a, b] = await Promise.all([laptop.signIn(), phone.signIn()])
  await expect.poll(() => harbor.waits).toBe(2)
  const mine = listed(a), theirs = listed(b)
  await a.clock.install()
  for (const words of [' one', ' two', ' three']) {
    await field(a).press('Control+End')
    await a.keyboard.type(words)
    await a.clock.fastForward(AUTOSAVE)
    await expect(field(b)).toHaveValue(new RegExp(words + '$')) // without waiting for news it takes 20 seconds, too long for this
    await expect(status(a)).toHaveText('Synced')
  }
  expect(mine).toEqual([]) // its own notes are no news to it
  expect([...new Set(theirs)]).toEqual([1]) // and the other one hears of nothing else
  // From here on we care where the caret lands, so save each edit right away.
  async function send(page: Page, text: string) {
    await page.keyboard.type(text)
    await page.keyboard.press('Control+s')
  }
  // Back again, and the caret of the laptop stays where it is.
  await field(b).press('Control+End')
  await send(b, ' and the phone')
  await expect(field(a)).toHaveValue('start one two three and the phone')
  await a.keyboard.press('Control+z')
  await expect(a.locator('.toast')).toContainText('These lines have changed since, so Undo stops here.')
  await send(a, ',')
  await expect(field(a)).toHaveValue('start one two three, and the phone')
  // Words that were chosen stay so while their line is the same, also after another note.
  for (const [chosen, come] of [[' and the phone', 'four\n'], [' all', 'five ']]) {
    await expect(field(b)).toHaveValue(await field(a).inputValue())
    await field(a).evaluate((node: HTMLTextAreaElement, chosen) => node.setSelectionRange(node.value.length - chosen.length + 1, node.value.length, 'backward'), chosen)
    if (come === 'five ') await a.keyboard.press('Alt+ArrowDown')
    await field(b).press('Control+Home')
    await send(b, come)
    await expect(a.locator('.row', { hasText: come.trim() })).toBeVisible()
    if (come === 'five ') await a.keyboard.press('Alt+ArrowUp')
    await expect(field(a)).toHaveValue(new RegExp('^' + come))
    await a.keyboard.press('Shift+ArrowLeft') // which goes on where the choosing ended
    await send(a, ' all')
  }
  await expect(field(b)).toHaveValue('five four\nstart one two three, all')
  // In a line that changed, the same word may not be the one that was chosen.
  await field(b).fill('red and red apples')
  await b.keyboard.press('Control+s')
  await expect(field(a)).toHaveValue('red and red apples')
  await field(a).evaluate((node: HTMLTextAreaElement) => node.setSelectionRange(8, 11))
  await field(b).fill('red, and red apples!')
  await b.keyboard.press('Control+s')
  await expect(field(a)).toHaveValue('red, and red apples!')
  await send(a, '!')
  for (const page of [a, b]) await expect(field(page)).toHaveValue('red!, and red apples!')
  // Another log with the same words is another log, and nothing is chosen there.
  harbor.write('Logs/2026-11-01-080000.md', harbor.read('Logs/2026-12-01-080000.md')!)
  await wake(a)
  const other = a.locator('.row:not([aria-current])')
  await expect(other).toContainText('red!')
  await field(a).press('Control+a')
  await other.click()
  await send(a, '?')
  await expect.poll(() => harbor.read('Logs/2026-11-01-080000.md')).toBe('red!, and red apples!?\n')
})

test('a device that was closed only hears what changed since', async ({ harbor }) => {
  for (let i = 0; i <= 100; i++) harbor.write(i + '.md', `Note ${i}\n`)
  const { page } = await harbor.signedIn()
  const heard = listed(page)
  await page.goto('about:blank')
  harbor.write('1.md', 'changed\n')
  rmSync(join(harbor.notes, '2.md'))
  await page.goto('/note/1.md')
  await expect(field(page)).toHaveValue('changed')
  await expect.poll(() => kept(page)).not.toContain('2.md')
  await expect.poll(() => heard).toEqual([1])
  // If the list on the device is wrong, what comes does not add up, and then everything comes again.
  await page.evaluate(() => new Promise<void>(resolve => {
    indexedDB.open('logbook').onsuccess = ({ target }) => {
      const { result: db } = target as IDBOpenDBRequest
      const device = db.transaction('device', 'readwrite').objectStore('device')
      const list = device.get('list')
      list.onsuccess = () => device.put({ ...list.result, notes: '[]' }, 'list')
      device.transaction.oncomplete = () => { db.close(); resolve() }
    }
  }))
  await page.goto('about:blank')
  harbor.write('1.md', 'changed again\n')
  await page.goto('/note/1.md')
  await expect(field(page)).toHaveValue('changed again')
  await expect.poll(() => heard).toEqual([1, 1, 100])
  expect(await kept(page)).toHaveLength(100)
})

test('a hidden window defers checks after a cut and still retries saves', async ({ harbor }) => {
  harbor.write(ENTRY, 'start\n')
  const laptop = await harbor.device()
  await laptop.page.clock.install()
  const page = await laptop.signIn()
  await expect.poll(() => harbor.waits).toBe(1)
  harbor.cut()
  await expect(footer(page)).toHaveText('No connection')
  await turn(page, 'hidden')
  await page.evaluate(() => navigator.locks.request('logbook.sync', () => {})) // a check that began before
  let asked = 0
  harbor.before = path => { if (path === '/healthz' || path === '/api/notes') asked++ }
  harbor.wire = 'fine'
  harbor.write(ENTRY, 'changed\n')
  await page.clock.fastForward(16_000)
  await page.evaluate(() => navigator.locks.request('logbook.sync', () => {}))
  expect(asked).toBe(0)
  await turn(page, 'visible')
  await expect(field(page)).toHaveValue('changed')
  await expect.poll(() => harbor.waits).toBe(1)

  harbor.cut()
  await expect(footer(page)).toHaveText('No connection')
  await field(page).fill('written offline')
  await expect(status(page)).toHaveText('Saved on device')
  await turn(page, 'hidden')
  await page.clock.fastForward(16_000)
  await page.evaluate(() => navigator.locks.request('logbook.sync', () => {}))
  harbor.wire = 'fine'
  await page.clock.fastForward(16_000)
  await expect.poll(() => harbor.read(ENTRY)).toBe('written offline\n')
})

// Chrome can pause a reply after the work is done, even after a write reached disk.
const freezeAt = (page: Page, when: string) => page.evaluate(when => {
  const freeze = (resume?: () => void) => {
    if (resume) document.addEventListener('resume', resume, { once: true })
    document.dispatchEvent(new Event('freeze'))
    Object.assign(window, { frozen: true })
  }
  if (when === 'preparing') {
    const digest = crypto.subtle.digest.bind(crypto.subtle)
    crypto.subtle.digest = async (...args) => {
      crypto.subtle.digest = digest
      const sum = await digest(...args)
      await new Promise<void>(resume => freeze(resume))
      return sum
    }
  } else if (when === 'syncing' || when === 'sending') {
    const { get } = IDBObjectStore.prototype
    IDBObjectStore.prototype.get = function (key) {
      const result = get.call(this, key)
      if (when === 'sending' ? this.name === 'notes' : this.name === 'device' && key === 'server' && this.transaction.mode === 'readonly') {
        IDBObjectStore.prototype.get = get
        result.addEventListener('success', event => event.stopImmediatePropagation())
        queueMicrotask(freeze)
      }
      return result
    }
  } else {
    const { put } = IDBObjectStore.prototype
    IDBObjectStore.prototype.put = function (...args) {
      const result = put.apply(this, args)
      const pause = when === 'the list' ? this.name === 'device' && args[1] === 'server'
        : when === 'a draft' ? this.name === 'notes' && args[0].draft !== null
        : this.name === 'notes' && (when === 'a batch' ? args[0].path === 'Map.md' : args[0].draft === null)
      if (pause) {
        IDBObjectStore.prototype.put = put
        const tx = this.transaction, done = tx.oncomplete!
        tx.oncomplete = event => {
          if (when !== 'a draft') return freeze(() => done.call(tx, event))
          // Wait for the other window to queue before freezing, and answer after waking.
          addEventListener('written', () => done.call(tx, event), { once: true })
          Object.assign(window, { committed: true })
        }
      }
      return result
    }
  }
}, when)

for (const when of ['sync', 'History']) test(`another window can save when ${when} waits for a local draft in a frozen window`, async ({ harbor }) => {
  harbor.write('Pier.md', 'start\n\nlast\n')
  const { laptop, page } = await harbor.signedIn('/note/Pier.md')
  const open = when === 'sync' ? await laptop.window('/note/Pier.md') : undefined
  if (open) await expect(open.locator('.sync')).toHaveText('Synced')
  await page.keyboard.press('Control+e')
  await freezeAt(page, 'a draft')
  // Only the action below gets the lock, before the ordinary typing timer.
  await page.clock.install()
  await stopClock(page)
  await field(page).fill('mine\n\nlast')
  if (when === 'History') await command(page, 'y')
  else await wake(page)
  await page.clock.runFor(250)
  await page.waitForFunction(async () => 'committed' in window && (await navigator.locks.query()).held?.some(lock => lock.name === 'logbook.sync'))
  await page.clock.resume()
  if (when === 'sync') await field(page).fill('mine too\n\nlast') // still only in memory
  await turn(page, 'hidden')
  const other = open ?? await laptop.window('/note/Pier.md') // takes over the backup
  const queued = () => other.evaluate(async () => (await navigator.locks.query()).pending?.some(lock => lock.name === 'logbook.sync'))
  await wake(other)
  await expect.poll(queued).toBe(true)
  await page.evaluate(() => document.dispatchEvent(new Event('freeze')))
  try {
    await expect.poll(queued).toBe(false)
    await expect(field(other)).toHaveValue('mine\n\nlast')
    await other.keyboard.press('Control+e')
    await field(other).fill('mine\n\ntheirs')
    await other.keyboard.press('Control+s')
    await expect.poll(() => harbor.read('Pier.md')).toBe('mine\n\ntheirs\n')
    await expect(status(other)).toHaveText('Synced')
  } finally {
    await page.evaluate(() => document.dispatchEvent(new Event('resume')))
    await kept(page) // the first window can hear about the other edit before its own
    await page.evaluate(() => dispatchEvent(new Event('written')))
  }
  const result = when === 'sync' ? 'mine too\n\ntheirs' : 'mine\n\ntheirs'
  for (const tab of [page, other]) {
    await expect(field(tab)).toHaveValue(result)
    await expect(status(tab)).toHaveText('Synced')
  }
  if (when === 'History') await expect(page.getByRole('radiogroup', { name: 'Versions' })).toContainText('now')
  expect(harbor.read('Pier.md')).toBe(result + '\n')
  expect(harbor.files()).toEqual(['Pier.md'])
  expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('logbook.left')))).toEqual([])
})

for (const more of ['', '\n\nCheck map']) test(`a frozen window does not repeat an edit another window undid offline${more ? ', even if typing continues' : ''}`, async ({ harbor }) => {
  harbor.write(ENTRY, 'Pack bags\n\nCall Jo\n')
  const { laptop, page } = await harbor.signedIn()
  await freezeAt(page, 'a draft')
  await field(page).fill('Pack boots\n\nCall Jo')
  await page.waitForFunction(() => 'committed' in window)
  await field(page).fill('Pack\n\nCall Jo')
  await turn(page, 'hidden')
  await page.evaluate(() => document.dispatchEvent(new Event('freeze')))

  const other = await laptop.window()
  await expect(field(other)).toHaveValue('Pack\n\nCall Jo')
  await expect(status(other)).toHaveText('Synced')
  expect(harbor.read(ENTRY)).toBe('Pack\n\nCall Jo\n')
  await saveOffline(harbor, other, 'Pack boots\n\nCall Sam')
  await page.evaluate(() => document.dispatchEvent(new Event('resume')))
  await kept(page) // the other window's edit arrives before the reply to the first write
  if (more) await field(page).fill('Pack\n\nCall Jo' + more)
  await page.evaluate(() => dispatchEvent(new Event('written')))
  const next = 'Pack boots\n\nCall Sam' + more
  for (const tab of [page, other]) {
    await expect(status(tab)).toHaveText('Saved on device')
    await expect(field(tab)).toHaveValue(next)
  }

  harbor.wire = 'fine'
  await wake(other)
  await expect.poll(() => harbor.read(ENTRY)).toBe(next + '\n')
  for (const tab of [page, other]) {
    await tab.reload()
    await expect(status(tab)).toHaveText('Synced')
    await expect(field(tab)).toHaveValue(next)
  }
  expect(harbor.files()).toEqual([ENTRY])
})

for (const more of ['', '\n\nCheck map']) test(`reloading a second window keeps an undo${more ? ' and unwritten lines in the first' : ''}`, async ({ harbor }) => {
  harbor.write(ENTRY, 'Pack bags\n\nCall Jo\n')
  const { laptop, page } = await harbor.signedIn()
  const other = await laptop.window()
  await expect(field(other)).toHaveValue('Pack bags\n\nCall Jo')
  await laptop.readyOffline()
  await freezeAt(page, 'a draft')
  await field(page).fill('Pack boots\n\nCall Jo')
  await page.waitForFunction(() => 'committed' in window)
  if (more) await field(page).fill('Pack boots\n\nCall Jo' + more)
  await turn(page, 'hidden')
  await page.evaluate(() => document.dispatchEvent(new Event('freeze')))
  await expect(field(other)).toHaveValue('Pack boots\n\nCall Jo')
  const next = 'Pack bags\n\nCall Sam'
  await saveOffline(harbor, other, next)
  await other.reload()
  await expect(status(other)).toHaveText('Saved on device')
  await expect(field(other)).toHaveValue(next + more)
  await page.evaluate(() => { document.dispatchEvent(new Event('resume')); dispatchEvent(new Event('written')) })
  harbor.wire = 'fine'
  await wake(other)
  await expect.poll(() => harbor.read(ENTRY)).toBe(next + more + '\n')
  await turn(page, 'visible') // it may have tried before the connection was back, and a hidden window waits then
  for (const tab of [page, other]) {
    await expect(status(tab)).toHaveText('Synced')
    await expect(field(tab)).toHaveValue(next + more)
  }
  expect(harbor.files()).toEqual([ENTRY])
})

test('the reply to Keep both comes after another edit was saved on this device', async ({ harbor }) => {
  harbor.write(ENTRY, 'first\n')
  const { page } = await harbor.signedIn()
  await conflict(harbor, page, 'mine', 'theirs')
  await freezeAt(page, 'confirming')
  await review(page).getByRole('button', { name: 'Keep both' }).click()
  await page.waitForFunction(() => 'frozen' in window)
  try {
    await writeDraft(page, 'mine again')
  } finally { await page.evaluate(() => document.dispatchEvent(new Event('resume'))) }
  const copy = ENTRY.replace('.md', '-2.md')
  await expect.poll(() => harbor.files()).toContain(copy)
  expect(harbor.read(copy)).toBe('mine\n')
  await expect(field(page)).toHaveValue('mine again')
  await expect(status(page)).toHaveText('Needs review')
})

for (const when of ['opening', 'syncing', 'sending', 'preparing', 'confirming']) test(`a window frozen while ${when} the notes on this device lets another window save`, async ({ harbor }) => {
  harbor.write(ENTRY, 'start\n')
  const { laptop, page } = await harbor.signedIn()
  const sending = when !== 'opening' && when !== 'syncing'
  const before = sending ? 'written offline' : 'start'
  if (when === 'opening') {
    await holdNotes(page)
    await page.reload()
    await expect(field(page)).toHaveValue('start')
    await page.evaluate(() => document.dispatchEvent(new Event('freeze')))
  } else {
    if (sending) {
      await saveOffline(harbor, page, before)
      await expect(page.locator('.sync')).toContainText('No connection')
    }
    await freezeAt(page, when)
    harbor.wire = 'fine'
    await wake(page)
    await page.waitForFunction(() => 'frozen' in window)
  }
  try {
    const other = await laptop.window()
    await expect(field(other)).toHaveValue(before)
    await field(other).fill('next')
    await other.keyboard.press('Control+s')
    await expect.poll(() => harbor.read(ENTRY)).toBe('next\n')
    await expect(field(page)).toHaveValue(before)
  } finally {
    if (when === 'opening') await readAll(page)
    await page.evaluate(() => document.dispatchEvent(new Event('resume')))
  }
  await expect(field(page)).toHaveValue('next')
  await expect(status(page)).toHaveText('Synced')
})

for (const part of ['a batch', 'the list']) test(`a window frozen as ${part} reaches disk shows those notes when it wakes`, async ({ harbor }) => {
  harbor.write(ENTRY, 'start\n')
  const { laptop, page } = await harbor.signedIn()
  await freezeAt(page, part)
  harbor.write('Map.md', 'a map\n')
  await wake(page)
  await page.waitForFunction(() => 'frozen' in window)
  try {
    const other = await laptop.window()
    await expect(field(other)).toHaveValue('start')
    await field(other).fill('next')
    await other.keyboard.press('Control+s')
    await expect.poll(() => harbor.read(ENTRY)).toBe('next\n')
    await expect(other.locator('.sync')).toHaveText('Synced')
    await expect.poll(() => kept(other)).toContain('Map.md')
    harbor.cut()
  } finally {
    await page.evaluate(() => document.dispatchEvent(new Event('resume')))
  }
  await expect(field(page)).toHaveValue('next')
  await expect(page.locator('.scopes button', { hasText: 'Notes' })).toHaveText('Notes 2')
  await page.locator('.scopes button', { hasText: 'Notes' }).click()
  await page.locator('.row', { hasText: 'Map' }).click()
  await expect(field(page)).toHaveValue('a map')
})

for (const [path, panel] of [
  ['/api/notes'], ['/api/read'], ['/api/history', 'History'], ['/api/notes', 'History'],
  ['/api/files', 'Files'], ['/api/notes', 'Files'], ['/api/trashed', 'Trash'],
] as const) test(`a window frozen during ${path}${panel ? ' for ' + panel : ''} does not hold up another window’s save`, async ({ harbor }) => {
  harbor.write(ENTRY, 'start\n')
  if (panel === 'History') harbor.write('Map.md', 'a map\n')
  const { laptop, page } = await harbor.signedIn(panel === 'History' ? '/note/Map.md' : '/log')
  const { asked, go } = hold(harbor, path)
  if (panel === 'History') await command(page, 'y')
  else if (panel) {
    await page.getByRole('button', { name: 'Settings' }).first().click()
    await page.getByRole('tab', { name: panel }).click()
  } else {
    harbor.write('Map.md', 'a map\n')
    await wake(page)
  }
  await asked
  harbor.before = () => {} // only this window is waiting for an answer
  try {
    const other = await laptop.window('/log')
    await expect(field(other)).toHaveValue('start')
    await page.evaluate(() => document.dispatchEvent(new Event('freeze')))
    await other.clock.install()
    await field(other).fill('next')
    await other.keyboard.press('Control+s')
    await expect.poll(() => harbor.read(ENTRY)).toBe('next\n')
    await other.clock.fastForward(500) // the status waits for a pause in typing
    await expect(footer(other)).toHaveText('Synced')
  } finally {
    go()
    await page.evaluate(() => document.dispatchEvent(new Event('resume')))
  }
  await expect(field(page)).toHaveValue(panel === 'History' ? 'a map' : 'next')
  await expect(footer(page)).toHaveText('Synced')
  if (panel === 'History') await expect(page.getByRole('dialog', { name: 'History of Map' })).toContainText('There are no earlier versions yet.')
  else if (panel) await expect(page.getByRole('tabpanel', { name: panel })).toContainText(panel === 'Files' ? 'There are no files yet.' : 'The trash is empty.')
  await expect.poll(() => kept(page)).toEqual(harbor.files())
})

/** A server that gives out notes only as fast as the test says. */
async function slowly(harbor: Harbor, count = 1200) {
  const old = (path: string, text: string, minutes: number) => {
    harbor.write(path, text)
    const at = Date.now() / 1000 - minutes * 60
    utimesSync(join(harbor.notes, path), at, at)
  }
  for (let i = 0; i < count; i++) old(`Archive/note ${i}.md`, `text ${i}\n`, i + 10)
  old('Archive/Old.md', 'the very last\n\n- [ ] Buy rope\n', 9000)
  old('Projects/Old.md', 'another one\n', 9001)
  old('Asked.md', '# Asked for\n\n![[Archive/Old]]\n', 9002)
  const asked: string[][] = []
  let free = 0
  let next = () => {}
  harbor.before = async (path, body) => {
    if (path !== '/api/read') return
    asked.push(JSON.parse(body).paths)
    while (free < asked.length && harbor.wire === 'fine') await new Promise<void>(resolve => { next = resolve })
  }
  /** Lets this many more batches through. */
  const give = (more: number) => { free += more; next() }
  return { asked, give }
}

/** Sign in on a new device without waiting for the first sync to finish. */
async function startSync(harbor: Harbor, path: string) {
  const laptop = await harbor.device()
  const { page } = laptop
  await page.goto(path)
  await page.getByLabel('Access key').fill(harbor.key)
  await page.keyboard.press('Enter')
  return { laptop, page }
}

const footer = (page: Page) => page.locator('.sync')

test('a duplicate ID rolls back the batch and keeps a draft written in another window', async ({ harbor }) => {
  const paths = ['A.md', 'B.md', 'C.md']
  for (const path of paths) harbor.write(path, path + '\n')
  const laptop = await harbor.device()
  await laptop.page.addInitScript(() => {
    const { add } = IDBObjectStore.prototype
    IDBObjectStore.prototype.add = function (...args) {
      if (this.name === 'notes') {
        IDBObjectStore.prototype.add = add
        add.apply(this, args) // the next add of this ID will fail
        // This transaction runs after the abort, ahead of the retry. The other
        // window closed before it could tell this one about the draft.
        const other = this.transaction.db.transaction('notes', 'readwrite')
        other.objectStore('notes').put({ ...args[0], draft: 'from another window', rev: 1 })
      }
      return add.apply(this, args)
    }
  })
  const page = await laptop.signIn()
  expect(await kept(page)).toEqual(paths)
  expect(paths.map(path => harbor.read(path))).toContain('from another window\n')
})

test('on a new device, the note that is asked for comes first, then the newest', async ({ harbor }) => {
  const { asked, give } = await slowly(harbor)
  const { page } = await startSync(harbor, '/note/Asked.md')
  await expect(footer(page)).toHaveText('Getting notes, 0 of 1203')
  await expect(page.getByText('Sign in to sync.')).toHaveCount(0) // that is just done
  await expect(page.getByRole('button', { name: 'Notes 1203' })).toBeVisible() // their names can be found already
  await expect(page.locator('main .path')).toHaveText('Asked.md')
  await expect(field(page)).toBeHidden() // typing here would make another note
  give(1)
  await expect(page.locator('article h1')).toHaveText('Asked for')
  await expect(footer(page)).toHaveText('Getting notes, 1 of 1203')
  await expect.poll(() => asked.length).toBe(2)
  expect(asked[0]).toEqual(['Asked.md'])
  expect(asked[1]).toEqual(Array.from({ length: 50 }, (_, i) => `Archive/note ${i}.md`))

  // The list has all of them, and says that it does not know them yet.
  await page.getByRole('button', { name: 'Latest first' }).click()
  await expect(page.locator('.row').first()).toContainText('Not here yet')
  await page.keyboard.press('Control+Shift+f')
  await page.keyboard.type('asked')
  await expect(page.locator('.found')).toHaveText('1 found so far')
  await page.keyboard.type(' nowhere')
  await expect(page.locator('.empty')).toContainText('some notes are not here yet')
  await page.keyboard.press('Escape')

  // One of them comes next, before the 1,000 others that are left.
  await page.getByRole('button', { name: 'Notes in folders' }).or(page.getByRole('button', { name: 'Latest first' })).click()
  await page.locator('.row[title="Projects"]').click()
  await page.locator('.row[title="Projects/Old.md"]').click()
  await expect(page.getByText('Getting this note.')).toBeVisible()
  await expect(page.locator('article h1')).toHaveText('Asked for')
  give(1)
  await expect.poll(() => asked.length).toBe(3)
  expect(asked[2]).toEqual(['Projects/Old.md'])
  give(1)
  await expect(page.locator('article')).toHaveText('another one')
  await expect(page.getByText('Getting this note.')).toBeHidden()

  // Writing works meanwhile, and a link to a name that is there twice says which one.
  await page.clock.install()
  await page.keyboard.press('Control+e')
  await field(page).press('Control+End')
  await page.keyboard.type(' [[Archive/ol')
  await page.getByRole('option').first().click()
  await expect(field(page)).toHaveValue('another one [[Archive/Old]]')
  await expect(status(page)).toHaveText('Saved on device')
  await page.clock.fastForward(1100)
  await field(page).press('End')
  await page.keyboard.type('!')
  give(1) // the save is already due, even if typing continues
  await expect.poll(() => harbor.read('Projects/Old.md')).toBe('another one [[Archive/Old]]!\n')
  await newNote(page)
  await page.keyboard.type('a new one')
  await expect(status(page)).toHaveText('Saved on device')

  // A task can be in what is still to come.
  await command(page, 'x')
  const tasks = page.getByRole('dialog', { name: 'Open tasks' })
  await expect(tasks.locator('p')).toHaveText('Some notes are not here yet.')
  give(99)
  await expect(tasks.getByRole('checkbox', { name: 'Buy rope' })).toBeVisible()
  await expect(tasks.locator('p')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(footer(page)).toHaveText('Synced')
  await expect(field(page)).toHaveValue('a new one')
  expect(harbor.read('Projects/Old.md')).toBe('another one [[Archive/Old]]!\n')
  expect(asked.flat()).toHaveLength(1203)
  expect(harbor.read('Asked.md')).toBe('# Asked for\n\n![[Archive/Old]]\n')
  expect(await kept(page)).toEqual(harbor.files())
})

test('a note that is removed while a new device asks for it holds nothing up', async ({ harbor }) => {
  const { asked, give } = await slowly(harbor)
  const { page } = await startSync(harbor, '/note/Asked.md')
  await expect.poll(() => asked.length).toBe(1)
  rmSync(join(harbor.notes, 'Asked.md'))
  give(2)
  await expect(page.locator('article')).toHaveText('text 0')
  give(99)
  await expect(footer(page)).toHaveText('Synced')
  await expect(page.getByRole('button', { name: 'Notes 1202' })).toBeVisible()
})

test('what a note embeds is always what its link leads to', async ({ harbor }) => {
  harbor.write('Team/Home.md', '![[Crew.md #Night watch]]\n\n![[Plan]]\n')
  harbor.write('Other/Plan.md', 'By Drew\n')
  const { page } = await harbor.signedIn('/note/Team/Home.md')
  await expect(page.locator('.embed')).toContainText(['By Drew'])
  harbor.write('Crew.md', 'Everyone\n\n## Night watch\n\nSam\n')
  await wake(page)
  await expect(page.locator('.embed').first()).toContainText('Sam')
  harbor.write('Team/Plan.md', 'By Alex\n') // this one is closer
  await wake(page)
  await expect(page.locator('.embed').last()).toContainText('By Alex')
  await page.locator('.embed').last().getByRole('link').first().click()
  await expect(page.locator('main > header .path')).toHaveText('Team/Plan.md')
})

test('what a note embeds appears when it arrives, and a link leads into it', async ({ harbor }) => {
  const { give } = await slowly(harbor)
  harbor.write('Asked.md', '# Asked for\n\n![[Archive/Old]]\n\nSee [[#Asked for]] or [[Archive/Old#Night]].\n')
  harbor.write('Archive/Old.md', 'the very last\n\n' + 'Rope\n\n'.repeat(60) + '# Night\n')
  const { page } = await startSync(harbor, '/note/Asked.md')
  give(1)
  await expect(page.locator('article h1')).toHaveText('Asked for')
  await expect(page.locator('article')).not.toContainText('the very last')
  const [here, there] = [page.locator('article p a').first(), page.locator('article p a').last()], coming = page.getByText('Getting this note.')
  for (const elsewhere of [() => here.click(), () => page.locator('.row[title="Asked.md"]').click(), () => page.goBack()]) {
    await there.click()
    await expect(coming).toBeVisible()
    await elsewhere() // and nothing takes the place later
    await expect(coming).toBeHidden({ timeout: 5000 }) // by itself it goes after 8 seconds
  }
  await there.click()
  await expect(coming).toBeVisible()
  give(99)
  await expect(page.locator('article h1')).toHaveText('Night')
  await expect(page.locator('article h1')).toBeFocused()
  await page.goBack()
  await expect(page.locator('article .embed')).toContainText('the very last')
})

test('typing keeps a note that is on its way from taking the place', async ({ harbor }) => {
  const { give } = await slowly(harbor)
  const { page } = await startSync(harbor, '/note/Asked.md')
  give(1)
  await expect(page.locator('article h1')).toHaveText('Asked for')
  await page.keyboard.press('Control+e')
  await page.locator('.row[title="Projects"]').click()
  await page.locator('.row[title="Projects/Old.md"]').click()
  await expect(page.getByText('Getting this note.')).toBeVisible()
  await page.locator('.row[title="Projects/Old.md"]').click({ button: 'right' })
  await page.keyboard.press('y') // it has no history yet, and that of the open note is not the one
  await field(page).press('Control+End')
  await page.keyboard.type('mine')
  await expect(page.getByText('Getting this note.')).toBeHidden()
  give(99)
  await expect(footer(page)).toHaveText('Synced')
  await expect(field(page)).toHaveValue(/mine$/)
  expect(harbor.read('Projects/Old.md')).toBe('another one\n')
})

test('a break while getting more notes does not promise they are all here', async ({ harbor }) => {
  harbor.write('Home.md', 'Already here\n')
  const { laptop, page } = await harbor.signedIn('/')
  await laptop.readyOffline()
  const { give } = await slowly(harbor, 50)
  give(1)
  await wake(page)
  await expect(footer(page)).toHaveText('Getting notes, 51 of 54')
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.getByText('Not ready offline yet.')).toBeVisible()
  harbor.cut()
  give(0)
  await expect(footer(page)).toHaveText('No connection, some notes are missing')
  await page.reload()
  await expect(footer(page)).toHaveText('No connection, some notes are missing')
  await page.getByRole('searchbox').fill('Buy rope')
  await expect(page.locator('.empty')).toContainText('some notes are not here yet')
  await expect(page.getByText('make it a new note')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.locator('.row[title="Home.md"]').click()
  await page.keyboard.press('Control+e')
  await field(page).fill('Edited offline')
  await expect(status(page)).toHaveText('Saved on device')
  harbor.wire = 'fine'
  await wake(page)
  await expect.poll(() => harbor.read('Home.md')).toBe('Edited offline\n') // even if the next download never finishes
  await page.getByRole('searchbox').fill('Buy rope')
  give(99)
  await wake(page)
  await expect(footer(page)).toHaveText('Synced')
  await expect(page.locator('.row')).toContainText('Buy rope')
})

test('a break in the first sync goes on where it was', async ({ harbor }) => {
  const { asked, give } = await slowly(harbor)
  const { page } = await startSync(harbor, '/note/Asked.md')
  give(3)
  await expect(footer(page)).toHaveText('Getting notes, 551 of 1203')
  harbor.cut()
  give(0)
  await expect(footer(page)).toHaveText('No connection, some notes are missing')
  await page.locator('.row[title="Projects"]').click()
  await page.locator('.row[title="Projects/Old.md"]').click()
  await expect(page.getByText('This note is not on this device yet.')).toBeVisible()
  await page.locator('.row[title="Projects/Old.md"]').click({ button: 'right' })
  await page.keyboard.press('y') // nor its history, and that of the open note is not the one
  await page.keyboard.press('Control+e')
  await field(page).press('Control+End')
  await page.keyboard.type('mine')
  await expect(status(page)).toHaveText('Saved on device')
  await page.goto('about:blank') // or this page goes on before the next one does
  const before = asked.flat().slice(0, 551)
  asked.length = 0

  harbor.wire = 'fine'
  give(99)
  await page.goto('/note/Asked.md')
  await expect(footer(page)).toHaveText('Synced')
  await expect(field(page)).toHaveValue(/mine$/)
  expect(asked.flat().filter(path => before.includes(path))).toEqual([])
  expect(asked.flat()).toHaveLength(1203 - 551)
  expect(await kept(page)).toEqual(harbor.files())
  expect(harbor.read('Asked.md')).toMatch(/mine\n$/)
})

test('another window goes on with the first sync when the first one is closed', async ({ harbor }) => {
  const { give } = await slowly(harbor)
  const { laptop } = await startSync(harbor, '/note/Asked.md')
  give(3)
  await expect(footer(laptop.page)).toHaveText('Getting notes, 551 of 1203')
  // It may be closed before it could tell the other one what arrived.
  await laptop.context.addInitScript(() => Object.defineProperty(BroadcastChannel.prototype, 'onmessage', { set() {} }))
  const other = await laptop.window('/')
  await expect(footer(other)).toHaveText('Getting notes')
  give(1)
  await expect(footer(laptop.page)).toHaveText('Getting notes, 1051 of 1203')
  await laptop.page.close()
  give(99)
  await expect(footer(other)).toHaveText('Synced')
  expect(await kept(other)).toEqual(harbor.files())
  await expect(other.getByRole('button', { name: 'Notes 1203' })).toBeVisible()
})

test('links in notes that are not here yet are changed too', async ({ harbor }) => {
  const { give } = await slowly(harbor)
  const { page } = await startSync(harbor, '/log')
  give(1)
  await expect(footer(page)).toHaveText('Getting notes, 50 of 1203')
  await page.keyboard.type('a thought')
  await expect(status(page)).toHaveText('Saved on device')
  const path = (await page.locator('header .path').textContent())!
  harbor.write('Archive/Old.md', `See [[${path.slice(5, -3)}]].\n`)
  await page.keyboard.press('F2')
  await page.getByRole('textbox', { name: 'Folder and name' }).fill('Thought')
  await page.keyboard.press('Enter')
  await expect(page.locator('header .path')).toHaveText('Thought.md')
  give(99)
  await expect(footer(page)).toHaveText('Synced')
  await expect.poll(() => harbor.read('Archive/Old.md')).toBe('See [[Thought]].\n')
})

test('signing out in the middle of the first sync leaves nothing', async ({ harbor }) => {
  const { give } = await slowly(harbor)
  const { page } = await startSync(harbor, '/note/Asked.md')
  give(3)
  await expect(footer(page)).toHaveText('Getting notes, 551 of 1203')
  await page.getByRole('button', { name: 'Settings' }).first().click()
  await page.getByRole('button', { name: 'Sign out…' }).click()
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  give(99)
  await expect(page.getByLabel('Access key')).toBeVisible()
  await page.waitForTimeout(500)
  expect(await kept(page)).toEqual([])
})

test('a draft from another window arrives while the same note is coming back', async ({ harbor }) => {
  harbor.write(ENTRY, 'morning\n')
  const { laptop, page } = await harbor.signedIn()
  const { b, busy } = await deaf(laptop)
  await expect(field(b)).toHaveValue('morning')
  await expect(footer(b)).toHaveText('Synced')
  await busy(true)
  rmSync(join(harbor.notes, ENTRY))
  await wake(page)
  await expect(page.locator('.row')).toHaveCount(0)

  const { asked, go } = hold(harbor, '/api/read')
  harbor.write(ENTRY, 'morning\n')
  await wake(page)
  await asked
  try {
    await field(b).fill('morning tide')
    await expect(page.locator('.row')).toContainText('morning tide')
  } finally { go() }
  await expect.poll(() => harbor.read(ENTRY)).toBe('morning tide\n')
  await busy(false)
  await expect(footer(b)).toHaveText('Synced')
  expect(await kept(page)).toEqual([ENTRY])
})

test('a note put back just after the device asked for it is still downloaded', async ({ harbor }) => {
  harbor.write(ENTRY, 'still here\n')
  harbor.write('Other.md', 'next batch\n')
  const file = join(harbor.notes, ENTRY)
  // On the first read the note is away, on the second the whole list is as it was again.
  let reads = 0
  harbor.before = path => {
    if (path !== '/api/read') return
    if (++reads === 1) renameSync(file, file + '.away')
    else if (reads === 2) renameSync(file + '.away', file)
  }
  const { laptop, page } = await harbor.signedIn('/note/' + ENTRY)
  expect(await kept(page)).toEqual([ENTRY, 'Other.md'])
  await laptop.readyOffline()
  harbor.cut()
  await page.goto('/log')
  await expect(field(page)).toHaveValue('still here')
})

test('a stale window cannot accept a list that is missing a restored note here', async ({ harbor }) => {
  harbor.write(ENTRY, 'first thought\n')
  const { laptop, page: a } = await harbor.signedIn()
  const { b, busy } = await deaf(laptop)
  await expect(field(b)).toHaveValue('first thought')
  await busy(true)
  rmSync(join(harbor.notes, ENTRY))
  await wake(a)
  await expect(a.locator('.row')).toHaveCount(0)
  await a.close()
  harbor.write(ENTRY, 'first thought\n')
  harbor.write('Logs/new.md', 'another\n')
  await b.evaluate(() => (globalThis as unknown as { online: () => void }).online())
  await wake(b)
  await expect(b.locator('.row', { hasText: 'another' })).toBeVisible()
  await b.evaluate(() => navigator.locks.request('logbook.sync', () => {}))
  await busy(false)
  await b.reload()
  await expect(b.locator('.sync')).toHaveText('Synced')
  expect(await kept(b)).toEqual(harbor.files())
})
