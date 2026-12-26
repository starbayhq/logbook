import type { Page } from '@playwright/test'
import { mkdirSync, readdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { expect, field, newNote, NO_ROUTE, safari, status, test, type Harbor } from './harbor.ts'

const phone = { viewport: { width: 393, height: 760 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }
const row = (page: Page, called: string) => page.locator('.row', { has: page.locator('.name', { hasText: new RegExp(`^${called}$`) }) })
const rows = (page: Page) => page.locator('.row .name')
const more = (page: Page, name: string) => page.getByRole('button', { name: `Actions for ${name}`, exact: true })
const name = (page: Page) => page.getByRole('textbox', { name: 'Folder and name' })
const dialog = (page: Page) => page.getByRole('dialog', { name: /^(New folder|Rename or move)/ })
const toast = (page: Page) => page.locator('.toast')
const wake = (page: Page) => page.evaluate(() => dispatchEvent(new Event('online')))
const made = (harbor: Harbor, path: string) => mkdirSync(join(harbor.notes, path), { recursive: true })
const top = (harbor: Harbor) => readdirSync(harbor.notes).sort()

async function actions(page: Page, name: string, action: string) {
  await row(page, name).click({ button: 'right' })
  await page.getByRole('dialog', { name: `Actions for ${name}` }).getByRole('button', { name: action }).click()
}

const NOTES = {
  'Projects/Harbor.md': 'See [[Crew]] and [the beans](../Garden/Beans.md).\n',
  'Projects/Old/Plan.md': 'old plan\n',
  'Projects/pier.png': 'png',
  'Garden/Beans.md': 'Ask [[Projects/Harbor]] or [them](../Projects/Harbor.md)\n\n![](../Projects/pier.png)\n',
  'Garden/Peas.md': 'See [[Harbor]]\n',
  'People/Crew.md': 'Sam\n',
}
const write = (harbor: Harbor, notes: Record<string, string> = NOTES) => { for (const [path, text] of Object.entries(notes)) harbor.write(path, text) }

test('a folder gets another name, and Undo takes it back', async ({ harbor }) => {
  write(harbor)
  const laptop = await harbor.device()
  const page = await laptop.signIn('/note/Projects/Harbor.md')
  let moves = 0
  page.on('request', request => { if (/api\/(move|save)/.test(request.url())) moves++ })
  await actions(page, 'Projects', 'Rename or move')
  await expect(name(page)).toHaveValue('Projects')
  await expect(name(page)).toBeFocused()
  await page.keyboard.type('Work')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeHidden()
  await expect(toast(page)).toContainText('Renamed to Work. Links updated in 1 note.')
  await expect(row(page, 'Work')).toBeFocused() // the keys go on where they were
  await expect(rows(page)).toHaveText(['Garden', 'People', 'Work', 'Old', 'Harbor'])
  await expect(page.locator('main > header .path')).toHaveText('Work/Harbor.md')
  expect(page.url()).toContain('/note/Work/Harbor.md')
  await expect.poll(() => harbor.read('Garden/Beans.md')).toBe('Ask [[Harbor]] or [them](../Work/Harbor.md)\n\n![](../Work/pier.png)\n')
  expect(harbor.files()).toEqual(['Garden/Beans.md', 'Garden/Peas.md', 'People/Crew.md', 'Work/Harbor.md', 'Work/Old/Plan.md', 'Work/pier.png'])
  if (!safari) expect(moves).toBe(2)

  await toast(page).getByRole('button', { name: 'Undo' }).click()
  await expect(toast(page)).toContainText('Renamed to Projects.')
  await expect.poll(() => harbor.read('Garden/Beans.md')).toBe(NOTES['Garden/Beans.md'])
  expect(harbor.files()).toEqual(Object.keys(NOTES).sort())
  await expect(page.locator('.sync')).toHaveText('Synced')
  expect(laptop.problems).toEqual([])
})

test('Delete moves what is chosen in the list to the trash', async ({ harbor }) => {
  write(harbor)
  const laptop = await harbor.device()
  const page = await laptop.signIn('/note/Garden/Beans.md')
  await row(page, 'Peas').press('Delete')
  await expect(toast(page)).toContainText('Moved to trash')
  await expect(page.locator('.row[aria-current]')).toBeFocused() // the keys go on in the list
  await expect(row(page, 'Peas')).toHaveCount(0)
  await toast(page).getByRole('button', { name: 'Undo' }).click()
  await expect(row(page, 'Peas')).toBeVisible()
  await row(page, 'Projects').press('Delete')
  await expect(toast(page)).toContainText('Moved to trash with')
  await row(page, 'Beans').click()
  await page.keyboard.press('Control+e')
  await field(page).press('Control+Home')
  await page.keyboard.press('Delete') // in the text it is a letter
  await expect(field(page)).toHaveValue(/^sk \[\[/)
  expect(laptop.problems).toEqual([])
})

test('Delete pressed again while a folder is on its way takes neither the Undo nor another note', async ({ harbor }) => {
  write(harbor)
  const laptop = await harbor.device()
  const page = await laptop.signIn('/note/Garden/Beans.md')
  let asked = 0
  const held = Promise.withResolvers<void>()
  harbor.before = path => path === '/api/folder/trash' ? (asked++, held.promise) : undefined
  await row(page, 'Projects').press('Delete')
  await expect.poll(() => asked).toBe(1)
  await page.keyboard.press('Delete')
  held.resolve()
  await expect(row(page, 'Projects')).toHaveCount(0)
  await page.keyboard.press('Delete')
  await expect(toast(page)).toContainText('Moved to trash with')
  expect(asked).toBe(1)
  await expect(row(page, 'Beans')).toBeVisible()
  await toast(page).getByRole('button', { name: 'Undo' }).click()
  await expect(row(page, 'Projects')).toBeVisible()
  expect(laptop.problems).toEqual([])
})

test('dragging a note and a folder', async ({ harbor }) => {
  write(harbor)
  harbor.write('Top.md', 'top\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn('/note/Garden/Beans.md')
  await row(page, 'Peas').dragTo(row(page, 'People'))
  await expect(toast(page)).toContainText('Moved to People.')
  await expect(rows(page)).toHaveText(['Garden', 'Beans', 'People', 'Crew', 'Peas', 'Projects', 'Top'])
  await toast(page).getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => harbor.files()).toContain('Garden/Peas.md')
  await expect(rows(page)).toHaveText(['Garden', 'Beans', 'Peas', 'People', 'Crew', 'Projects', 'Top'])
  // Onto a note is into its folder.
  await row(page, 'Projects').dragTo(row(page, 'Beans'))
  await expect.poll(() => harbor.files()).toContain('Garden/Projects/Old/Plan.md')
  await expect(toast(page)).toContainText('Moved to Garden.')
  await expect(rows(page)).toHaveText(['Garden', 'Projects', 'Beans', 'Peas', 'People', 'Crew', 'Top'])
  // Not into itself, and not where it is already.
  await row(page, 'Garden').dragTo(row(page, 'Projects'))
  await row(page, 'Projects').dragTo(row(page, 'Beans'))
  expect(top(harbor)).toEqual(['Garden', 'People', 'Top.md'])
  // Out of all folders, onto a note that is in none.
  await row(page, 'Projects').dragTo(row(page, 'Top'))
  await expect(toast(page)).toContainText('Moved out of its folder.')
  await expect.poll(() => top(harbor)).toEqual(['Garden', 'People', 'Projects', 'Top.md'])
  // What is taken is not replaced.
  harbor.write('People/Beans.md', 'others\n')
  await wake(page)
  await expect(row(page, 'Beans')).toHaveCount(2)
  await row(page, 'Beans').first().dragTo(row(page, 'People'))
  await expect(toast(page)).toContainText('Another note has this name already.')
  // A drag into the text leaves the note as it is.
  await page.keyboard.press('Control+e')
  await row(page, 'People').dragTo(field(page))
  await expect(field(page)).toHaveValue(/^Ask \[\[/)
  await expect(page.locator('.sync')).toHaveText('Synced')
  expect(harbor.read('People/Beans.md')).toBe('others\n')
  expect(laptop.problems).toEqual([])
})

test('the list moves below the mouse before a drag begins', async ({ harbor }) => {
  write(harbor, { 'Garden/Beans.md': 'x\n', 'Oak.md': 'x\n', 'Pine.md': 'x\n' })
  const laptop = await harbor.device()
  const page = await laptop.signIn('/note/Oak.md')
  await expect(rows(page)).toHaveText(['Garden', 'Oak', 'Pine'])
  await row(page, 'Pine').hover()
  await page.mouse.down()
  harbor.write('Birch.md', 'x\n')
  await wake(page)
  await expect(rows(page)).toHaveText(['Garden', 'Birch', 'Oak', 'Pine']) // Oak is where Pine was
  await row(page, 'Garden').hover()
  await page.mouse.up()
  await row(page, 'Pine').dragTo(row(page, 'Garden'))
  await expect(toast(page)).toContainText('Moved to Garden.')
  await expect.poll(() => harbor.files()).toEqual(['Birch.md', 'Garden/Beans.md', 'Garden/Pine.md', 'Oak.md'])
  expect(laptop.problems).toEqual([])
})

test('a new folder is there at once, also on another device, until it is removed', async ({ harbor }) => {
  harbor.write('Projects/Harbor.md', 'x\n')
  const [laptop, handheld] = await Promise.all([harbor.device('laptop'), harbor.device('other')])
  const [a, b] = await Promise.all([laptop.signIn('/'), handheld.signIn('/')])
  await a.getByRole('button', { name: 'New folder' }).click()
  await expect(name(a)).toBeFocused()
  await a.keyboard.press('Enter')
  await expect(dialog(a).getByRole('alert')).toHaveText('Give the folder a name.')
  await a.keyboard.type('projects')
  await a.keyboard.press('Enter')
  await expect(dialog(a).getByRole('alert')).toHaveText('There is a folder called Projects already.')
  await name(a).fill('Trips')
  await a.keyboard.press('Enter')
  await expect(toast(a)).toContainText('Made the folder Trips.')
  for (const page of [a, b]) await expect(row(page, 'Trips').getByText('Empty')).toBeVisible()
  expect(top(harbor)).toEqual(['Projects', 'Trips'])
  await a.reload()
  await expect(row(a, 'Trips')).toBeVisible()

  // One in it, from the menu of the row.
  await actions(a, 'Trips', 'New folder in this folder')
  await expect(name(a)).toHaveValue('Trips/')
  await a.keyboard.type('North')
  await a.keyboard.press('Enter')
  await expect(rows(a)).toHaveText(['Projects', 'Harbor', 'Trips', 'North'])
  await toast(a).getByRole('button', { name: 'Undo' }).click()
  await expect(row(a, 'North')).toBeHidden()
  await expect(row(a, 'Trips').getByText('Empty')).toBeVisible()

  // A note in it, and out of it again. The folder stays.
  await actions(a, 'Trips', 'New note in this folder')
  await a.keyboard.type('Tickets')
  await expect.poll(() => harbor.files().length).toBe(2)
  await expect(row(b, 'Trips').getByText('Empty')).toBeHidden()
  await a.keyboard.press('Control+k')
  await a.keyboard.press('d')
  await expect(row(a, 'Trips').getByText('Empty')).toBeVisible()
  await expect.poll(() => harbor.files()[1], { timeout: 15_000 }).toContain('trash/Trips/')
  await expect(row(a, 'Trips').getByText('Empty')).toBeVisible()

  await actions(a, 'Trips', 'Remove this folder')
  for (const page of [a, b]) await expect(row(page, 'Trips')).toBeHidden()
  expect(top(harbor)).toEqual(['Projects', 'trash'])
  await toast(a).getByRole('button', { name: 'Undo' }).click()
  for (const page of [a, b]) await expect(row(page, 'Trips')).toBeVisible()
  // A folder that is not as empty as it looks.
  harbor.write('Trips/.hidden', 'x')
  await actions(a, 'Trips', 'Remove this folder')
  await expect(toast(a)).toContainText('Moved to trash with 1 file.')
  await expect(row(a, 'Trips')).toBeHidden()
  await toast(a).getByRole('button', { name: 'Undo' }).click()
  await expect(row(a, 'Trips')).toBeVisible()
  expect(harbor.read('Trips/.hidden')).toBe('x')
  expect([...laptop.problems, ...handheld.problems]).toEqual([])
})

test('folders that are refused', async ({ harbor }) => {
  write(harbor, { ...NOTES, 'Logs/2026-12-01-080000.md': 'x\n', 'Pictures/a.png': 'png' })
  const laptop = await harbor.device()
  const page = await laptop.signIn('/')
  await row(page, 'Projects').press('F2')
  for (const [to, why] of [
    ['garden', 'There is a folder called Garden already.'],
    ['Projects/Old/Projects', 'A folder cannot go into itself.'],
    ['trash', 'This folder is the trash. Choose another one.'],
    ['.hidden', 'A name cannot start with a dot.'],
    ['Pictures', 'Something else has this name already.'], // only the server knows this folder
  ]) {
    await name(page).fill(to)
    await page.keyboard.press('Enter')
    await expect(dialog(page).getByRole('alert')).toHaveText(why)
  }
  // Its own folders are not offered.
  await name(page).fill('Projects')
  await expect(dialog(page).locator('.folders button')).toHaveText(['Garden', 'Logs', 'People'])
  await name(page).fill('projects') // only the capitals
  await page.keyboard.press('Enter')
  await expect(row(page, 'projects')).toBeFocused()
  expect(harbor.read('projects/Old/Plan.md')).toBe('old plan\n')

  await row(page, 'Logs').click({ button: 'right' })
  const menu = page.getByRole('dialog', { name: 'Actions for Logs' })
  await expect(menu.getByRole('button')).toHaveText([/New note/, /New folder/])
  await page.keyboard.press('Escape')
  // Neither do the keys do more, and they do not reach the note that is open.
  for (const key of ['Delete', 'F2']) await row(page, 'Logs').press(key)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect.poll(() => harbor.files()).toHaveLength(Object.keys(NOTES).length + 2) // one more while a note is written
  expect(harbor.read('Logs/2026-12-01-080000.md')).toBe('x\n')
})

test('a folder has other capitals by the time a new note arrives, or one comes back from the trash', async ({ harbor }) => {
  harbor.write('harbor/Old.md', 'old\n')
  harbor.write('trash/harbor/Gone.md', 'gone\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn('/note/harbor/Old.md')
  harbor.cut()
  await newNote(page)
  await page.keyboard.type('from the boat')
  await expect(status(page)).toHaveText('Saved on device')
  renameSync(join(harbor.notes, 'harbor'), join(harbor.notes, 'Harbor'))
  harbor.wire = 'fine'
  await wake(page)
  await expect(page.locator('.sync')).toHaveText('Synced', { timeout: 15_000 })
  await expect(page.locator('main > header .path')).toHaveText(/^Harbor\/[\d-]+\.md$/)
  expect(harbor.files().map(path => path.replace(/[\d-]+/, 'new'))).toEqual(['Harbor/new.md', 'Harbor/Old.md', 'trash/harbor/Gone.md'])

  await page.keyboard.press('Control+k')
  await page.keyboard.press('r')
  await page.getByRole('button', { name: /^Gone/ }).click()
  await page.getByRole('button', { name: 'Take it back' }).click()
  await expect(toast(page)).toHaveText('Taken back from the trash.')
  expect(harbor.read('Harbor/Gone.md')).toBe('gone\n')
})

test('another device hears what comes after a change that was undone before it looked', async ({ harbor }) => {
  test.skip(safari, NO_ROUTE)
  harbor.write('Harbor.md', 'x\n')
  const [laptop, handheld] = await Promise.all([harbor.device('laptop'), harbor.device('other')])
  const [a, b] = await Promise.all([laptop.signIn('/'), handheld.signIn('/')])
  const make = async (path: string) => {
    await a.getByRole('button', { name: 'New folder' }).click()
    await name(a).fill(path)
    await a.keyboard.press('Enter')
    await expect(row(a, path)).toBeVisible()
  }
  await expect(b.locator('.sync')).toHaveText('Synced')
  let undone = false
  await b.route('**/api/notes', async route => {
    await toast(a).getByRole('button', { name: 'Undo' }).click()
    await expect(row(a, 'Trips')).toBeHidden()
    undone = true
    await route.continue()
  }, { times: 1 })
  await make('Trips')
  await expect.poll(() => undone).toBe(true)
  await make('Later')
  await expect(row(b, 'Later')).toBeVisible()
  await expect(row(b, 'Trips')).toBeHidden()
})

test('a new note in a folder that only the server knows says so, and does not try forever', async ({ harbor }) => {
  harbor.write('Pictures/a.png', 'png')
  harbor.write('Old.md', 'old\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn('/note/Old.md')
  harbor.cut()
  // Nothing is sent before it has the other name, or only the server could give it one.
  await page.evaluate(() => new Promise<void>(held => { void navigator.locks.request('logbook.sync', () => {
    held() // a sync that was under way is over
    return new Promise(done => { Object.assign(window, { done }) })
  }) }))
  await newNote(page)
  await page.keyboard.type('from the boat')
  await expect(status(page)).toHaveText('Saved on device')
  await page.locator('.row[aria-current]').press('F2')
  await name(page).fill('pictures/New')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeHidden()
  harbor.wire = 'fine'
  await page.evaluate(() => (window as unknown as { done(): void }).done())
  await wake(page)
  await expect(status(page)).toHaveText('Cannot sync this name')
  const tried = harbor.saves.length
  await page.waitForTimeout(2500)
  expect(harbor.saves).toHaveLength(tried)
  await page.locator('.row[aria-current]').press('F2')
  await name(page).fill('New')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeHidden()
  await wake(page)
  await expect.poll(() => harbor.read('New.md')).toBe('from the boat\n')
})

test('without a connection, a folder stays as it is and says why', async ({ harbor }) => {
  write(harbor)
  const laptop = await harbor.device()
  const page = await laptop.signIn('/')
  harbor.wire = 'cut'
  await row(page, 'Projects').press('F2')
  await name(page).fill('Work')
  await page.keyboard.press('Enter')
  await expect(dialog(page).getByRole('alert')).toContainText('needs a connection')
  await page.keyboard.press('Escape')
  await row(page, 'People').dragTo(row(page, 'Garden'))
  await expect(toast(page)).toContainText('needs a connection')
  await page.getByRole('button', { name: 'New folder' }).click()
  await name(page).fill('Trips')
  await page.keyboard.press('Enter')
  await expect(dialog(page).getByRole('alert')).toContainText('needs a connection')
  harbor.wire = 'fine'
  await page.keyboard.press('Enter')
  await expect(row(page, 'Trips')).toBeVisible()
  expect(top(harbor)).toEqual(['Garden', 'People', 'Projects', 'Trips'])
})

test('words that were not sent yet go with the folder, here and on another device', async ({ harbor }) => {
  write(harbor, { ...NOTES, 'Projects/Twin.md': 'same\n', 'Projects/Old/Twin.md': 'same\n' })
  const [laptop, handheld] = await Promise.all([harbor.device('laptop'), harbor.device('other')])
  const [a, b] = await Promise.all([laptop.signIn('/note/Projects/Old/Plan.md'), handheld.signIn('/note/Projects/Old/Twin.md')])
  await handheld.context.setOffline(true)
  await b.keyboard.press('Control+e')
  await field(b).press('Control+End')
  await b.keyboard.type(' from the other one')
  await expect(status(b)).toHaveText('Saved on device')

  harbor.wire = 'cut'
  await a.keyboard.press('Control+e')
  await field(a).press('Control+End')
  await a.keyboard.type(', and more')
  await expect(status(a)).toHaveText('Saved on device')
  harbor.wire = 'fine'
  await row(a, 'Projects').press('F2')
  await name(a).fill('Garden/Work')
  await a.keyboard.press('Enter')
  await expect(dialog(a)).toBeHidden()
  await expect(a.locator('main > header .path')).toHaveText('Garden/Work/Old/Plan.md')
  await field(a).press('Control+End')
  await a.keyboard.type('!')
  await expect.poll(() => harbor.read('Garden/Work/Old/Plan.md')).toBe('old plan, and more!\n')

  await handheld.context.setOffline(false)
  await wake(b)
  await expect(b.getByRole('region', { name: 'Needs review' })).toContainText('Garden/Work/Old/Twin.md')
  await b.getByRole('button', { name: 'It moved there' }).click()
  await expect(b.locator('main > header .path')).toHaveText('Garden/Work/Old/Twin.md')
  await expect.poll(() => harbor.read('Garden/Work/Old/Twin.md')).toBe('same from the other one\n')
  expect(harbor.read('Garden/Work/Twin.md')).toBe('same\n')
  expect(top(harbor)).toEqual(['Garden', 'People'])
  expect([...laptop.problems, ...handheld.problems]).toEqual([])
})

test('another device has unsent words in a note whose links were changed too', async ({ harbor }) => {
  write(harbor)
  const [laptop, handheld] = await Promise.all([harbor.device('laptop'), harbor.device('other')])
  const [a, b] = await Promise.all([laptop.signIn('/'), handheld.signIn('/note/Projects/Harbor.md')])
  await handheld.context.setOffline(true)
  await b.keyboard.press('Control+e')
  await field(b).press('Control+End')
  await b.keyboard.type(' Mine.')
  await expect(status(b)).toHaveText('Saved on device')
  await row(a, 'Projects').press('F2')
  await name(a).fill('Garden/Deep/Projects')
  await a.keyboard.press('Enter')
  await expect.poll(() => harbor.read('Garden/Deep/Projects/Harbor.md')).toBe('See [[Crew]] and [the beans](../../Beans.md).\n')
  await handheld.context.setOffline(false)
  await wake(b)
  // The words stay, and the owner is asked.
  await expect(status(b)).toHaveText('Needs review')
  await expect(field(b)).toHaveValue(/Mine\.$/)
  expect(harbor.read('Garden/Deep/Projects/Harbor.md')).not.toContain('Mine')
})

for (const lost of [false, true]) test(`typing in a note while its folder moves${lost ? ', and the answer gets lost' : ''}`, async ({ harbor }) => {
  test.skip(safari, NO_ROUTE)
  write(harbor)
  const laptop = await harbor.device()
  const a = await laptop.signIn('/note/Projects/Harbor.md')
  const b = await laptop.window('/note/Projects/Old/Plan.md')
  await b.keyboard.press('Control+e')
  let go = () => {}
  const typed = new Promise<void>(resolve => { go = resolve })
  let asked = false
  await a.route('**/api/move', async route => {
    asked = true
    const answer = await route.fetch()
    await typed
    await (lost ? route.abort() : route.fulfill({ response: answer }))
  }, { times: 1 })
  await a.bringToFront()
  await row(a, 'Projects').press('F2')
  await name(a).fill('Work')
  await a.keyboard.press('Enter')
  await expect.poll(() => asked).toBe(true)
  await field(b).press('Control+End')
  await b.keyboard.type(', two')
  await expect(status(b)).toHaveText('Saved on device')
  await b.keyboard.type(', three')
  go()
  await b.keyboard.type(', four')
  await expect(b.locator('main > header .path')).toHaveText('Work/Old/Plan.md', { timeout: 15_000 })
  await expect(field(b)).toHaveValue('old plan, two, three, four')
  await expect.poll(() => harbor.read('Work/Old/Plan.md')).toBe('old plan, two, three, four\n')
  // The links go along in both cases.
  await expect.poll(() => harbor.read('Garden/Beans.md')).toContain('[them](../Work/Harbor.md)')
  expect(top(harbor)).toEqual(['Garden', 'People', 'Work'])
  if (lost) {
    // Trying again finds that it has worked.
    await a.keyboard.press('Enter')
    await expect(dialog(a)).toBeHidden()
  }
  expect(laptop.problems).toEqual([])
})

test('only with the keyboard', async ({ harbor }) => {
  write(harbor)
  made(harbor, 'Trips')
  const laptop = await harbor.device()
  const page = await laptop.signIn('/')
  await row(page, 'Garden').focus()
  await expect(more(page, 'Garden')).toBeVisible()
  await expect(more(page, 'People')).toBeHidden()
  await page.keyboard.press('Tab')
  await expect(more(page, 'Garden')).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(name(page)).toHaveValue('Garden')
  await page.keyboard.press('Escape')
  await expect(row(page, 'Garden')).toBeFocused()
  await page.keyboard.press('Control+k')
  await page.keyboard.press('g')
  await page.keyboard.type('Letters')
  await page.keyboard.press('Enter')
  await expect(row(page, 'Letters')).toBeVisible()
  // F2 at a note in the list is for that one.
  await page.getByRole('button', { name: 'Projects', exact: true }).press('Enter')
  await row(page, 'Harbor').press('F2')
  await expect(name(page)).toHaveValue('Projects/Harbor')
})

test('on a phone', async ({ harbor }) => {
  write(harbor)
  const device = await harbor.device('phone', phone)
  const page = await device.signIn('/')
  await expect(more(page, 'Garden')).toBeVisible()
  await more(page, 'Projects').tap()
  const menu = page.getByRole('dialog', { name: 'Actions for Projects' })
  for (const button of await menu.getByRole('button').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(43)
  await menu.getByRole('button', { name: 'Rename or move' }).tap()
  await dialog(page).getByRole('button', { name: 'Garden' }).tap()
  await expect(name(page)).toHaveValue('Garden/Projects')
  await dialog(page).getByRole('button', { name: 'Save' }).tap()
  await expect(toast(page)).toContainText('Moved to Garden.')
  expect(harbor.read('Garden/Projects/Old/Plan.md')).toBe('old plan\n')

  // A note that is not open goes to the trash, and the list stays.
  await more(page, 'Peas').tap()
  await page.getByRole('button', { name: 'Move to trash' }).tap()
  await expect(toast(page)).toContainText('Moved to trash')
  await expect(row(page, 'Peas')).toBeHidden()
  await expect(row(page, 'Beans')).toBeVisible()

  await page.getByRole('button', { name: 'New folder' }).tap()
  await name(page).fill('Trips')
  await dialog(page).getByRole('button', { name: 'Make folder' }).tap()
  await expect(row(page, 'Trips').getByText('Empty')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(393)
  expect(device.problems).toEqual([])
})

test('a folder of 1,000 notes among 5,000', async ({ harbor }) => {
  for (let i = 0; i < 5000; i++) harbor.write(`${i % 5 ? 'Archive' : 'Projects'}/${i % 40}/note ${i}.md`, `# ${i}\n\n[[note ${i + 1}]] and [x](../${(i + 5) % 40}/note%20${i + 5}.md)\n`)
  harbor.write('Index.md', '[[Projects/0/note 0]]\n')
  const laptop = await harbor.device()
  const page = laptop.page
  await page.goto('/note/Index.md')
  await page.getByLabel('Access key').fill(harbor.key)
  await page.keyboard.press('Enter')
  await expect(page.locator('.sync')).toHaveText('Synced', { timeout: 25_000 })
  let asked = 0
  page.on('request', request => { if (request.method() === 'POST') asked++ })
  if (!safari) await (await laptop.context.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: 4 })
  await page.evaluate(() => {
    Object.assign(window, { longest: 0 })
    let last = performance.now()
    setInterval(() => { const now = performance.now(); Object.assign(window, { longest: Math.max((window as unknown as { longest: number }).longest, now - last) }); last = now }, 10)
  })
  const from = Date.now()
  await row(page, 'Projects').press('F2')
  await name(page).fill('Work')
  await page.keyboard.press('Enter')
  await expect(toast(page)).toContainText('Links updated in 1 note.', { timeout: 15_000 })
  const longest = await page.evaluate(() => (window as unknown as { longest: number }).longest)
  console.log(`1,000 of 5,000 notes moved in ${Date.now() - from} ms, the longest pause was ${longest.toFixed(0)} ms`)
  expect(longest).toBeLessThan(2000)
  await expect(page.locator('.sync')).toHaveText('Synced')
  if (!safari) expect(asked).toBeLessThan(5)
  expect(harbor.read('Index.md')).toBe('[[note 0]]\n')
  expect(top(harbor)).toEqual(['Archive', 'Index.md', 'Work'])
})

const panel = (page: Page) => page.getByRole('tabpanel')
const place = (page: Page) => page.locator('main > header .path')
async function openTrash(page: Page) {
  await page.keyboard.press('Control+k')
  await page.keyboard.press('r')
  await expect(panel(page).locator('.row').first()).toBeVisible()
}
/** Without the time, which is another one in every run. */
const kept = (harbor: Harbor) => harbor.files().map(file => file.replace(/ \([\d .-]+\)/, ' (then)'))

test('a folder goes to the trash with everything in it, and comes back at once or note by note', async ({ harbor }) => {
  write(harbor, { ...NOTES, 'Projects/.plan/x': 'hidden' })
  const [laptop, handheld] = await Promise.all([harbor.device('laptop'), harbor.device('other')])
  const [page, b] = await Promise.all([laptop.signIn('/note/Projects/Old/Plan.md'), handheld.signIn('/')])
  await actions(page, 'Projects', 'Move to trash')
  await expect(toast(page)).toHaveText(/^Moved to trash with 2 notes and 2 files\./)
  for (const one of [page, b]) await expect(row(one, 'Projects')).toBeHidden()
  await expect(place(page)).not.toHaveText(/Projects/) // another note is there now
  const gone = ['.plan/x', 'Harbor.md', 'Old/Plan.md', 'pier.png'].map(file => 'trash/Projects (then)/' + file)
  expect(kept(harbor)).toEqual(['Garden/Beans.md', 'Garden/Peas.md', 'People/Crew.md', ...gone])
  await toast(page).getByRole('button', { name: 'Undo' }).click()
  await expect(toast(page)).toHaveText('Taken back from the trash.')
  await expect(place(page)).toHaveText('Projects/Old/Plan.md') // it was open before
  await expect(row(b, 'Projects')).toBeVisible()
  expect(harbor.files()).toEqual([...Object.keys(NOTES), 'Projects/.plan/x'].sort())

  // Later, from the trash. What is in it is not among the others there.
  await actions(page, 'Projects', 'Move to trash')
  await expect(row(page, 'Projects')).toBeHidden()
  harbor.write('trash/Projects/Alone.md', 'alone\n')
  await openTrash(page)
  await expect(panel(page).locator('.row')).toHaveCount(2)
  await panel(page).locator('.row', { hasText: 'Folder with 2 notes and 2 files' }).click()
  await expect(panel(page).getByRole('heading')).toHaveText('Projects')
  await expect(panel(page)).toContainText('One file is not shown here, but it comes back with the folder.')
  await expect(panel(page).locator('.row .title')).toHaveText(['Harbor', 'Plan', 'pier.png'])
  await panel(page).locator('.row', { hasText: 'Harbor' }).click()
  await expect(panel(page).locator('pre')).toContainText('See [[Crew]]')
  await page.keyboard.press('Escape')
  await expect(panel(page).locator('.row')).toHaveCount(3)
  await page.keyboard.press('Escape')
  await expect(panel(page).locator('.row')).toHaveCount(2)
  await panel(page).locator('.row', { hasText: 'Folder with' }).click()
  await panel(page).locator('.row', { hasText: 'Plan' }).click()
  await panel(page).getByRole('button', { name: 'Take it back' }).click()
  await expect(place(page)).toHaveText('Projects/Old/Plan.md')

  // The rest, when there is a folder with this name.
  await openTrash(page)
  await panel(page).locator('.row', { hasText: 'Folder with 1 note and 2 files' }).click()
  await expect(panel(page)).toContainText('A folder with this name is there now. It stays')
  await panel(page).getByRole('button', { name: 'Take back the whole folder' }).click()
  await expect(toast(page)).toHaveText('Its name was taken, so it is now called Projects-2.')
  await expect(row(page, 'Projects-2')).toBeVisible()
  expect(harbor.read('Projects/Old/Plan.md')).toBe('old plan\n')
  expect(harbor.read('Projects-2/.plan/x')).toBe('hidden')
  expect(harbor.files()).toHaveLength(Object.keys(NOTES).length + 2)
  expect([...laptop.problems, ...handheld.problems]).toEqual([])
})

test('a folder and its trash without a connection, and with a lost answer', async ({ harbor }) => {
  write(harbor)
  const laptop = await harbor.device()
  const page = await laptop.signIn('/')
  harbor.wire = 'cut'
  await actions(page, 'Projects', 'Move to trash')
  await expect(toast(page)).toHaveText('The server does not answer. This needs a connection, so try again later.')
  await expect(row(page, 'Projects')).toBeVisible()
  expect(harbor.files()).toEqual(Object.keys(NOTES).sort())
  // It works, but the app does not hear of it.
  harbor.wire = 'lose answers'
  await actions(page, 'Projects', 'Move to trash')
  await expect(toast(page)).toHaveText(/^Moved to trash with 2 notes and 1 file\./)
  await expect(row(page, 'Projects')).toBeHidden()
  await toast(page).getByRole('button', { name: 'Undo' }).click()
  await expect(toast(page)).toContainText('needs a connection')
  harbor.wire = 'fine'
  await wake(page)
  await expect(row(page, 'Projects')).toBeVisible()
  expect(harbor.files()).toEqual(Object.keys(NOTES).sort())
  expect(laptop.problems).toEqual([])
})

test('words that were not sent yet, and a folder that goes to the trash', async ({ harbor }) => {
  write(harbor)
  const [laptop, handheld] = await Promise.all([harbor.device('laptop'), harbor.device('other')])
  const [a, b] = await Promise.all([laptop.signIn('/note/Projects/Old/Plan.md'), handheld.signIn('/note/Projects/Harbor.md')])
  await handheld.context.setOffline(true)
  await b.keyboard.press('Control+e')
  await field(b).fill('from the other one')
  await expect(status(b)).toHaveText('Saved on device')
  harbor.wire = 'cut'
  await a.keyboard.press('Control+e')
  await field(a).press('Control+End')
  await a.keyboard.type(', and more')
  await expect(status(a)).toHaveText('Saved on device')
  harbor.wire = 'fine'
  // Those of this device go along.
  await actions(a, 'Projects', 'Move to trash')
  await expect(toast(a)).toContainText('Moved to trash with 2 notes and 1 file.')
  const plan = harbor.files().find(file => file.endsWith('Plan.md'))!
  expect(plan).toContain('trash/Projects (')
  expect(harbor.read(plan)).toBe('old plan, and more\n')
  // Those of the other stay there, and its owner is asked.
  await handheld.context.setOffline(false)
  await wake(b)
  await expect(status(b)).toHaveText('Needs review')
  await expect(field(b)).toHaveValue('from the other one')
  await expect(rows(b)).toHaveText(['Garden', 'People', 'Projects', 'Harbor'])
  await actions(b, 'Projects', 'Move to trash')
  await expect(toast(b)).toHaveText('A note in this folder has changes that the server does not have, so nothing was moved. Open that note first.')
  await b.getByRole('region', { name: 'Needs review' }).getByRole('button').first().click()
  await expect.poll(() => harbor.read('Projects/Harbor.md')).toBe('from the other one\n')
  expect([...laptop.problems, ...handheld.problems]).toEqual([])
})

test('typing in a note while its folder goes to the trash', async ({ harbor }) => {
  test.skip(safari, NO_ROUTE)
  write(harbor)
  const laptop = await harbor.device()
  const a = await laptop.signIn('/')
  const b = await laptop.window('/note/Projects/Old/Plan.md')
  await b.keyboard.press('Control+e')
  let go = () => {}
  const typed = new Promise<void>(resolve => { go = resolve })
  let asked = false
  await a.route('**/api/folder/trash', async route => {
    asked = true
    const answer = await route.fetch()
    await typed
    await route.fulfill({ response: answer })
  })
  await a.bringToFront()
  await actions(a, 'Projects', 'Move to trash')
  await expect.poll(() => asked).toBe(true)
  await field(b).press('Control+End')
  await b.keyboard.type(', two')
  await expect(status(b)).toHaveText('Saved on device')
  go()
  await expect(status(b)).toHaveText('Needs review')
  await b.keyboard.type(', three')
  await expect(field(b)).toHaveValue('old plan, two, three')
  // Back from the trash, there is nothing left to choose.
  await toast(a).getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => harbor.read('Projects/Old/Plan.md')).toBe('old plan, two, three\n')
  await expect(status(b)).toHaveText('Synced')
  expect(laptop.problems).toEqual([])
})

test('a folder whose last note went to the trash a moment ago, and folders that stay', async ({ harbor }) => {
  write(harbor, { 'Trips/Tickets.md': 'x\n', 'Garden/Beans.md': 'y\n', 'assets/About.md': 'z\n', 'assets/a.png': 'png', 'Logs/2026-12-01-080000.md': 'e\n' })
  const laptop = await harbor.device()
  const page = await laptop.signIn('/note/Trips/Tickets.md')
  await actions(page, 'Tickets', 'Move to trash')
  await expect(row(page, 'Trips').getByText('Empty')).toBeVisible()
  await actions(page, 'Trips', 'Remove this folder')
  await expect(toast(page)).toHaveText(/^Empty folder removed\./)
  expect(harbor.files()).toContain('trash/Trips/Tickets.md')
  await expect(row(page, 'Trips')).toBeHidden()
  await toast(page).getByRole('button', { name: 'Undo' }).click()
  await expect(row(page, 'Trips').getByText('Empty')).toBeVisible()
  for (const name of ['assets', 'Logs']) {
    await row(page, name).click({ button: 'right' })
    await expect(page.getByRole('dialog', { name: `Actions for ${name}` }).getByRole('button', { name: 'New note' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Move to trash' })).toHaveCount(0)
    await page.keyboard.press('Escape')
  }
})

test('an agent moves a folder to the trash, and the owner sees it and takes it back', async ({ harbor }) => {
  write(harbor)
  const key = harbor.agent('pilot')
  const use = async (tool: string, args: unknown) => {
    const answer = await fetch(harbor.url + '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }) })
    return (await answer.json()).result.content[0].text as string
  }
  const laptop = await harbor.device()
  const page = await laptop.signIn('/')
  expect(await use('trash', { path: 'Projects' })).toBe('Nothing was moved. Projects is a folder with 2 notes and 1 other file. To move all of it to the trash, give notes as 2.')
  await expect(row(page, 'Projects')).toBeVisible()
  expect(await use('trash', { path: 'Projects', notes: 2 })).toContain('Moved to trash/Projects (')
  await expect(row(page, 'Projects')).toBeHidden()
  await page.getByRole('button', { name: 'Settings' }).first().click()
  await page.getByRole('tab', { name: 'Agents' }).click()
  await panel(page).locator('.row', { hasText: 'Folder moved to the trash by pilot' }).click()
  await panel(page).locator('.row', { hasText: 'Folder with 2 notes and 1 file' }).click()
  await panel(page).getByRole('button', { name: 'Take back the whole folder' }).click()
  await expect(row(page, 'Projects')).toBeVisible()
  expect(harbor.files()).toEqual(Object.keys(NOTES).sort())
  expect(laptop.problems).toEqual([])
})

test('the dots in Logs and Latest first, and an entry becomes a note', async ({ harbor }) => {
  write(harbor, { ...NOTES, 'Logs/2026-12-01-080000.md': 'Fog until ten\nand then sun\n', 'Logs/2026-12-02-080000.md': 'Rope is cheaper in town\n' })
  const laptop = await harbor.device()
  const page = await laptop.signIn('/log')
  const entry = page.locator('.row', { hasText: 'Fog until ten' })
  const width = async () => (await entry.locator('.title').boundingBox())!.width
  await page.mouse.move(900, 600)
  await field(page).focus()
  await expect(more(page, 'Fog until ten')).toBeHidden()
  const wide = await width()
  await entry.hover()
  await expect(more(page, 'Fog until ten')).toBeVisible()
  await expect(more(page, 'Rope is cheaper in town')).toBeHidden()
  expect(await width()).toBeLessThan(wide)
  await more(page, 'Fog until ten').click()
  await page.getByRole('dialog', { name: 'Actions for Fog until ten' }).getByRole('button', { name: 'Rename or move' }).click()
  await expect(name(page)).toHaveValue('Logs/Fog until ten')
  await dialog(page).getByRole('button', { name: 'Projects', exact: true }).click()
  await page.keyboard.press('Enter')
  await expect(toast(page)).toContainText('Moved to Projects.')
  await expect(entry).toBeHidden()
  expect(harbor.read('Projects/Fog until ten.md')).toBe('Fog until ten\nand then sun\n')
  await toast(page).getByRole('button', { name: 'Undo' }).click()
  await expect(entry).toBeVisible()
  expect(harbor.read('Logs/2026-12-01-080000.md')).toBe('Fog until ten\nand then sun\n')

  // With the keyboard, and the menu gives the focus back.
  await entry.focus()
  await expect(more(page, 'Fog until ten')).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(more(page, 'Fog until ten')).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.press('d')
  await expect(toast(page)).toContainText('Moved to trash')
  await expect(entry).toBeHidden()

  await page.getByRole('button', { name: /^Notes/ }).click()
  await page.getByRole('button', { name: 'Latest first' }).click()
  const beans = page.locator('.row', { has: page.locator('.title', { hasText: 'Beans' }) })
  await beans.focus()
  await page.keyboard.press('F2')
  await expect(name(page)).toHaveValue('Garden/Beans') // not the one that is open
  await page.keyboard.press('Escape')
  await expect(beans).toBeFocused()
  await beans.click({ button: 'right' })
  await expect(page.getByRole('dialog', { name: 'Actions for Beans' }).getByRole('button')).toHaveText([/Rename or move/, /Move to trash/])
  await page.keyboard.press('Escape')
  expect(laptop.problems).toEqual([])
})

test('the dots and a folder in the trash on a phone', async ({ harbor }) => {
  write(harbor, { ...NOTES, 'Logs/2026-12-01-080000.md': 'Fog until ten\n' })
  const device = await harbor.device('phone', phone)
  const page = await device.signIn('/')
  await more(page, 'Projects').tap()
  await page.getByRole('button', { name: 'Move to trash' }).tap()
  await expect(toast(page)).toContainText('Moved to trash with 2 notes and 1 file.')
  await expect(row(page, 'Projects')).toBeHidden()
  await toast(page).getByRole('button', { name: 'Undo' }).tap()
  await expect(row(page, 'Projects')).toBeVisible()
  await expect(toast(page)).toHaveText('Taken back from the trash.') // only then it shows the folder, wherever the owner is
  await page.getByRole('button', { name: 'Latest first' }).tap()
  await expect(more(page, 'Crew')).toBeVisible()
  await page.getByRole('button', { name: /^Logs \d/ }).tap()
  const dots = more(page, 'Fog until ten')
  await expect(dots).toBeVisible()
  expect((await dots.boundingBox())!.height).toBeGreaterThanOrEqual(43)
  await dots.tap()
  await page.getByRole('button', { name: 'Rename or move' }).tap()
  await dialog(page).getByRole('button', { name: 'Garden' }).tap()
  await dialog(page).getByRole('button', { name: 'Save' }).tap()
  await expect(toast(page)).toContainText('Moved to Garden.')
  await expect(page.getByText('Your entries will be here.')).toBeVisible()
  expect(harbor.read('Garden/Fog until ten.md')).toBe('Fog until ten\n')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(393)
  expect(device.problems).toEqual([])
})

test('1,000 notes of 5,000 go to the trash and come back', async ({ harbor }) => {
  for (let i = 0; i < 5000; i++) harbor.write(`${i % 5 ? 'Archive' : 'Projects'}/${i % 40}/note ${i}.md`, `# ${i}\n\n[[note ${i + 1}]]\n`)
  const laptop = await harbor.device()
  const page = laptop.page
  await page.goto('/')
  await page.getByLabel('Access key').fill(harbor.key)
  await page.keyboard.press('Enter')
  await expect(page.locator('.sync')).toHaveText('Synced', { timeout: 25_000 })
  let asked = 0
  page.on('request', request => { if (request.method() === 'POST') asked++ })
  await page.evaluate(() => {
    Object.assign(window, { longest: 0 })
    let last = performance.now()
    setInterval(() => { const now = performance.now(); Object.assign(window, { longest: Math.max((window as unknown as { longest: number }).longest, now - last) }); last = now }, 10)
  })
  const from = Date.now()
  await actions(page, 'Projects', 'Move to trash')
  await expect(toast(page)).toContainText('Moved to trash with 1,000 notes.', { timeout: 15_000 })
  await expect(row(page, 'Projects')).toBeHidden()
  const longest = await page.evaluate(() => (window as unknown as { longest: number }).longest)
  console.log(`1,000 of 5,000 notes went to the trash in ${Date.now() - from} ms, the longest pause was ${longest.toFixed(0)} ms`)
  if (!safari) expect(asked).toBe(1)
  expect(longest).toBeLessThan(1000)
  await openTrash(page)
  await panel(page).locator('.row').click()
  await expect(panel(page).locator('.row')).toHaveCount(50)
  await panel(page).getByRole('button', { name: 'Show more' }).click()
  await expect(panel(page).locator('.row')).toHaveCount(100)
  await panel(page).getByRole('button', { name: 'Take back the whole folder' }).click()
  await expect(toast(page)).toHaveText('Taken back from the trash.', { timeout: 15_000 })
  await expect(page.locator('.sync')).toHaveText('Synced')
  await expect(page.getByRole('button', { name: /^Notes 5000/ })).toBeVisible()
  expect(top(harbor)).toEqual(['Archive', 'Projects', 'trash'])
})
