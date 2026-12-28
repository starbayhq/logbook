import { utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { command, expect, field, phone, test, wake } from './harbor.ts'

const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const files = (page: Page) => page.getByRole('tabpanel', { name: 'Files' })
const rows = (page: Page) => files(page).locator('.row .title')
const sum = (page: Page) => files(page).getByRole('status')

async function open(page: Page) {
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
  const { laptop, page } = await harbor.signedIn('/')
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
  expect(laptop.problems).toEqual([])
})

test('a note that is not on this device yet uses its file too', async ({ harbor }) => {
  const { page } = await harbor.signedIn('/')
  harbor.write('New.md', '[[new.png]]\n')
  harbor.write('assets/new.png', 'x')
  harbor.write('Large.md', 'x'.repeat(3 << 20))
  await open(page)
  await expect(files(page).locator('.row .place')).toHaveText(['Used in New · assets'])
  await files(page).getByRole('radio', { name: 'Not used' }).check()
  await expect(files(page)).toContainText('Every file is used in a note.')
  await expect(sum(page)).toContainText('Logbook could not read one note or folder, which may use some of them.')
})

test('many files on a phone, without a connection, and with a lost answer', async ({ harbor }) => {
  for (let i = 0; i < 300; i++) harbor.write(`assets/${i}.bin`, 'x'.repeat(i))
  harbor.write('Map.md', '[[12.bin]]\n')
  const device = await harbor.device('phone', phone)
  const page = await device.signIn()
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
  await find.fill('12.BIN assets')
  await expect(rows(page)).toHaveText(['212.bin', '112.bin', '12.bin'])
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
  expect(harbor.files().filter(file => file.startsWith('trash/'))).toEqual(['trash/assets/299.bin'])
  expect(device.problems).toEqual([])
})

test('a picture that did not come is there once the connection is back', async ({ harbor }) => {
  harbor.write('Harbor.md', '![[pier.png]] and ![[never.png]]\n')
  harbor.write('assets/pier.png', '')
  writeFileSync(join(harbor.notes, 'assets/pier.png'), PIXEL)
  harbor.write('Logs/2026-12-01-080000.md', 'one\n')
  const { laptop, page } = await harbor.signedIn()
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
  expect(laptop.problems).toEqual([])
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
