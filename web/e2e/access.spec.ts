// Logbook with the keys only, with the colors of the system, and with little room.
import { renameSync, rmSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { command, ENTRY, expect, field, holdNotes, kept, phone, readAll, safari, saveOffline, status, test, wake, type Harbor } from './harbor.ts'

const lines = (whose: string, count = 60) => Array.from({ length: count }, (_, i) => `Line ${i} of ${whose} plan for the harbor`).join('\n')
const path = (page: Page) => page.locator('main > header .path')
const atEnd = (page: Page) => page.locator('pre').evaluate(node => node.scrollTop > 0 && node.scrollTop + node.clientHeight > node.scrollHeight - 2)
/** Waits until it no longer scrolls. A key that comes before that can get lost. */
const still = (node: Element) => new Promise<void>(done => {
  let was = -1, same = 0
  const look = () => {
    same = node.scrollTop === was ? same + 1 : 0
    was = node.scrollTop
    if (same > 5) done()
    else requestAnimationFrame(look)
  }
  look()
})

/** Two long versions of one note, and the page that asks which one to keep. */
async function review(harbor: Harbor, page: Page, count?: number) {
  await expect(field(page)).toHaveValue(/the old plan/)
  await saveOffline(harbor, page, lines('my', count))
  harbor.write(ENTRY, lines('their', count) + '\n')
  harbor.wire = 'fine'
  await wake(page)
  await expect(status(page)).toHaveText('Needs review')
}

/** How well a text or a line can be seen on what is behind it, as WCAG 2 counts it. */
const contrast = (page: Page, selector: string, what: 'color' | 'outlineColor') => page.locator(selector).first().evaluate(async (node, what) => {
  await Promise.allSettled(node.getAnimations().map(one => one.finished)) // a color may still be on its way
  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
  const behind: string[] = []
  for (let one: Element | null = what === 'color' ? node : node.parentElement; one; one = one.parentElement) behind.unshift(getComputedStyle(one).backgroundColor)
  const light = (colors: string[]) => {
    for (const color of colors) { canvas.fillStyle = color; canvas.fillRect(0, 0, 1, 1) }
    const [r, g, b] = [...canvas.getImageData(0, 0, 1, 1).data].map(one => one / 255).map(one => one <= 0.04045 ? one / 12.92 : ((one + 0.055) / 1.055) ** 2.4)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const both = [light(behind), light([...behind, getComputedStyle(node)[what]])].sort((a, b) => b - a)
  return (both[0] + 0.05) / (both[1] + 0.05)
}, what)

test('a phone at an HTTP address says how to open Logbook', async ({ harbor }) => {
  const device = await harbor.device('phone', phone)
  const { page } = device
  await page.route('http://logbook.test/**', async route => {
    const response = await route.fetch({ url: harbor.url + new URL(route.request().url()).pathname })
    await route.fulfill({ response })
  })
  await page.goto('http://logbook.test/log')
  await expect(page.getByRole('link', { name: 'How to set up HTTPS' })).toHaveAttribute('href', 'https://github.com/starbayhq/logbook/blob/main/docs/server.md#https')
  await expect(page.locator('main')).toContainText('localhost')
  await device.signIn()
})

test('a browser that cannot save the app may have an earlier copy', async ({ harbor }) => {
  const device = await harbor.device()
  const { page } = device
  await page.addInitScript(() => {
    if (!location.search) navigator.serviceWorker.register = async () => { throw new Error('Certificate not trusted') }
  })
  await device.signIn()
  await page.keyboard.press('Control+,')
  await expect(page.getByText(/could not save Logbook for offline use/)).toBeVisible()
  await page.keyboard.press('Escape')
  harbor.cut()
  await field(page).fill('Still **here**')
  await expect(page.locator('.sync')).toContainText('No connection')
  await command(page, 'x')
  await expect(page.locator('.toast')).toContainText('could not load Open tasks')
  await page.keyboard.press('Control+e') // the missing dialog has given back the keys
  await expect(page.getByRole('article')).toHaveText('Still **here**')
  harbor.wire = 'fine'
  await wake(page)
  await expect(page.locator('article strong')).toHaveText('here')
  await page.goto('/log?install')
  await device.readyOffline()
  await page.goto('/log')
  await page.locator('main').waitFor()
  await page.keyboard.press('Control+,')
  await expect(page.getByText('Ready offline.')).toBeVisible()
})

test('an open note says when there is no connection, also while writing', async ({ harbor }) => {
  harbor.write(ENTRY, 'At sea\n')
  const { page } = await harbor.onPhone()
  harbor.cut()
  await page.keyboard.press('Control+s')
  await expect(page.locator('.sync')).toContainText('No connection')
  const header = page.locator('main > header')
  const offline = header.locator('[aria-live="polite"]').filter({ hasText: 'No connection' })
  await expect(offline).toHaveText('No connection')
  await expect(header).not.toContainText('Synced')
  await field(page).fill('At sea again')
  await expect(status(page)).toHaveText('Saved on device')
  await expect(offline).not.toHaveClass(/hidden/)
  await page.setViewportSize({ width: 1000, height: 700 }) // the list is beside it, and says so too
  await expect(page.locator('.sync')).toBeVisible()
  await expect(offline).toHaveClass(/hidden/)
  harbor.wire = 'fine'
  await page.keyboard.press('Control+s')
  await expect(status(page)).toHaveText('Synced')
  await expect(header).not.toContainText('No connection')
})

test('a long comparison is read with the keys', async ({ harbor }) => {
  harbor.write(ENTRY, lines('the old') + '\n')
  harbor.write('Logs/2026-11-01-080000.md', 'another one\n')
  utimesSync(join(harbor.notes, 'Logs/2026-11-01-080000.md'), 1e9, 1e9) // the list has it below
  const { page } = await harbor.signedIn()
  await review(harbor, page)
  await page.getByRole('button', { name: 'Show what differs' }).press('Enter')
  const both = page.getByRole('region', { name: 'What differs' })
  await page.setViewportSize({ width: 640, height: 380 })
  await expect(both.locator('span').first()).toBeInViewport()
  await page.setViewportSize({ width: 1000, height: 700 })
  if (safari) await both.focus() // there Tab may skip buttons
  else await page.keyboard.press('Tab')
  await expect(both).toBeFocused()
  await page.keyboard.press('PageDown')
  await expect.poll(() => both.evaluate(node => node.scrollTop)).toBeGreaterThan(100)
  await both.evaluate(still)
  await page.keyboard.press('End')
  await expect.poll(() => atEnd(page)).toBe(true)
  await both.evaluate(still)
  await page.keyboard.press('ArrowUp') // scrolls it, and does not go through the list
  await expect.poll(() => atEnd(page)).toBe(false)
  await expect(path(page)).toHaveText(ENTRY)
})

test('a long comparison leaves room for the note above the keyboard', async ({ harbor }) => {
  harbor.write(ENTRY, lines('the old') + '\n')
  const { page } = await harbor.onPhone()
  await review(harbor, page)
  const mine = page.getByRole('button', { name: 'Keep only mine' }), show = page.getByRole('button', { name: 'Show what differs' })
  await page.setViewportSize({ width: 760, height: 393 })
  await expect(page.locator('.app')).not.toHaveAttribute('data-show')
  const { x, y } = (await show.boundingBox())!
  for (let i = 0; i < 2; i++) await page.touchscreen.tap(x + 9, y + 9) // and the second one drops nothing
  await page.getByRole('button', { name: 'Hide what differs' }).tap()
  await page.setViewportSize({ width: 393, height: 760 })
  await expect(page.locator('.app')).toHaveAttribute('data-show', 'page')
  const before = await mine.boundingBox()
  await show.tap()
  expect(await mine.boundingBox()).toEqual(before)
  await expect(page.locator('.tools')).toBeHidden() // it has all the room, until the owner goes on in the note
  await field(page).focus()
  for (const [width, height, size] of [[393, 420, 16], [760, 393, 16], [760, 250, 16], [780, 240, 24], [760, 200, 16], [640, 200, 32]]) {
    await page.evaluate(size => { document.documentElement.style.fontSize = size + 'px' }, size)
    await page.setViewportSize({ width, height })
    await page.keyboard.press('Control+End')
    await page.keyboard.type('\nMore')
    await expect.poll(() => page.evaluate(() => {
      const range = document.createRange()
      range.selectNodeContents(document.querySelector('.paint > :last-child')!)
      const last = [...range.getClientRects()].at(-1)!
      const top = document.querySelector('section')!.getBoundingClientRect().bottom, end = document.querySelector('.tools')!.getBoundingClientRect()
      return last.top >= top && last.bottom <= end.top + 2 && end.bottom <= innerHeight
    }), `${width} × ${height}`).toBe(true)
  }
  // All of the question can still be reached.
  await expect(field(page)).toBeFocused()
  await mine.scrollIntoViewIfNeeded()
  await expect(mine).toBeInViewport({ ratio: 1 })
  await mine.tap()
  await expect(status(page)).toHaveText('Synced')
  expect(harbor.read(ENTRY)).toMatch(/of my plan for the harbor(\nMore){6}\n$/)
})

test('the arrows reach every command in the menu of a row', async ({ harbor }) => {
  harbor.write('Projects/Harbor.md', 'x\n')
  const { page } = await harbor.signedIn('/')
  await page.locator('.row', { hasText: 'Projects' }).click({ button: 'right' })
  const commands = page.getByRole('dialog', { name: 'Actions for Projects' }).getByRole('button')
  await expect(commands).toHaveCount(4)
  for (let i = 0; i < 4; i++) { await page.keyboard.press('ArrowDown'); await expect(commands.nth(i)).toBeFocused() }
  for (let i = 2; i >= 0; i--) { await page.keyboard.press('ArrowUp'); await expect(commands.nth(i)).toBeFocused() }
})

for (const colorScheme of ['light', 'dark'] as const) test(`what differs and what is chosen can be seen, ${colorScheme}`, async ({ harbor }) => {
  harbor.write(ENTRY, lines('the old') + '\n')
  const laptop = await harbor.device('laptop', { colorScheme })
  const page = await laptop.signIn()
  await review(harbor, page, 1)
  await page.getByRole('button', { name: 'Show what differs' }).click()
  for (const part of ['.gone', '.new', '.gone b', '.new b']) expect(await contrast(page, 'pre ' + part, 'color'), part).toBeGreaterThanOrEqual(4.5)
  await page.keyboard.press('Control+k')
  await page.keyboard.press('ArrowDown')
  const chosen = page.locator('dialog button:focus')
  await expect(chosen).toHaveCSS('outline-style', 'solid')
  expect(await contrast(page, 'dialog button:focus', 'outlineColor')).toBeGreaterThanOrEqual(3)
})

test('the colors of the system', async ({ harbor }) => {
  test.skip(safari, 'WebKit has no such colors')
  harbor.write(ENTRY, 'one\ntwo\nthree\n')
  harbor.write('Logs/2026-11-01-080000.md', '[[Harbor]]\n')
  harbor.write('Projects/Harbor.md', '- [x] ==lenses==\n- [ ] relay\n')
  harbor.write('Projects/Crew.md', '[[Harbor]]\n')
  const laptop = await harbor.device('laptop', { forcedColors: 'active' })
  const page = await laptop.signIn()
  const css = (selector: string, name: string) => page.locator(selector).first().evaluate((node, name) => getComputedStyle(node).getPropertyValue(name), name)
  const line = 'border-inline-start-color'

  // Nothing shows through what is in front.
  await field(page).press('Control+Home')
  await page.keyboard.type('[[')
  await expect(page.getByRole('option').first()).toBeVisible()
  expect(await css('.names', 'background-color')).toBe('rgb(255, 255, 255)')
  expect(await css('.names [aria-selected="true"]', line)).not.toBe(await css('.names [aria-selected="false"]', line))
  await page.keyboard.press('Escape')
  for (const open of ['Control+k', 'Control+,', 'F2']) {
    await page.keyboard.press(open)
    expect(await css('dialog', 'background-color'), open).toBe('rgb(255, 255, 255)')
    await page.keyboard.press('Escape')
    await expect(page.locator('dialog')).toHaveCount(0)
  }

  // What is chosen looks different from what is not.
  expect(await css('.row[aria-current]', line)).not.toBe(await css('.row:not([aria-current])', line))
  expect(await css('.scopes [aria-pressed="true"]', 'border-bottom-color')).not.toBe(await css('.scopes [aria-pressed="false"]', 'border-bottom-color'))
  await page.keyboard.press('Control+,')
  expect(await css('[role="tab"][aria-selected="true"]', line)).not.toBe(await css('[role="tab"][aria-selected="false"]', line))
  expect(await css('.choices :checked + span', 'background-color')).not.toBe(await css('.choices :not(:checked) + span', 'background-color'))
  await page.keyboard.press('Escape')
  await page.goto('/note/Projects/Harbor.md')
  await page.getByRole('button', { name: 'Preview' }).or(page.getByRole('button', { name: 'Edit' })).first().waitFor()
  await expect(page.locator('article input').first()).toHaveCSS('appearance', 'auto')
  await page.keyboard.press('F2')
  await expect(page.locator('dialog input[type="checkbox"]')).toHaveCSS('appearance', 'auto')
  await page.keyboard.press('Escape')
  expect(await contrast(page, 'article mark', 'color')).toBeGreaterThanOrEqual(4.5)
  const latest = page.getByRole('button', { name: 'Latest first' })
  await latest.click() // the mouse stays there
  await expect(latest).toHaveAttribute('aria-pressed', 'true')
  expect(await contrast(page, '.scopes .icon[aria-pressed="true"]', 'color')).toBeGreaterThanOrEqual(4.5)
  await command(page, 'x')
  await expect(page.locator('.tasks .picked')).toHaveCSS('outline-style', 'solid')
})

test('everything has room at twice the text size', async ({ harbor }) => {
  harbor.write(ENTRY, 'the old plan\n')
  const { page } = await harbor.onPhone()
  await review(harbor, page, 3)
  const show = page.getByRole('button', { name: 'Show what differs' })
  await expect(show).toBeInViewport({ ratio: 1 })
  await show.press('Enter')
  await expect(page.getByRole('region', { name: 'What differs' })).toBeVisible()
  await page.evaluate(() => { document.documentElement.style.fontSize = '32px' })
  const fits = (one: Locator) => one.evaluate(node => node.scrollWidth <= node.clientWidth)
  const choices = page.getByRole('region', { name: 'Needs review' })
  for (const width of [768, 360]) {
    await page.setViewportSize({ width, height: 780 })
    await expect(page.getByRole('button', { name: 'Commands' })).toBeInViewport({ ratio: 1 })
    expect((await path(page).boundingBox())!.width).toBeGreaterThan(60)
    const { y, height } = (await status(page).boundingBox())!
    expect(y + height).toBeLessThanOrEqual((await choices.boundingBox())!.y)
    expect(await fits(choices.locator('.actions'))).toBe(true)
    expect(await fits(page.locator('.scopes'))).toBe(true)
  }
  await page.keyboard.press('Control+,')
  expect(await fits(page.getByRole('heading', { name: 'Theme' }))).toBe(true)
  await expect(page.getByRole('radiogroup', { name: 'Theme' })).toBeInViewport({ ratio: 1 })
  for (const name of ['Passkeys', 'Agents', 'Trash', 'Files', 'General']) {
    await page.keyboard.press('ArrowLeft')
    await expect(page.getByRole('tab', { name })).toBeInViewport({ ratio: 0.99 })
  }
})

test('a long name leaves Undo on the screen of a phone', async ({ harbor }) => {
  harbor.write('Projects/Harbor.md', 'x\n')
  const { page } = await harbor.onPhone('/note/Projects/Harbor.md')
  await path(page).tap()
  await page.getByRole('textbox', { name: 'Folder and name' }).fill('Projects/Harbor' + 'Signal'.repeat(20))
  await page.getByRole('button', { name: 'Save' }).tap()
  const undo = page.locator('.toast').getByRole('button', { name: 'Undo' })
  await expect(undo).toBeInViewport({ ratio: 1 })
  await undo.tap()
  await expect(path(page)).toHaveText('Projects/Harbor.md')
})

test('the browser does not promise to keep the notes', async ({ harbor }) => {
  const device = await harbor.device('phone', phone)
  await device.context.addInitScript(() => {
    StorageManager.prototype.persisted = async () => false
    StorageManager.prototype.persist = async () => { throw new DOMException('Not allowed') }
  })
  const page = await device.signIn()
  await command(page, ',')
  await page.getByRole('button', { name: 'Ask it not to' }).tap()
  await expect(page.getByRole('dialog').getByRole('status')).toContainText('browser’s menu')
  await expect(page.getByRole('dialog').getByText('It said no.')).toBeInViewport()
})

test('a note that was too much for the browser does not open by itself again', async ({ harbor }) => {
  harbor.write('Harbor.md', 'words\n')
  harbor.write('Crew.md', 'Sam\n')
  const { page } = await harbor.signedIn('/note/Harbor.md')
  const later = () => page.addInitScript(() => { const now = Date.now; Date.now = () => now() + 6000 }) // before that, it can be another window that is still at it
  // This page stops just after opening the note, without saying goodbye. It should open again.
  await expect(page.locator('article')).toHaveText('words')
  await page.evaluate(() => new Promise(requestAnimationFrame))
  await page.evaluate(() => document.addEventListener('visibilitychange', event => event.stopImmediatePropagation(), true))
  await later()
  // The page stops before the note is laid out, and cannot say that it goes.
  await page.addInitScript(() => {
    Object.defineProperty(HTMLBodyElement.prototype, 'offsetHeight', { value: 0 })
    document.addEventListener('visibilitychange', event => event.stopImmediatePropagation(), true)
  })
  await page.reload()
  await expect(page.locator('article')).toHaveText('words')
  await later()
  await page.reload()
  await expect(page.locator('.toast')).toHaveText('Harbor.md took too long to open, so no note is open now.')
  await expect(field(page)).toHaveValue('')
  await page.getByRole('button', { name: 'Harbor', exact: true }).click()
  await expect(page.locator('article')).toHaveText('words')
  await later()
  await page.goto('/note/Crew.md') // it is not the one that was too much
  await expect(page.locator('article')).toHaveText('Sam')
})

test('an empty notebook leads straight to the first note', async ({ harbor }) => {
  let lists = 0
  harbor.before = path => { if (path === '/api/files') lists++ }
  const { page } = await harbor.onPhone('/')
  const start = page.getByRole('button', { name: 'Write your first note' })
  const files = page.getByRole('button', { name: 'Settings > Files' })
  await expect(files).toBeHidden()
  harbor.write('Packing.txt', 'Rope and gloves')
  await wake(page)
  await expect(page.locator('nav')).toContainText('Markdown notes (.md or .markdown)')
  expect(lists).toBe(0) // the note list already says whether there are other files
  await files.tap()
  await expect(page.getByRole('dialog')).toContainText('Packing.txt')
  expect(lists).toBe(1)
  await page.getByRole('button', { name: 'Close' }).tap()
  await start.tap()
  await expect(field(page)).toBeFocused()
  await page.keyboard.press('Control+k')
  await expect(page.getByRole('dialog')).toContainText('Search')
  await expect(page.getByRole('dialog')).not.toContainText('Move to trash') // there is no note yet
  await page.keyboard.press('Escape')
  await page.keyboard.type('At sea')
  await page.getByRole('button', { name: /the list/ }).tap()
  await expect(start).toHaveCount(0)
  await expect(files).toBeHidden()
  await expect(page.locator('.row')).toContainText('At sea')
})

test('Enter tries all notes before making a log', async ({ harbor }) => {
  harbor.write(ENTRY, 'Yesterday\n')
  harbor.write('Field recorder.md', '# Kit\n\nTwo microphones.\n')
  harbor.write('Supplies.md', 'A field guide.\n')
  const { laptop, page } = await harbor.signedIn()
  await laptop.readyOffline()
  await holdNotes(page)
  await page.reload()
  harbor.cut()
  const search = page.getByRole('searchbox')
  await search.fill('field')
  await search.press('Enter') // the other notes are still being read from this device
  await expect(search).toHaveValue('field')
  await readAll(page)
  await expect(page.getByRole('button', { name: 'Show 2 matches in all notes' })).toBeVisible()
  await expect(page.locator('.scopes [aria-pressed="true"]')).toContainText('Logs')
  await search.press('Enter')
  await expect(page.locator('.row')).toHaveCount(2)
  await expect(search).toBeFocused()
  await expect(field(page)).toBeVisible()
  await page.locator('.scopes').getByRole('button', { name: /^Logs/ }).click()
  await search.fill('field rec')
  await expect(page.getByRole('button', { name: 'Open “Kit”' })).toBeVisible()
  await expect(page.getByText('make it a new note')).toHaveCount(0)
  await page.keyboard.press('Enter')
  await expect(page.locator('article')).toContainText('Two microphones.')
  await expect(page.locator('.row')).toContainText('Kit Field recorder') // it says why it was found
  await expect(page.locator('.scopes [aria-pressed="true"]')).toContainText('Notes')
})

test('a search that finds nothing says what Enter does', async ({ harbor }) => {
  harbor.write(ENTRY, 'one\n')
  harbor.write('Harbor.md', 'paint the pier\n')
  const { page } = await harbor.signedIn()
  await page.keyboard.press('Control+Shift+f')
  await page.keyboard.type('paint')
  await page.getByRole('button', { name: 'Open “Harbor”' }).click()
  await expect(page.locator('article')).toContainText('paint the pier')
  await page.getByRole('searchbox').fill('paint the boat')
  await expect(page.getByText('Press Enter to make it a new note.')).toBeVisible()
  await expect(page.locator('nav li')).toContainText('Close matches') // the one that has most of the words
  const close = page.locator('nav li'), before = await close.boundingBox()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByText('Enter to open, or make it a new note.')).toBeVisible()
  expect(await close.boundingBox()).toEqual(before)
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL('/note/Harbor.md')
  await page.getByRole('button', { name: 'make it a new note' }).click()
  await expect(field(page)).toHaveValue('paint the boat')
  await expect(field(page)).toBeFocused()
})

test('Back leads to the note with the link that was followed', async ({ harbor }) => {
  harbor.write('Projects/Harbor.md', 'A full morning tide carried us swiftly down the river to the harbor.\n\n'.repeat(80) + 'Ask [[Crew]] about it.\n')
  harbor.write('Projects/Crew.md', 'They know [[Pier]].\n')
  harbor.write('Projects/Pier.md', 'The end.\n')
  harbor.write(ENTRY, 'See [[Harbor]]\n')
  const { page } = await harbor.signedIn()
  await page.keyboard.press('Control+e')
  await page.locator('article a', { hasText: 'Harbor' }).click()
  await expect(path(page)).toHaveText('Projects/Harbor.md')
  await page.locator('article a', { hasText: 'Crew' }).click()
  await page.locator('article a', { hasText: 'Pier' }).click()
  await expect(path(page)).toHaveText('Projects/Pier.md')
  await page.goBack()
  await expect(path(page)).toHaveText('Projects/Crew.md')
  await page.setViewportSize({ width: 755, height: 850 }) // every line in Harbor wraps now
  await page.goBack()
  await expect(path(page)).toHaveText('Projects/Harbor.md')
  await expect(page.locator('article a', { hasText: 'Crew' })).toBeInViewport() // where it was left
  expect(new URL(page.url()).pathname).toBe('/note/Projects/Harbor.md')
  await page.goBack()
  await expect(path(page)).toHaveText(ENTRY)
  await expect(page.locator('.scopes [aria-pressed="true"]')).toContainText('Logs')
  await page.goForward()
  await expect(path(page)).toHaveText('Projects/Harbor.md')
  // Also after a reload, and not to a note that is in the trash.
  await page.locator('article a', { hasText: 'Crew' }).click()
  await expect(path(page)).toHaveText('Projects/Crew.md')
  await holdNotes(page)
  await page.reload()
  await expect(path(page)).toHaveText('Projects/Crew.md')
  await page.goBack()
  await readAll(page) // Harbor was still on its way when Back asked for it
  await expect(path(page)).toHaveText('Projects/Harbor.md')
  await command(page, 'd')
  await expect(path(page)).not.toHaveText('Projects/Harbor.md')
})

test('a note tells where it is linked from, and leads to that line', async ({ harbor }) => {
  harbor.write('Projects/Crew.md', '# The crew\n\n' + 'They row.\n\n'.repeat(60))
  harbor.write('Projects/Plan.md', '# The plan\n\n' + 'Line\n\n'.repeat(80) + '- [ ] Ask **[[Crew|the rowers]]** about Friday\n\n' + 'Line\n\n'.repeat(80))
  harbor.write(ENTRY, 'Met [[Crew]] at the pier\n')
  harbor.write('Pier.md', 'Nobody leads here, and `[[Crew]]` is code.\n')
  const { laptop, page } = await harbor.signedIn()
  const from = page.getByRole('region', { name: 'Linked from' }), links = from.getByRole('link')
  const line = page.locator('article a[data-note]', { hasText: 'the rowers' }) // the list says the same words
  await page.goto('/note/Pier.md')
  await expect(page.locator('article')).toContainText('Nobody leads here')
  await expect(from).toHaveCount(0)

  await page.goto('/note/Projects/Crew.md')
  await expect(links).toHaveCount(2)
  await expect(links.filter({ hasText: 'The plan' })).toHaveText(/The plan\s*Projects\/Plan\s*Ask the rowers about Friday/) // the file has another name
  await expect(links.filter({ hasText: 'Met' })).toHaveText(/^Met Crew at the pier\s*\S+( \S+)?\s*$/) // it is all in the title
  // It is no part of the note.
  await page.locator('article').press('ControlOrMeta+a')
  expect(await page.evaluate(() => String(getSelection()).replace(/\s+/g, ' ').trim())).toBe('The crew' + ' They row.'.repeat(60))
  await from.getByRole('heading').dblclick()
  await expect(page.locator('article')).toBeVisible()

  // To the line with the link, and back to where it was clicked. From there it is one key to write in that line.
  await links.filter({ hasText: 'The plan' }).click()
  await expect(path(page)).toHaveText('Projects/Plan.md')
  await expect(line).toBeInViewport({ ratio: 1 })
  await expect(page.locator('article')).toBeFocused()
  await page.goBack()
  await expect(path(page)).toHaveText('Projects/Crew.md')
  await expect(links.filter({ hasText: 'The plan' })).toBeInViewport()
  await page.goForward()
  await expect(path(page)).toHaveText('Projects/Plan.md')
  await expect(line).toBeInViewport() // where it was left
  await page.goBack()
  await links.filter({ hasText: 'The plan' }).press('Enter')
  await expect(line).toBeInViewport()
  await page.keyboard.press('Control+e')
  await expect(field(page)).toBeFocused()
  await expect(page.locator('.paint').getByText('the rowers')).toBeInViewport()
  await page.goBack()

  // Another program changes the notes, and then there is no connection.
  harbor.write('Pier.md', 'Now [they](Projects/Crew.md) are here.\n')
  await wake(page)
  await expect(links).toHaveCount(3)
  await expect(links.first()).toHaveText(/Pier\s*Now they are here\./)
  harbor.write('Pier.md', 'Nobody.\n')
  await wake(page)
  await expect(links).toHaveCount(2)
  await laptop.readyOffline()
  harbor.wire = 'cut'
  const [other] = await Promise.all([laptop.context.waitForEvent('page'), links.filter({ hasText: 'The plan' }).click({ modifiers: ['Control'] })])
  await expect(path(other)).toHaveText('Projects/Plan.md')
  await expect(path(page)).toHaveText('Projects/Crew.md')
})

test('a note with very many links to it shows the latest first', async ({ harbor }) => {
  harbor.write('Crew.md', 'They row.\n')
  for (let i = 10; i < 40; i++) {
    harbor.write(`Trips/Trip ${i}.md`, `Out with [[Crew]] and friends, for the ${i}th time\n`)
    utimesSync(join(harbor.notes, `Trips/Trip ${i}.md`), 1e9 + i, 1e9 + i)
  }
  const { page } = await harbor.onPhone('/note/Crew.md')
  const links = page.getByRole('region', { name: 'Linked from' }).getByRole('link')
  await expect(links).toHaveCount(10)
  await expect(links.first()).toContainText('Trip 39')
  expect((await links.first().boundingBox())!.height).toBeGreaterThanOrEqual(44) // for a finger
  await page.getByRole('button', { name: 'Show all 30' }).press('Enter')
  await expect(links).toHaveCount(30)
  await expect(links.nth(10)).toBeFocused()
  await links.last().tap()
  await expect(path(page)).toHaveText('Trips/Trip 10.md')
  await page.goBack()
  await expect(links).toHaveCount(30)
  await expect(links.last()).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('the keys scroll the note that a link led to', async ({ harbor }) => {
  harbor.write('Harbor.md', 'Ask [[Crew]].\n\n' + 'Line\n\n'.repeat(80))
  harbor.write('Crew.md', 'Line\n\n'.repeat(80))
  const { page } = await harbor.signedIn()
  const top = () => page.locator('article').evaluate(node => node.scrollTop)
  await page.goto('/note/Harbor.md')
  await page.locator('article a', { hasText: 'Crew' }).click()
  await expect(path(page)).toHaveText('Crew.md')
  await expect(page.locator('article')).toBeFocused()
  await page.keyboard.press('PageDown')
  await expect.poll(top).toBeGreaterThan(100)
  await page.goBack()
  await expect(path(page)).toHaveText('Harbor.md')
  await expect(page.locator('article')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect.poll(top).toBeGreaterThan(0)
  await expect(path(page)).toHaveText('Harbor.md') // and not the next one in the list
})

/** Follows a link, and does what Back does as early as it can come: the name of the next note is there, and its text is not. Gives back what was on the page then. */
const backAtOnce = (link: Locator) => link.evaluate((link: HTMLElement) => new Promise<string>((resolve, reject) => {
  const { state } = history, { pathname } = location
  new MutationObserver((_, seen) => {
    seen.disconnect()
    if (CSS.supports('content-visibility: hidden') && link.checkVisibility()) return reject(new Error('The previous link is still visible'))
    const mac = /Mac|iP/.test(navigator.platform)
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: !mac, metaKey: mac, bubbles: true, cancelable: true }))
    if (!getSelection()!.isCollapsed) return reject(new Error('Select all included the last note'))
    resolve(document.querySelector('article')!.textContent!)
    document.querySelector<HTMLInputElement>('article input')!.click() // a box of the note before, too late for that one
    history.replaceState(state, '', pathname)
    dispatchEvent(new PopStateEvent('popstate', { state }))
  }).observe(document.querySelector('main > header')!, { subtree: true, childList: true, characterData: true })
  link.focus()
  getSelection()!.selectAllChildren(link)
  link.click()
}))

test('Back before the next note is drawn shows the note that it leads to', async ({ harbor }) => {
  harbor.write('Harbor.md', '- [ ] Ask the [[Crew]]\n')
  harbor.write('Crew.md', '- [ ] Row\n- [ ] Sing\n')
  for (let i = 10; i < 40; i++) harbor.write(`Trips/Trip ${i}.md`, `Out with [[Crew]] for the ${i}th time\n`)
  const { page } = await harbor.signedIn()
  const article = page.locator('article')
  // To the blank page too, before there is any log.
  await command(page, 'x')
  await page.getByRole('dialog').getByRole('button', { name: 'Sing' }).click()
  await expect(path(page)).toHaveText('Crew.md')
  await page.goBack()
  await expect(field(page)).toBeFocused()
  await page.keyboard.type('Fog')
  await expect(field(page)).toHaveValue('Fog')
  await page.goto('/note/Crew.md') // so nothing has to load any more
  await expect(article).toContainText('Sing')
  await page.goto('/note/Harbor.md')
  expect(await backAtOnce(article.getByRole('link', { name: 'Crew' }))).toContain('Ask the Crew')
  await expect(path(page)).toHaveText('Harbor.md')
  await page.waitForTimeout(300) // the other one would come now
  await expect(article).toHaveText(/^\s*Ask the Crew\s*$/)
  await article.locator('input').click()
  await expect.poll(() => harbor.read('Harbor.md')).toBe('- [x] Ask the [[Crew]]\n')

  // The list of all that link to a note stays as long as that note, or the place in it would be lost.
  await page.goto('/note/Crew.md')
  await page.getByRole('button', { name: 'Show all 31' }).click()
  const last = article.getByRole('link').last()
  await last.scrollIntoViewIfNeeded()
  const top = await article.evaluate(node => node.scrollTop)
  expect(top).toBeGreaterThan(500)
  expect((await backAtOnce(last)).match(/Out with/g)).toHaveLength(30)
  await expect(path(page)).toHaveText('Crew.md')
  await page.waitForTimeout(300)
  expect(await article.evaluate(node => node.scrollTop)).toBe(top)
  await expect(last).toBeInViewport()
  expect(harbor.read('Crew.md')).toBe('- [ ] Row\n- [ ] Sing\n')
})

test('Back on a phone, after links', async ({ harbor }) => {
  harbor.write('Harbor.md', 'Ask [[Crew]].\n')
  harbor.write('Crew.md', 'They know [[Pier]].\n')
  harbor.write('Pier.md', 'The end.\n')
  const { page } = await harbor.onPhone('/')
  const link = (name: string) => page.locator('article a', { hasText: name })
  const list = page.locator('aside')
  await page.locator('.row', { hasText: 'Harbor' }).tap()
  await link('Crew').tap()
  await link('Pier').tap()
  await expect(path(page)).toHaveText('Pier.md')
  await page.getByRole('button', { name: 'Commands' }).tap()
  await page.goBack()
  await expect(path(page)).toHaveText('Crew.md')
  await expect(page.locator('dialog')).toHaveCount(0) // or “Move to trash” would mean this note now
  await expect(list).toBeHidden()
  // The button leads to the list at once, and Back does not lead back in.
  await page.getByRole('button', { name: 'Hide or show the list' }).tap()
  await expect(list).toBeVisible()
  await expect(page.locator('.row[aria-current]')).toContainText('Crew')
  await page.locator('.row', { hasText: 'Pier' }).tap()
  await expect(path(page)).toHaveText('Pier.md')
  await page.goBack()
  await expect(list).toBeVisible()
  await expect(page.locator('.row[aria-current]')).toContainText('Pier')
})

test('Back after folding the phone shows the note where the link was followed', async ({ harbor }) => {
  harbor.write('Harbor.md', lines('the old lighthouse keeper’s winter') + '\n\nAsk [[Crew]].\n\n' + lines('the new'))
  harbor.write('Crew.md', 'They know the way.\n')
  const device = await harbor.device('fold', { ...phone, viewport: { width: 768, height: 840 } })
  const page = await device.signIn('/')
  const link = page.locator('article a[data-note]')
  await page.locator('.row', { hasText: 'Harbor' }).tap()
  await link.tap()
  await expect(path(page)).toHaveText('Crew.md')
  await page.getByRole('button', { name: 'Hide or show the list' }).tap() // the lines wrap differently even before folding
  await page.goBack()
  await expect(link).toBeInViewport()
  await page.goForward()
  await expect(path(page)).toHaveText('Crew.md')
  await page.getByRole('button', { name: 'Show the list' }).tap()
  await page.setViewportSize(phone.viewport)
  await expect(page.locator('aside')).toBeHidden()
  await page.goBack()
  await expect(path(page)).toHaveText('Harbor.md')
  await expect(link).toBeInViewport()
  await page.goForward()
  await expect(page.locator('article').getByText('They know the way.')).toBeVisible()
  // The list button still leads straight to the list, and that is now where Back leads too.
  await page.getByRole('button', { name: 'Hide or show the list' }).tap()
  await expect(page.locator('aside')).toBeVisible()
  await expect.poll(() => page.evaluate(() => history.state.show)).toBe('list') // the step back ends later
  await page.goForward()
  await expect(page.locator('article')).toBeVisible()
  await page.goBack()
  await expect(page.locator('aside')).toBeVisible()
  await expect(page.locator('.row[aria-current]')).toContainText('Crew')
})

test('Undo brings back the version that was dropped', async ({ harbor }) => {
  harbor.write(ENTRY, lines('the old') + '\n')
  const { page } = await harbor.signedIn()
  const undo = page.locator('.toast').getByRole('button', { name: 'Undo' })
  const logs = () => harbor.files().filter(one => one.startsWith('Logs/'))
  await review(harbor, page, 2)
  await page.getByRole('button', { name: 'Keep only mine' }).click()
  await expect(page.locator('.toast')).toContainText('The other version was dropped.')
  await expect(field(page)).toBeFocused()
  await undo.click()
  await expect(field(page)).toHaveValue(lines('their', 2))
  await expect.poll(() => logs().map(one => harbor.read(one)).sort()).toEqual([lines('my', 2) + '\n', lines('their', 2) + '\n'])

  await page.locator('.row', { hasText: 'of my plan' }).click()
  await expect(field(page)).toHaveValue(lines('my', 2))
  await saveOffline(harbor, page, 'what I wrote')
  harbor.write(ENTRY, 'what they wrote\n')
  harbor.wire = 'fine'
  await wake(page)
  await page.getByRole('button', { name: 'Keep only the other' }).click()
  await expect(field(page)).toHaveValue('what they wrote')
  await page.keyboard.press('Control+z') // nothing was typed since then, so it is the button
  await expect(field(page)).toHaveValue('what I wrote')
  // Chrome would put the text here that was replaced in the other note.
  for (const key of ['!', 'Backspace', '?', ...Array(4).fill('Control+z')]) await page.keyboard.press(key)
  await expect(field(page)).toHaveValue('what I wrote')
  await expect.poll(logs).toHaveLength(3)
  expect(harbor.read(ENTRY)).toBe('what they wrote\n')
})

test('Undo brings back what was removed in two places', async ({ harbor }) => {
  harbor.write(ENTRY, 'the old plan\n')
  harbor.write('Logs/2026-11-01-080000.md', 'another one\n')
  utimesSync(join(harbor.notes, 'Logs/2026-11-01-080000.md'), 1e9, 1e9)
  const { page } = await harbor.signedIn()
  await expect(field(page)).toHaveValue('the old plan')
  await saveOffline(harbor, page, 'my plan')
  rmSync(join(harbor.notes, ENTRY))
  harbor.wire = 'fine'
  await wake(page)
  await page.getByRole('button', { name: 'Remove it here too' }).click()
  await expect(page.locator('.row')).toHaveCount(1)
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click()
  await expect(field(page)).toHaveValue('my plan')
  await expect.poll(() => harbor.read(ENTRY)).toBe('my plan\n')
})

test('Undo with the keys, and in time', async ({ harbor }) => {
  for (const name of ['Crew', 'Harbor', 'Pier']) harbor.write(name + '.md', name + '\n')
  const { page } = await harbor.signedIn('/')
  await page.clock.install()
  const row = page.locator('.row', { hasText: 'Harbor' })
  const box = page.locator('[role="status"]').filter({ has: page.locator('.toast') })
  await row.focus()
  await page.keyboard.press('Delete')
  await expect(row).toHaveCount(0)
  await page.keyboard.press('Control+z')
  await expect(row).toBeVisible()
  await expect(box).toHaveCount(0)
  // While somebody types, it takes back what was typed.
  await row.focus()
  await page.keyboard.press('Delete')
  await expect(row).toHaveCount(0)
  await page.getByRole('searchbox').focus()
  await page.keyboard.press('Control+z')
  await expect(row).toHaveCount(0)
  // It waits for the mouse and for the keys.
  await page.getByRole('button', { name: 'Undo' }).hover()
  await page.clock.runFor(20_000)
  await page.getByRole('button', { name: 'Undo' }).focus()
  await page.mouse.move(0, 0)
  await page.clock.runFor(20_000)
  await page.getByRole('button', { name: 'Undo' }).press('Enter')
  await expect(row).toBeVisible()
  await expect(page.locator('body')).not.toBeFocused()
  await page.keyboard.press('Tab') // from there it goes on
})

test('Undo of the trash says where the note is if the answer got lost', async ({ harbor }) => {
  harbor.write(ENTRY, 'one\n')
  harbor.write('trash/' + ENTRY, 'long ago\n')
  const { page } = await harbor.signedIn()
  const undo = page.getByRole('button', { name: 'Undo' })
  await expect(field(page)).toHaveValue('one')
  await page.clock.install()
  await command(page, 'd')
  await undo.focus() // so it stays
  harbor.wire = 'lose answers'
  await page.clock.fastForward(11_000) // send the deletion while Undo still has focus
  const files = ['trash/' + ENTRY.replace('.md', '-2.md'), 'trash/' + ENTRY]
  await expect.poll(() => harbor.files()).toEqual(files)
  harbor.wire = 'fine'
  await wake(page)
  await expect.poll(() => kept(page)).not.toContain(ENTRY) // the device has heard of it. Synced is only about words
  await undo.press('Enter')
  await expect(page.getByText('It is in the trash by now. Open the trash to take it back.')).toBeVisible()
  expect(harbor.files()).toEqual(files)
})

test('the keys go on where something was asked in the settings', async ({ harbor }) => {
  for (const name of ['large', 'small']) harbor.write(`assets/${name}.txt`, name.repeat(name === 'large' ? 20 : 1))
  harbor.agent('pilot')
  harbor.agent('claude')
  harbor.write(ENTRY, 'one\n')
  const { page } = await harbor.signedIn()
  const button = (name: string) => page.getByRole('dialog').getByRole('button', { name, exact: true })
  const press = (name: string) => button(name).press('Enter')
  await page.keyboard.press('Control+,')
  await press('Sign out…')
  await expect(button('Cancel')).toBeFocused() // not the one that takes the notes away
  await page.keyboard.press('Enter')
  await expect(button('Sign out…')).toBeFocused()

  await page.getByRole('tab', { name: 'Files' }).click()
  await press('Remove large.txt in assets')
  await expect(button('Cancel')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(button('Remove large.txt in assets')).toBeFocused()
  await page.keyboard.press('Enter')
  await press('Move to trash (assets/large.txt)')
  await expect(button('Remove small.txt in assets')).toBeFocused()
  await page.keyboard.press('Enter')
  await press('Move to trash (assets/small.txt)')
  await expect(page.getByRole('tab', { name: 'Files' })).toBeFocused()

  await page.getByRole('tab', { name: 'Agents' }).click()
  await press('Remove pilot')
  await expect(button('Cancel')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(button('Remove pilot')).toBeFocused()
  await page.keyboard.press('Enter')
  await press('Remove')
  await expect(button('Remove claude')).toBeFocused()
  await press('Add an agent…')
  await expect(page.getByLabel('Name')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(button('Add an agent…')).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.type('hermes')
  await page.getByRole('radio', { name: 'All notes' }).check()
  await page.getByLabel('Your access key').fill(harbor.key)
  await page.keyboard.press('Enter')
  await expect(button('Copy for Claude Code')).toBeFocused()
  await press('Back to the agents')
  await expect(button('Add an agent…')).toBeFocused()
  await expect(button('Remove hermes')).toBeVisible()
})

test('the keys in the trash, where Esc goes back one step at a time', async ({ harbor }) => {
  harbor.write('trash/Projects/Long.md', 'a long one\n'.repeat(80))
  harbor.write('trash/Projects/Short.md', 'a short one\n')
  harbor.write(ENTRY, 'one\n')
  const { page } = await harbor.signedIn()
  await command(page, 'r')
  const row = page.locator('dialog .row', { hasText: 'Long' })
  for (let i = 0; i < 6; i++) {
    await (i % 2 ? row.click() : row.press('Enter'))
    await expect(page.getByRole('region', { name: 'The note' })).toBeFocused()
    await page.keyboard.press('End')
    await expect.poll(() => atEnd(page)).toBe(true)
    await page.keyboard.press('Escape')
    await expect(row).toBeFocused() // the next one is one key away
  }
  await page.keyboard.press('Escape')
  await expect(page.locator('dialog')).toHaveCount(0)
  await expect(field(page)).toBeFocused()
})

test('after the settings a phone goes on at the button', async ({ harbor }) => {
  harbor.write('Harbor.md', 'one\n')
  const { page } = await harbor.onPhone('/')
  for (const name of ['Settings', 'New folder']) {
    await page.getByRole('button', { name, exact: true }).tap()
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).tap()
    await expect(page.getByRole('button', { name, exact: true })).toBeFocused()
  }
})

test('a phone on its side can scroll to the last section of Settings', async ({ harbor }) => {
  const device = await harbor.device('phone', { ...phone, viewport: { width: 667, height: 320 } })
  const page = await device.signIn('/')
  await page.evaluate(() => { document.documentElement.style.fontSize = '20px' })
  await page.getByRole('button', { name: 'Settings', exact: true }).tap()
  const last = page.getByRole('tab', { name: 'Passkeys' })
  await page.getByRole('tablist').evaluate(node => { node.scrollTop = node.scrollHeight })
  await expect(last).toBeInViewport({ ratio: 1 })
  await last.tap()
  await expect(page.getByRole('tabpanel', { name: 'Passkeys' })).toContainText('There is no passkey yet.')
  const close = page.getByRole('button', { name: 'Close', exact: true })
  await expect(close).toBeInViewport({ ratio: 1 })
  await page.setViewportSize({ width: 568, height: 220 })
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
  await expect(last).toBeInViewport({ ratio: 1 })
  await expect(close).toBeInViewport({ ratio: 1 })
  expect(Math.abs((await close.boundingBox())!.y - (await last.boundingBox())!.y)).toBeLessThan(2)
})

test('large type keeps the last tools inside the note beside its list', async ({ harbor }) => {
  for (let i = 0; i < 120; i++) harbor.write(`Logs/Day ${i}.md`, 'Crew\n')
  const { page } = await harbor.onPhone()
  await field(page).fill('Dock')
  const tools = page.getByRole('toolbar')
  const tap = (name: string) => tools.getByRole('button', { name, exact: true }).tap()
  await tap('Bold')
  await tap('Undo')
  await expect(tools.getByRole('button', { name: 'Redo' })).toBeVisible()
  await page.evaluate(() => { document.documentElement.style.fontSize = '32px' })
  await page.setViewportSize({ width: 667, height: 320 })
  await expect(page.locator('aside')).toBeVisible()
  const strip = tools.locator('.strip')
  await strip.evaluate(node => { node.scrollLeft = node.scrollWidth })
  const end = (await page.locator('aside').boundingBox())!
  expect((await strip.boundingBox())!.x).toBeGreaterThanOrEqual(end.x + end.width)
  // Indent stays under the finger when the first tap clears Redo.
  const { x, y, width, height } = (await tools.getByRole('button', { name: 'Indent' }).boundingBox())!
  for (const text of ['  Dock', '    Dock']) {
    await page.touchscreen.tap(x + width / 2, y + height / 2)
    await expect(field(page)).toHaveValue(text)
  }
  await tap('Outdent')
  await expect(field(page)).toHaveValue('  Dock')
  await page.getByRole('button', { name: /^Notes 120$/ }).tap()
  const counts = page.locator('.scopes span')
  const list = (await page.locator('aside nav').boundingBox())!
  for (const one of await counts.all()) {
    const spot = (await one.boundingBox())!
    expect(spot.y + spot.height).toBeLessThanOrEqual(list.y)
  }
  await expect(page.getByRole('button', { name: 'Latest first' })).toBeInViewport({ ratio: 1 })

  // The landscape keyboard leaves room for a title and the buttons below the list.
  const search = page.getByRole('searchbox')
  await search.fill('crew')
  await page.setViewportSize({ width: 568, height: 220 })
  await expect(search).toBeFocused()
  await expect(page.locator('nav .title').first()).toBeInViewport({ ratio: 1 })
  await expect(page.locator('footer')).toBeInViewport({ ratio: 1 })
})

test('a finger can hit the words that are buttons', async ({ harbor }) => {
  const { device, page } = await harbor.onPhone('/')
  await device.readyOffline()
  harbor.rewrite = (path, body) => path === '/sw.js' ? body.replace(/logbook-[0-9a-f]+/, 'logbook-next') : body
  await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update() })
  await page.getByRole('button', { name: /^Logs/ }).tap()
  await page.getByRole('searchbox').fill('paint the boat')
  for (const name of ['make it a new note', 'Update']) {
    const button = page.getByRole('button', { name })
    await expect(button).toBeVisible()
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  }
  const make = (await page.getByText('make it a new note').boundingBox())!
  expect((await page.getByText('Search all notes', { exact: true }).boundingBox())!.y).toBeGreaterThanOrEqual(make.y + make.height)
  const [update, plus] = await Promise.all(['Update', 'New note'].map(name => page.locator('footer').getByRole('button', { name }).boundingBox()))
  await page.touchscreen.tap(plus!.x + 2, plus!.y + plus!.height / 2) // they are close, and + is still +
  await expect(field(page)).toBeVisible()
  expect(update!.x + 12).toBeLessThan(plus!.x)
})

test('the whole result can be read on a small phone', async ({ harbor }) => {
  harbor.write(ENTRY, 'one\n')
  const device = await harbor.device('phone', { ...phone, viewport: { width: 360, height: 640 } })
  const page = await device.signIn()
  const plus = page.locator('.tools').getByRole('button', { name: 'New note' }), answer = page.locator('.answer')
  const at = async () => { const { x, width } = (await plus.boundingBox())!; return [x, width] }
  const cut = () => answer.evaluate(node => node.scrollWidth > node.clientWidth)
  const before = await at()
  await field(page).fill('2 + 3 =')
  await expect(answer).toHaveText('= 5')
  const low = (await page.locator('.tools').boundingBox())!.height
  await field(page).fill('125000000 * 1.19 + 0.25 =')
  await expect(answer).toHaveText('= 148750000.25')
  expect(await cut()).toBe(false)
  expect(await at()).toEqual(before)
  expect((await page.locator('.tools').boundingBox())!.height).toBeGreaterThan(low)
  await answer.tap()
  await expect(field(page)).toHaveValue(/= ?148750000\.25$/)
})

test('a new note on a phone goes by its title', async ({ harbor }) => {
  const { page } = await harbor.onPhone()
  await field(page).fill('# Harbor and tides\n\nAt sea.')
  await expect(path(page)).toHaveText('Harbor and tides')
  await path(page).tap()
  await expect(page.getByLabel('Folder and name')).toHaveValue('Logs/Harbor and tides')
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 844, height: 390 })
  await expect(path(page)).toHaveText(/^Logs\/\d.*\.md$/)
})

test('the end of a long path stays on the screen of a phone', async ({ harbor }) => {
  const note = 'Projects/Harbor/Lights/Pier 3/Relays/Suppliers/Lens and housing.md'
  harbor.write(note, 'one\n')
  const { page } = await harbor.onPhone(`/note/${note}`)
  await expect(path(page)).toHaveText(note)
  const [folders, name] = await path(page).locator('span').evaluateAll(all => all.map(one => one.scrollWidth > one.clientWidth))
  expect([folders, name]).toEqual([true, false])
})

test('a session that ended does not take the notes away', async ({ harbor }) => {
  harbor.write(ENTRY, 'one\n')
  const { page } = await harbor.signedIn()
  await page.evaluate(() => localStorage.removeItem('logbook.session'))
  await page.reload()
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.getByRole('button', { name: 'Back to your notes' }).click()
  await expect(field(page)).toHaveValue('one')
  await expect(field(page)).toBeFocused()
})

test('a browser that denies storage gets a reason', async ({ harbor }) => {
  const laptop = await harbor.device()
  await laptop.context.addInitScript(() => {
    const denied = { get() { throw new DOMException('denied', 'SecurityError') } }
    for (const name of ['localStorage', 'sessionStorage', 'indexedDB']) Object.defineProperty(window, name, denied)
  })
  await laptop.page.goto('/')
  await expect(laptop.page.getByText('Logbook cannot open its storage')).toBeVisible()
})

test('a note on paper', async ({ harbor }) => {
  test.skip(safari, 'only Chrome makes PDFs here')
  const wide = 'word'.repeat(100)
  harbor.write('Harbor.md', 'A line for the harbor.\n\n'.repeat(200) + `~~~\n${wide}\n~~~\n\n| a | b |\n| - | - |\n| ${wide} | end |\n\n> [!note]- Tide\n> Low at six\n`)
  const laptop = await harbor.device('laptop', { colorScheme: 'dark' })
  const page = await laptop.signIn('/note/Harbor.md')
  await expect(page.locator('article p').first()).toBeVisible()
  await page.emulateMedia({ media: 'print', colorScheme: 'dark' })
  await expect(page.locator('article').getByText('Low at six')).toBeVisible()
  expect(await page.locator('article, article table, article code').evaluateAll(parts => parts.every(one => one.scrollWidth <= one.clientWidth))).toBe(true)
  for (const show of ['article', '.paint']) {
    await expect(page.locator(show)).toBeVisible()
    for (const part of ['aside', 'main > header']) await expect(page.locator(part)).toBeHidden()
    expect(await page.locator(show).evaluate(node => node.getBoundingClientRect().height), show).toBeGreaterThan(4000)
    expect(await page.evaluate(() => [document.body, document.documentElement].map(one => getComputedStyle(one).overflowY))).toEqual(['visible', 'visible'])
    expect(await page.locator(show).evaluate(node => getComputedStyle(node).color)).toBe('rgb(30, 40, 43)')
    await page.keyboard.press('Control+e')
  }
  await page.keyboard.press('Control+k')
  await expect(page.locator('dialog[open]')).toHaveCSS('display', 'none')
})

test('nobody has a tag yet', async ({ harbor }) => {
  harbor.write(ENTRY, 'one\n')
  const { page } = await harbor.signedIn()
  await command(page, '#')
  await expect(page.getByText('No note has a #tag yet.')).toBeVisible()
  await expect(page.getByText('make it a new note')).toHaveCount(0)
  await page.keyboard.press('Enter')
  await expect(field(page)).toHaveValue('one')
})

test('a key that is held goes through a long list', async ({ harbor }) => {
  for (let i = 100; i < 300; i++) harbor.write(`Logs/${i}.md`, `entry ${i}\n`)
  const { page } = await harbor.signedIn()
  await expect(page.locator('.row')).not.toHaveCount(0)
  // As fast as a keyboard can, or Safari would not mind.
  await page.evaluate(() => { for (let i = 0; i < 150; i++) document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true, cancelable: true })) })
  await page.keyboard.press('Alt+ArrowDown')
  await expect(field(page)).toHaveValue(/^entry \d+$/)
  const entry = await field(page).inputValue()
  await expect(path(page)).toHaveText(`Logs/${entry.slice(6)}.md`)
  await page.reload()
  await expect(field(page)).toHaveValue(entry)
})

test('Undo takes back what went to the trash, and not an earlier version', async ({ harbor }) => {
  harbor.write(ENTRY, 'now\n')
  harbor.write('trash/' + ENTRY, 'long ago\n')
  const { laptop, page } = await harbor.signedIn()
  const other = await laptop.window()
  await expect(field(other)).toHaveValue('now')
  await page.clock.install()
  await command(page, 'd')
  const undo = page.getByRole('button', { name: 'Undo' })
  await undo.focus() // so it stays
  await page.clock.fastForward(11_000) // past the delay before the device sends a deletion
  await expect.poll(() => harbor.files(), { timeout: 20_000 }).toEqual(['trash/Logs/2026-12-01-080000-2.md', 'trash/' + ENTRY])
  await expect.poll(() => kept(page)).not.toContain(ENTRY) // the device has heard of it
  await undo.press('Enter')
  await expect(page.getByText('Taken back from the trash.')).toBeVisible()
  await expect(field(page)).toHaveValue('now')
  expect(harbor.files()).toEqual([ENTRY, 'trash/' + ENTRY])
  expect(harbor.read(ENTRY)).toBe('now\n')
})

test('the address is that of the open note, also after the browser did not take it or somebody else moved the note', async ({ harbor }) => {
  for (const name of ['One', 'Two', 'Three']) harbor.write(`${name}.md`, `${name}, see [[Two]]\n`)
  const { page } = await harbor.signedIn('/note/One.md')
  await expect(page).toHaveURL(/\/note\/One.md$/)
  // As Safari does after a hundred of them.
  await page.evaluate(() => {
    const { pushState, replaceState } = History.prototype
    const no = () => { throw new DOMException('Attempt to use history.replaceState() more than 100 times per 10 seconds', 'SecurityError') }
    Object.assign(History.prototype, { pushState: no, replaceState: no })
    Object.assign(window, { again: () => Object.assign(History.prototype, { pushState, replaceState }) })
  })
  await page.locator('article').getByRole('link').click()
  await expect(path(page)).toHaveText('Two.md')
  await expect(page).toHaveURL(/\/note\/One.md$/)
  await page.evaluate(() => { (window as unknown as { again: () => void }).again() })
  await expect(page).toHaveURL(/\/note\/Two.md$/)

  renameSync(join(harbor.notes, 'Two.md'), join(harbor.notes, 'Four.md'))
  await wake(page)
  await expect(path(page)).toHaveText('Four.md')
  await expect(page).toHaveURL(/\/note\/Four.md$/)
  for (const name of ['One', 'Three', 'Four']) rmSync(join(harbor.notes, `${name}.md`))
  await wake(page)
  await expect(path(page)).toHaveText('New note')
  await expect(page).toHaveURL(/\d\/$/)
})
