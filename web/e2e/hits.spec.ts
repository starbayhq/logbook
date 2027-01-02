import type { Page } from '@playwright/test'
import { command, expect, field, hold, status, test, wake } from './harbor.ts'

const gap = 'The next day.\n\n'.repeat(35)
const entry = 'Logs/2026-12-12-072300.md'
const count = (page: Page) => page.locator('header').getByRole('status', { includeHidden: true })
const marks = (page: Page) => page.evaluate(() => Array.from(CSS.highlights?.get('matches') ?? [], String))
const down = (page: Page) => page.locator('article').evaluate(one => one.scrollTop)
const caret = (page: Page) => field(page).evaluate(one => (one as HTMLTextAreaElement).selectionStart)

/** How far down the page the word is, also when there is no room for a list beside it. */
async function nearTop(page: Page, word: string) {
  const line = page.locator('article').getByText(word, { exact: true }).or(
    page.locator('.scroll:not([hidden]) :is(.md-bold, .md-italic)').filter({ hasText: new RegExp(word) }))
  await expect.poll(() => line.evaluate(one => {
    const box = one.closest('article, .scroll')?.getBoundingClientRect(), line = one.getBoundingClientRect()
    return box ? (line.top + line.height / 2 - box.top) / box.height : -1 // the page was painted again in between
  })).toBeCloseTo(0.25, 1)
}

test('the result opens at the words it shows, also with the arrow keys', async ({ harbor }) => {
  harbor.write('Home.md', 'Start here.\n')
  harbor.write('Plan.md', '---\nowner: Sam\n---\n# Rope\n\n' + gap + 'Bring **ROPE** to the boat. #bay\n\n' + gap + 'A little _rope_ too.\n\n' + gap)
  harbor.write('Trip.md', gap + 'Get **Rope**. #bay\n\n' + gap)
  const { page } = await harbor.signedIn('/note/Home.md')
  const search = page.getByRole('searchbox')
  await page.keyboard.press('Control+e') // the first result switches from writing to reading
  await search.fill('#bay rope')
  await expect(page.locator('.row').first()).toContainText('Bring ROPE')
  await search.press('ArrowDown')
  await expect(search).toBeFocused()
  await nearTop(page, 'ROPE')
  await expect(count(page)).toHaveText('1 of 2')
  expect(await marks(page)).toEqual(['ROPE', 'rope'])
  await search.press('Alt+ArrowDown')
  await nearTop(page, 'Rope')
  await expect(search).toBeFocused()
  await expect(count(page)).toBeEmpty()
  expect(await marks(page)).toEqual(['Rope'])
  await expect(page.getByRole('button', { name: 'Next match' })).toHaveCount(0)
  await search.press('ArrowUp')
  await nearTop(page, 'ROPE')
  await expect(search).toBeFocused()
  await search.press('Enter')
  await expect(page.locator('article')).toBeFocused()
  for (const key of ['Shift+F3', 'F3', 'Control+g', 'Control+Shift+g']) {
    await page.keyboard.press(key)
    const second = key === 'Shift+F3' || key === 'Control+g'
    await expect(count(page)).toHaveText(second ? '2 of 2' : '1 of 2')
    await nearTop(page, second ? 'rope' : 'ROPE')
  }
  await page.getByRole('button', { name: 'Next match' }).click()
  await nearTop(page, 'rope')
  const top = await down(page), word = page.locator('article em')
  const marked = await word.screenshot()
  await page.keyboard.press('Escape')
  await expect(count(page)).toBeEmpty()
  expect(await marks(page)).toEqual([])
  expect(marked.equals(await word.screenshot())).toBe(false) // the browser did paint it
  expect(await down(page)).toBe(top)
  await page.locator('.row').first().click()
  await nearTop(page, 'ROPE')
  await search.fill('rop')
  await expect(count(page)).toBeEmpty()
  expect(await marks(page)).toEqual([])
  await search.press('Enter')
  await expect(count(page)).toHaveText('1 of 2')
  await search.fill('a little')
  await expect(page.locator('.row').first()).toContainText('A little rope too.') // where all the words are in a row, and not at the first a
  await search.press('Enter')
  await nearTop(page, 'rope')
  await search.fill('"a little"')
  await expect(page.locator('.row mark')).toHaveText('A little')
  await search.press('Enter')
  await expect.poll(() => marks(page)).toEqual(['A little'])
  await search.fill('')
  expect(await marks(page)).toEqual([])
  // These keys belong to the browser again.
  expect(await page.evaluate(() => ['F3', 'g'].every(key => document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ctrlKey: key === 'g', cancelable: true }))))).toBe(true)

  // In a narrow window the list stays in front of the note until Enter.
  await page.setViewportSize({ width: 500, height: 700 })
  await command(page, 'f')
  await page.keyboard.type('#bay rope')
  for (const title of ['Rope Plan', 'Trip']) {
    await page.keyboard.press('ArrowDown')
    await expect(page.locator('.scopes').getByRole('status')).toHaveText(`2 found, ${title}`) // a screen reader says it
  }
  await expect(search).toBeFocused()
  await page.keyboard.press('Enter')
  await nearTop(page, 'Rope')
  await page.goBack()
  await expect(page.locator('article')).not.toBeFocused() // the browser takes the keys from what is hidden, a moment later
  await page.keyboard.press('ArrowUp')
  await expect(page.locator('.row').first()).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('article')).toBeFocused()
  await nearTop(page, 'ROPE')
  await page.evaluate(() => { const go = history.go.bind(history); history.go = by => void setTimeout(go, 300, by) })
  await page.keyboard.press('Control+\\')
  await expect(page.locator('.row').first()).toBeFocused()
  await command(page, 'h')
  await expect.poll(() => page.evaluate(() => history.state.show)).toBe('list') // a slow browser is there only now, and closes no dialog
  await page.keyboard.press('Enter')
  await expect(page.locator('article h1')).toBeFocused()
  await command(page, 'f')
  await page.keyboard.type('pier')
  await expect(search).toHaveValue('pier')
})

test('Edit starts after the current match until the reader moves on', async ({ harbor }) => {
  const text = '# Coast\n\n![[Launch]]\n\n[Map](https://launch.example) for the launch.\n\n' + gap + 'Move the **launch** to Friday.\n\n' + gap
  harbor.write('Coast.md', text)
  const { page } = await harbor.signedIn('/')
  const search = page.getByRole('searchbox')
  await search.fill('launch')
  await search.press('Enter')
  await expect(count(page)).toHaveText('1 of 2')
  await page.keyboard.press('F3')
  await nearTop(page, 'launch')
  harbor.write('Launch.md', 'High tide.\n')
  await wake(page)
  await expect(page.locator('.embed')).toContainText('High tide.')
  await expect(count(page)).toHaveText('2 of 2')
  await nearTop(page, 'launch')
  const middle = (selector: string) => page.locator(selector).evaluate(one => {
    const box = one.getBoundingClientRect()
    return box.top + box.height / 2
  })
  const y = await middle('article strong')
  const edit = page.getByRole('button', { name: 'Edit', exact: true })
  await edit.click()
  await expect(field(page)).toBeFocused()
  expect(await caret(page)).toBe(text.indexOf('** to Friday'))
  expect(Math.abs(await middle('.paint .md-bold') - y)).toBeLessThan(1)
  const save = hold(harbor, '/api/save')
  await page.keyboard.type('!')
  await page.keyboard.press('Escape')
  await save.asked
  await search.press('Enter')
  await expect(count(page)).toHaveText('1 of 2')
  await page.locator('article strong').evaluate(one => one.scrollIntoView({ block: 'center' }))
  save.go() // saving the same words neither ends the search nor goes back to the first match
  await expect(status(page)).toHaveText('Synced')
  harbor.write('Launch.md', 'Low tide.\n')
  await wake(page)
  await expect(page.locator('.embed')).toContainText('Low tide.')
  await expect(count(page)).toHaveText('1 of 2')
  await expect(page.locator('article strong')).toBeInViewport()
  await page.keyboard.press('Control+e')
  await expect(field(page)).toBeFocused()
  expect(await caret(page)).toBeGreaterThan(text.indexOf(gap))
})

test('only the note itself counts, up to 999, and a link or Back ends the search', async ({ harbor }) => {
  harbor.write('Map.md', '![[Bay]]\n\n' + gap + 'The **pier** is here.\n\nThe other pier. [[Crew]]\n\n' + gap)
  harbor.write('Bay.md', 'Another pier.\n')
  harbor.write('Walk.md', 'Find the pier on the [[Map]].\n')
  harbor.write('Crew.md', 'Also sails.\n')
  harbor.write('Chart.md', 'A buoy\n'.repeat(1200))
  const { page } = await harbor.signedIn('/')
  const search = page.getByRole('searchbox')
  await search.fill('pier')
  await page.locator('.row', { has: page.locator('.title', { hasText: 'Map' }) }).click()
  await expect(page.locator('.embed')).toContainText('Another pier')
  await expect(page.locator('.from')).toContainText('Find the pier')
  await expect(count(page)).toHaveText('1 of 2')
  await page.locator('article a[data-note]', { hasText: 'Crew' }).click()
  await expect(page.locator('article')).toContainText('Also sails')
  expect(await marks(page)).toEqual([])
  await page.goBack()
  await expect(page.locator('article strong')).toBeInViewport()
  await expect(count(page)).toBeEmpty()
  await search.fill('buoy')
  await search.press('Enter')
  await expect(count(page)).toHaveText('1 of 999+')
  await page.keyboard.press('Shift+F3')
  await expect(count(page)).toHaveText('999 of 999+')
})

test('the log has its marks behind the field and its caret at the word until the text changes', async ({ harbor }) => {
  const pier = 'pi\u0301er' // a separate accent, as on a Mac
  const text = 'At sea\n\n[Map](https://pier.example)\n\n2 + 2 =\n\n' + gap + '**Pier**\n\n' + gap + '_' + pier + '_\n\n' + gap
  harbor.write(entry, text)
  harbor.write('Logs/Another.md', 'Other text.\n')
  const { page } = await harbor.signedIn()
  const search = page.getByRole('searchbox')
  await search.fill('pier')
  await search.press('Enter')
  await expect(field(page)).toBeFocused()
  await expect(count(page)).toHaveText('1 of 2')
  await nearTop(page, 'Pier')
  expect(await caret(page)).toBe(text.indexOf('Pier'))
  expect(await marks(page)).toEqual(['Pier', pier])
  await page.keyboard.press('F3')
  await nearTop(page, pier)
  expect(await caret(page)).toBe(text.lastIndexOf(pier))
  await page.keyboard.type('a')
  await expect(count(page)).toBeEmpty()
  expect(await marks(page)).toEqual([])
  await expect(status(page)).toHaveText('Synced')
  await search.press('Enter')
  await expect(count(page)).toHaveText('1 of 2')
  harbor.write(entry, 'Other words.\n')
  await wake(page)
  await expect(field(page)).toHaveValue('Other words.')
  expect(await marks(page)).toEqual([])
  await expect(count(page)).toBeEmpty()

  // When only the title matches, typing after a click must not replace the old selection.
  await field(page).press('Control+a')
  await search.fill('Other words')
  await page.locator('.row').click()
  await page.keyboard.type('!')
  await expect(field(page)).toHaveValue('!Other words.')
})

test('a phone steps through a log without opening the keyboard, even without highlights', async ({ harbor }) => {
  harbor.write(entry, 'On board\n\n' + gap + '**First**\n\n' + 'First day.\n\n'.repeat(9) + gap + '**Last**\n\n' + gap)
  const device = await harbor.device('phone', { viewport: { width: 328, height: 720 }, isMobile: true, hasTouch: true })
  await device.context.addInitScript(() => { Object.defineProperty(CSS, 'highlights', { value: undefined }) })
  const page = await device.signIn()
  await page.getByRole('button', { name: /show the list/i }).tap()
  await expect(page.getByRole('searchbox')).toHaveCSS('font-size', '16px')
  await page.evaluate(() => { document.documentElement.style.fontSize = '20px' })
  await page.getByRole('searchbox').fill('first last')
  await page.locator('.row').tap()
  await nearTop(page, 'First')
  await expect(field(page)).not.toBeFocused()
  for (const name of ['Previous match', 'Next match']) {
    const button = page.getByRole('button', { name })
    const box = (await button.boundingBox())!
    expect(Math.min(box.height, box.width)).toBeGreaterThanOrEqual(44)
    expect(box.y + box.height).toBeLessThanOrEqual((await page.locator('.scroll').boundingBox())!.y)
    await button.tap()
    await nearTop(page, name === 'Next match' ? 'First' : 'Last')
    expect(await button.boundingBox()).toEqual(box) // a second tap in the same place, even as 1 of 11 becomes 11 of 11
    await expect(field(page)).not.toBeFocused()
  }
  await page.setViewportSize({ width: 320, height: 640 })
  await expect(status(page)).toBeHidden() // that all is well leaves its room to the title
  expect((await page.locator('main > header .path').boundingBox())!.width).toBeGreaterThan(40)
  harbor.cut()
  await page.keyboard.press('Control+s')
  const problem = page.locator('main > header').getByText('No connection')
  await expect(problem).toBeVisible()
  expect(await problem.evaluate(one => one.getBoundingClientRect().right <= innerWidth && one.parentElement!.scrollWidth <= one.parentElement!.clientWidth)).toBe(true)
  await expect(page.getByRole('button', { name: 'Commands' })).toBeInViewport({ ratio: 1 })
})
