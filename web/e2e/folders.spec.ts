import type { Page } from '@playwright/test'
import { mkdirSync, readdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { command, expect, field, hold, kept as onDevice, newNote, phone, safari, status, test, wake, type Harbor } from './harbor.ts'

const row = (page: Page, called: string) => page.locator('.row', { has: page.locator('.name', { hasText: new RegExp(`^${called}$`) }) })
const rows = (page: Page) => page.locator('.row .name')
const more = (page: Page, name: string) => page.getByRole('button', { name: `Actions for ${name}`, exact: true })
const name = (page: Page) => page.getByRole('textbox', { name: 'Folder and name' })
const dialog = (page: Page) => page.getByRole('dialog', { name: /^(New folder|Rename or move)/ })
const toast = (page: Page) => page.locator('.toast')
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
  const { laptop, page } = await harbor.signedIn('/note/Projects/Harbor.md')
  const other = await laptop.window('/note/Projects/Harbor.md')
  await more(other, 'Harbor').click()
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

  // The other window opened the menu before the move.
  await expect(row(other, 'Work')).toBeVisible()
  await other.getByRole('button', { name: 'History' }).click()
  await expect(toast(other)).toContainText('removed or renamed')
  await more(other, 'Work').click()
  await toast(page).getByRole('button', { name: 'Undo' }).click()
  await expect(toast(page)).toContainText('Renamed to Projects.')
  await expect(row(other, 'Projects')).toBeVisible()
  await other.keyboard.press('n') // New note in this folder, after Undo took it away
  await expect(toast(other)).toContainText('This folder changed')
  await expect(place(other)).toHaveText('Projects/Harbor.md')
  await expect.poll(() => harbor.read('Garden/Beans.md')).toBe(NOTES['Garden/Beans.md'])
  expect(harbor.files()).toEqual(Object.keys(NOTES).sort())
  await expect(page.locator('.sync')).toHaveText('Synced')

  await row(other, 'Projects').press('F2')
  await name(other).fill('Archive')
  await newNote(page)
  await actions(page, 'Projects', 'Rename or move')
  await page.keyboard.type('Work')
  await page.keyboard.press('Enter')
  await expect(page.locator('main > header .path')).toHaveText('New note in Work') // the blank page goes along

  // A subfolder takes the old name while the other window still has the dialog open.
  await expect(row(other, 'Projects')).toBeHidden()
  await actions(page, 'Old', 'Rename or move')
  await name(page).fill('Projects')
  await page.keyboard.press('Enter')
  await expect(row(other, 'Projects')).toBeVisible()
  await other.keyboard.press('Enter')
  await expect(dialog(other).getByRole('alert')).toHaveText('This folder may have moved. Choose it again.')
  expect(harbor.read('Projects/Plan.md')).toBe('old plan\n')
  expect(laptop.problems).toEqual([])
})

test('Delete moves what is chosen in the list to the trash', async ({ harbor }) => {
  write(harbor)
  const { laptop, page } = await harbor.signedIn('/note/Garden/Beans.md')
  await row(page, 'Peas').focus()
  await page.getByRole('button', { name: 'Actions for Peas' }).press('Enter')
  await page.keyboard.press('Escape') // the keys are at the row again
  await page.keyboard.press('Delete')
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
  const { laptop, page } = await harbor.signedIn('/note/Garden/Beans.md')
  const trash = hold(harbor, '/api/folder/trash')
  await row(page, 'Projects').press('Delete')
  await expect.poll(trash.count).toBe(1)
  await page.keyboard.press('Delete')
  trash.go()
  await expect(row(page, 'Projects')).toHaveCount(0)
  await page.keyboard.press('Delete')
  await expect(toast(page)).toContainText('Moved to trash with')
  expect(trash.count()).toBe(1)
  await expect(row(page, 'Beans')).toBeVisible()
  const taking = hold(harbor, '/api/folder/restore')
  await toast(page).getByRole('button', { name: 'Undo' }).click()
  await taking.asked
  await row(page, 'Peas').press('Delete')
  await expect(row(page, 'Peas')).toHaveCount(0)
  taking.go()
  await expect(row(page, 'Projects')).toBeVisible()
  await toast(page).getByRole('button', { name: 'Undo' }).click()
  await expect(row(page, 'Peas')).toBeVisible()
  expect(laptop.problems).toEqual([])
})

test('dragging a note and a folder', async ({ harbor }) => {
  write(harbor)
  harbor.write('Top.md', 'top\n')
  const { laptop, page } = await harbor.signedIn('/note/Garden/Beans.md')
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

test('a pin to a heading goes to the first place named for that note', async ({ harbor }) => {
  harbor.write('Pinned.md', '[[Work/Coast#Stop 7]]\n[[Work/Coast#Stop 1]]\n[Home](Home.md#Front%20door)\n')
  harbor.write('Work/Coast.md', '# Coast\n\n## Stop 1\n\n' + 'On the way.\n\n'.repeat(60) + '## Stop 7\n\nThe pier.\n')
  harbor.write('Home.md', 'At home.\n')
  const { laptop, page } = await harbor.signedIn('/note/Home.md')
  const pin = page.locator('.pin .row').first()
  const stop = (page: Page) => page.getByRole('heading', { name: 'Stop 7' })
  await pin.press('Enter')
  await expect(stop(page)).toBeInViewport()
  await page.locator('article').evaluate(one => { one.scrollTop = 0 })
  await pin.click() // also in the open note
  await expect(stop(page)).toBeInViewport()
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('article')).toHaveText('At home.')
  await expect(toast(page)).toHaveText('There is no heading called Front door in this note.')
  const small = await (await harbor.device('phone', phone)).signIn('/')
  await small.locator('.pin .row').first().tap()
  await expect(stop(small)).toBeInViewport()
  expect(laptop.problems).toEqual([])
})

test('pinned notes are at the top of the list, and in their place too', async ({ harbor }) => {
  write(harbor, { ...NOTES, 'Garden/Plan.md': 'beds\n', 'Logs/2026-12-01-080000.md': 'Fog until ten\n' })
  const { laptop, page } = await harbor.signedIn('/note/People/Crew.md')
  await row(page, 'Garden').click()
  await actions(page, 'Plan', 'Pin to the top')
  await expect(toast(page)).toContainText('Pinned to the top of the list.')
  await command(page, 'u') // the open note
  await expect(rows(page)).toHaveText(['Plan', 'Crew', 'Garden', 'Beans', 'Peas', 'Plan', 'Logs', 'People', 'Crew', 'Projects', 'Pinned'])
  await expect(page.locator('.near')).toHaveText(['Garden', 'People'])
  await expect.poll(() => harbor.read('Pinned.md')).toBe('# Pinned\n\nThese notes are at the top of the list, in this order.\n\n- [[Garden/Plan]]\n- [[People/Crew]]\n')
  await expect(page.locator('.from .title')).toHaveText(['Harbor']) // not Pinned

  // A pin opens its note and leaves the folders as they are. The arrows go on from there.
  await row(page, 'Garden').click()
  await row(page, 'Plan').click()
  await expect(page.locator('main > header .path')).toHaveText('Garden/Plan.md')
  await expect(rows(page)).toHaveText(['Plan', 'Crew', 'Garden', 'Logs', 'People', 'Crew', 'Projects', 'Pinned'])
  for (const [at, key] of ['ArrowDown', 'Alt+ArrowDown'].entries()) { // Alt skips the folders
    await page.keyboard.press(key)
    await expect(row(page, 'Crew').nth(at)).toBeFocused()
    await expect(page.locator('.row[aria-current]')).toHaveCount(1)
  }

  // Enter in the search goes on in the open note, even if its place is out of sight.
  const pin = page.locator('.pin .name')
  await row(page, 'Plan').click()
  await page.getByRole('searchbox').press('Enter')
  await expect(page.locator('article')).toBeFocused()
  await expect(page.locator('main > header .path')).toHaveText('Garden/Plan.md')

  // It goes along with its note, and Undo puts it back where it was.
  await row(page, 'Plan').click()
  await page.keyboard.press('F2')
  await name(page).fill('Garden/Beds')
  await page.keyboard.press('Enter')
  await expect(row(page, 'Beds').first()).toBeFocused()
  await expect(page.locator('.pin [aria-current]')).toContainText('Beds')
  await more(page, 'Beds').first().click()
  await page.keyboard.press('u')
  await expect(pin).toHaveText(['Crew'])
  await expect(row(page, 'Beds')).toBeFocused() // the note has only this row now
  await expect(row(page, 'Beds')).toHaveAttribute('aria-current', 'true')
  await toast(page).getByRole('button', { name: 'Undo' }).click()
  await expect(pin).toHaveText(['Beds', 'Crew'])
  await row(page, 'Crew').last().dragTo(pin.first()) // a pin is no place in a folder
  expect(harbor.files()).toContain('People/Crew.md')

  // Among the logs there are only logs.
  await page.clock.install()
  await page.reload()
  await page.getByRole('button', { name: /^Logs \d/ }).click()
  await expect(page.locator('nav h2')).toHaveText(['Today'])
  await page.clock.fastForward('24:00:00') // the window stays open overnight
  await expect(page.locator('nav h2')).toHaveText(['Yesterday'])
  await page.locator('.row').click({ button: 'right' })
  await page.keyboard.press('u')
  await expect(page.locator('nav h2')).toHaveText(['Pinned', 'Yesterday'])
  await expect.poll(() => harbor.read('Pinned.md')).toMatch(/\n- \[\[Garden\/Beds\]\]\n- \[\[People\/Crew\]\]\n- \[\[Logs\/2026-12-01-080000\|Fog until ten\]\]\n$/)

  const unpinBeds = async () => {
    await row(page, 'Beds').first().click({ button: 'right' })
    await page.keyboard.press('u')
    await page.keyboard.press('Control+s') // before the other change
    await expect.poll(() => harbor.read('Pinned.md')).not.toContain('Beds')
  }
  // Undo takes back this one, whatever its line says by now, and not what somebody else has pinned meanwhile.
  harbor.write('Pinned.md', harbor.read('Pinned.md')!.replace('|Fog until ten', '|Fog') + '- [[Peas]]\n')
  await wake(page)
  await page.getByRole('button', { name: /^Notes \d/ }).click()
  await expect(pin).toHaveText(['Beds', 'Crew', 'Fog until ten', 'Peas'])
  await toast(page).getByRole('button', { name: 'Undo' }).click()
  await expect(pin).toHaveText(['Beds', 'Crew', 'Peas'])
  await unpinBeds()
  harbor.write('Pinned.md', harbor.read('Pinned.md') + '- [[Harbor]]\n')
  await wake(page)
  await expect(pin).toHaveText(['Crew', 'Peas', 'Harbor'])
  await toast(page).getByRole('button', { name: 'Undo' }).click()
  await expect(pin).toHaveText(['Beds', 'Crew', 'Peas', 'Harbor']) // in its old place
  await unpinBeds()
  harbor.write('Pinned.md', harbor.read('Pinned.md') + '- [[Beds]]\n- [[Garden/Beds]]\n') // by somebody else, so there is nothing to take back
  await wake(page)
  await expect(pin).toHaveText(['Crew', 'Peas', 'Harbor', 'Beds'])
  await toast(page).getByRole('button', { name: 'Undo' }).click()
  await row(page, 'Pinned').click()
  await expect(page.locator('article li')).toHaveCount(5)
  await row(page, 'Crew').first().click()
  await unpinBeds()
  harbor.write('Beds.md', 'of a hotel\n') // one of the lines that were there would lead to this one now
  await wake(page)
  await expect(row(page, 'Beds')).toHaveCount(2)
  await toast(page).getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => harbor.read('Pinned.md')).toContain('- [[Garden/Beds]]\n')
  expect(harbor.read('Pinned.md')).not.toContain('- [[Beds]]')
  await unpinBeds()
  await harbor.use(harbor.agent('pilot'), 'move', { from: 'Garden/Beds.md', to: 'Garden/Rows.md' })
  await expect(row(page, 'Rows')).toBeVisible()
  await toast(page).getByRole('button', { name: 'Undo' }).click()
  await expect(pin).toHaveText(['Crew', 'Peas', 'Harbor', 'Rows']) // by the name it has now

  // Until Pinned is in the trash, there cannot be another one.
  await row(page, 'Pinned').press('Delete')
  await expect(pin).toHaveCount(0)
  await command(page, 'u')
  await expect(toast(page)).toContainText('cannot be changed right now')
  expect(laptop.problems).toEqual([])
})

test('the list moves below the mouse before a drag begins', async ({ harbor }) => {
  write(harbor, { 'Garden/Beans.md': 'x\n', 'Oak.md': 'x\n', 'Pine.md': 'x\n' })
  const { laptop, page } = await harbor.signedIn('/note/Oak.md')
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
  await newNote(a)
  await expect(a.locator('main > header .path')).toHaveText('New note in Projects') // the folder does not come back
  for (const page of [a, b]) await expect(row(page, 'Trips').getByText('Empty')).toBeVisible()

  // A note in it, and out of it again. The folder stays.
  await more(b, 'Trips').click()
  await expect(b.getByRole('button', { name: 'Remove this folder' })).toBeVisible()
  await actions(a, 'Trips', 'New note in this folder')
  await a.keyboard.type('Tickets')
  await expect.poll(() => harbor.files().length).toBe(2)
  await expect(row(b, 'Trips').getByText('Empty')).toBeHidden()
  await b.getByRole('button', { name: 'Remove this folder' }).click()
  await expect(toast(b)).toContainText('This folder changed')
  await command(a, 'd')
  await expect(row(a, 'Trips').getByText('Empty')).toBeVisible()
  await openTrash(a)
  await a.keyboard.press('Escape')
  expect(harbor.files()[1]).toContain('trash/Trips/')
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
  const { page } = await harbor.signedIn('/')
  await row(page, 'Projects').press('F2')
  for (const [to, why] of [
    ['garden', 'There is a folder called Garden already.'],
    ['Projects/Old/Projects', 'A folder cannot go into itself.'],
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
  await more(page, 'Logs').press('F2')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect.poll(() => harbor.files()).toHaveLength(Object.keys(NOTES).length + 2) // one more while a note is written
  expect(harbor.read('Logs/2026-12-01-080000.md')).toBe('x\n')
})

test('a folder has other capitals by the time a new note arrives, or one comes back from the trash', async ({ harbor }) => {
  harbor.write('harbor/Old.md', 'old\n')
  harbor.write('trash/harbor/Gone.md', 'gone\n')
  const { page } = await harbor.signedIn('/note/harbor/Old.md')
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

  await command(page, 'r')
  await page.getByRole('button', { name: /^Gone/ }).click()
  await page.getByRole('button', { name: 'Take it back' }).click()
  await expect(toast(page)).toHaveText('Taken back from the trash.')
  expect(harbor.read('Harbor/Gone.md')).toBe('gone\n')
})

for (const [file, title] of [
  ['Pictures', 'a draft stops trying if a file blocks the folder'],
  ['Pictures/a.png', 'a folder with only pictures keeps its capitals when a draft arrives'],
  ['Pictures/a.md', 'a folder with only a skipped note keeps its capitals when a draft arrives'],
]) test(title, async ({ harbor }) => {
  harbor.write('Old.md', 'old\n')
  const { page } = await harbor.signedIn('/note/Old.md')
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
  harbor.write(file, file.endsWith('.md') ? Buffer.from('Café\n', 'latin1') : 'png')
  harbor.wire = 'fine'
  await page.evaluate(() => (window as unknown as { done(): void }).done())
  await wake(page)
  if (file !== 'Pictures') {
    await expect.poll(() => harbor.read('Pictures/New.md')).toBe('from the boat\n')
    await expect(status(page)).toHaveText('Synced')
    if (file.endsWith('.png')) expect(harbor.read(file)).toBe('png')
    expect(harbor.read('pictures/New.md')).toBeNull()
    return
  }
  await expect(status(page)).toHaveText('Cannot sync this name')
  expect(harbor.read('Pictures')).toBe('png')
  expect(harbor.saves).toHaveLength(1)
  await page.waitForTimeout(2500)
  expect(harbor.saves).toHaveLength(1)
  await page.locator('.row[aria-current]').press('F2')
  await name(page).fill('New')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeHidden()
  await wake(page)
  await expect.poll(() => harbor.read('New.md')).toBe('from the boat\n')
})

test('without a connection, a folder stays as it is and says why', async ({ harbor }) => {
  write(harbor)
  const { page } = await harbor.signedIn('/')
  harbor.cut()
  await expect(page.locator('.sync')).toContainText('No connection')
  await row(page, 'Projects').press('F2')
  await expect(name(page)).toHaveAccessibleDescription('This needs a connection, and there is none now.')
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
  write(harbor)
  const laptop = await harbor.device()
  const a = await laptop.signIn('/note/Projects/Harbor.md')
  const b = await laptop.window('/note/Projects/Old/Plan.md')
  await b.keyboard.press('Control+e')
  const { asked, go } = hold(harbor, '/api/move')
  await a.bringToFront()
  await row(a, 'Projects').press('F2')
  await name(a).fill('Work')
  await a.keyboard.press('Enter')
  await asked
  await field(b).press('Control+End')
  await b.keyboard.type(', two')
  await expect(status(b)).toHaveText('Saved on device')
  await b.keyboard.type(', three')
  if (lost) harbor.wire = 'lose answers'
  go()
  await b.keyboard.type(', four')
  if (lost) await expect(dialog(a).getByRole('alert')).toContainText('needs a connection')
  harbor.wire = 'fine'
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
  const { page } = await harbor.signedIn('/')
  await row(page, 'Garden').focus()
  await expect(more(page, 'Garden')).toHaveCSS('opacity', '1')
  await expect(more(page, 'People')).toHaveCSS('opacity', '0')
  if (!safari) {
    await page.keyboard.press('Shift+F10')
    await expect(page.getByRole('dialog', { name: 'Actions for Garden' })).toBeVisible()
    await page.keyboard.press('Escape')
  }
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
  await command(page, 'g')
  await page.keyboard.type('Letters')
  await page.keyboard.press('Enter')
  await expect(row(page, 'Letters')).toBeVisible()
  // F2 at a note in the list is for that one.
  await page.getByRole('button', { name: 'Projects', exact: true }).press('Enter')
  await row(page, 'Harbor').press('F2')
  await expect(name(page)).toHaveValue('Projects/Harbor')
  await page.setViewportSize({ width: 560, height: 700 }) // the page is in front of the list now
  await name(page).fill('Projects/Pier')
  await page.keyboard.press('Enter')
  await expect(page.locator('article')).toBeFocused()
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

const panel = (page: Page) => page.getByRole('tabpanel')
const place = (page: Page) => page.locator('main > header .path')
async function openTrash(page: Page) {
  await command(page, 'r')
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
  const { laptop, page } = await harbor.signedIn('/')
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
  write(harbor)
  const laptop = await harbor.device()
  const a = await laptop.signIn('/')
  const b = await laptop.window('/note/Projects/Old/Plan.md')
  await b.keyboard.press('Control+e')
  const { asked, go } = hold(harbor, '/api/folder/trash')
  await a.bringToFront()
  await actions(a, 'Projects', 'Move to trash')
  await asked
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

for (const when of ['before', 'after']) test(`a note that arrives just ${when} pressing Remove stays in its folder`, async ({ harbor }) => {
  harbor.write('Cabin/Home.md', 'home\n')
  mkdirSync(join(harbor.notes, 'Trips'))
  const { page } = await harbor.signedIn('/note/Cabin/Home.md')
  if (when === 'before') {
    // The list waits a moment after typing. The note can be here while the row still says Empty.
    await page.clock.install()
    await page.clock.pauseAt(new Date(Date.now() + 1000))
    await page.keyboard.press('Control+e')
    await field(page).fill('more')
    harbor.write('Trips/Map.md', 'island\n')
    await wake(page)
    await page.clock.runFor(10)
    await expect.poll(() => onDevice(page)).toContain('Trips/Map.md')
    await actions(page, 'Trips', 'Remove this folder')
    await page.clock.resume()
  } else {
    const { asked, go } = hold(harbor, '/api/folder/trash')
    await actions(page, 'Trips', 'Remove this folder')
    await asked
    harbor.write('Trips/Map.md', 'island\n')
    go()
  }
  await expect(toast(page)).toContainText('This folder changed')
  await expect(row(page, 'Trips').getByText('Empty')).toBeHidden()
  expect(harbor.read('Trips/Map.md')).toBe('island\n')
  await actions(page, 'Trips', 'Move to trash')
  await expect(toast(page)).toContainText('Moved to trash with 1 note.')
})

test('a folder whose last note went to the trash a moment ago, and folders that stay', async ({ harbor }) => {
  write(harbor, { 'Trips/Tickets.md': 'x\n', 'Garden/Beans.md': 'y\n', 'assets/About.md': 'z\n', 'assets/a.png': 'png', 'Logs/2026-12-01-080000.md': 'e\n' })
  const { page } = await harbor.signedIn('/note/Trips/Tickets.md')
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
  const { laptop, page } = await harbor.signedIn('/')
  expect(await harbor.use(key, 'trash', { path: 'Projects' })).toBe('Nothing was moved. Projects is a folder with 2 notes and 1 other file. To move all of it to the trash, give notes as 2.')
  await expect(row(page, 'Projects')).toBeVisible()
  expect(await harbor.use(key, 'trash', { path: 'Projects', notes: 2 })).toContain('Moved to trash/Projects (')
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
  const { laptop, page } = await harbor.signedIn('/log')
  const entry = page.locator('.row', { hasText: 'Fog until ten' })
  const width = async () => (await entry.locator('.title').boundingBox())!.width
  await page.mouse.move(900, 600)
  await field(page).focus()
  await expect(more(page, 'Fog until ten')).toHaveCSS('opacity', '0')
  await expect(page.locator('nav li button[tabindex="0"]')).toHaveCount(2)
  const wide = await width()
  await entry.hover()
  await expect(more(page, 'Fog until ten')).toHaveCSS('opacity', '1')
  await expect(more(page, 'Rope is cheaper in town')).toHaveCSS('opacity', '0')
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
  await expect(more(page, 'Fog until ten')).toHaveCSS('opacity', '1')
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
  for (let i = 0; i < 2; i++) { // at its row, and at its dots
    await page.keyboard.press('F2')
    await expect(name(page)).toHaveValue('Garden/Beans') // not the one that is open
    await page.keyboard.press('Escape')
    await expect(beans).toBeFocused()
    await page.keyboard.press('Tab')
  }
  await beans.click({ button: 'right' })
  await expect(page.getByRole('dialog', { name: 'Actions for Beans' }).getByRole('button')).toHaveText([/Rename or move/, /Copy a link/, /Pin to the top/, /History/, /Move to trash/])
  await page.keyboard.press('Escape')
  expect(laptop.problems).toEqual([])
})

test('the dots and a folder in the trash on a phone', async ({ harbor }) => {
  write(harbor, { ...NOTES, 'Logs/2026-12-01-080000.md': 'Fog until ten\n' })
  const device = await harbor.device('phone', phone)
  const page = await device.signIn('/')
  await more(page, 'Projects').tap()
  harbor.write('Projects/Map.md', 'island\n')
  await wake(page)
  await expect(page.getByRole('button', { name: 'Notes 7' })).toBeVisible()
  await page.getByRole('button', { name: 'Move to trash' }).tap()
  await expect(toast(page)).toContainText('This folder changed')
  expect(harbor.read('Projects/Map.md')).toBe('island\n')
  await more(page, 'Projects').tap()
  await page.getByRole('button', { name: 'Move to trash' }).tap()
  await expect(toast(page)).toContainText('Moved to trash with 3 notes and 1 file.')
  await expect(row(page, 'Projects')).toBeHidden()
  const taking = hold(harbor, '/api/folder/restore')
  await toast(page).getByRole('button', { name: 'Undo' }).tap()
  await taking.asked
  await row(page, 'Garden').tap()
  taking.go()
  await expect(row(page, 'Projects')).toBeVisible()
  await expect(toast(page)).toHaveText('Taken back from the trash.')
  await page.getByRole('button', { name: 'New note', exact: true }).tap()
  await expect(place(page)).toHaveText('New note in Garden')
  await page.goBack()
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
  await expect(page.getByRole('button', { name: 'Write your first entry' })).toBeVisible()
  expect(harbor.read('Garden/Fog until ten.md')).toBe('Fog until ten\n')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(393)
  expect(device.problems).toEqual([])
})

test('1,000 notes of 5,000 move, go to the trash and come back', async ({ harbor }) => {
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
  const chrome = safari ? null : await laptop.context.newCDPSession(page)
  await chrome?.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  await page.evaluate(() => {
    let last = performance.now()
    Object.assign(window, { longest: 0 })
    setInterval(() => { const now = performance.now(); Object.assign(window, { longest: Math.max((window as unknown as { longest: number }).longest, now - last) }); last = now }, 10)
  })
  /** The longest time in which the window did nothing else, since the last call. */
  const pause = () => page.evaluate(() => { const { longest } = window as unknown as { longest: number }; Object.assign(window, { longest: 0 }); return Math.round(longest) })
  let from = Date.now()
  await row(page, 'Projects').press('F2')
  await name(page).fill('Work')
  await page.keyboard.press('Enter')
  await expect(toast(page)).toContainText('Links updated in 1 note.', { timeout: 15_000 })
  let longest = await pause()
  console.log(`1,000 of 5,000 notes moved in ${Date.now() - from} ms, the longest pause was ${longest} ms`)
  expect(longest).toBeLessThan(2000)
  await expect(page.locator('.sync')).toHaveText('Synced')
  if (!safari) expect(asked).toBeLessThan(5)
  expect(harbor.read('Index.md')).toBe('[[note 0]]\n')
  expect(top(harbor)).toEqual(['Archive', 'Index.md', 'Work'])

  await chrome?.send('Emulation.setCPUThrottlingRate', { rate: 1 })
  await pause()
  asked = 0
  from = Date.now()
  await actions(page, 'Work', 'Move to trash')
  await expect(toast(page)).toContainText('Moved to trash with 1,000 notes.', { timeout: 15_000 })
  await expect(row(page, 'Work')).toBeHidden()
  longest = await pause()
  console.log(`They went to the trash in ${Date.now() - from} ms, the longest pause was ${longest} ms`)
  expect(longest).toBeLessThan(1000)
  if (!safari) expect(asked).toBe(1)
  await openTrash(page)
  await panel(page).locator('.row').click()
  await expect(panel(page).locator('.row')).toHaveCount(50)
  await panel(page).getByRole('button', { name: 'Show more' }).click()
  await expect(panel(page).locator('.row')).toHaveCount(100)
  await panel(page).getByRole('button', { name: 'Take back the whole folder' }).click()
  await expect(toast(page)).toHaveText('Taken back from the trash.', { timeout: 15_000 })
  await expect(page.locator('.sync')).toHaveText('Synced')
  await expect(page.getByRole('button', { name: /^Notes 5001/ })).toBeVisible()
  expect(top(harbor)).toEqual(['Archive', 'Index.md', 'Work', 'trash'])
  // The whole list must still be there when it takes several reads from this device.
  await laptop.readyOffline()
  harbor.cut()
  await page.reload()
  await expect(page.getByRole('button', { name: /^Notes 5001/ })).toBeVisible()
  await expect(row(page, 'Work')).toBeVisible()
})
