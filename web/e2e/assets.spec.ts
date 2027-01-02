import { renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { command, expect, field, hold, phone, reloadForFiles, status, test, wake } from './harbor.ts'
import { PDF } from './sample.ts'

const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const WIDER = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABAQAAAADcWUInAAAACklEQVR42mNgAAAAAgAB5Sfe/AAAAABJRU5ErkJggg==', 'base64') // two pixels
const files = (page: Page) => page.getByRole('tabpanel', { name: 'Files' })
const rows = (page: Page) => files(page).locator('.row .title')
const sum = (page: Page) => files(page).getByRole('status')

async function open(page: Page) {
  await page.bringToFront()
  await page.getByRole('button', { name: 'Settings' }).first().click()
  await page.getByRole('tab', { name: 'Files' }).click()
}

test('files: which note uses them, and to the trash and back', async ({ harbor }) => {
  harbor.write('Projects/Harbor.md', '# The harbor\n\n[[pier.png]]\n')
  harbor.write('Crew.md', 'See ![](Projects/pier.png) and [[plan.zip]]\n')
  utimesSync(join(harbor.notes, 'Crew.md'), 1, 1) // the latest note is named
  harbor.write('assets/pier.png', PIXEL.toString('latin1'))
  harbor.write('Projects/pier.png', 'x'.repeat(3000))
  harbor.write('assets/plan.zip', 'x'.repeat(2_000_000))
  harbor.write('assets/old map.png', PIXEL.toString('latin1'))
  harbor.write('trash/assets/gone.png', 'x')
  const { page } = await harbor.signedIn('/')
  await open(page)
  await expect(rows(page)).toHaveText(['plan.zip', 'pier.png', 'old map.png', 'pier.png'])
  await expect(files(page).getByRole('searchbox')).toHaveCount(0)
  await expect(sum(page)).toHaveText('4 files, 1.9 MB.')
  await expect(files(page).locator('.row .place')).toHaveText(['Used in Crew · assets', 'Used in The harbor and 1 other note · Projects', 'Not used · assets', 'Not used · assets'])
  await files(page).getByRole('radio', { name: 'Not used' }).check()
  await expect(rows(page)).toHaveText(['old map.png', 'pier.png'])
  await expect(sum(page)).toContainText('2 files that no note uses, ')

  // The file itself, if no note uses it. Otherwise the note.
  const [tab] = await Promise.all([page.waitForEvent('popup'), files(page).locator('.row', { hasText: 'old map' }).click()])
  await expect.poll(() => tab.url()).toContain('name=assets%2Fold+map.png')
  await tab.close()
  await files(page).getByRole('radio', { name: 'All files' }).check()
  await files(page).locator('.row', { hasText: 'plan.zip' }).click()
  await expect(files(page)).toHaveCount(0)
  await expect(field(page)).toHaveValue('See ![](Projects/pier.png) and [[plan.zip]]')

  await open(page)
  await files(page).getByRole('button', { name: 'Remove plan.zip' }).click()
  await expect(files(page)).toContainText('Crew would not show it any more. You can take it back from the trash.')
  await files(page).getByRole('button', { name: 'Cancel' }).click()
  await files(page).getByRole('button', { name: 'Remove old map.png' }).click()
  await expect(files(page)).not.toContainText('would not show it')
  await files(page).getByRole('button', { name: 'Move to trash' }).click()
  await expect(rows(page)).toHaveText(['plan.zip', 'pier.png', 'pier.png'])
  expect(harbor.files().filter(file => file.includes('map'))).toEqual(['trash/assets/old map.png'])

  // Its name was taken meanwhile. Neither replaces the other.
  harbor.write('assets/old map.png', 'another')
  await page.keyboard.press('Escape')
  await command(page, 'r')
  await expect(page.locator('dialog .row .title')).toHaveText(['old map.png', 'gone.png'])
  await page.locator('dialog .row', { hasText: 'old map' }).click()
  await page.getByRole('button', { name: 'Take it back' }).click()
  await expect(page.getByText('Its name was taken, so it is now called assets/old map-2.png.')).toBeVisible()
  expect(harbor.read('assets/old map.png')).toBe('another')
  expect(harbor.read('assets/old map-2.png')).toBe(PIXEL.toString('latin1'))
  await expect(field(page)).toHaveValue(/^See/) // and no note was made of it
  await expect(page.locator('.sync')).toHaveText('Synced')
  expect(harbor.files().filter(file => file.endsWith('.md'))).toHaveLength(2)
})

test('a note that is not on this device yet uses its file too', async ({ harbor }) => {
  const { page } = await harbor.signedIn('/')
  harbor.write('New.md', '[[new.png]]\n')
  harbor.write('assets/new.png', 'x')
  await open(page)
  await expect(files(page).locator('.row .place')).toHaveText(['Used in New · assets'])
  await files(page).getByRole('radio', { name: 'Not used' }).check()
  await expect(files(page)).toContainText('Every file is used in a note.')
  await expect(sum(page)).toHaveText('0 files that no note uses, 0 B.')

  // The link moves to a note this device cannot read while Files is open.
  harbor.write('New.md', 'No picture.\n')
  harbor.write('Large.md', '[[new.png]]\n' + 'x'.repeat(3 << 20))
  await wake(page)
  await expect(rows(page)).toHaveText(['new.png'])
  await expect(sum(page)).toContainText('Logbook could not read one note or folder, which may use some of them.')
  harbor.write('Large.md', '[[new.png]]\n')
  await wake(page)
  await expect(sum(page)).toHaveText('0 files that no note uses, 0 B.')
})

test('Files waits for a complete read before calling a picture unused', async ({ harbor }) => {
  harbor.write('x.png', 'picture')
  const { page } = await harbor.signedIn('/')
  harbor.before = path => {
    if (path === '/api/files') harbor.write('Map.md', '[[x.png]]\n')
    if (path === '/api/read') renameSync(join(harbor.notes, 'Map.md'), join(harbor.notes, '.moved'))
  }
  await open(page)
  await expect(files(page).getByRole('alert')).toContainText('Notes changed')
  await expect(rows(page)).toHaveCount(0)
  harbor.before = () => {}
  renameSync(join(harbor.notes, '.moved'), join(harbor.notes, 'Map.md'))
  await files(page).getByRole('button', { name: 'Try again' }).click()
  await expect(files(page).locator('.place')).toHaveText('Used in Map')
})

test('many files on a phone, without a connection, and with a lost answer', async ({ harbor }) => {
  for (let i = 0; i < 300; i++) harbor.write(`assets/${i}.bin`, 'x'.repeat(i))
  harbor.write('Map.md', '[[12.bin]]\n')
  const { page } = await harbor.onPhone()
  await page.getByRole('button', { name: 'Hide or show the list' }).tap()
  harbor.wire = 'cut'
  await open(page)
  await expect(files(page).getByRole('alert')).toContainText('needs a connection')
  harbor.wire = 'fine'
  await files(page).getByRole('button', { name: 'Try again' }).tap()
  await expect(sum(page)).toContainText('300 files')
  await expect(rows(page)).toHaveCount(80)
  for (const last of ['220.bin', '140.bin']) await files(page).getByRole('button', { name: `Remove ${last}` }).scrollIntoViewIfNeeded()
  await expect.poll(() => rows(page).count()).toBeGreaterThan(160)
  const find = files(page).getByRole('searchbox')
  await find.tap()
  await page.setViewportSize({ width: 393, height: 330 }) // the keyboard opens
  await find.fill('12.BIN assets')
  await expect(rows(page)).toHaveText(['212.bin', '112.bin', '12.bin'])
  await expect(find).toBeInViewport({ ratio: 1 })
  await expect(files(page).locator('.row').first()).toBeInViewport({ ratio: 1 })
  await page.setViewportSize(phone.viewport)
  await page.evaluate(() => { document.documentElement.style.fontSize = '24px' })
  await find.tap()
  await page.setViewportSize({ width: 390, height: 280 })
  await expect(find).toBeInViewport({ ratio: 1 })
  await expect(files(page).locator('.row').first()).toBeInViewport({ ratio: 1 })
  await page.evaluate(() => { document.documentElement.style.fontSize = '' })
  await page.setViewportSize(phone.viewport)
  await expect(sum(page)).toHaveText('3 files, 336 B.')
  await files(page).getByRole('radio', { name: 'Not used' }).check()
  await expect(rows(page)).toHaveText(['212.bin', '112.bin'])
  await find.fill('other 12')
  await expect(files(page)).toContainText('No matching files.')
  await find.press('Escape')
  await expect(find).toHaveValue('')
  await expect(rows(page)).toHaveCount(80)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(393)

  await files(page).getByRole('button', { name: 'Remove 299.bin' }).tap()
  const move = files(page).getByRole('button', { name: 'Move to trash' })
  harbor.wire = 'lose answers'
  await move.tap()
  await expect(files(page).getByRole('alert')).toContainText('needs a connection')
  harbor.wire = 'fine'
  await move.tap()
  await expect(sum(page)).toContainText('298 files')
  await find.fill('298.bin')
  await expect(rows(page)).toHaveText(['298.bin'])
  expect(harbor.files().filter(file => file.startsWith('trash/'))).toEqual(['trash/assets/299.bin'])
})

test('a picture that did not come is there once the connection is back', async ({ harbor }) => {
  harbor.write('Harbor.md', '![[pier.png]] and ![[never.png]]\n')
  harbor.write('Bay.md', 'The bay\n')
  harbor.write('assets/pier.png', '')
  writeFileSync(join(harbor.notes, 'assets/pier.png'), PIXEL)
  utimesSync(join(harbor.notes, 'Harbor.md'), 1, 1) // or its picture would come along at once
  harbor.write('Logs/2026-12-01-080000.md', 'one\n')
  const { laptop, page } = await harbor.signedIn()
  await laptop.readyOffline()
  harbor.wire = 'cut'
  await wake(page)
  await expect(page.locator('.sync')).toContainText('No connection')
  await page.getByRole('button', { name: /^Notes/ }).click()
  await page.locator('.row', { hasText: 'Harbor' }).click()
  const missing = page.locator('article .missing')
  await expect(missing).toHaveText(['pier.png', 'never.png'])
  harbor.wire = 'fine'
  await wake(page)
  await expect(page.locator('.sync')).toHaveText('Synced')
  await expect(page.locator('article img[data-name="pier.png"]')).toBeVisible()
  await expect(missing).toHaveText('never.png')
  // What was shown once stays here, until it is gone on the server or the owner signs out.
  const kept = () => page.evaluate(async () => (await (await caches.open('logbook-files')).matchAll()).map(one => Number(one.headers.get('Content-Length'))))
  await expect.poll(kept).toEqual([PIXEL.length])
  harbor.before = path => path.startsWith('/api/file/') && new Promise(() => {}) // a bad line says nothing at all
  await page.reload()
  await expect(page.locator('article img[data-name="pier.png"]')).toHaveJSProperty('naturalWidth', 1)
  harbor.before = () => {}
  writeFileSync(join(harbor.notes, 'assets/pier.png'), WIDER)
  harbor.wire = 'stall files' // only half of the new picture comes
  await page.reload()
  await expect(page.locator('article img[data-name="pier.png"]')).toHaveJSProperty('naturalWidth', 1)
  harbor.cut()
  harbor.wire = 'fine'
  const slow = Promise.withResolvers<void>()
  harbor.before = path => path.includes('name=pier.png') && slow.promise
  await page.reload()
  const pier = page.locator('article img[data-name="pier.png"]')
  const replaced = await pier.evaluateHandle(img => {
    const src = img.getAttribute('src'), next = Promise.withResolvers<void>()
    navigator.serviceWorker.addEventListener('message', ({ data }) => { if (data?.replaced === src) next.resolve() })
    return next
  })
  try {
    await expect(pier).toHaveJSProperty('naturalWidth', 1)
    await page.locator('.row', { hasText: 'Bay' }).click()
    await expect(page.locator('article')).toHaveText('The bay')
  } finally { slow.resolve() } // a replacement for the picture we saw arrives after we leave
  await expect.poll(kept).toEqual([WIDER.length])
  await replaced.evaluate(next => next.promise) // Chrome remembers the old picture until the window knows to use another address
  harbor.before = () => {}
  harbor.cut()
  await page.locator('.row', { hasText: 'Harbor' }).click()
  await expect(pier).toHaveJSProperty('naturalWidth', 2)
  await page.reload()
  await expect(missing).toHaveText('never.png')
  await expect(page.locator('article img')).toHaveJSProperty('naturalWidth', 2)
  harbor.wire = 'fine'
  rmSync(join(harbor.notes, 'assets/pier.png'))
  await expect(async () => { // after a second without an answer, the saved one is shown once more
    await page.reload()
    await expect(missing).toHaveText(['pier.png', 'never.png'], { timeout: 3000 })
  }).toPass()
  await expect.poll(kept).toEqual([])
  // What new notes show comes along, also if nobody opens them here, and once for all in one folder.
  harbor.write('assets/bo.png', PIXEL)
  harbor.write('Crew.md', '![[bo.png]]\n')
  harbor.write('Boat.md', '![[bo.png]]\n')
  await page.clock.install()
  await reloadForFiles(page)
  await expect.poll(kept).toEqual([PIXEL.length])
  harbor.cut()
  await page.locator('.row', { hasText: 'Crew' }).click()
  await expect(page.locator('article img')).toHaveJSProperty('naturalWidth', 1)
})

for (const waiting of [false, true]) test(`on a phone the pictures in the last note do not hold up the next one${waiting ? ', even during a cache read' : ''}`, async ({ harbor }) => {
  harbor.write('Trip.md', '[[Pier]]\n')
  const names = Array.from({ length: 8 }, (_, i) => `boat${i}.png`)
  harbor.write('Pier.md', '[[Bay]]\n\n' + names.map(name => `![[${name}]]\n`).join('\n'))
  harbor.write('Bay.md', '![[map.png]] ![[boat0.png]]\n')
  for (const name of names) harbor.write('assets/' + name, PIXEL)
  harbor.write('assets/map.png', WIDER)
  for (const name of ['Pier.md', 'Bay.md']) utimesSync(join(harbor.notes, name), 1, 1) // no background downloads
  // Let the shared boat start. The others are still looking for a local copy when the worker hears we left.
  if (waiting) harbor.rewrite = (path, body) => path !== '/sw.js' ? body : body + `
    const left = new Promise(resolve => self.addEventListener('message', event => { if (event.data.left) resolve() }))
    for (const name of ${JSON.stringify(names.slice(1))}) navigator.locks.request('logbook-files?added=' + name, () => left)
    navigator.locks.request('logbook-files?name=map.png&from=', () => left)`
  const { device, page } = await harbor.onPhone('/note/Trip.md')
  await device.readyOffline()
  const slow = Promise.withResolvers<void>()
  const asked = new Set<string>()
  harbor.before = path => { if (path.includes('name=boat')) { asked.add(path); return slow.promise } }
  try {
    await page.getByRole('link', { name: 'Pier' }).tap()
    await expect.poll(() => asked.size).toBeGreaterThanOrEqual(waiting ? 1 : 2)
    if (waiting) await page.waitForFunction(async n =>
      (await navigator.locks.query()).pending?.filter(lock => lock.name?.includes('boat')).length === n, names.length - 1)
    await page.getByRole('link', { name: 'Bay' }).tap()
    await expect(page.getByAltText('map.png')).toHaveJSProperty('naturalWidth', 2)
    if (waiting) expect(asked.size).toBe(1) // WebKit can ask twice for the boat on both pages
    await expect(page.locator('article .missing')).toHaveCount(0) // the boat on both pages is still on its way
  } finally { slow.resolve() }
  await expect(page.getByAltText('boat0.png')).toHaveJSProperty('naturalWidth', 1)
  await page.goBack()
  await expect(page.getByAltText('boat1.png')).toHaveJSProperty('naturalWidth', 1)
})

test('the words in sight while writing stay there as pictures load above them', async ({ harbor }) => {
  harbor.write('Pier.md', '# Pier\n\n' + '![[sea.png|200]]\n\n'.repeat(12) + '## Breakwater\n\n' + 'The tide is in.\n\n'.repeat(40))
  harbor.write('assets/sea.png', PIXEL)
  const slow = Promise.withResolvers<void>()
  harbor.before = path => path.includes('name=sea.png') && slow.promise
  const device = await harbor.device('phone', phone), { page } = device
  test.skip(!await page.evaluate(() => CSS.supports('overflow-anchor', 'none')), 'The browser does not anchor scrolling')
  await device.signIn('/note/Pier.md')
  await page.getByRole('button', { name: 'Edit', exact: true }).tap()
  await page.locator('.paint').getByText('Breakwater').evaluate(node => node.scrollIntoView({ block: 'center' }))
  await field(page).evaluate((node: HTMLTextAreaElement) => { node.selectionStart = node.selectionEnd = node.value.indexOf('Breakwater') + 10 })
  await page.getByRole('button', { name: 'Preview', exact: true }).tap()
  const at = page.getByRole('heading', { name: 'Breakwater' })
  await expect(at).toBeInViewport()
  const top = await at.evaluate(node => node.getBoundingClientRect().top)
  await at.tap()
  slow.resolve()
  await expect(page.locator('article img').last()).toHaveJSProperty('naturalWidth', 1)
  await expect.poll(async () => Math.abs(await at.evaluate(node => node.getBoundingClientRect().top) - top)).toBeLessThan(2) // from the next frame on
  await page.getByRole('button', { name: 'Edit', exact: true }).tap()
  await page.keyboard.type('!')
  await expect(field(page)).toHaveValue(/## Breakwater!\n/)
})

for (const hide of [false, true]) test(`missing pictures give up their connections when ${hide ? 'the window hides' : 'the note changes'}`, async ({ harbor }) => {
  harbor.write('Trip.md', '[[Pier]]\n')
  harbor.write('Pier.md', '[[Bay]]\n\n![[boat.png]] ![[map.png]]\n')
  harbor.write('Bay.md', '![[boat.png]]\n')
  for (const path of ['Pier.md', 'Bay.md']) utimesSync(join(harbor.notes, path), 1, 1)
  const laptop = await harbor.device(), { page } = laptop
  await page.clock.install()
  await laptop.signIn('/note/Trip.md')
  await laptop.readyOffline()
  await page.getByRole('link', { name: 'Pier' }).click()
  await expect(page.locator('article .missing')).toHaveCount(2)

  // One picture is waiting for a HEAD and the other is decoding off the page.
  for (const name of ['boat', 'map']) harbor.write('assets/' + name + '.png', PIXEL)
  let held = 0, closed = 0
  const slow = Promise.withResolvers<void>()
  harbor.before = (path, _, reply) => {
    if (path.includes('name=boat.png') && reply.req.method === 'HEAD' || path.includes('name=map.png') && reply.req.method === 'GET') {
      held++
      reply.once('close', () => closed++)
      return slow.promise
    }
  }
  try {
    await page.clock.fastForward(5000)
    await expect.poll(() => held).toBe(2)
    if (hide) await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    else await page.getByRole('link', { name: 'Bay' }).click() // Bay needs the same boat, but cannot use that HEAD
    await expect.poll(() => closed).toBe(2)
  } finally { slow.resolve() }
  if (hide) await page.evaluate(() => {
    Reflect.deleteProperty(document, 'visibilityState')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(page.getByAltText('boat.png')).toHaveJSProperty('naturalWidth', 1)
  if (hide) await expect(page.getByAltText('map.png')).toHaveJSProperty('naturalWidth', 1)
})

test('a picture and a PDF come after their note', async ({ harbor }) => {
  harbor.write('Pier.md', '![[here.png]] ![[late.png|160]] ![[never.png]]\n\n[![Map](late.png)](Bay.md)\n\n![[plan.pdf#page=2]]\n\n## Watch\n\n' + 'The tide is in.\n\n'.repeat(40))
  harbor.write('assets/here.png', PIXEL)
  utimesSync(join(harbor.notes, 'Pier.md'), 1, 1)
  const laptop = await harbor.device(), { page } = laptop
  await page.clock.install()
  await page.addInitScript(() => Object.defineProperty(navigator, 'pdfViewerEnabled', { value: true }))
  let here = 0, never = 0, late = 0
  harbor.before = path => {
    if (path.includes('name=here.png')) here++
    if (path.includes('name=never.png')) never++
    if (path.includes('name=late.png')) late++
  }
  await laptop.signIn('/note/Pier.md')
  const read = page.locator('article'), at = read.getByRole('heading', { name: 'Watch' })
  await expect(read.locator('.missing')).toHaveText(['late.png', 'never.png', 'late.png'])
  await expect(read.locator('iframe')).toHaveCount(0)
  await read.locator('p').first().evaluate(node => node.scrollIntoView())
  const top = await at.evaluate(node => node.getBoundingClientRect().top)
  const turn = (state: string) => page.evaluate(state => {
    Object.defineProperty(document, 'visibilityState', { value: state, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  }, state)
  await turn('hidden')
  await page.clock.fastForward(5000)
  expect(never).toBe(1)
  late = 0
  harbor.write('assets/late.png', PIXEL)
  // A broken PDF makes Chrome focus the error in the frame and scroll to it.
  harbor.write('assets/plan.pdf', PDF)
  const awake = page.waitForResponse(answer => answer.url().includes('name=never.png'))
  await turn('visible')
  await (await awake).finished() // or it would count as the first one below
  await expect(read.getByAltText('late.png')).toHaveJSProperty('naturalWidth', 1)
  await expect(read.locator('a[data-note="Bay.md"] img[alt="Map"]')).toHaveJSProperty('naturalWidth', 1)
  expect(late).toBe(2) // one check and one download for both places
  await expect(read.locator('iframe')).toHaveAttribute('src', /name=plan\.pdf.*#page=2$/)
  await expect(read.locator('.missing')).toHaveText('never.png')
  expect(Math.abs(await at.evaluate(node => node.getBoundingClientRect().top) - top)).toBeLessThan(2)
  for (const delay of [10_000, 20_000, 40_000, 80_000]) {
    const check = page.waitForResponse(answer => answer.url().includes('name=never.png'))
    // The jump would cancel a sync that is under way. The app is then offline for a moment, and asks once more.
    await page.evaluate(() => navigator.locks.request('logbook.sync', () => {}))
    await page.clock.fastForward(delay)
    await (await check).finished()
  }
  await page.clock.fastForward(200_000)
  expect({ here, never }).toEqual({ here: 1, never: 6 })
})

test('Files shows the picture a note uses after another window moves a folder to the trash', async ({ harbor }) => {
  harbor.write('A/Note.md', 'A note\n')
  harbor.write('A/x.png', PIXEL)
  harbor.write('Long/x.png', WIDER)
  harbor.write('Map.md', '[[x.png]]\n') // the shortest path wins until A goes to the trash
  const { laptop, page } = await harbor.signedIn('/note/Map.md')
  const other = await laptop.window('/note/Map.md')
  const trash = hold(harbor, '/api/folder/trash')
  await other.getByRole('button', { name: 'A', exact: true }).press('Delete')
  await trash.asked
  try {
    await open(page)
    await page.waitForFunction(async () => (await navigator.locks.query()).pending?.some(lock => lock.name === 'logbook.sync'))
  } finally { trash.go() }
  await expect(files(page).locator('.row .place')).toHaveText(['Used in Map · Long'])
})

test('Files asks again if the picture or its uses changed on the way to the trash', async ({ harbor }) => {
  harbor.write('x.png', 'one')
  harbor.write('.next', 'two')
  harbor.write('y.png', 'y')
  for (const name of ['x.png', '.next']) utimesSync(join(harbor.notes, name), 1, 1)
  const { page } = await harbor.signedIn('/')
  await open(page)
  const remove = (name: string) => files(page).getByRole('button', { name: `Remove ${name}.png` })
  const move = files(page).getByRole('button', { name: 'Move to trash' })
  for (const change of ['picture', 'note']) {
    await remove('x').click()
    const trash = hold(harbor, '/api/trash')
    await move.click()
    await trash.asked
    try {
      await expect(files(page).getByRole('button', { name: 'Cancel' })).toBeDisabled()
      await expect(remove('y')).toBeDisabled()
      if (change === 'picture') {
        renameSync(join(harbor.notes, '.next'), join(harbor.notes, 'x.png'))
        harbor.wire = 'cut' // The request got through, but the next list will not.
      } else harbor.write('Map.md', '[[x.png]]\n')
    } finally { trash.go() }
    if (change === 'picture') {
      await expect(files(page).getByRole('alert')).toContainText('needs a connection')
      await expect(rows(page)).toHaveCount(0)
      harbor.wire = 'fine'
      await files(page).getByRole('button', { name: 'Try again' }).click()
    }
    await expect(files(page).getByRole('alert')).toContainText('Review the updated list')
    await expect(remove('x')).toBeFocused()
    await expect(move).toHaveCount(0)
    expect(trash.count()).toBe(1)
    expect(harbor.read('x.png')).toBe('two')
  }
  await remove('x').click()
  await expect(files(page)).toContainText('Map would not show it any more.')
  await move.click()
  await expect(remove('y')).toBeFocused()
  await remove('y').click()
  await move.click()
  await expect(rows(page)).toHaveCount(0)
  await expect(files(page).getByRole('alert')).toHaveCount(0)
})

test('Files keeps the keyboard on the same path when the list changes', async ({ harbor }) => {
  harbor.write('A/chart.png', 'one')
  harbor.write('B/chart.png', 'xx')
  const { page } = await harbor.signedIn('/')
  await open(page)
  const remove = files(page).getByRole('button', { name: 'Remove chart.png' })
  await expect(remove.first()).toHaveAccessibleName('Remove chart.png in A')
  await remove.first().press('Enter')
  await expect(files(page).getByRole('button', { name: 'Move to trash (A/chart.png)' })).toBeVisible()
  harbor.write('New/chart.png', 'larger')
  await files(page).getByRole('button', { name: 'Move to trash' }).press('Enter')
  await expect(files(page).getByRole('alert')).toContainText('Review')
  await expect(files(page).locator('li', { hasText: 'Not used · A' }).getByRole('button')).toBeFocused()
  expect(harbor.read('New/chart.png')).toBe('larger')
})

test('Files notices when another window changes which draft uses a picture', async ({ harbor }) => {
  harbor.write('x.png', 'picture')
  harbor.write('Map.md', 'before\n')
  harbor.write('Crew.md', '[[x.png]]\n')
  const { laptop, page } = await harbor.signedIn('/')
  const other = await laptop.window('/note/Map.md')
  await other.getByRole('button', { name: 'Edit', exact: true }).click()
  await open(page)
  await files(page).getByRole('button', { name: 'Remove x.png' }).click()
  await expect(files(page)).toContainText('Crew would not show it')
  const save = hold(harbor, '/api/save')
  let sent = 0
  page.on('request', request => { if (request.url().endsWith('/api/trash')) sent++ })
  try {
    await field(other).fill('[[x.png]]')
    await other.locator('.row', { hasText: 'Crew' }).click()
    await other.getByRole('button', { name: 'Edit', exact: true }).click()
    await field(other).fill('after')
    await expect(files(page).locator('.place')).toHaveText('Used in Map')
    await files(page).getByRole('button', { name: 'Move to trash' }).click()
  } finally { save.go() }
  await expect(files(page).getByRole('alert')).toContainText('changed')
  expect(sent).toBe(0)
  expect(harbor.read('x.png')).toBe('picture')
})

async function closeOther(page: Page, other: Page) {
  await other.close()
  await expect.poll(() => page.evaluate(async () =>
    (await navigator.locks.query()).held?.filter(lock => lock.name?.startsWith('logbook.left.')).length)).toBe(1)
}

for (const closed of [false, true]) test(`Files checks for writes it missed from ${closed ? 'a closed' : 'an open'} window`, async ({ harbor }) => {
  harbor.write('Map.md', 'before\n')
  for (const name of ['x.png', 'z.png']) harbor.write(name, 'picture')
  const { laptop, page } = await harbor.signedIn('/')
  const other = await laptop.window('/note/Map.md')
  await other.getByRole('button', { name: 'Edit', exact: true }).click()
  await open(page)
  const remove = (name: string) => files(page).getByRole('button', { name: 'Remove ' + name })
  const move = files(page).getByRole('button', { name: 'Move to trash' })
  await remove('x.png').click()
  await move.click()
  await expect(rows(page)).toHaveText(['z.png'])

  await remove('z.png').click()
  await other.evaluate(() => {
    const { postMessage } = BroadcastChannel.prototype
    BroadcastChannel.prototype.postMessage = function (data) {
      if (!data.ids?.length) postMessage.call(this, data)
    }
  })
  const save = hold(harbor, '/api/save')
  let sent = 0
  page.on('request', request => { if (request.url().endsWith('/api/trash')) sent++ })
  try {
    await field(other).fill('[[z.png]]')
    await expect(status(other)).toHaveText('Saved on device')
    if (closed) await closeOther(page, other)
    await expect(files(page).locator('.place')).toHaveText('Not used')
    await move.click()
    await expect(move).toHaveCount(0)
  } finally { save.go() }
  await expect(files(page).getByRole('alert')).toContainText('Review the updated list')
  expect(sent).toBe(0)
  expect(harbor.read('z.png')).toBe('picture')
})

test('Files can show an older server’s list but cannot remove from it', async ({ harbor }) => {
  harbor.write('Map.md', '[[x.png]]\n')
  harbor.write('x.png', 'picture')
  const { page } = await harbor.signedIn('/')
  await page.evaluate(() => {
    const fetch = window.fetch
    window.fetch = (url, init) => {
      if (url !== '/api/files') return fetch(url, init)
      const headers = new Headers(init?.headers)
      headers.delete('X-Logbook-Inventory')
      return fetch(url, { ...init, headers })
    }
  })
  await open(page)
  await expect(files(page)).toContainText('Used in Map')
  await expect(files(page)).toContainText('Update the server')
  await expect(files(page).getByRole('button', { name: 'Remove x.png' })).toBeDisabled()
})

test('Files keeps a picture until a draft from a closed window can be recovered', async ({ harbor }) => {
  harbor.write('Map.md', 'before\n')
  harbor.write('x.png', 'picture')
  const { laptop, page } = await harbor.signedIn('/')
  const other = await laptop.window('/note/Map.md')
  await other.getByRole('button', { name: 'Edit', exact: true }).click()
  await open(page)
  await files(page).getByRole('button', { name: 'Remove x.png' }).click()
  await expect(files(page)).toContainText('Not used')
  await other.evaluate(() => { IDBObjectStore.prototype.put = () => { throw new DOMException('Gone', 'AbortError') } })
  await field(other).fill('before [[x.png]]')
  await expect(status(other)).toHaveText('Not saved')
  await other.evaluate(() => dispatchEvent(new Event('pagehide')))
  await closeOther(page, other)

  let sent = 0
  harbor.before = path => { if (path === '/api/trash') sent++ }
  await files(page).getByRole('button', { name: 'Move to trash' }).click()
  await expect(files(page).getByRole('alert')).toContainText('drafts')
  expect(sent).toBe(0)
  const reopened = await laptop.window('/note/Map.md')
  await expect(field(reopened)).toHaveValue('before [[x.png]]')
  await expect.poll(() => harbor.read('Map.md')).toContain('[[x.png]]')
  expect(harbor.read('x.png')).toBe('picture')
})

test('a file that takes the place of another one is no longer unused', async ({ harbor }) => {
  harbor.write('Projects/Crew.md', '[[pier.png]]\n')
  harbor.write('Projects/pier.png', 'first')
  harbor.write('assets/pier.png', 'next')
  const { page } = await harbor.signedIn('/')
  await open(page)
  const where = files(page).locator('.row .place')
  await expect(where).toHaveText(['Used in Crew · Projects', 'Not used · assets'])
  await files(page).getByRole('button', { name: 'Remove pier.png' }).first().click()
  await files(page).getByRole('button', { name: 'Move to trash' }).click()
  await expect(where).toHaveText(['Used in Crew · assets'])
  await files(page).getByRole('radio', { name: 'Not used' }).check()
  await expect(rows(page)).toHaveCount(0)
})
