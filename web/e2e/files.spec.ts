import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, field, newNote, NO_ROUTE, safari, status, test, type Harbor } from './harbor.ts'

const bytes = (harbor: Harbor, path: string) => readFileSync(join(harbor.notes, path))
const assets = (harbor: Harbor) => harbor.files().filter(file => file.startsWith('assets/'))
const waiting = (page: Page) => page.locator('.sync')
const online = (page: Page) => page.evaluate(() => dispatchEvent(new Event('online')))

/** Drops files on the page, as if from a folder on the desktop. */
async function drop(page: Page, ...files: { name: string; type: string; text: string }[]) {
  const dataTransfer = await page.evaluateHandle(files => {
    const data = new DataTransfer()
    for (const { name, type, text } of files) data.items.add(new File([text], name, { type }))
    return data
  }, files)
  await page.locator('main').dispatchEvent('drop', { dataTransfer })
}

async function pick(page: Page, ...files: { name: string; mimeType: string; buffer: Buffer }[]) {
  const chooser = page.waitForEvent('filechooser')
  await page.keyboard.press('Control+k')
  await page.keyboard.press('a')
  await (await chooser).setFiles(files)
}

/** Puts something on the clipboard of this browser and presses the key for paste. */
async function paste(page: Page, kinds: ('text' | 'picture')[]) {
  await page.context().grantPermissions(safari ? ['clipboard-read'] : ['clipboard-read', 'clipboard-write'])
  await page.evaluate(async kinds => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 8
    canvas.getContext('2d')!.fillRect(0, 0, 4, 4)
    const picture = await new Promise<Blob>(resolve => canvas.toBlob(blob => resolve(blob!)))
    await navigator.clipboard.write([new ClipboardItem({
      ...kinds.includes('text') && { 'text/plain': 'pasted\n**text**' },
      ...kinds.includes('picture') && { 'image/png': picture },
    })])
  }, kinds)
  await page.keyboard.press('Control+v')
}

test('a picture is pasted', async ({ harbor }) => {
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await page.keyboard.type('Look: ')
  await paste(page, ['picture'])
  await expect(field(page)).toHaveValue(/^Look: \n\[\[\d{4}-\d\d-\d\d-\d{6}-[0-9a-z]{4}\.png\]\]\n$/)
  const link = await field(page).inputValue()
  await page.keyboard.press('Control+z')
  await expect(field(page)).toHaveValue('Look: ')
  await page.keyboard.press('Control+Shift+z')
  await expect(field(page)).toHaveValue(link)
  await page.keyboard.type('Nice')
  await expect(waiting(page)).toHaveText('Synced')
  await expect(status(page)).toHaveText('Synced')
  expect(assets(harbor)).toEqual([`assets/${/\[\[(.*)\]\]/.exec(link)![1]}`])
  expect(bytes(harbor, assets(harbor)[0]).subarray(1, 4).toString()).toBe('PNG')
  expect(harbor.read(harbor.files().find(file => file.endsWith('.md'))!)).toBe(link + 'Nice\n')
  expect(laptop.problems).toEqual([])
})

test('Esc in the small window waits for a file that was just pasted', async ({ harbor }) => {
  const laptop = await harbor.device()
  await laptop.smallWindows()
  const page = await laptop.signIn()
  const [small] = await Promise.all([page.waitForEvent('popup'), page.evaluate(() => void open('/log?small'))])
  await field(small).waitFor()
  await Promise.all([small.waitForEvent('close'), field(small).evaluate(field => {
    const data = new DataTransfer()
    data.items.add(new File([new Uint8Array(20 << 20)], 'film.mp4'))
    field.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  }).catch(() => {})]) // the window is gone before it can answer
  await expect(page.locator('.row')).toContainText('film')
  await page.reload() // the other window sends what is left
  await expect.poll(() => assets(harbor).length).toBe(1)
  expect(laptop.problems).toEqual([])
})

test('text is pasted as before', async ({ harbor }) => {
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await page.keyboard.type('one two')
  for (const kinds of [['text'], ['text', 'picture']] as const) { // a table brings a picture of itself
    await page.keyboard.press('Control+Shift+ArrowLeft')
    await paste(page, [...kinds])
    await expect(field(page)).toHaveValue('one pasted\n**text**')
    await page.keyboard.press('Control+z')
    await expect(field(page)).toHaveValue('one two')
    await page.keyboard.press('Control+End')
  }
  await expect(waiting(page)).toHaveText('Synced')
  expect(assets(harbor)).toEqual([])
})

test('a PDF is dropped, and then several files', async ({ harbor }) => {
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await page.keyboard.type('Papers')
  await drop(page, { name: 'Invoice [2026].pdf', type: 'application/pdf', text: '%PDF-1.7 made up' })
  await expect(field(page)).toHaveValue(/^Papers\n\[\[Invoice 2026-[0-9a-z]{4}\.pdf\]\]\n$/)
  await expect(waiting(page)).toHaveText('Synced')
  expect(bytes(harbor, assets(harbor)[0]).toString()).toBe('%PDF-1.7 made up')

  // Dropped on the preview, it still goes where the caret was.
  await page.keyboard.press('Control+e')
  await expect(page.locator('article')).toBeVisible()
  await drop(page, { name: 'plan.zip', type: 'application/zip', text: 'zip' }, { name: 'Crew.md', type: '', text: '# Crew' }, { name: 'map.jpg', type: 'image/jpeg', text: 'jpg' })
  await expect(field(page)).toHaveValue(/^Papers\n\[\[.*\]\]\n\[\[plan-[0-9a-z]{4}\.zip\]\]\n\[\[map-[0-9a-z]{4}\.jpg\]\]\n$/)
  await expect(page.getByText('Crew.md is a note. Open it and copy its text here.')).toBeVisible()
  await expect(waiting(page)).toHaveText('Synced')
  expect(assets(harbor)).toHaveLength(3)
})

test('a picture is added without a connection, and the app is closed', async ({ harbor }) => {
  const picture = randomBytes(300_000)
  const before = await harbor.device('phone')
  await before.signIn()
  await before.readyOffline()
  await before.context.close()
  harbor.wire = 'cut'
  const first = await harbor.device('phone')
  await first.page.goto('/log')
  await expect(field(first.page)).toBeFocused()
  await first.page.keyboard.type('In the tunnel ')
  await pick(first.page, { name: 'Tunnel.png', mimeType: 'image/png', buffer: picture })
  await expect(field(first.page)).toHaveValue(/^In the tunnel \n\[\[Tunnel-[0-9a-z]{4}\.png\]\]\n$/)
  await expect(status(first.page)).toHaveText('Saved on device')
  await expect(waiting(first.page)).toHaveText('No connection, 2 waiting')
  await first.context.close()

  const second = await harbor.device('phone')
  await second.page.goto('/log')
  await expect(field(second.page)).toHaveValue(/Tunnel-/)
  await expect(waiting(second.page)).toHaveText('No connection, 2 waiting')
  expect(harbor.files()).toEqual([])
  const sent: string[] = []
  second.page.on('request', request => { if (request.method() === 'POST') sent.push(new URL(request.url()).pathname) })
  harbor.wire = 'fine'
  await online(second.page)
  await expect(waiting(second.page)).toHaveText('Synced')
  await expect(status(second.page)).toHaveText('Synced')
  expect(assets(harbor)).toHaveLength(1)
  expect(bytes(harbor, assets(harbor)[0]).equals(picture)).toBe(true)
  expect(sent).toEqual(['/api/save', '/api/file']) // notes go first
  expect(second.problems).toEqual([])
})

const loads = (page: Page, src: string) => page.evaluate(src => new Promise<boolean>(resolve => {
  const picture = new Image()
  picture.onload = () => resolve(true)
  picture.onerror = () => resolve(false)
  picture.src = src
}), src)

test('a picture is shown before it is sent', async ({ harbor }) => {
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  harbor.wire = 'cut'
  await paste(page, ['picture'])
  await expect(field(page)).toHaveValue(/png/)
  const drawing = '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><script>document.title = "hacked"</script></svg>'
  await drop(page, { name: 'evil.svg', type: 'image/svg+xml', text: drawing })
  await expect(field(page)).toHaveValue(/svg/)
  await drop(page, { name: 'page.html', type: 'text/html', text: '<script>document.title = "hacked"</script>' })
  await expect(field(page)).toHaveValue(/html/)
  await page.keyboard.press('Control+e')
  const picture = page.locator('article img').first()
  await expect(picture).toHaveAttribute('src', /^blob:/)
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(8)
  const blob = await picture.getAttribute('src')
  expect(await loads(page, blob!)).toBe(true)
  // A drawing could run something, so until then it is a file and not a picture.
  await expect(page.locator('article .missing')).toHaveText(/evil-....\.svg/)
  // A page is only ever downloaded, with its own name.
  const download = page.waitForEvent('download')
  await page.locator('article').getByRole('link', { name: 'page-' }).click()
  expect((await download).suggestedFilename()).toMatch(/^page-....\.html$/)

  harbor.wire = 'fine'
  await online(page)
  await expect(waiting(page)).toHaveText('Synced')
  await expect(picture).toHaveAttribute('src', blob!)
  await page.keyboard.press('Control+e')
  await page.keyboard.press('Control+e')
  await expect(picture).toHaveAttribute('src', /^\/api\/file/)
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(8)
  await expect.poll(() => loads(page, blob!)).toBe(false) // the memory is free again
  expect(laptop.problems).toEqual([])
})

test('a file arrives, but the answer gets lost', async ({ harbor }) => {
  test.skip(safari, NO_ROUTE)
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  let tries = 0
  await page.route(/api\/file/, async route => {
    if (tries++) return route.continue()
    await route.fetch()
    await route.abort()
  })
  await drop(page, { name: 'a.zip', type: '', text: 'once' })
  await expect.poll(() => assets(harbor).length).toBe(1)
  await expect(waiting(page)).toHaveText('1 waiting to sync')
  await expect(waiting(page)).toHaveText('Synced', { timeout: 10_000 }) // after a while, by itself
  expect(tries).toBe(2)
  expect(assets(harbor)).toHaveLength(1)
  expect(bytes(harbor, assets(harbor)[0]).toString()).toBe('once')
})

test('a slow or refused file holds nothing up', async ({ harbor }) => {
  test.skip(safari, NO_ROUTE)
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  let release = () => {}
  const held = new Promise<void>(resolve => { release = resolve })
  await page.route(/api\/file.*slow/, async route => { await held; await route.continue() })
  await page.route(/api\/file.*refused/, route => route.fulfill({ status: 413, body: 'a proxy says no' }))
  await drop(page, { name: 'slow.zip', type: '', text: 'slow' })
  await expect(field(page)).toHaveValue(/slow/)
  await page.keyboard.type('and on')
  await expect.poll(() => harbor.files().map(file => harbor.read(file)).join()).toMatch(/slow.*\nand on/)
  await expect(waiting(page)).toHaveText('1 waiting to sync')
  await drop(page, { name: 'refused.zip', type: '', text: 'no' }, { name: 'last.zip', type: '', text: 'the last one' })
  await expect(waiting(page)).toHaveText('3 waiting to sync')
  release()
  await expect(page.getByText(/The server refused refused-[0-9a-z]{4}\.zip as too large\. This device still has it\./)).toBeVisible()
  await expect(waiting(page)).toHaveText('1 waiting to sync')
  expect(assets(harbor)).toHaveLength(2)

  await page.reload()
  const notice = page.getByRole('alert').filter({ hasText: 'The server refused' })
  const download = page.waitForEvent('download')
  await notice.getByRole('button', { name: 'Download' }).click()
  expect(readFileSync(await (await download).path(), 'utf8')).toBe('no')

  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Sign out…' }).click()
  await expect(page.getByText('1 file is not on the server yet and would be lost.')).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('button', { name: 'Close' }).click()

  await page.unroute(/api\/file.*refused/)
  await notice.getByRole('button', { name: 'Try again' }).click()
  await expect(waiting(page)).toHaveText('Synced')
  expect(assets(harbor)).toHaveLength(3)
})

test('there is no room for a file', async ({ harbor }) => {
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await page.keyboard.type('before')
  await page.evaluate(() => { IDBObjectStore.prototype.add = () => { throw new DOMException('No room', 'QuotaExceededError') } })
  await drop(page, { name: 'big.zip', type: '', text: 'x' })
  await expect(page.getByText('This device has no room for big.zip, so it was not added.')).toBeVisible()
  await expect(field(page)).toHaveValue('before')
  await expect(waiting(page)).toHaveText('Synced')
  expect(assets(harbor)).toEqual([])
})

test('another note is opened before the file is stored', async ({ harbor }) => {
  harbor.write('Logs/2026-12-01-080000.md', 'older\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await newNote(page)
  await page.keyboard.type('newer')
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer
    File.prototype.arrayBuffer = async function () { await new Promise(resolve => addEventListener('read-it', resolve)); return read.call(this) }
  })
  await drop(page, { name: 'late.zip', type: '', text: 'x' })
  await page.keyboard.press('Alt+ArrowDown')
  await expect(field(page)).toHaveValue('older')
  await page.evaluate(() => dispatchEvent(new Event('read-it')))
  await expect.poll(() => harbor.files().map(file => harbor.read(file)).join()).toMatch(/newer\n\[\[late-[0-9a-z]{4}\.zip\]\]\n/)
  await expect(field(page)).toHaveValue('older')
})

test('the largest file', async ({ harbor }) => {
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  const sent: string[] = []
  page.on('request', request => { if (request.method() === 'POST') sent.push(new URL(request.url()).pathname) })
  await page.evaluate(() => {
    const data = new DataTransfer()
    const half = new Uint8Array(25 << 20).fill(7)
    data.items.add(new File([half, half], 'film.mp4'))
    data.items.add(new File([half, half, '!'], 'longer.mp4'))
    document.querySelector('main')!.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }))
  })
  await expect(page.getByText('longer.mp4 is over 50 MB, so it was not added.')).toBeVisible()
  await expect(field(page)).toHaveValue(/^\[\[film-....\.mp4\]\]\n$/)
  await expect(waiting(page)).toHaveText('Synced', { timeout: 15_000 })
  const file = bytes(harbor, assets(harbor)[0])
  expect(file.length).toBe(50 << 20)
  expect(file.every(byte => byte === 7)).toBe(true)
  expect(sent).toEqual(['/api/save', '/api/file'])
})

test('two windows send a file once', async ({ harbor }) => {
  const laptop = await harbor.device()
  const a = await laptop.signIn()
  const b = await laptop.window()
  const sent: string[] = []
  for (const page of [a, b]) page.on('request', request => { if (request.url().includes('/api/file')) sent.push(request.url()) })
  await drop(a, { name: 'a.zip', type: '', text: 'a' })
  await Promise.all([online(a), online(b)])
  await expect(waiting(a)).toHaveText('Synced')
  await expect(waiting(b)).toHaveText('Synced')
  await expect.poll(() => assets(harbor).length).toBe(1)
  expect(sent).toHaveLength(1)
})

test('the storage of an older Logbook is kept', async ({ harbor }) => {
  const laptop = await harbor.device()
  const { page } = laptop
  await page.goto('/healthz')
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('logbook', 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('notes', { keyPath: 'id' }).put({ id: 'one', path: 'Logs/2026-12-01-080000.md', base: null, raw: '', draft: 'never sent', rev: 1, modified: 1 })
      request.result.createObjectStore('device').put('one', 'open')
    }
    request.onsuccess = () => { request.result.close(); resolve() }
    request.onerror = () => reject(request.error)
  }))
  await laptop.signIn()
  await expect(field(page)).toHaveValue('never sent')
  await drop(page, { name: 'new.zip', type: '', text: 'x' })
  await expect(field(page)).toHaveValue(/^never sent\n\[\[new-....\.zip\]\]\n$/)
  await expect(waiting(page)).toHaveText('Synced')
  expect(harbor.read('Logs/2026-12-01-080000.md')).toMatch(/^never sent\n\[\[new-....\.zip\]\]\n\n$/)
  expect(assets(harbor)).toHaveLength(1)
})

// Pictures for people to look at: SHOTS=folder.
const SHOTS = process.env.SHOTS
test('how it looks', async ({ harbor }) => {
  test.skip(!SHOTS, 'only on request')
  mkdirSync(SHOTS!, { recursive: true })
  const phone = { viewport: { width: 393, height: 760 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }
  for (const [name, options] of [['desktop', {}], ['phone', phone]] as const) for (const colorScheme of ['light', 'dark'] as const) {
    const device = await harbor.device(name + colorScheme, { ...options, colorScheme })
    const page = await device.signIn()
    const shot = (what: string) => page.screenshot({ path: join(SHOTS!, `${name}-${colorScheme}-${what}.png`) })
    await page.route(/api\/file/, route => route.fulfill({ status: 413, body: '' }))
    await newNote(page)
    await field(page).focus()
    await page.keyboard.type('# Harbor walk\n\nThe new crane is up.\n\n')
    await drop(page, { name: 'Crane at dusk.png', type: 'image/png', text: 'x' }, { name: 'Timetable.pdf', type: 'application/pdf', text: 'x' }, { name: 'Tide tables.zip', type: '', text: 'x' })
    await expect(page.getByText('The server refused 3 files')).toBeVisible()
    await shot('refused')
    await page.getByRole('button', { name: 'Commands' }).click()
    await shot('menu')
    await page.keyboard.press('Escape')
    if (name === 'phone') await page.getByRole('button', { name: 'Show the list' }).click()
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('button', { name: 'Sign out…' }).click()
    await shot('settings')
    await device.context.close()
  }
})

test('a file dropped on a blank page stays there when another note is opened', async ({ harbor }) => {
  const older = 'Logs/2026-12-01-080000.md'
  harbor.write(older, 'older\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await newNote(page)
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer
    File.prototype.arrayBuffer = async function () {
      await new Promise(resolve => addEventListener('read', resolve, { once: true }))
      return read.call(this)
    }
  })
  await drop(page, { name: 'late.zip', type: '', text: 'x' })
  await page.locator('.row').click()
  await expect(field(page)).toHaveValue('older')
  await page.evaluate(() => dispatchEvent(new Event('read')))
  await expect.poll(() => assets(harbor).length).toBe(1)
  expect(harbor.read(older)).toBe('older\n')
  await expect(field(page)).toHaveValue('older')
  const other = harbor.files().find(path => path !== older && path.endsWith('.md'))!
  expect(harbor.read(other)).toMatch(/^\[\[late-....\.zip\]\]/)
})
