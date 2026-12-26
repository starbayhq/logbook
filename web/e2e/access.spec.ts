// Logbook with the keys only, with the colors of the system, and with little room.
import { renameSync, rmSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { expect, field, type Harbor, kept, safari, status, test } from './harbor.ts'

const phone = { viewport: { width: 393, height: 760 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }
const ENTRY = 'Logs/2026-12-01-080000.md'
const lines = (whose: string, count = 60) => Array.from({ length: count }, (_, i) => `Line ${i} of ${whose} plan for the harbor`).join('\n')
const path = (page: Page) => page.locator('main > header .path')
const command = async (page: Page, key: string) => { await page.keyboard.press('Control+k'); await page.keyboard.press(key) }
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
  harbor.wire = 'cut'
  await field(page).fill(lines('my', count))
  await expect(status(page)).toHaveText('Saved on device')
  harbor.write(ENTRY, lines('their', count) + '\n')
  harbor.wire = 'fine'
  await page.evaluate(() => dispatchEvent(new Event('online')))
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

test('an open note says when there is no connection, also while writing', async ({ harbor }) => {
  harbor.write(ENTRY, 'At sea\n')
  const device = await harbor.device('phone', phone)
  const page = await device.signIn()
  harbor.cut()
  await page.keyboard.press('Control+s')
  await expect(page.locator('.sync')).toContainText('No connection')
  const header = page.locator('main > header')
  await expect(header.locator('[aria-live="polite"]')).toHaveText('No connection')
  await expect(header).not.toContainText('Synced')
  await field(page).fill('At sea again')
  await expect(status(page)).toHaveText('Saved on device')
  await expect(header.locator('[aria-live="polite"]')).not.toHaveClass(/hidden/)
  await page.setViewportSize({ width: 1000, height: 700 }) // the list is beside it, and says so too
  await expect(page.locator('.sync')).toBeVisible()
  await expect(header.locator('[aria-live="polite"]')).toHaveClass(/hidden/)
  harbor.wire = 'fine'
  await page.keyboard.press('Control+s')
  await expect(status(page)).toHaveText('Synced')
  await expect(header).not.toContainText('No connection')
})

test('a long comparison is read with the keys', async ({ harbor }) => {
  harbor.write(ENTRY, lines('the old') + '\n')
  harbor.write('Logs/2026-11-01-080000.md', 'another one\n')
  utimesSync(join(harbor.notes, 'Logs/2026-11-01-080000.md'), 1e9, 1e9) // the list has it below
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await review(harbor, page)
  await page.getByRole('button', { name: 'Show what differs' }).press('Enter')
  const both = page.getByRole('region', { name: 'What differs' })
  if (safari) await both.focus() // there Tab may skip buttons
  else for (let i = 0; i < 3; i++) await page.keyboard.press('Tab')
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
  expect(laptop.problems).toEqual([])
})

test('a long comparison leaves room for the note above the keyboard', async ({ harbor }) => {
  harbor.write(ENTRY, lines('the old') + '\n')
  const device = await harbor.device('phone', phone)
  const page = await device.signIn()
  await review(harbor, page)
  await page.getByRole('button', { name: 'Show what differs' }).tap()
  await field(page).focus()
  for (const [width, height] of [[393, 420], [760, 393], [760, 250]]) {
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
  await page.getByRole('button', { name: 'Keep only mine' }).tap()
  await expect(status(page)).toHaveText('Synced')
  expect(harbor.read(ENTRY)).toMatch(/of my plan for the harbor\nMore\nMore\nMore\n$/)
  expect(device.problems).toEqual([])
})

test('the keys in the trash', async ({ harbor }) => {
  harbor.write('trash/Projects/Long.md', 'a long one\n'.repeat(80))
  harbor.write('trash/Projects/Short.md', 'a short one\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await command(page, 'r')
  const row = page.locator('dialog .row', { hasText: 'Long' })
  await row.press('Enter')
  await expect(page.getByRole('region', { name: 'The note' })).toBeFocused()
  await page.keyboard.press('End')
  await expect.poll(() => atEnd(page)).toBe(true)
  await page.keyboard.press('Escape')
  await expect(row).toBeFocused() // the next one is one key away
  expect(laptop.problems).toEqual([])
})

test('the arrows reach every command in the menu of a row', async ({ harbor }) => {
  harbor.write('Projects/Harbor.md', 'x\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn('/')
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
  for (const part of ['.mine', '.other', '.mine b', '.other b']) expect(await contrast(page, 'pre ' + part, 'color'), part).toBeGreaterThanOrEqual(4.5)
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
  expect(laptop.problems).toEqual([])
})

test('with larger text the name and commands stay on the screen', async ({ harbor }) => {
  harbor.write('Projects/Boat/Plan.md', '# At sea\n')
  const laptop = await harbor.device('laptop', { viewport: { width: 720, height: 450 } })
  const page = await laptop.signIn('/')
  await page.evaluate(() => { document.documentElement.style.fontSize = '22px' })
  const commands = page.getByRole('button', { name: 'Commands' })
  await expect(commands).toBeInViewport({ ratio: 1 })
  await expect(path(page).locator('span').first()).toBeHidden()
  expect((await path(page).boundingBox())!.width).toBeGreaterThan(60)
  await page.keyboard.press('Control+e')
  await expect(commands).toBeInViewport({ ratio: 1 })
})

test('a long name leaves Undo on the screen of a phone', async ({ harbor }) => {
  harbor.write('Projects/Harbor.md', 'x\n')
  const device = await harbor.device('phone', phone)
  const page = await device.signIn('/note/Projects/Harbor.md')
  await path(page).tap()
  await page.getByRole('textbox', { name: 'Folder and name' }).fill('Projects/Harbor' + 'Signal'.repeat(20))
  await page.getByRole('button', { name: 'Save' }).tap()
  const undo = page.locator('.toast').getByRole('button', { name: 'Undo' })
  await expect(undo).toBeInViewport({ ratio: 1 })
  await undo.tap()
  await expect(path(page)).toHaveText('Projects/Harbor.md')
  expect(device.problems).toEqual([])
})

test('the browser does not promise to keep the notes', async ({ harbor }) => {
  const device = await harbor.device('phone', phone)
  await device.context.addInitScript(() => { StorageManager.prototype.persisted = StorageManager.prototype.persist = async () => false })
  const page = await device.signIn()
  await command(page, ',')
  await page.getByRole('button', { name: 'Ask it not to' }).tap()
  await expect(page.getByRole('dialog').getByRole('status')).toContainText('It said no.')
  await expect(page.getByRole('dialog').getByText('It said no.')).toBeInViewport()
})

test('an empty notebook leads straight to the first note', async ({ harbor }) => {
  const device = await harbor.device('phone', phone)
  const page = await device.signIn('/')
  const start = page.getByRole('button', { name: 'Write your first note' })
  await start.tap()
  await expect(field(page)).toBeFocused()
  await page.keyboard.type('At sea')
  await page.getByRole('button', { name: /the list/ }).tap()
  await expect(start).toHaveCount(0)
  await expect(page.locator('.row')).toContainText('At sea')
})

test('a search that finds nothing says what Enter does', async ({ harbor }) => {
  harbor.write(ENTRY, 'one\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await page.keyboard.press('Control+Shift+f')
  await page.keyboard.type('paint the boat')
  await expect(page.getByText('Press Enter to make it a new note.')).toBeVisible()
  await page.getByRole('button', { name: 'make it a new note' }).click()
  await expect(field(page)).toHaveValue('paint the boat')
  await expect(field(page)).toBeFocused()
})

test('Back leads to the note with the link that was followed', async ({ harbor }) => {
  harbor.write('Projects/Harbor.md', 'Line\n\n'.repeat(80) + 'Ask [[Crew]] about it.\n')
  harbor.write('Projects/Crew.md', 'They know [[Pier]].\n')
  harbor.write('Projects/Pier.md', 'The end.\n')
  harbor.write(ENTRY, 'See [[Harbor]]\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await page.keyboard.press('Control+e')
  await page.locator('article a', { hasText: 'Harbor' }).click()
  await expect(path(page)).toHaveText('Projects/Harbor.md')
  await page.locator('article a', { hasText: 'Crew' }).click()
  await page.locator('article a', { hasText: 'Pier' }).click()
  await expect(path(page)).toHaveText('Projects/Pier.md')
  await page.goBack()
  await expect(path(page)).toHaveText('Projects/Crew.md')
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
  await page.reload()
  await expect(path(page)).toHaveText('Projects/Crew.md')
  await page.goBack()
  await expect(path(page)).toHaveText('Projects/Harbor.md')
  await command(page, 'd')
  await expect(path(page)).not.toHaveText('Projects/Harbor.md')
  expect(laptop.problems).toEqual([])
})

test('a note tells where it is linked from, and leads to that line', async ({ harbor }) => {
  harbor.write('Projects/Crew.md', '# The crew\n\n' + 'They row.\n\n'.repeat(60))
  harbor.write('Projects/Plan.md', '# The plan\n\n' + 'Line\n\n'.repeat(80) + '- [ ] Ask **[[Crew|the rowers]]** about Friday\n\n' + 'Line\n\n'.repeat(80))
  harbor.write(ENTRY, 'Met [[Crew]] at the pier\n')
  harbor.write('Pier.md', 'Nobody leads here, and `[[Crew]]` is code.\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  const from = page.getByRole('region', { name: 'Linked from' }), links = from.getByRole('link')
  const line = page.locator('article a[data-note]', { hasText: 'the rowers' }) // the list says the same words
  await page.goto('/note/Pier.md')
  await expect(page.locator('article')).toContainText('Nobody leads here')
  await expect(from).toHaveCount(0)

  await page.goto('/note/Projects/Crew.md')
  await expect(links).toHaveCount(2)
  await expect(links.filter({ hasText: 'The plan' })).toHaveText(/The plan\s*Projects\s*Ask the rowers about Friday/)
  await expect(links.filter({ hasText: 'Met' })).toHaveText(/^Met Crew at the pier\s*\S+( \S+)?\s*$/) // it is all in the title
  // It is no part of the note.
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
  await page.goBack()
  await links.filter({ hasText: 'The plan' }).press('Enter')
  await expect(line).toBeInViewport()
  await page.keyboard.press('Control+e')
  await expect(field(page)).toBeFocused()
  await expect(page.locator('.paint').getByText('the rowers')).toBeInViewport()
  await page.goBack()

  // Another program changes the notes, and then there is no connection.
  harbor.write('Pier.md', 'Now [they](Projects/Crew.md) are here.\n')
  await expect(links).toHaveCount(3)
  await expect(links.first()).toHaveText(/Pier\s*Now they are here\./)
  harbor.write('Pier.md', 'Nobody.\n')
  await expect(links).toHaveCount(2)
  harbor.wire = 'cut'
  const [other] = await Promise.all([laptop.context.waitForEvent('page'), links.filter({ hasText: 'The plan' }).click({ modifiers: ['Control'] })])
  await expect(path(other)).toHaveText('Projects/Plan.md')
  await expect(path(page)).toHaveText('Projects/Crew.md')
  expect(laptop.problems).toEqual([])
})

test('the keys go on at the first new link after Show all', async ({ harbor }) => {
  harbor.write('Crew.md', 'They row.\n')
  for (let i = 0; i < 15; i++) harbor.write('Trip ' + i + '.md', 'With [[Crew]].\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn('/note/Crew.md')
  const from = page.getByRole('region', { name: 'Linked from' })
  await from.getByRole('button', { name: 'Show all 15' }).press('Enter')
  await expect(from.getByRole('link').nth(10)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(path(page)).toHaveText(/^Trip /)
})

test('a note with very many links to it shows the latest first', async ({ harbor }) => {
  harbor.write('Crew.md', 'They row.\n')
  for (let i = 10; i < 40; i++) {
    harbor.write(`Trips/Trip ${i}.md`, `Out with [[Crew]] and friends, for the ${i}th time\n`)
    utimesSync(join(harbor.notes, `Trips/Trip ${i}.md`), 1e9 + i, 1e9 + i)
  }
  const device = await harbor.device('phone', phone)
  const page = await device.signIn('/note/Crew.md')
  const links = page.getByRole('region', { name: 'Linked from' }).getByRole('link')
  await expect(links).toHaveCount(10)
  await expect(links.first()).toContainText('Trip 39')
  expect((await links.first().boundingBox())!.height).toBeGreaterThanOrEqual(44) // for a finger
  await page.getByRole('button', { name: 'Show all 30' }).tap()
  await expect(links).toHaveCount(30)
  await links.last().tap()
  await expect(path(page)).toHaveText('Trips/Trip 10.md')
  await page.goBack()
  await expect(links).toHaveCount(30)
  await expect(links.last()).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(device.problems).toEqual([])
})

test('the keys scroll the note that a link led to', async ({ harbor }) => {
  harbor.write('Harbor.md', 'Ask [[Crew]].\n\n' + 'Line\n\n'.repeat(80))
  harbor.write('Crew.md', 'Line\n\n'.repeat(80))
  const laptop = await harbor.device()
  const page = await laptop.signIn()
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
  expect(laptop.problems).toEqual([])
})

/** Follows a link, and does what Back does as early as it can come: the name of the next note is there, and its text is not. Gives back what was on the page then. */
const backAtOnce = (link: Locator) => link.evaluate((link: HTMLElement) => new Promise<string>(resolve => {
  const { state } = history, { pathname } = location
  new MutationObserver((_, seen) => {
    seen.disconnect()
    resolve(document.querySelector('article')!.textContent!)
    history.replaceState(state, '', pathname)
    dispatchEvent(new PopStateEvent('popstate', { state }))
  }).observe(document.querySelector('main > header')!, { subtree: true, childList: true, characterData: true })
  link.click()
}))

test('Back before the next note is drawn shows the note that it leads to', async ({ harbor }) => {
  harbor.write('Harbor.md', '- [ ] Ask the [[Crew]]\n')
  harbor.write('Crew.md', '- [ ] Row\n- [ ] Sing\n')
  for (let i = 10; i < 40; i++) harbor.write(`Trips/Trip ${i}.md`, `Out with [[Crew]] for the ${i}th time\n`)
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  const article = page.locator('article')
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
  expect(laptop.problems).toEqual([])
})

test('Back on a phone, after links', async ({ harbor }) => {
  harbor.write('Harbor.md', 'Ask [[Crew]].\n')
  harbor.write('Crew.md', 'They know [[Pier]].\n')
  harbor.write('Pier.md', 'The end.\n')
  const device = await harbor.device('phone', phone)
  const page = await device.signIn('/')
  const link = (name: string) => page.locator('article a', { hasText: name })
  const list = page.locator('aside')
  await page.locator('.row', { hasText: 'Harbor' }).tap()
  await link('Crew').tap()
  await link('Pier').tap()
  await expect(path(page)).toHaveText('Pier.md')
  await page.goBack()
  await expect(path(page)).toHaveText('Crew.md')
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
  expect(device.problems).toEqual([])
})

test('Undo brings back the version that was dropped', async ({ harbor }) => {
  harbor.write(ENTRY, lines('the old') + '\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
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
  harbor.wire = 'cut'
  await field(page).fill('what I wrote')
  await expect(status(page)).toHaveText('Saved on device')
  harbor.write(ENTRY, 'what they wrote\n')
  harbor.wire = 'fine'
  await page.evaluate(() => dispatchEvent(new Event('online')))
  await page.getByRole('button', { name: 'Keep only the other' }).click()
  await expect(field(page)).toHaveValue('what they wrote')
  await undo.click()
  await expect(field(page)).toHaveValue('what I wrote')
  await expect.poll(logs).toHaveLength(3)
  expect(harbor.read(ENTRY)).toBe('what they wrote\n')
  expect(laptop.problems).toEqual([])
})

test('Undo brings back what was removed in two places', async ({ harbor }) => {
  harbor.write(ENTRY, 'the old plan\n')
  harbor.write('Logs/2026-11-01-080000.md', 'another one\n')
  utimesSync(join(harbor.notes, 'Logs/2026-11-01-080000.md'), 1e9, 1e9)
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await expect(field(page)).toHaveValue('the old plan')
  harbor.wire = 'cut'
  await field(page).fill('my plan')
  await expect(status(page)).toHaveText('Saved on device')
  rmSync(join(harbor.notes, ENTRY))
  harbor.wire = 'fine'
  await page.evaluate(() => dispatchEvent(new Event('online')))
  await page.getByRole('button', { name: 'Remove it here too' }).click()
  await expect(page.locator('.row')).toHaveCount(1)
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click()
  await expect(field(page)).toHaveValue('my plan')
  await expect.poll(() => harbor.read(ENTRY)).toBe('my plan\n')
  expect(laptop.problems).toEqual([])
})

test('Undo with the keys, and in time', async ({ harbor }) => {
  for (const name of ['Crew', 'Harbor', 'Pier']) harbor.write(name + '.md', name + '\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn('/')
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
  await page.clock.install()
  await page.getByRole('button', { name: 'Undo' }).hover()
  await page.clock.runFor(20_000)
  await page.getByRole('button', { name: 'Undo' }).focus()
  await page.mouse.move(0, 0)
  await page.clock.runFor(20_000)
  await page.getByRole('button', { name: 'Undo' }).press('Enter')
  await expect(row).toBeVisible()
  await expect(page.locator('body')).not.toBeFocused()
  await page.keyboard.press('Tab') // from there it goes on
  expect(laptop.problems).toEqual([])
})

for (const lost of [false, true]) test('Undo of the trash ' + (lost ? 'says where the note is if the answer got lost' : 'also works after the server has done it'), async ({ harbor }) => {
  harbor.write(ENTRY, 'one\n')
  harbor.write('Logs/2026-12-01-070000.md', 'before\n')
  utimesSync(join(harbor.notes, 'Logs/2026-12-01-070000.md'), 1, 1)
  if (lost) harbor.write('trash/' + ENTRY, 'long ago\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  const undo = page.getByRole('button', { name: 'Undo' })
  await expect(field(page)).toHaveValue('one')
  await command(page, 'd')
  await undo.focus() // so it stays
  if (lost) harbor.wire = 'lose answers'
  await expect.poll(() => harbor.files().includes(ENTRY), { timeout: 20_000 }).toBe(false)
  const files = harbor.files()
  harbor.wire = 'fine'
  await page.evaluate(() => dispatchEvent(new Event('online')))
  await expect.poll(() => kept(page)).not.toContain(ENTRY) // the device has heard of it. Synced is only about words
  await undo.press('Enter')
  if (lost) {
    await expect(page.getByText('It is in the trash by now. Open the trash to take it back.')).toBeVisible()
    expect(harbor.files()).toEqual(files)
  } else {
    await expect(field(page)).toHaveValue('one')
    await expect(page.getByText('Taken back from the trash.')).toBeVisible()
    expect(harbor.files()).toEqual(['Logs/2026-12-01-070000.md', ENTRY])
  }
  expect(laptop.problems).toEqual([])
})

test('all three ways of copying an agent key fit on a phone with twice the text size', async ({ harbor }) => {
  const page = await (await harbor.device('phone', phone)).signIn()
  await page.setViewportSize({ width: 360, height: 780 })
  await page.keyboard.press('Control+,')
  await page.getByRole('tab', { name: 'Agents' }).click()
  await page.getByRole('button', { name: 'Add an agent…' }).click()
  await page.getByLabel('Name', { exact: true }).fill('pilot')
  await page.getByRole('radio', { name: 'All notes' }).check()
  await page.getByLabel('Your access key').fill(harbor.key)
  await page.keyboard.press('Enter')
  await page.evaluate(() => { document.documentElement.style.fontSize = '32px' })
  const buttons = page.getByRole('button', { name: /^Copy / })
  await expect(buttons).toHaveCount(3)
  expect(await buttons.evaluateAll(all => all.every(button => {
    const box = button.getBoundingClientRect()
    return box.left >= 0 && box.right <= innerWidth && button.scrollWidth <= button.clientWidth
  }))).toBe(true)
})

test('at twice the text size the comparison leaves the header and all four choices in view', async ({ harbor }) => {
  harbor.write(ENTRY, 'the old plan\n')
  const page = await (await harbor.device('phone', phone)).signIn()
  await review(harbor, page, 3)
  await page.getByRole('button', { name: 'Show what differs' }).click()
  await page.evaluate(() => { document.documentElement.style.fontSize = '32px' })
  for (const width of [360, 768]) {
    await page.setViewportSize({ width, height: 780 })
    const section = page.getByRole('region', { name: 'Needs review' })
    const box = (await status(page).boundingBox())!
    expect.soft(box.y + box.height).toBeLessThanOrEqual((await section.boundingBox())!.y)
    expect.soft(await section.locator('.actions').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
})

test('the theme has room with larger text', async ({ harbor }) => {
  const device = await harbor.device('phone', phone)
  const page = await device.signIn()
  await page.evaluate(() => { document.documentElement.style.fontSize = '24px' })
  await page.keyboard.press('Control+,')
  const theme = page.getByRole('heading', { name: 'Theme' })
  await expect(theme).toBeVisible()
  expect(await theme.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
  await expect(page.getByRole('radiogroup', { name: 'Theme' })).toBeInViewport({ ratio: 1 })
})

test('the keys go on where something was asked in the settings', async ({ harbor }) => {
  for (const name of ['large', 'small']) harbor.write(`assets/${name}.txt`, name.repeat(name === 'large' ? 20 : 1))
  harbor.agent('pilot')
  harbor.agent('claude')
  harbor.write(ENTRY, 'one\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  const button = (name: string) => page.getByRole('dialog').getByRole('button', { name, exact: true })
  const press = (name: string) => button(name).press('Enter')
  await page.keyboard.press('Control+,')
  await press('Sign out…')
  await expect(button('Cancel')).toBeFocused() // not the one that takes the notes away
  await page.keyboard.press('Enter')
  await expect(button('Sign out…')).toBeFocused()

  await page.getByRole('tab', { name: 'Files' }).click()
  await press('Remove large.txt')
  await expect(button('Cancel')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(button('Remove large.txt')).toBeFocused()
  await page.keyboard.press('Enter')
  await press('Move to trash')
  await expect(button('Remove small.txt')).toBeFocused()
  await page.keyboard.press('Enter')
  await press('Move to trash')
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
  expect(laptop.problems).toEqual([])
})

test('Esc goes back one step at a time, however often', async ({ harbor }) => {
  harbor.write('trash/Projects/Long.md', 'a long one\n')
  harbor.write(ENTRY, 'one\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await command(page, 'r')
  const row = page.locator('dialog .row', { hasText: 'Projects' }).or(page.locator('dialog .row', { hasText: 'Long' })).first()
  for (let i = 0; i < 6; i++) {
    await row.click()
    await expect(page.getByRole('button', { name: 'Back to the trash' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(row).toBeFocused()
  }
  await page.keyboard.press('Escape')
  await expect(page.locator('dialog')).toHaveCount(0)
  await expect(field(page)).toBeFocused()
  expect(laptop.problems).toEqual([])
})

test('all five Settings tabs stay in sight as the keys reach them', async ({ harbor }) => {
  const device = await harbor.device('phone', phone)
  const page = await device.signIn()
  await page.evaluate(() => { document.documentElement.style.fontSize = '24px' })
  await page.keyboard.press('Control+,')
  for (const name of ['Passkeys', 'Agents', 'Trash', 'Files', 'General']) {
    await page.keyboard.press('ArrowLeft')
    const tab = page.getByRole('tab', { name })
    await expect(tab).toBeFocused()
    await expect(tab).toBeInViewport({ ratio: 0.99 })
  }
})

test('after the settings a phone goes on at the button', async ({ harbor }) => {
  harbor.write('Harbor.md', 'one\n')
  const device = await harbor.device('phone', phone)
  const page = await device.signIn('/')
  for (const name of ['Settings', 'New folder']) {
    await page.getByRole('button', { name, exact: true }).tap()
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).tap()
    await expect(page.getByRole('button', { name, exact: true })).toBeFocused()
  }
})

test('a finger can hit the words that are buttons', async ({ harbor }) => {
  const device = await harbor.device('phone', phone)
  const page = await device.signIn('/')
  await device.readyOffline()
  harbor.rewrite = (path, body) => path === '/sw.js' ? body.replace(/logbook-[0-9a-f]+/, 'logbook-next') : body
  await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update() })
  await page.getByRole('searchbox').fill('paint the boat')
  for (const name of ['make it a new note', 'Update']) {
    const button = page.getByRole('button', { name })
    await expect(button).toBeVisible()
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  }
  const [update, plus] = await Promise.all(['Update', 'New note'].map(name => page.locator('footer').getByRole('button', { name }).boundingBox()))
  await page.touchscreen.tap(plus!.x + 2, plus!.y + plus!.height / 2) // they are close, and + is still +
  await expect(field(page)).toBeVisible()
  expect(update!.x + 12).toBeLessThan(plus!.x)
  expect(device.problems).toEqual([])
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
  await field(page).fill('1250000 * 1.19 + 300000 =')
  await expect(answer).toHaveText('= 1787500')
  expect(await cut()).toBe(false)
  expect(await at()).toEqual(before)
  expect((await page.locator('.tools').boundingBox())!.height).toBeGreaterThan(low)
  await answer.tap()
  await expect(field(page)).toHaveValue(/= ?1787500$/)
  expect(device.problems).toEqual([])
})

test('a new note on a phone goes by its title', async ({ harbor }) => {
  const device = await harbor.device('phone', phone)
  const page = await device.signIn()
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
  const device = await harbor.device('phone', phone)
  const page = await device.signIn(`/note/${note}`)
  await expect(path(page)).toHaveText(note)
  const [folders, name] = await path(page).locator('span').evaluateAll(all => all.map(one => one.scrollWidth > one.clientWidth))
  expect([folders, name]).toEqual([true, false])
})

test('a session that ended does not take the notes away', async ({ harbor }) => {
  harbor.write(ENTRY, 'one\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await page.evaluate(() => localStorage.removeItem('logbook.session'))
  await page.reload()
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.getByRole('button', { name: 'Back to your notes' }).click()
  await expect(field(page)).toHaveValue('one')
  await expect(field(page)).toBeFocused()
  expect(laptop.problems).toEqual([])
})

test('a browser that denies storage gets a reason', async ({ harbor }) => {
  const laptop = await harbor.device()
  await laptop.context.addInitScript(() => {
    const denied = { get() { throw new DOMException('denied', 'SecurityError') } }
    for (const name of ['localStorage', 'sessionStorage', 'indexedDB']) Object.defineProperty(window, name, denied)
  })
  await laptop.page.goto('/')
  await expect(laptop.page.getByText('Logbook cannot open its storage')).toBeVisible()
  expect(laptop.problems).toEqual([])
})

test('a note on paper', async ({ harbor }) => {
  test.skip(safari, 'only Chrome makes PDFs here')
  harbor.write('Harbor.md', 'A line for the harbor.\n\n'.repeat(200))
  const laptop = await harbor.device('laptop', { colorScheme: 'dark' })
  const page = await laptop.signIn('/note/Harbor.md')
  await expect(page.locator('article p').first()).toBeVisible()
  await page.emulateMedia({ media: 'print', colorScheme: 'dark' })
  for (const show of ['article', '.paint']) {
    await expect(page.locator(show)).toBeVisible()
    for (const part of ['aside', 'main > header']) await expect(page.locator(part)).toBeHidden()
    expect(await page.locator(show).evaluate(node => node.getBoundingClientRect().height), show).toBeGreaterThan(4000)
    expect(await page.evaluate(() => [document.body, document.documentElement].map(one => getComputedStyle(one).overflowY))).toEqual(['visible', 'visible'])
    expect(await page.locator(show).evaluate(node => getComputedStyle(node).color)).toBe('rgb(30, 40, 43)')
    await page.keyboard.press('Control+e')
  }
})

test('nobody has a tag yet', async ({ harbor }) => {
  harbor.write(ENTRY, 'one\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await command(page, '#')
  await expect(page.getByText('No note has a #tag yet.')).toBeVisible()
  await expect(page.getByText('make it a new note')).toHaveCount(0)
  await page.keyboard.press('Enter')
  await expect(field(page)).toHaveValue('one')
})

test('a key that is held goes through a long list', async ({ harbor }) => {
  for (let i = 100; i < 300; i++) harbor.write(`Logs/${i}.md`, `entry ${i}\n`)
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await expect(page.locator('.row')).not.toHaveCount(0)
  // As fast as a keyboard can, or Safari would not mind.
  await page.evaluate(() => { for (let i = 0; i < 150; i++) document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true, cancelable: true })) })
  await page.keyboard.press('Alt+ArrowDown')
  await expect(field(page)).toHaveValue(/^entry \d+$/)
  await expect(path(page)).toHaveText(`Logs/${(await field(page).inputValue()).slice(6)}.md`)
  expect(laptop.problems).toEqual([])
})

test('Undo takes back what went to the trash, and not an earlier version', async ({ harbor }) => {
  harbor.write(ENTRY, 'now\n')
  harbor.write('trash/' + ENTRY, 'long ago\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  const other = await laptop.window()
  await expect(field(other)).toHaveValue('now')
  await command(page, 'd')
  const undo = page.getByRole('button', { name: 'Undo' })
  await undo.focus() // so it stays
  await expect.poll(() => harbor.files(), { timeout: 20_000 }).toEqual(['trash/Logs/2026-12-01-080000-2.md', 'trash/' + ENTRY])
  await expect.poll(() => kept(page)).not.toContain(ENTRY) // the device has heard of it
  await undo.press('Enter')
  await expect(field(page)).toHaveValue('now')
  expect(harbor.files()).toEqual([ENTRY, 'trash/' + ENTRY])
  expect(harbor.read(ENTRY)).toBe('now\n')
  expect(laptop.problems).toEqual([])
})

test('the address is that of the open note, also after the browser did not take it or somebody else moved the note', async ({ harbor }) => {
  for (const name of ['One', 'Two', 'Three']) harbor.write(`${name}.md`, `${name}, see [[Two]]\n`)
  const laptop = await harbor.device()
  const page = await laptop.signIn('/note/One.md')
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
  await expect(path(page)).toHaveText('Four.md')
  await expect(page).toHaveURL(/\/note\/Four.md$/)
  for (const name of ['One', 'Three', 'Four']) rmSync(join(harbor.notes, `${name}.md`))
  await expect(path(page)).toHaveText('New note')
  await expect(page).toHaveURL(/\d\/$/)
  expect(laptop.problems).toEqual([])
})

test('on a phone and tablet at twice the text size the title and commands still fit', async ({ harbor }) => {
  harbor.write(ENTRY, 'Heading out\n')
  const page = await (await harbor.device('phone', phone)).signIn()
  harbor.cut()
  await field(page).fill('Heading out tomorrow')
  await page.keyboard.press('Control+s')
  await expect(page.locator('.sync')).toContainText('No connection')
  await expect(status(page)).toHaveText('Saved on device')
  await page.evaluate(() => { document.documentElement.style.fontSize = '32px' })
  for (const width of [360, 768]) {
    await page.setViewportSize({ width, height: 780 })
    const commands = (await page.getByRole('button', { name: 'Commands' }).boundingBox())!
    expect(commands.x + commands.width).toBeLessThanOrEqual(width)
    expect((await path(page).boundingBox())!.width).toBeGreaterThan(60)
    expect((await status(page).boundingBox())!.width).toBeGreaterThan(100)
    expect(await page.locator('.scopes').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
})
