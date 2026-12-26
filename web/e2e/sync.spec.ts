import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, field, holdNotes, kept, newNote, NO_ROUTE, readAll, safari, status, test, type Harbor } from './harbor.ts'

test('an entry becomes a file', async ({ harbor }) => {
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await page.keyboard.type('Harbor launch moved to Friday\nAsk Sam')
  await expect(status(page)).toHaveText('Synced')
  const [file] = harbor.files()
  expect(file).toMatch(/^Logs\/\d{4}-\d\d-\d\d-\d{6}\.md$/)
  expect(harbor.read(file)).toBe('Harbor launch moved to Friday\nAsk Sam\n')
  await page.keyboard.type('!')
  await expect.poll(() => harbor.read(file)).toBe('Harbor launch moved to Friday\nAsk Sam!\n')
  expect(harbor.files()).toHaveLength(1)
  expect(laptop.problems).toEqual([])
})

test('visiting makes no files', async ({ harbor }) => {
  const laptop = await harbor.device()
  const page = await laptop.signIn()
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

test('writing without a connection, and the app is killed', async ({ harbor }) => {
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
  expect(second.problems).toEqual([])
})

test('closing before a full device can say no warns about the last words', async ({ harbor }) => {
  test.skip(safari, 'WebKit does not show a beforeunload dialog here.')
  harbor.write(ENTRY, 'one\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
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
  await expect(status(page)).toHaveText('Not saved')
})

test('the last letters are there when the page goes away while they are typed', async ({ harbor }) => {
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await expect(page.locator('.sync')).toHaveText('Synced')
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
  expect(laptop.problems).toEqual([])
})

test('words typed before all notes were read are there when the page goes away', async ({ harbor }) => {
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await page.keyboard.type('One')
  await expect(status(page)).toHaveText('Synced')
  await holdNotes(page)
  await page.reload()
  await expect(field(page)).toHaveValue('One')
  await field(page).press('Control+End')
  await page.keyboard.type(' and two')
  await page.reload()
  await expect(field(page)).toHaveValue('One and two')
  await readAll(page)
  await expect(status(page)).toHaveText('Synced')
  expect(harbor.files().map(file => harbor.read(file))).toEqual(['One and two\n'])
  expect(laptop.problems).toEqual([])
})

test('words typed before all notes were read are sent when the window is hidden by then', async ({ harbor }) => {
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await page.keyboard.type('One')
  await expect(status(page)).toHaveText('Synced')
  await holdNotes(page)
  await page.reload()
  await expect(field(page)).toHaveValue('One')
  await field(page).press('Control+End')
  await page.keyboard.type(' and two')
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await readAll(page, 'notes')
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('logbook.left')))).toEqual([]) // they are in the note
  expect(harbor.read(harbor.files()[0])).toBe('One\n')
  await readAll(page)
  await expect.poll(() => harbor.files().map(file => harbor.read(file))).toEqual(['One and two\n'])
  expect(laptop.problems).toEqual([])
})

test('what a window left does not come back over what was written later', async ({ harbor }) => {
  const laptop = await harbor.device()
  const page = await laptop.signIn()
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
      if (name === 'full' && this.name === 'notes') throw new DOMException('No room', 'QuotaExceededError')
      return put.apply(this, args)
    }
  })
  const a = await laptop.signIn()
  const b = await laptop.window()
  await expect(field(b)).toHaveValue('start')
  await laptop.readyOffline()
  harbor.cut()
  await b.evaluate(() => { name = 'full' })
  await field(b).fill('start and more here')
  await expect(status(b)).toHaveText('Not saved')
  await field(a).fill('start and more there')
  await expect(status(a)).toHaveText('Saved on device')
  await b.reload() // it takes over what it left, and has no room for it yet
  await b.waitForTimeout(500)
  await b.evaluate(() => { name = '' })
  const files = () => harbor.files().map(file => harbor.read(file)).sort()
  harbor.wire = 'fine'
  await expect.poll(files, { timeout: 20_000 }).toEqual(['start and more here\n', 'start and more there\n'])
  const c = await laptop.window()
  await expect(c.locator('.sync')).toHaveText('Synced')
  await expect(c.locator('.row')).toHaveCount(2)
  expect(await c.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('logbook.left')))).toEqual([])
  expect(files()).toHaveLength(2)
  expect(laptop.problems).toEqual([])
})

test('what a window left and nobody can read does not keep Logbook from starting', async ({ harbor }) => {
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await page.evaluate(() => ['{', 'null', '[{"id":"a","text":"x"}]'].forEach((value, i) => localStorage.setItem('logbook.left.' + i, value)))
  await page.reload()
  await page.locator('main').waitFor()
  await page.keyboard.type('Still here')
  await expect(status(page)).toHaveText('Synced')
})

test('a proxy that changes every tag does not keep a device asking', async ({ harbor }) => {
  test.skip(safari, NO_ROUTE)
  const { page } = await harbor.device()
  let asked = 0
  await page.route('**/api/wait', route => route.fulfill({ status: 204, headers: { etag: `"${asked++}"` } }))
  await page.goto('/log')
  await page.getByLabel('Access key').fill(harbor.key)
  await page.keyboard.press('Enter')
  await expect(page.locator('.sync')).toHaveText('Synced')
  await page.waitForTimeout(4000)
  expect(asked).toBeLessThan(4)
})

test('a change that was undone before this device asked for it does not end the waiting', async ({ harbor }) => {
  const key = harbor.agent('pilot')
  const use = (name: string, path: string) => fetch(harbor.url + '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: name === 'write' ? { path, text: 'x' } : { path } } }) })
  const laptop = await harbor.device()
  const page = await laptop.signIn('/')
  const names = page.locator('.row .name')
  await expect.poll(() => harbor.waits).toBe(1)
  let go = () => {}
  const undone = new Promise<void>(resolve => { go = resolve })
  let asked = false
  harbor.before = path => { if (path === '/api/notes') { asked = true; return undone } }
  await use('write', 'Pier.md')
  await expect.poll(() => asked).toBe(true)
  await use('trash', 'Pier.md')
  go()
  await expect.poll(() => harbor.waits).toBe(1)
  // The list becomes what it was once more, and the next change is still seen at once.
  await use('write', 'Crew.md')
  await expect(names).toHaveText(['Crew'])
  await use('trash', 'Crew.md')
  await expect(names).toHaveCount(0)
  await use('write', 'Oak.md')
  await expect(names).toHaveText(['Oak'])
  expect(laptop.problems).toEqual([])
})

test('the server saves, but its answers get lost', async ({ harbor }) => {
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  harbor.wire = 'lose answers'
  await page.keyboard.type('one')
  await expect.poll(() => harbor.files().length).toBe(1)
  await page.keyboard.type(' two')
  await expect.poll(() => harbor.saves.length, { timeout: 15_000 }).toBeGreaterThan(1)
  await page.keyboard.type(' three')
  await page.waitForTimeout(300)
  harbor.wire = 'fine'
  await page.evaluate(() => dispatchEvent(new Event('online')))
  await expect(status(page)).toHaveText('Synced')
  expect(harbor.files()).toHaveLength(1)
  expect(harbor.read(harbor.files()[0])).toBe('one two three\n')
  await expect(field(page)).toHaveValue('one two three')
  await expect(page.locator('.row')).toHaveCount(1)
})

test('two devices, one after the other', async ({ harbor }) => {
  harbor.write('Logs/2026-12-01-080000.md', 'start\n')
  const [laptop, phone] = await Promise.all([harbor.device('laptop'), harbor.device('phone')])
  const [a, b] = await Promise.all([laptop.signIn(), phone.signIn()])
  await field(a).press('Control+End')
  await a.keyboard.type(' from the laptop')
  await expect(status(a)).toHaveText('Synced')
  await b.evaluate(() => dispatchEvent(new Event('focus')))
  await expect(field(b)).toHaveValue('start from the laptop')
  await field(b).press('Control+End')
  await b.keyboard.type(' and the phone')
  await expect(status(b)).toHaveText('Synced')
  await a.evaluate(() => dispatchEvent(new Event('focus')))
  await expect(field(a)).toHaveValue('start from the laptop and the phone')
  // The caret of the laptop stayed where it was.
  await a.keyboard.type(',')
  await expect(field(a)).toHaveValue('start from the laptop, and the phone')
})

test('two devices at the same time: nothing is lost', async ({ harbor }) => {
  const path = 'Logs/2026-12-01-080000.md'
  harbor.write(path, 'start\n')
  const [laptop, phone] = await Promise.all([harbor.device('laptop'), harbor.device('phone')])
  const [a, b] = await Promise.all([laptop.signIn(), phone.signIn()])
  await field(a).press('Control+End')
  await field(b).press('Control+End')
  await Promise.all([a.keyboard.type(' laptop'), b.keyboard.type(' phone')])
  // One of them was first. The other one has to choose.
  await expect.poll(async () => (await status(a).textContent())! + (await status(b).textContent()), { timeout: 15_000 }).toMatch(/Needs review/)
  const [won, lost] = (await status(a).textContent()) === 'Needs review' ? [b, a] : [a, b]
  const mine = lost === a ? 'start laptop' : 'start phone'
  const theirs = lost === a ? 'start phone' : 'start laptop'
  await expect(status(won)).toHaveText('Synced')
  await expect(field(lost)).toHaveValue(mine)
  expect(harbor.read(path)).toBe(theirs + '\n')
  await lost.getByRole('button', { name: 'Show what differs' }).click()
  await expect(lost.locator('pre')).toHaveText(`−\u00a0${mine}\n+\u00a0${theirs}\n`)
  await expect(lost.locator('pre b')).toHaveText([mine, theirs].map(text => text.slice(6)))
  // Writing goes on, and still nothing is sent.
  await field(lost).press('Control+End')
  await lost.keyboard.type('!')
  await lost.waitForTimeout(1500)
  expect(harbor.read(path)).toBe(theirs + '\n')
  await lost.getByRole('button', { name: 'Keep both' }).click()
  await expect(status(lost)).toHaveText('Synced')
  await expect(field(lost)).toHaveValue(mine + '!')
  expect(harbor.files()).toEqual(['Logs/2026-12-01-080000-2.md', path])
  expect(harbor.read('Logs/2026-12-01-080000-2.md')).toBe(mine + '!\n')
  expect(harbor.read(path)).toBe(theirs + '\n')
})

test('another program changes a file, and a Windows file stays one', async ({ harbor }) => {
  harbor.write('Logs/2026-12-01-080000.md', '\uFEFFone\r\ntwo\r\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await expect(field(page)).toHaveValue('one\ntwo')
  await field(page).press('Control+End')
  await page.keyboard.type('!')
  await expect.poll(() => harbor.read('Logs/2026-12-01-080000.md')).toBe('\uFEFFone\r\ntwo!\r\n')
  await expect(status(page)).toHaveText('Synced')

  harbor.write('Logs/2026-12-01-080000.md', 'rewritten in another program\n')
  await page.evaluate(() => dispatchEvent(new Event('focus')))
  await expect(field(page)).toHaveValue('rewritten in another program')

  // Now both at once.
  harbor.wire = 'cut'
  await page.keyboard.type('mine ')
  await expect(status(page)).toHaveText('Saved on device')
  harbor.write('Logs/2026-12-01-080000.md', 'theirs\n')
  harbor.wire = 'fine'
  await page.evaluate(() => dispatchEvent(new Event('online')))
  await expect(status(page)).toHaveText('Needs review')
  expect(harbor.read('Logs/2026-12-01-080000.md')).toBe('theirs\n')
  await page.getByRole('button', { name: 'Keep only mine' }).click()
  await expect(status(page)).toHaveText('Synced')
  expect(harbor.read('Logs/2026-12-01-080000.md')).toMatch(/mine/)
})

test('a note is removed while it is being changed', async ({ harbor }) => {
  harbor.write('Logs/2026-12-01-080000.md', 'keep me\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  harbor.wire = 'cut'
  await field(page).press('Control+End')
  await page.keyboard.type(' please')
  await expect(status(page)).toHaveText('Saved on device')
  rmSync(harbor.notes + '/Logs/2026-12-01-080000.md')
  harbor.wire = 'fine'
  await page.evaluate(() => dispatchEvent(new Event('online')))
  await expect(page.getByText('This note was removed somewhere else')).toBeVisible()
  await page.getByRole('button', { name: 'Keep it' }).click()
  await expect(status(page)).toHaveText('Synced')
  expect(harbor.read('Logs/2026-12-01-080000.md')).toBe('keep me please\n')
})

test('a note is removed somewhere else while it is written, and the next words do not go into another one', async ({ harbor }) => {
  harbor.write('Logs/2026-11-01-080000.md', 'other\n')
  const entry = 'Logs/2026-12-01-080000.md'
  harbor.write(entry, 'before\n')
  utimesSync(join(harbor.notes, 'Logs/2026-11-01-080000.md'), 1, 1)
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await field(page).press('Control+End')
  await page.keyboard.type(' and after')
  await expect(status(page)).toHaveText('Synced')
  rmSync(join(harbor.notes, entry))
  await expect(page.locator('.row')).toHaveCount(1)
  await page.waitForTimeout(500)
  await page.keyboard.type('my next words')
  await expect(status(page)).toHaveText('Synced')
  expect(harbor.files().map(file => harbor.read(file)).sort()).toEqual(['my next words\n', 'other\n'])
  expect(laptop.problems).toEqual([])
})

test('two windows of one device', async ({ harbor }) => {
  harbor.write('Logs/2026-12-01-080000.md', 'start\n')
  const laptop = await harbor.device()
  const a = await laptop.signIn()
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
  expect(laptop.problems).toEqual([])
})

test('returning to words that did not fit never calls them saved', async ({ harbor }) => {
  harbor.write(ENTRY, 'one\n')
  const page = await (await harbor.device()).signIn()
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'notes') throw new DOMException('No room', 'QuotaExceededError')
      return put.apply(this, args)
    }
    addEventListener('room', () => { IDBObjectStore.prototype.put = put })
  })
  await field(page).fill('one last thought')
  await expect(status(page)).toHaveText('Not saved')
  await page.waitForTimeout(550) // 'Saving' while typing has had its time
  await newNote(page)
  await page.locator('.row').first().click()
  await expect(field(page)).toHaveValue('one last thought')
  expect(await status(page).textContent()).toBe('Not saved')
  await page.evaluate(() => dispatchEvent(new Event('room')))
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(status(page)).toHaveText('Synced')
  expect(harbor.read(ENTRY)).toBe('one last thought\n')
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
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download' }).first().click()
  expect((await download).suggestedFilename()).toMatch(/^before[ _]and[ _]after\.md$/) // Safari's engine on Linux writes _

  await page.evaluate(() => { Reflect.deleteProperty(window, 'full') })
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(status(page)).toHaveText('Synced')
  expect(harbor.read(harbor.files()[0])).toBe('before and after\n')
})

test('signed out from the server while writing', async ({ harbor }) => {
  const laptop = await harbor.device()
  const page = await laptop.signIn()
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
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  const save = hold(harbor, '/api/save')
  await page.keyboard.type('One')
  await save.asked
  await page.evaluate(() => {
    const now = Date.now
    Date.now = () => now() - 3_600_000
  })
  await page.keyboard.type(' and two')
  await expect(status(page)).toHaveText('Saved on device') // it does not wait for an hour
  save.go()
  await expect(status(page)).toHaveText('Synced')
  expect(harbor.files().map(file => harbor.read(file))).toEqual(['One and two\n'])
  expect(laptop.problems).toEqual([])
})

test('a note that the server cannot write holds up no other', async ({ harbor }) => {
  harbor.write('Shut/Plan.md', 'one\n')
  harbor.write('Shut/Old.md', 'old\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn('/note/Shut/Plan.md')
  await page.keyboard.press('Control+e')
  const shut = join(harbor.notes, 'Shut')
  chmodSync(shut, 0o555) // somebody made it with sudo
  let tries = 0
  page.on('request', request => { if (request.url().endsWith('/api/save') && request.postData()?.includes('one two')) tries++ })
  try {
    await field(page).fill('one two')
    await expect(page.getByText('The server did not take Shut/Plan.md. This device still has it')).toBeVisible()
    await page.locator('.scopes').getByRole('button', { name: /^Logs/ }).click()
    await newNote(page)
    await page.keyboard.type('a new one')
    await expect(status(page)).toHaveText('Synced')
    await page.locator('.scopes').getByRole('button', { name: /^Notes/ }).click()
    harbor.write('From elsewhere.md', 'x\n')
    await expect(page.locator('.row', { hasText: 'From elsewhere' })).toBeVisible()
    await expect(page.locator('.sync')).toHaveText('1 waiting to sync')
    // The trash must not get the text from before.
    await page.locator('.row[title="Shut"]').hover()
    await page.locator('.row[title="Shut"]').click({ button: 'right' })
    await page.getByRole('button', { name: 'Move to trash' }).click()
    await expect(page.getByText('The server has a problem. Try again later.')).toBeVisible()
    expect(harbor.read('Shut/Plan.md')).toBe('one\n')
    await page.waitForTimeout(3000)
    if (!safari) expect(tries).toBeLessThan(4) // the waits grow
  } finally { chmodSync(shut, 0o755) }
  await page.getByRole('button', { name: 'Try now' }).click()
  await expect.poll(() => harbor.read('Shut/Plan.md')).toBe('one two\n')
  await expect(page.locator('.sync')).toHaveText('Synced')
  await expect(page.getByText('The server did not take')).toBeHidden()
  expect(laptop.problems).toEqual([])
})

test('a note that the server takes after all does not keep its folder from the trash', async ({ harbor }) => {
  harbor.write('Shut/Plan.md', 'one\n')
  harbor.write('Home.md', 'home\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn('/note/Shut/Plan.md')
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
  expect(laptop.problems).toEqual([])
})

test('a new list that was taken over only in part is asked for again, also if the old one is back', async ({ harbor }) => {
  harbor.write('One.md', 'one\n')
  harbor.write('Two.md', 'two\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn('/note/One.md')
  const aside = join(harbor.dir, 'aside')
  mkdirSync(aside)
  harbor.before = path => { if (path === '/api/read') harbor.cut() }
  for (const name of ['One.md', 'Two.md']) renameSync(join(harbor.notes, name), join(aside, name))
  harbor.write('Three.md', 'three\n')
  await expect(page.locator('.row')).toHaveCount(0) // both went, and then the text of the third did not come
  await expect(page.locator('.sync')).toContainText('No connection')
  rmSync(join(harbor.notes, 'Three.md'))
  for (const name of ['One.md', 'Two.md']) renameSync(join(aside, name), join(harbor.notes, name))
  harbor.before = () => {}
  harbor.wire = 'fine'
  await wake(page)
  await expect(page.locator('.row .name')).toHaveText(['One', 'Two'])
  await expect(page.locator('.sync')).toHaveText('Synced')
  expect(laptop.problems).toEqual([])
})

test('a folder that the server cannot read holds up nothing, and its notes stay here', async ({ harbor }) => {
  harbor.write('Dark/Deep/Plan.md', 'the plan\n')
  harbor.write('Home.md', 'home\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn('/note/Dark/Deep/Plan.md')
  const dark = join(harbor.notes, 'Dark')
  chmodSync(dark, 0)
  try {
    harbor.write('Late.md', 'late\n')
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
  await expect(page.getByText('The server may not open')).toBeHidden({ timeout: 25_000 })
  expect(harbor.read('Dark/Deep/Plan.md')).toBe('the plan\n')
  expect(laptop.problems).toEqual([])
})

test('a note went to the trash while the clock was a month ahead', async ({ harbor }) => {
  harbor.write('Logs/2026-12-01-080000.md', 'one\n')
  harbor.write('Logs/2026-12-01-090000.md', 'two\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await page.evaluate(() => {
    const now = Date.now
    Object.assign(window, { now })
    Date.now = () => now() + 30 * 86_400_000
  })
  await page.keyboard.press('Control+k')
  await page.keyboard.press('d')
  await expect(page.locator('.row')).toHaveCount(1)
  await page.evaluate(() => { Date.now = (window as unknown as { now: () => number }).now })
  await page.evaluate(() => dispatchEvent(new Event('focus')))
  await expect.poll(() => harbor.files().filter(file => !file.startsWith('trash/'))).toHaveLength(1)
  let asked = 0
  page.on('request', () => asked++)
  await page.waitForTimeout(2000)
  expect(asked).toBeLessThan(10)
  expect(laptop.problems).toEqual([])
})

test('the trash, and taking it back', async ({ harbor }) => {
  harbor.write('Logs/2026-12-01-080000.md', 'older\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await newNote(page)
  await page.keyboard.type('newer')
  await expect(status(page)).toHaveText('Synced')
  const file = harbor.files().find(name => name !== 'Logs/2026-12-01-080000.md')!
  await page.keyboard.press('Control+k')
  await page.keyboard.press('d')
  await expect(field(page)).toHaveValue('older')
  await page.getByRole('button', { name: 'Undo' }).last().click()
  await expect(field(page)).toHaveValue('newer')
  // An emptied note goes to the trash with what was in it.
  await field(page).press('Control+a')
  await page.keyboard.press('Delete')
  await page.waitForTimeout(1500)
  expect(harbor.read(file)).toBe('newer\n')
  await page.keyboard.press('Alt+ArrowDown')
  await expect(page.getByText('Empty note moved to trash')).toBeVisible()
  await expect.poll(() => harbor.files(), { timeout: 15_000 }).toEqual(['Logs/2026-12-01-080000.md', 'trash/' + file])
  expect(harbor.read('trash/' + file)).toBe('newer\n')
  await expect(page.locator('.row')).toHaveCount(1)
})

const ENTRY = 'Logs/2026-12-01-080000.md'
const wake = (page: Page) => page.evaluate(() => dispatchEvent(new Event('online')))
const command = async (page: Page, key: string) => { await page.keyboard.press('Control+k'); await page.keyboard.press(key) }
const review = (page: Page) => page.getByRole('region', { name: 'Needs review' })

/** Another window. While it is busy, it hears of nothing from the first one, and leaves the sync to it. */
async function deaf(laptop: Awaited<ReturnType<Harbor['device']>>) {
  await laptop.context.addInitScript(() => {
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

/** Holds one kind of request until it is let go. */
function hold(harbor: Harbor, path: string) {
  let go = () => {}
  const held = new Promise<void>(resolve => { go = resolve })
  const asked = new Promise<void>(resolve => {
    harbor.before = url => { if (url === path) { resolve(); return held } }
  })
  return { asked, go }
}

for (const lost of [false, true]) test(`writing in one window while the other moves the note to the trash${lost ? ', and the answer gets lost' : ''}`, async ({ harbor }) => {
  harbor.write(ENTRY, 'before\n')
  const laptop = await harbor.device()
  const a = await laptop.signIn()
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
  expect(laptop.problems).toEqual([])
})

for (const how of ['the server puts it there', 'the server puts it there and the answer gets lost', 'the server never hears of it']) test(`Undo of the trash while ${how}`, async ({ harbor }) => {
  harbor.write(ENTRY, 'before\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  const { asked, go } = hold(harbor, '/api/trash')
  await command(page, 'd')
  await expect(page.getByText('Moved to trash')).toBeVisible()
  await command(page, 'r')
  await asked
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Undo' }).last().click()
  await expect(field(page)).toHaveValue('before')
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
  await expect(field(page)).toHaveValue('before')
  expect(harbor.read(ENTRY)).toBe('before\n')
  expect(harbor.files()).toHaveLength(how.includes('puts') ? 2 : 1)
  await expect(page.locator('.row')).toHaveCount(1)
})

test('more is written while the last words are saved for the trash', async ({ harbor }) => {
  harbor.write(ENTRY, 'before\n')
  const laptop = await harbor.device()
  const a = await laptop.signIn()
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
  test.skip(safari, NO_ROUTE)
  harbor.write(ENTRY, 'before\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  let go = () => {}
  const held = new Promise<void>(resolve => { go = resolve })
  let asked = false
  await page.route('**/api/save', async route => {
    asked = true
    await held
    await route.fulfill({ status: 422, json: { error: 'text' } }) // a text of 2 MB takes a test too long
  }, { times: 1 })
  await field(page).fill('too many words')
  await expect.poll(() => asked).toBe(true)
  await field(page).fill('few words')
  await expect(status(page)).toHaveText('Saved on device')
  go()
  await expect.poll(() => harbor.read(ENTRY)).toBe('few words\n')
  await expect(status(page)).toHaveText('Synced')
})

test('two devices move a note to the trash, and one had written in it', async ({ harbor }) => {
  harbor.write(ENTRY, 'before\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  harbor.cut()
  await field(page).fill('new words')
  await expect(status(page)).toHaveText('Saved on device')
  await command(page, 'd')
  await expect(page.getByText('Moved to trash')).toBeVisible()
  // Signing out would lose them, and says so.
  await page.keyboard.press('Control+,')
  await page.getByRole('button', { name: 'Sign out…' }).click()
  await expect(page.locator('p.warn')).toContainText('1 note is not on the server yet and would be lost.')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download it' }).click()
  expect(readFileSync((await (await download).path())!, 'utf8')).toContain('new words')
  await page.keyboard.press('Escape')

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
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  harbor.cut()
  await field(page).fill('# Daily template\nNotes for Monday')
  await expect(status(page)).toHaveText('Saved on device')
  rmSync(join(harbor.notes, ENTRY))
  harbor.write('Tuesday.md', '# Daily template\n')
  harbor.wire = 'fine'
  await wake(page)
  await expect(status(page)).toHaveText('Needs review')
  await expect(review(page)).toContainText('Tuesday.md')
  await expect(field(page)).toHaveValue('# Daily template\nNotes for Monday')
  await review(page).getByRole('button', { name: 'Keep it' }).click()
  await expect(status(page)).toHaveText('Synced')
  expect(harbor.read('Tuesday.md')).toBe('# Daily template\n')
  expect(harbor.read(ENTRY)).toBe('# Daily template\nNotes for Monday\n')
})

test('Quick Log asks which version to keep, and does not compare them', async ({ harbor }) => {
  harbor.write(ENTRY, 'one\n')
  const laptop = await harbor.device()
  await laptop.smallWindows()
  const page = await laptop.signIn('/log?small')
  await page.locator('.row').first().click()
  await expect(field(page)).toHaveValue('one')
  harbor.cut()
  await field(page).fill('one two')
  await expect(status(page)).toHaveText('Saved on device')
  harbor.write(ENTRY, 'one three\n')
  harbor.wire = 'fine'
  await wake(page)
  await expect(review(page).getByRole('button')).toHaveText(['Keep both', 'Keep only mine', 'Keep only the other'])
})

test('Quick Log does not write to a note outside Logs that a log may have become', async ({ harbor }) => {
  harbor.write(ENTRY, 'one\n')
  const laptop = await harbor.device()
  await laptop.smallWindows()
  const page = await laptop.signIn('/log?small')
  await page.locator('.row').first().click()
  await expect(field(page)).toHaveValue('one')
  harbor.cut()
  await field(page).fill('one two')
  await expect(status(page)).toHaveText('Saved on device')
  rmSync(join(harbor.notes, ENTRY))
  harbor.write('Projects/One.md', 'one\n')
  harbor.wire = 'fine'
  await wake(page)
  await expect(status(page)).toHaveText('Needs review')
  await expect(page.locator('.scopes button', { hasText: 'Notes' })).toHaveText('Notes 2')
  await expect(review(page).getByRole('button')).toHaveText(['Keep it', 'Remove it here too'])
  // A full window can.
  const full = await laptop.context.newPage()
  await full.goto('/log')
  await full.locator('.row', { hasText: 'Needs review' }).click()
  await review(full).getByRole('button', { name: 'It moved there' }).click()
  await expect.poll(() => harbor.read('Projects/One.md')).toBe('one two\n')
  expect(harbor.files()).toEqual(['Projects/One.md'])
})

for (const how of ['arrives late', 'gets lost', 'gets lost and the page is loaded again']) test(`taking a change back while it is being saved, and the answer ${how}`, async ({ harbor }) => {
  harbor.write(ENTRY, 'original\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  const { asked, go } = hold(harbor, '/api/save')
  await field(page).fill('intermediate')
  await asked
  await field(page).fill('original')
  await expect(status(page)).toHaveText('Saved on device')
  if (how.includes('lost')) harbor.wire = 'lose answers'
  go()
  if (how.includes('lost')) await expect.poll(() => harbor.read(ENTRY)).toBe('intermediate\n')
  if (how.includes('again')) await page.reload()
  harbor.wire = 'fine'
  await wake(page)
  await expect.poll(() => harbor.read(ENTRY)).toBe('original\n')
  await expect(field(page)).toHaveValue('original')
  await expect(status(page)).toHaveText('Synced')
  expect(harbor.saves[0].text).toBe('intermediate\n')
  expect(harbor.files()).toEqual([ENTRY])
})

for (const how of ['changed', 'removed']) test(`typing the old text again while the owner is asked about a note that was ${how} elsewhere`, async ({ harbor }) => {
  harbor.write(ENTRY, 'original\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  harbor.cut()
  await field(page).fill('mine')
  await expect(status(page)).toHaveText('Saved on device')
  if (how === 'removed') rmSync(join(harbor.notes, ENTRY))
  else harbor.write(ENTRY, 'another version\n')
  harbor.wire = 'fine'
  await wake(page)
  await expect(status(page)).toHaveText('Needs review')
  await field(page).fill('original')
  await expect(page.locator('.sync')).toHaveText('1 waiting to sync')
  await page.keyboard.press('Control+,')
  await page.getByRole('button', { name: 'Sign out…' }).click()
  await expect(page.locator('p.warn')).toContainText('1 note is not on the server yet and would be lost.')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download it' }).click()
  expect(readFileSync((await (await download).path())!, 'utf8')).toContain('original')
  await page.keyboard.press('Escape')
  // The next list changes nothing about it.
  harbor.write('Logs/other.md', 'other\n')
  await wake(page)
  await expect(page.locator('.row')).toHaveCount(2)
  await expect(field(page)).toHaveValue('original')
  await review(page).getByRole('button', { name: how === 'removed' ? 'Keep it' : 'Keep only mine' }).click()
  await expect.poll(() => harbor.read(ENTRY)).toBe('original\n')
  await expect(status(page)).toHaveText('Synced')
})

for (const lost of [false, true]) test(`Undo after a note was emptied during a save${lost ? ', and the answer gets lost' : ''}`, async ({ harbor }) => {
  harbor.write(ENTRY, 'original\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  const { asked, go } = hold(harbor, '/api/save')
  await field(page).fill('intermediate')
  await asked
  await field(page).fill('')
  await page.keyboard.press('Control+Shift+o')
  await page.getByRole('button', { name: 'Undo' }).last().click()
  await expect(field(page)).toHaveValue('original')
  await expect(status(page)).toHaveText('Saved on device')
  if (lost) harbor.wire = 'lose answers'
  go()
  if (lost) await expect.poll(() => harbor.read(ENTRY)).toBe('intermediate\n')
  harbor.wire = 'fine'
  await wake(page)
  await expect.poll(() => harbor.read(ENTRY)).toBe('original\n')
  await expect(status(page)).toHaveText('Synced')
  await expect(field(page)).toHaveValue('original')
  expect(harbor.saves[0].text).toBe('intermediate\n')
})

for (const lost of [false, true]) test(`a note that is emptied during a save goes to the trash with its last words${lost ? ', also if the answer gets lost' : ''}`, async ({ harbor }) => {
  harbor.write(ENTRY, 'original\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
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

test('a stale window cannot trash words that it never saw', async ({ harbor }) => {
  harbor.write(ENTRY, 'template\n')
  const laptop = await harbor.device()
  const a = await laptop.signIn()
  const { b, busy } = await deaf(laptop)
  await expect(field(b)).toHaveValue('template')
  await busy(true)
  harbor.write(ENTRY, 'Meeting with the team\n')
  await wake(a)
  await expect(field(a)).toHaveValue('Meeting with the team')
  await command(b, 'd')
  await expect(b.locator('.toast')).toBeVisible()
  await busy(false)
  await command(a, 'r')
  await expect(a.getByText('The trash is empty.').or(a.locator('dialog .row').first())).toBeVisible()
  expect(harbor.files()).toEqual([ENTRY])
  await expect(b.locator('.toast')).toContainText('changed')
})

test('a window that did not hear of a possible move cannot trash the other note', async ({ harbor }) => {
  harbor.write(ENTRY, 'template\n')
  const laptop = await harbor.device()
  const a = await laptop.signIn()
  const { b, busy } = await deaf(laptop)
  await expect(field(b)).toHaveValue('template')
  await busy(true)
  harbor.cut()
  rmSync(join(harbor.notes, ENTRY))
  harbor.write('Projects/Tuesday.md', 'template\n')
  harbor.wire = 'fine'
  await wake(a)
  await expect(a.locator('main > header .path')).toHaveText('Projects/Tuesday.md')
  await expect(b.locator('main > header .path')).toHaveText(ENTRY)
  await command(b, 'd')
  await expect(b.locator('.toast')).toBeVisible()
  await busy(false)
  await command(a, 'r') // send anything on its way to the trash
  await expect(a.getByText('The trash is empty.').or(a.locator('dialog .row').first())).toBeVisible()
  expect(harbor.files()).toEqual(['Projects/Tuesday.md'])
  await expect(b.locator('.toast')).toContainText('removed or renamed')
})

test('a window that did not hear of it does not write into the note that another may have become', async ({ harbor }) => {
  harbor.write(ENTRY, 'template\n')
  const laptop = await harbor.device()
  const a = await laptop.signIn()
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
  expect(laptop.problems).toEqual([])
})

test('a page that shows nothing does not take a note to the trash that nobody emptied', async ({ harbor }) => {
  harbor.write('Logs/2026-12-02-080000.md', 'other\n')
  harbor.write(ENTRY, ' \n')
  utimesSync(join(harbor.notes, 'Logs/2026-12-02-080000.md'), 1, 1)
  const laptop = await harbor.device()
  const a = await laptop.signIn()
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
  expect(laptop.problems).toEqual([])
})

test('a note that comes back with the same revision does not lose either window’s words', async ({ harbor }) => {
  harbor.write(ENTRY, 'one\n')
  const laptop = await harbor.device()
  const a = await laptop.signIn()
  const old = await deaf(laptop)
  await expect(field(old.b)).toHaveValue('one')
  await old.busy(true)
  await field(a).fill('one two')
  await expect(status(a)).toHaveText('Synced')
  const recent = await deaf(laptop)
  await expect(field(recent.b)).toHaveValue('one two')
  await recent.busy(true)
  rmSync(join(harbor.notes, ENTRY))
  await wake(a)
  await expect(a.locator('.row')).toHaveCount(0)

  // The first window brings the note back here, with the same revision as the second one still sees.
  await field(old.b).fill('one and a half')
  await expect(status(old.b)).toHaveText('Needs review')
  await expect(a.locator('.row')).toContainText('one and a half')
  await field(recent.b).fill('one two three')
  await expect(a.locator('.row', { hasText: 'one two three' })).toHaveCount(1)
  await a.reload()
  await expect(a.locator('.row')).toHaveCount(2)
  await expect(a.locator('.row', { hasText: 'one and a half' })).toHaveCount(1)
  await expect(a.locator('.row', { hasText: 'one two three' })).toHaveCount(1)
  expect(laptop.problems).toEqual([])
})

test('a window that did not hear of a choice does not settle the next one', async ({ harbor }) => {
  harbor.write(ENTRY, 'first\n')
  const laptop = await harbor.device()
  const a = await laptop.signIn()
  const conflict = async (mine: string, theirs: string) => {
    harbor.cut()
    await field(a).fill(mine)
    await expect(status(a)).toHaveText('Saved on device')
    harbor.write(ENTRY, theirs + '\n')
    harbor.wire = 'fine'
    await wake(a)
    await expect(status(a)).toHaveText('Needs review')
  }
  await conflict('mine', 'second')
  const { b, busy } = await deaf(laptop)
  await expect(status(b)).toHaveText('Needs review')
  await expect(b.locator('.sync')).toHaveText('1 waiting to sync')
  await busy(true)
  await a.bringToFront()
  await review(a).getByRole('button', { name: 'Keep only the other' }).click()
  await expect(status(a)).toHaveText('Synced')
  await conflict('mine again', 'first') // which is what the other window started from
  await field(a).fill('second')
  await expect(a.locator('.sync')).toHaveText('1 waiting to sync')
  // The other window takes over the list, and only then hears of all that.
  await b.evaluate(() => (globalThis as unknown as { online: () => void }).online())
  const list = b.waitForResponse(one => one.url().endsWith('/api/notes'))
  await wake(b)
  await list // the list may already be on this device
  await expect(field(b)).toHaveValue('second')
  await busy(false)
  await expect(status(b)).toHaveText('Needs review')
  await expect(field(b)).toHaveValue('second')
  harbor.write('Logs/other.md', 'other\n')
  await wake(a)
  await expect(a.locator('.row')).toHaveCount(2)
  await expect(field(a)).toHaveValue('second')
  await expect(a.locator('.sync')).toHaveText('1 waiting to sync')
  await review(a).getByRole('button', { name: 'Keep only mine' }).click()
  await expect.poll(() => harbor.read(ENTRY)).toBe('second\n')
  expect(laptop.problems).toEqual([])
})

test('another program takes a note out of the trash before this device looks', async ({ harbor }) => {
  test.skip(safari, NO_ROUTE)
  harbor.write(ENTRY, 'one\n')
  harbor.write('Logs/2026-12-02-080000.md', 'two\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await page.route('**/api/trash', async route => {
    const answer = await route.fetch()
    renameSync(join(harbor.notes, 'trash', ENTRY), join(harbor.notes, ENTRY)) // so the list is the one from before
    await route.fulfill({ response: answer })
  })
  await page.locator('.row', { hasText: 'one' }).click()
  await command(page, 'd')
  await expect(page.locator('.row')).toHaveCount(1)
  await expect(page.locator('.row')).toHaveCount(2, { timeout: 15_000 })
  await expect(page.locator('.sync')).toHaveText('Synced')
  expect(harbor.files()).toEqual([ENTRY, 'Logs/2026-12-02-080000.md'])
  expect(laptop.problems).toEqual([])
})

test('a note that Logbook cannot read any more says so', async ({ harbor }) => {
  harbor.write(ENTRY, 'one\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await expect(field(page)).toHaveValue('one')
  for (const [file, why] of [['x'.repeat(2_100_000), 'over 2 MB'], [Buffer.from([0xe9, 0x74, 0xe9]), 'not in UTF-8']] as const) {
    writeFileSync(join(harbor.notes, ENTRY), file)
    await wake(page)
    await expect(status(page)).toHaveText('Not up to date')
    await expect(page.getByRole('alert').filter({ hasText: why })).toBeVisible()
    await expect(field(page)).toHaveValue('one')
  }
  await page.reload()
  await expect(status(page)).toHaveText('Not up to date')
  harbor.write(ENTRY, 'two\n')
  await wake(page)
  await expect(field(page)).toHaveValue('two')
  await expect(status(page)).toHaveText('Synced')
  expect(laptop.problems).toEqual([])
})

test('a draft in the trash that the server never takes can be saved under another name', async ({ harbor }) => {
  harbor.write('Logs/2026-11-01-080000.md', 'older\n')
  utimesSync(join(harbor.notes, 'Logs/2026-11-01-080000.md'), 1, 1)
  harbor.write(ENTRY, 'original\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await expect(field(page)).toHaveValue('original')
  harbor.cut()
  await field(page).fill('last words')
  await expect(status(page)).toHaveText('Saved on device')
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
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  harbor.cut()
  await field(page).fill('mine')
  await expect(status(page)).toHaveText('Saved on device')
  rmSync(join(harbor.notes, ENTRY))
  harbor.write('Next.md', 'original\n')
  harbor.wire = 'fine'
  await wake(page)
  const there = review(page).getByRole('button', { name: 'It moved there' })
  await expect(there).toBeVisible()
  harbor.write('Next.md', 'something else\n')
  await wake(page)
  await expect(there).toBeHidden()
  await expect(review(page)).not.toContainText('Next.md')
  harbor.write('Next.md', 'original\n')
  await wake(page)
  await there.click()
  await expect.poll(() => harbor.read('Next.md')).toBe('mine\n')
  expect(harbor.files()).toEqual(['Next.md'])
})

test('the app starts when the browser cannot read its own copy of it', async ({ harbor }) => {
  harbor.rewrite = (path, body) => path !== '/sw.js' ? body : `const open = CacheStorage.prototype.open
    CacheStorage.prototype.open = function (name) {
      return registration.active ? Promise.reject(new TypeError('Internal error')) : open.call(this, name)
    }\n${body}`
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await laptop.readyOffline()
  await page.goto('/log')
  await expect(field(page)).toBeFocused()
  await page.keyboard.type('It started')
  await expect(field(page)).toHaveValue('It started')
  await expect(status(page)).toHaveText('Synced')
  expect(laptop.problems).toEqual([])
})

test('a new version of the app arrives while a note is not synced', async ({ harbor }) => {
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await laptop.readyOffline()
  harbor.rewrite = (path, body) => path === '/sw.js' ? body.replace(/logbook-[0-9a-f]+/, 'logbook-next')
    : path === '/index.html' ? body.replace('<title>Logbook</title>', '<title>Logbook</title><meta name="next">') : body
  await page.keyboard.type('unsynced')
  harbor.wire = 'fine'
  await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update() })
  const update = page.getByRole('button', { name: 'Update' })
  await expect(update).toBeVisible()
  await page.keyboard.type(' text')
  harbor.wire = 'cut'
  await page.keyboard.type(' more')
  await update.click()
  await page.waitForSelector('meta[name=next]', { state: 'attached' })
  await expect(field(page)).toHaveValue('unsynced text more')
  harbor.wire = 'fine'
  await page.evaluate(() => dispatchEvent(new Event('online')))
  await expect(status(page)).toHaveText('Synced')
  expect(harbor.read(harbor.files()[0])).toBe('unsynced text more\n')
})

test('the address has another notebook', async ({ harbor }) => {
  const laptop = await harbor.device()
  const page = await laptop.signIn()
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
  const [laptop, phone] = await Promise.all([harbor.device('laptop'), harbor.device('phone')])
  const [a, b] = await Promise.all([laptop.signIn(), phone.signIn()])
  await expect.poll(() => harbor.waits).toBe(2)
  let lists = 0
  const took: number[] = []
  a.on('response', answer => { if (answer.url().endsWith('/api/notes') && answer.status() === 200) lists++ })
  for (const words of [' one', ' two', ' three']) {
    await field(a).press('Control+End')
    const saved = a.waitForResponse(answer => answer.url().endsWith('/api/save')).then(() => performance.now())
    const shown = b.waitForFunction(words => document.querySelector('textarea')!.value.endsWith(words), words).then(() => performance.now())
    await a.keyboard.type(words)
    took.push(await shown - await saved)
    await expect(status(a)).toHaveText('Synced')
  }
  expect(took.sort((a, b) => a - b)[1], took.join()).toBeLessThan(1000) // a busy machine can be late once
  expect(lists).toBe(0) // its own notes are no news to it
  expect(laptop.problems.concat(phone.problems)).toEqual([])
})

test('a file that another program changes shows up by itself', async ({ harbor }) => {
  harbor.write('Logs/2026-12-01-080000.md', 'start\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await expect.poll(() => harbor.waits).toBe(1)
  harbor.write('Logs/2026-12-01-080000.md', 'from an editor\n')
  await expect(field(page)).toHaveValue('from an editor')
  // What is being typed stays, whatever comes in.
  await field(page).press('Control+End')
  harbor.write('Logs/2026-12-01-080000.md', 'theirs\n')
  for (let i = 0; i < 40; i++) { await page.keyboard.type('x'); await page.waitForTimeout(50) }
  await expect(status(page)).toHaveText('Needs review')
  await expect(field(page)).toHaveValue('from an editor' + 'x'.repeat(40))
  expect(harbor.read('Logs/2026-12-01-080000.md')).toBe('theirs\n')
})

test('one window waits for all, and none that is hidden', async ({ harbor }) => {
  const laptop = await harbor.device()
  const a = await laptop.signIn()
  const b = await laptop.window('/')
  await expect.poll(() => harbor.waits).toBe(1)
  await a.waitForTimeout(1000)
  expect(harbor.waits).toBe(1)
  const turn = (page: typeof a, state: string) => page.evaluate(state => {
    Object.defineProperty(document, 'visibilityState', { value: state, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  }, state)
  await turn(a, 'hidden')
  await expect.poll(() => harbor.waits).toBe(1) // the other one took over
  await turn(b, 'hidden')
  await expect.poll(() => harbor.waits).toBe(0)
  await a.waitForTimeout(1000)
  expect(harbor.waits).toBe(0)
  await turn(b, 'visible')
  await expect.poll(() => harbor.waits).toBe(1)
})

test('waiting starts again after a cut and after a restart', async ({ harbor }) => {
  harbor.write('Logs/2026-12-01-080000.md', 'start\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await expect.poll(() => harbor.waits).toBe(1)
  let asked = 0
  page.on('request', () => { asked++ })
  harbor.cut()
  await expect(page.locator('.sync')).toHaveText('No connection')
  await page.waitForTimeout(4000)
  expect(asked).toBeLessThan(6)
  harbor.wire = 'fine'
  await expect(page.locator('.sync')).toHaveText('Synced', { timeout: 10_000 })
  await expect.poll(() => harbor.waits).toBe(1)

  const from = performance.now()
  await harbor.restart()
  expect(performance.now() - from).toBeLessThan(2000)
  await expect.poll(() => harbor.waits, { timeout: 10_000 }).toBe(1)
  harbor.write('Logs/2026-12-01-080000.md', 'after it\n')
  await expect(field(page)).toHaveValue('after it')
  await expect(page.locator('.sync')).toHaveText('Synced')
})

/** A notebook of 1,203 notes, and a server that gives them out only as fast as the test says. */
async function slowly(harbor: Harbor) {
  const old = (path: string, text: string, minutes: number) => {
    harbor.write(path, text)
    const at = Date.now() / 1000 - minutes * 60
    utimesSync(join(harbor.notes, path), at, at)
  }
  for (let i = 0; i < 1200; i++) old(`Archive/note ${i}.md`, `text ${i}\n`, i + 10)
  old('Archive/Old.md', 'the very last\n', 9000)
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
const enter = async (harbor: Harbor, page: Page, path: string) => {
  await page.goto(path)
  await page.getByLabel('Access key').fill(harbor.key)
  await page.keyboard.press('Enter')
}
const footer = (page: Page) => page.locator('.sync')

test('on a new device, the note that is asked for comes first, then the newest', async ({ harbor }) => {
  const { asked, give } = await slowly(harbor)
  const laptop = await harbor.device()
  const { page } = laptop
  await enter(harbor, page, '/note/Asked.md')
  await expect(footer(page)).toHaveText('Getting notes, 0 of 1203')
  await expect(page.getByText('Sign in to sync.')).toHaveCount(0) // that is just done
  give(1)
  await expect(page.locator('article h1')).toHaveText('Asked for')
  await expect(footer(page)).toHaveText('Getting notes, 1 of 1203')
  await expect.poll(() => asked.length).toBe(2)
  expect(asked[0]).toEqual(['Asked.md'])
  expect(asked[1]).toEqual(Array.from({ length: 50 }, (_, i) => `Archive/note ${i}.md`))
  await expect(page.getByRole('button', { name: 'Notes 1203' })).toBeVisible()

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
  await page.keyboard.press('Control+e')
  await field(page).press('Control+End')
  await page.keyboard.type(' [[Archive/ol')
  await page.getByRole('option').first().click()
  await expect(field(page)).toHaveValue('another one [[Archive/Old]]')
  await expect(status(page)).toHaveText('Saved on device')
  await newNote(page)
  await page.keyboard.type('a new one')
  await expect(status(page)).toHaveText('Saved on device')
  give(99)
  await expect(footer(page)).toHaveText('Synced')
  await expect(field(page)).toHaveValue('a new one')
  expect(harbor.read('Projects/Old.md')).toBe('another one [[Archive/Old]]\n')
  expect(harbor.read('Asked.md')).toBe('# Asked for\n\n![[Archive/Old]]\n')
  expect(await kept(page)).toEqual(harbor.files())
  expect(laptop.problems).toEqual([])
})

test('a note that is removed while a new device asks for it holds nothing up', async ({ harbor }) => {
  const { asked, give } = await slowly(harbor)
  const { page } = await harbor.device()
  await enter(harbor, page, '/note/Asked.md')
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
  const laptop = await harbor.device()
  const page = await laptop.signIn('/note/Team/Home.md')
  await expect(page.locator('.embed')).toContainText(['By Drew'])
  await expect(page.locator('.sync')).toHaveText('Synced')
  harbor.write('Crew.md', 'Everyone\n\n## Night watch\n\nSam\n')
  await expect(page.locator('.embed').first()).toContainText('Sam')
  harbor.write('Team/Plan.md', 'By Alex\n') // this one is closer
  await expect(page.locator('.embed').last()).toContainText('By Alex')
  await page.locator('.embed').last().getByRole('link').first().click()
  await expect(page.locator('main > header .path')).toHaveText('Team/Plan.md')
  expect(laptop.problems).toEqual([])
})

test('what a note embeds appears when it arrives', async ({ harbor }) => {
  const { give } = await slowly(harbor)
  const { page } = await harbor.device()
  await enter(harbor, page, '/note/Asked.md')
  give(1)
  await expect(page.locator('article h1')).toHaveText('Asked for')
  await expect(page.locator('article')).not.toContainText('the very last')
  give(99)
  await expect(page.locator('article')).toContainText('the very last')
})

test('typing keeps a note that is on its way from taking the place', async ({ harbor }) => {
  const { give } = await slowly(harbor)
  const { page } = await harbor.device()
  await enter(harbor, page, '/note/Asked.md')
  give(1)
  await expect(page.locator('article h1')).toHaveText('Asked for')
  await page.keyboard.press('Control+e')
  await page.locator('.row[title="Projects"]').click()
  await page.locator('.row[title="Projects/Old.md"]').click()
  await expect(page.getByText('Getting this note.')).toBeVisible()
  await field(page).press('Control+End')
  await page.keyboard.type('mine')
  await expect(page.getByText('Getting this note.')).toBeHidden()
  give(99)
  await expect(footer(page)).toHaveText('Synced')
  await expect(field(page)).toHaveValue(/mine$/)
  expect(harbor.read('Projects/Old.md')).toBe('another one\n')
})

test('a break in the first sync goes on where it was', async ({ harbor }) => {
  const { asked, give } = await slowly(harbor)
  const laptop = await harbor.device()
  const { page } = laptop
  await enter(harbor, page, '/note/Asked.md')
  give(3)
  await expect(footer(page)).toHaveText('Getting notes, 551 of 1203')
  harbor.cut()
  give(0)
  await expect(footer(page)).toHaveText('No connection, some notes are missing')
  await page.locator('.row[title="Projects"]').click()
  await page.locator('.row[title="Projects/Old.md"]').click()
  await expect(page.getByText('This note is not on this device yet.')).toBeVisible()
  await page.keyboard.press('Control+e')
  await field(page).press('Control+End')
  await page.keyboard.type('mine')
  await expect(status(page)).toHaveText('Saved on device')
  const before = asked.flat().slice(0, 551)
  asked.length = 0

  harbor.wire = 'fine'
  give(99)
  await page.reload()
  await expect(footer(page)).toHaveText('Synced')
  await expect(field(page)).toHaveValue(/mine$/)
  expect(asked.flat().filter(path => before.includes(path))).toEqual([])
  expect(asked.flat()).toHaveLength(1203 - 551)
  expect(await kept(page)).toEqual(harbor.files())
  expect(harbor.read('Asked.md')).toMatch(/mine\n$/)
  expect(laptop.problems).toEqual([])
})

test('another window goes on with the first sync when the first one is closed', async ({ harbor }) => {
  const { give } = await slowly(harbor)
  const laptop = await harbor.device()
  await enter(harbor, laptop.page, '/note/Asked.md')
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
  expect(laptop.problems).toEqual([])
})

test('links in notes that are not here yet are changed too', async ({ harbor }) => {
  const { give } = await slowly(harbor)
  const { page } = await harbor.device()
  await enter(harbor, page, '/log')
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
  const { page } = await harbor.device()
  await enter(harbor, page, '/note/Asked.md')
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
  const laptop = await harbor.device()
  const page = await laptop.signIn('/note/' + ENTRY)
  expect(await kept(page)).toEqual([ENTRY, 'Other.md'])
  await laptop.readyOffline()
  harbor.cut()
  await page.goto('/log')
  await expect(field(page)).toHaveValue('still here')
})

test('a stale window cannot accept a list that is missing a restored note here', async ({ harbor }) => {
  harbor.write(ENTRY, 'first thought\n')
  const laptop = await harbor.device()
  const a = await laptop.signIn()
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
