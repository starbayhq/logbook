import { rmSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { command, ENTRY, expect, field, type Harbor, hold, kept, newNote, NO_ROUTE, phone, safari, status, test, wake } from './harbor.ts'

const path = (page: Page) => page.locator('main > header .path')
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Rename or move' })
const name = (page: Page) => page.getByRole('textbox', { name: 'Folder and name' })
const unchanged = (page: Page) => page.waitForResponse(answer => answer.url().endsWith('/api/notes') && answer.status() === 304)
async function rename(page: Page, to: string) {
  await page.keyboard.press('F2')
  await name(page).fill(to)
  await page.keyboard.press('Enter')
}

test('a note gets a name and a folder, and stays the same note', async ({ harbor }) => {
  harbor.write(ENTRY, 'Fog until ten\nThe horn works again\n')
  harbor.write('Projects/Harbor.md', 'x\n')
  const { laptop, page } = await harbor.signedIn()
  await page.keyboard.type('!')
  await page.keyboard.press('ArrowUp')
  const caret = () => field(page).evaluate(node => (node as HTMLTextAreaElement).selectionStart)
  const before = await caret()
  await page.keyboard.press('F2')
  await expect(name(page)).toHaveValue('Logs/Fog until ten')
  // Only the name is selected.
  await page.keyboard.type('Fog')
  await expect(name(page)).toHaveValue('Logs/Fog')
  await dialog(page).getByRole('button', { name: 'Projects' }).click()
  await expect(name(page)).toHaveValue('Projects/Fog')
  await page.keyboard.press('Home')
  await page.keyboard.type('New ')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeHidden()
  await expect(path(page)).toHaveText('New Projects/Fog.md')
  expect(harbor.files()).toEqual(['New Projects/Fog.md', 'Projects/Harbor.md'])
  expect(harbor.read('New Projects/Fog.md')).toBe('Fog until ten\nThe horn works again!\n')
  // The caret is where it was, and Undo still knows what was typed.
  await expect(field(page)).toBeFocused()
  await expect.poll(caret).toBe(before)
  if (!safari) { // which has one list for the page, with what was typed in the dialog
    await page.keyboard.press('Control+z')
    await expect(field(page)).toHaveValue('Fog until ten\nThe horn works again')
  }
  await expect(status(page)).toHaveText('Synced')
  expect(harbor.files()).toHaveLength(2)

  // The path itself opens the dialog, and Escape changes nothing.
  await path(page).click()
  await name(page).fill('Other')
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toBeHidden()
  await command(page, 'm')
  await expect(name(page)).toHaveValue('New Projects/Fog')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeHidden()
  expect(harbor.files()).toEqual(['New Projects/Fog.md', 'Projects/Harbor.md'])
  expect(laptop.problems).toEqual([])
})

test('names that are refused', async ({ harbor }) => {
  harbor.write('Projects/Harbor.md', 'one\n')
  harbor.write('Projects/Crew.md', 'two\n')
  harbor.write('Letters/list.txt', 'not a note\n')
  const { page } = await harbor.signedIn('/')
  await page.getByRole('button', { name: /^.*Crew/ }).first().click()
  await page.keyboard.press('F2')
  for (const [to, why] of [
    ['Projects/harbor', 'Another note has this name already.'],
    ['Projects/', 'Give the note a name.'],
    ['letters/Crew', 'Something else has this name already.'], // only the server knows this folder
  ]) {
    await name(page).fill(to)
    await page.keyboard.press('Enter')
    await expect(dialog(page).getByRole('alert')).toHaveText(why)
  }
  expect(harbor.files()).toEqual(['Letters/list.txt', 'Projects/Crew.md', 'Projects/Harbor.md'])
  await name(page).fill('Letters/Crew')
  await page.keyboard.press('Enter')
  await expect(path(page)).toHaveText('Letters/Crew.md')
  expect(page.url()).toContain('/note/Letters/Crew.md')
})

test('without a connection', async ({ harbor }) => {
  harbor.write(ENTRY, 'known\n')
  const { page } = await harbor.signedIn()
  harbor.wire = 'cut'
  await field(page).press('Control+End')
  await page.keyboard.type(' and more')
  await rename(page, 'Projects/Known')
  await expect(dialog(page).getByRole('alert')).toContainText('needs a connection')
  await page.keyboard.press('Escape')
  await expect(path(page)).toHaveText(ENTRY)
  await expect(field(page)).toHaveValue('known and more')

  // The server never heard of this one.
  await newNote(page)
  await page.keyboard.type('new')
  await rename(page, 'Projects/New')
  await expect(dialog(page)).toBeHidden()
  await expect(path(page)).toHaveText('Projects/New.md')
  await page.keyboard.type('!')
  await expect(status(page)).toHaveText('Saved on device')
  harbor.wire = 'fine'
  await page.reload()
  await expect.poll(() => harbor.files(), { timeout: 15_000 }).toEqual([ENTRY, 'Projects/New.md'])
  await expect.poll(() => harbor.read('Projects/New.md')).toBe('new!\n')
  expect(harbor.read(ENTRY)).toBe('known and more\n')
})

test('the file was moved, but the answer got lost', async ({ harbor }) => {
  harbor.write(ENTRY, 'one\n')
  harbor.write('Projects/Plan.md', 'See [[2026-12-01-080000]]\n')
  const { page } = await harbor.signedIn()
  await expect(field(page)).toHaveValue('one')
  harbor.wire = 'lose answers'
  await rename(page, 'Projects/One')
  await expect(dialog(page).getByRole('alert')).toContainText('needs a connection')
  expect(harbor.files()).toEqual(['Projects/One.md', 'Projects/Plan.md'])
  harbor.wire = 'cut'
  await page.keyboard.press('Escape')
  await field(page).press('Control+End')
  await page.keyboard.type(' two')
  await page.waitForTimeout(1500) // it tried to send this
  harbor.wire = 'fine'
  await wake(page)
  await expect(status(page)).toHaveText('Synced')
  await expect(path(page)).toHaveText('Projects/One.md')
  await expect(field(page)).toHaveValue('one two')
  await expect.poll(() => harbor.read('Projects/Plan.md')).toBe('See [[One]]\n')
  expect(harbor.read('Projects/One.md')).toBe('one two\n')
  expect(harbor.files()).toEqual(['Projects/One.md', 'Projects/Plan.md'])
  await page.getByRole('button', { name: /^Notes \d/ }).click()
  await page.locator('.row', { hasText: 'Projects' }).click()
  await expect(page.locator('.row .name')).toHaveText(['Projects', 'One', 'Plan'])
})

test('Undo stays available when another note finishes moving', async ({ harbor }) => {
  harbor.write(ENTRY, 'one\n')
  harbor.write('Plan.md', 'See [[2026-12-01-080000]]\n')
  harbor.write('Spare.md', 'keep me\n')
  const { laptop, page } = await harbor.signedIn()
  await laptop.readyOffline()
  harbor.wire = 'lose answers'
  await rename(page, 'One')
  await expect(dialog(page).getByRole('alert')).toContainText('needs a connection')
  harbor.cut()
  await page.keyboard.press('Escape')
  await page.goto('/note/Spare.md')
  await expect(path(page)).toHaveText('Spare.md')
  await command(page, 'd')
  const undo = page.locator('.toast').getByRole('button', { name: 'Undo' })
  await expect(undo).toBeVisible()
  harbor.wire = 'fine'
  await wake(page)
  await expect.poll(() => harbor.read('Plan.md')).toBe('See [[One]]\n')
  await undo.click()
  await expect(path(page)).toHaveText('Spare.md')
  await expect(field(page)).toHaveValue('keep me')
  expect(laptop.problems).toEqual([])
})

test('the app is closed before it hears that a move worked, and there are unsent words', async ({ harbor }) => {
  harbor.write(ENTRY, 'one\n')
  const { laptop, page } = await harbor.signedIn()
  harbor.wire = 'lose answers'
  await rename(page, 'Projects/One')
  await expect(dialog(page).getByRole('alert')).toContainText('needs a connection')
  harbor.cut()
  await page.keyboard.press('Escape')
  await field(page).fill('one two')
  await expect(status(page)).toHaveText('Saved on device')
  await page.close()
  harbor.wire = 'fine'
  const next = await laptop.window()
  await expect.poll(() => harbor.read('Projects/One.md')).toBe('one two\n')
  await expect(next.locator('.sync')).toHaveText('Synced')
  expect(harbor.files()).toEqual(['Projects/One.md'])
})

test('the app is closed before it hears that a move worked, and links lead to the note', async ({ harbor }) => {
  test.skip(safari, NO_ROUTE)
  harbor.write(ENTRY, 'one\n')
  harbor.write('Projects/Plan.md', 'See [[2026-12-01-080000]]\n')
  const { laptop, page } = await harbor.signedIn()
  await page.route('**/api/move', async route => { await route.fetch(); harbor.cut(); await route.abort() })
  await rename(page, 'Projects/One')
  await expect(dialog(page).getByRole('alert')).toContainText('needs a connection')
  await page.close()
  harbor.wire = 'fine'
  let next = await laptop.window()
  await expect.poll(() => harbor.read('Projects/Plan.md')).toBe('See [[One]]\n')
  await expect(next.locator('.sync')).toHaveText('Synced')
  // That is done now. The same names later are another matter.
  await next.close()
  harbor.write('Projects/Plan.md', 'It was called [[2026-12-01-080000]]\n')
  next = await laptop.window()
  await expect(next.locator('.sync')).toHaveText('Synced')
  await Promise.all([unchanged(next), wake(next)])
  expect(harbor.read('Projects/Plan.md')).toBe('It was called [[2026-12-01-080000]]\n')
  expect(laptop.problems).toEqual([])
})

test('the app is closed right after it wrote the new links, and they stay as they are', async ({ harbor }) => {
  harbor.write('A/Crew.md', 'Sam\n')
  harbor.write('B/Harbor.md', 'the pier\n')
  harbor.write('A/Home.md', '[[Crew]]\n')
  const laptop = await harbor.device()
  // What the app does for the move after the texts were written never happens.
  await laptop.context.addInitScript(() => {
    const { put, delete: remove } = IDBObjectStore.prototype
    const wrote = new WeakSet<IDBTransaction>()
    IDBObjectStore.prototype.put = function (...all) { wrote.add(this.transaction); return put.apply(this, all) }
    IDBObjectStore.prototype.delete = function (key) { return key === 'moving' && !wrote.has(this.transaction) ? this.get('-') as IDBRequest<undefined> : remove.call(this, key) }
  })
  const page = await laptop.signIn('/note/A/Crew.md')
  await rename(page, 'A/Harbor')
  await expect.poll(() => harbor.read('A/Home.md')).toBe('[[Harbor]]\n')
  await expect(page.locator('.sync')).toHaveText('Synced')
  await page.close()
  const next = await laptop.window('/note/A/Home.md')
  await expect(next.locator('.sync')).toHaveText('Synced')
  await Promise.all([unchanged(next), wake(next)])
  expect(harbor.read('A/Home.md')).toBe('[[Harbor]]\n')
  expect(laptop.problems).toEqual([])
})

for (const closed of [true, false]) {
  test(`notes change elsewhere before ${closed ? 'the next start' : 'the open app'} hears that a move worked`, async ({ harbor }) => {
    test.skip(safari, NO_ROUTE)
    harbor.write('A/Crew.md', 'Sam\n')
    harbor.write('B/Harbor.md', 'the pier\n')
    harbor.write('A/Home.md', '[[Crew]]\n')
    harbor.write('A/Corrected.md', '[[Crew]]\n')
    harbor.write('A/Same.md', '[[Crew]] [[Harbor]]\n')
    const laptop = await harbor.device()
    let page = await laptop.signIn('/note/A/Crew.md')
    await page.route('**/api/move', async route => { await route.fetch(); harbor.cut(); await route.abort() })
    await rename(page, 'A/Harbor')
    await expect(dialog(page).getByRole('alert')).toContainText('needs a connection')
    if (closed) await page.close()
    harbor.write('A/Home.md', '[[Crew]]\nand a line from the phone\n')
    harbor.write('A/Corrected.md', '[[Harbor]]\n')
    harbor.wire = 'fine'
    if (closed) page = await laptop.window('/note/A/Home.md')
    else await wake(page)
    await expect.poll(() => harbor.read('A/Home.md')).toBe('[[Harbor]]\nand a line from the phone\n')
    await expect.poll(() => harbor.read('A/Same.md')).toBe('[[Harbor]] [[B/Harbor]]\n')
    await expect(page.locator('.sync')).toHaveText('Synced')
    expect(harbor.read('A/Corrected.md')).toBe('[[Harbor]]\n')
    await expect(page.getByText('Needs review')).toHaveCount(0)
    expect(laptop.problems).toEqual([])
  })
}

for (const what of ['note', 'folder']) test(`links to another note stay with it when the answer to the move of a ${what} gets lost`, async ({ harbor }) => {
  test.skip(safari, NO_ROUTE)
  harbor.write('A/Crew.md', 'Sam\n')
  harbor.write('B/Blue Harbor.md', 'the pier\n')
  harbor.write('A/Home.md', '[dock](Blue%20Harbor.md)\n')
  harbor.write('A/Late.md', '[dock](Blue%20Harbor.md)\n')
  // The same for what is in a folder: it gets a shorter way to its name than the other one has.
  harbor.write('Old/Deep/In/Plan.md', 'mine\n')
  harbor.write('Work/Long/Plan.md', 'theirs\n')
  harbor.write('Home.md', '[[Plan]] and [[Old/Deep/In/Plan]]\n')
  const laptop = await harbor.device()
  let page = await laptop.signIn('/note/A/Crew.md')
  await page.route('**/api/move', async route => { await route.fetch(); harbor.cut(); await route.abort() })
  if (what === 'note') {
    await rename(page, 'A/Blue Harbor')
    await expect(dialog(page).getByRole('alert')).toContainText('needs a connection')
    await page.keyboard.press('Escape')
    // Words of this device, from before it knows, are no reason to leave the link.
    await page.locator('.row', { hasText: 'Late' }).click()
    await page.keyboard.press('Control+e')
    await field(page).fill('[dock](Blue%20Harbor.md)\nand more')
    await expect(status(page)).toHaveText('Saved on device')
  } else {
    await page.locator('.row[title="Old"]').click()
    await page.locator('.row[title="Old/Deep"]').click()
    await page.locator('.row[title="Old/Deep/In"]').focus()
    await page.keyboard.press('F2')
    await name(page).fill('X')
    await page.keyboard.press('Enter')
    await expect(dialog(page).getByRole('alert')).toContainText('needs a connection')
  }
  await page.close()
  harbor.wire = 'fine'
  page = await laptop.window('/note/Home.md')
  if (what === 'note') {
    await expect.poll(() => harbor.read('A/Home.md')).toBe('[dock](B/Blue%20Harbor.md)\n')
    await expect.poll(() => harbor.read('A/Late.md')).toBe('[dock](B/Blue%20Harbor.md)\nand more\n')
  } else await expect.poll(() => harbor.read('Home.md')).toBe('[[Long/Plan]] and [[Plan]]\n')
  await expect(page.locator('.sync')).toHaveText('Synced')
  expect(laptop.problems).toEqual([])
})

test('a move without an answer is settled before the next one', async ({ harbor }) => {
  test.skip(safari, NO_ROUTE)
  harbor.write('Crew.md', 'Sam\n')
  harbor.write('Plan.md', 'See [[Crew]]\n')
  harbor.write('Home.md', '[[Crew]] and [[Plan]]\n')
  const { laptop, page } = await harbor.signedIn('/note/Crew.md')
  await page.route('**/api/move', async route => { await route.fetch(); harbor.cut(); await route.abort() }, { times: 1 })
  await rename(page, 'Harbor')
  await expect(dialog(page).getByRole('alert')).toContainText('needs a connection')
  await page.keyboard.press('Escape')
  await page.locator('.row', { hasText: 'Plan' }).click()
  await rename(page, 'Route')
  await expect(dialog(page).getByRole('alert')).toContainText('needs a connection')
  expect(harbor.files()).toEqual(['Harbor.md', 'Home.md', 'Plan.md'])
  // Trying again is enough, and the first one comes first.
  harbor.wire = 'fine'
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeHidden()
  await expect.poll(() => harbor.read('Home.md')).toBe('[[Harbor]] and [[Route]]\n')
  await expect.poll(() => harbor.read('Route.md')).toBe('See [[Harbor]]\n')
  await expect(page.locator('.sync')).toHaveText('Synced')
  expect(harbor.files()).toEqual(['Harbor.md', 'Home.md', 'Route.md'])
  expect(laptop.problems).toEqual([])
})

test('what others wrote before the answer came has links of its own', async ({ harbor }) => {
  test.skip(safari, NO_ROUTE)
  harbor.write('Crew.md', 'Sam\n')
  harbor.write('Other/Crew.md', 'Drew\n')
  harbor.write('Home.md', 'Sam: [[Crew]]\n')
  harbor.write('Plan.md', 'Sam: [[Crew]]\n')
  const laptop = await harbor.device()
  let page = await laptop.signIn('/note/Crew.md')
  await page.route('**/api/move', async route => { await route.fetch(); harbor.cut(); await route.abort() })
  await rename(page, 'Harbor')
  await expect(dialog(page).getByRole('alert')).toContainText('needs a connection')
  await page.close()
  harbor.write('Home.md', 'Sam: [[Crew]]\nDrew: [[Crew]]\n')
  harbor.write('News.md', 'Drew: [[Crew]]\n')
  harbor.wire = 'fine'
  page = await laptop.window('/note/Plan.md')
  await expect.poll(() => harbor.read('Plan.md')).toBe('Sam: [[Harbor]]\n')
  await expect.poll(() => harbor.read('Home.md')).toBe('Sam: [[Harbor]]\nDrew: [[Crew]]\n')
  await expect(page.locator('.sync')).toHaveText('Synced')
  expect(harbor.read('News.md')).toBe('Drew: [[Crew]]\n')
  expect(laptop.problems).toEqual([])
})

async function missedMove(harbor: Harbor) {
  harbor.write('A/Crew.md', 'Sam\n')
  harbor.write('B/Crew.md', 'Drew\n\n[[B/Folder/Extra]]\n')
  harbor.write('Links.md', '[[A/Folder/Plan]]\n')
  harbor.write('A/Folder/Home.md', '[Sam](../Crew.md)\n')
  const { laptop, page } = await harbor.signedIn('/note/A/Crew.md')
  await laptop.readyOffline()
  harbor.before = path => {
    if (path !== '/api/move') return
    harbor.wire = 'lose answers'
    setImmediate(() => { harbor.wire = 'cut' })
  }
  await page.locator('.row[title="A/Folder"]').focus()
  await rename(page, 'B/Folder')
  await expect(dialog(page).getByRole('alert')).toContainText('needs a connection')
  await page.keyboard.press('Escape')
  return { laptop, page }
}

async function makePlan(page: Page) {
  await page.goto('/note/Links.md')
  await page.locator('article a.unmade').click()
  await page.getByRole('button', { name: 'Make it' }).click()
  await field(page).fill('Plan from this device')
  await expect(status(page)).toHaveText('Saved on device')
}

function takeName(harbor: Harbor) {
  const plan = 'B/Folder/Plan.md'
  harbor.before = (url, body) => {
    if (url === '/api/save' && JSON.parse(body).path === plan && !harbor.read(plan)) harbor.write(plan, 'Another plan\n')
  }
  harbor.wire = 'fine'
  return plan
}

test('Undo keeps a link to a draft when a move finishes in the background', async ({ harbor }) => {
  harbor.write('Index.md', '[[A/Folder/Plan]]\n')
  const { laptop, page } = await missedMove(harbor)
  await makePlan(page)
  await page.goto('/note/Links.md')
  await expect(path(page)).toHaveText('Links.md')
  await command(page, 'd')
  const undo = page.locator('.toast').getByRole('button', { name: 'Undo' })
  await expect(undo).toBeVisible()
  takeName(harbor)
  await wake(page)
  await expect.poll(() => harbor.read('B/Folder/Plan-2.md')).toBe('Plan from this device\n')
  await undo.click()
  await expect(path(page)).toHaveText('Links.md')
  for (const file of ['Index.md', 'Links.md']) await expect.poll(() => harbor.read(file)).toBe('[[Plan-2]]\n')
  expect(laptop.problems).toEqual([])
})

test('links follow a folder and its drafts after a lost reply, even when a name is taken during sync', async ({ harbor }) => {
  let { laptop, page } = await missedMove(harbor)
  await page.locator('.row[title="A/Folder"]').click()
  await newNote(page)
  await field(page).fill('Ask [Sam](../Crew.md) for [his plan](Plan.md)')
  await expect(status(page)).toHaveText('Saved on device')
  const draft = (await path(page).textContent())!
  expect(draft).toMatch(/^A\/Folder\//)
  await makePlan(page)
  // A draft that already began in B still points to the crew in B.
  await page.goto('/note/B/Crew.md')
  await page.locator('article a.unmade').click()
  await page.getByRole('button', { name: 'Make it' }).click()
  await field(page).fill('Ask [Drew](../Crew.md)')
  await expect(status(page)).toHaveText('Saved on device')
  await page.close()
  harbor.write('B/Folder/Home.md', '[Sam](../Crew.md)\n[Drew](../Crew.md)\n')
  // The last link was written on another device for its own plan.
  harbor.write('Links.md', '[[A/Folder/Plan]]\n[[B/Folder/Plan]]\n')
  const plan = takeName(harbor)
  // Quick Log may send the drafts before a full window can update any links.
  await laptop.smallWindows()
  page = await laptop.window('/log?small')
  await expect(field(page)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Settings', exact: true })).toHaveCount(0)
  await expect.poll(() => harbor.read('B/Folder/Home.md')).toBe('[Sam](../../A/Crew.md)\n[Drew](../Crew.md)\n')
  await expect.poll(() => harbor.read(draft.replace('A/', 'B/'))).toBe('Ask [Sam](../../A/Crew.md) for [his plan](Plan-2.md)\n')
  await expect.poll(() => harbor.read('Links.md')).toBe('[[Plan-2]]\n[[B/Folder/Plan]]\n')
  await expect.poll(() => harbor.read('B/Folder/Plan-2.md')).toBe('Plan from this device\n')
  expect(harbor.read(plan)).toBe('Another plan\n')
  await expect.poll(() => harbor.read('B/Folder/Extra.md')).toBe('Ask [Drew](../Crew.md)\n')
  expect(harbor.read(draft)).toBeNull()
  expect(laptop.problems).toEqual([])
})

for (const after of ['a start', 'nothing, as another window is open']) test(`another window during a move whose answer gets lost, and then ${after}`, async ({ harbor }) => {
  test.skip(safari, NO_ROUTE)
  harbor.write('Crew.md', 'Sam\n')
  harbor.write('Home.md', '[[Crew]]\n')
  const { laptop, page } = await harbor.signedIn('/note/Crew.md')
  let go = () => {}, asked = () => {}
  const held = new Promise<void>(resolve => { go = resolve }), begun = new Promise<void>(resolve => { asked = resolve })
  await page.route('**/api/notes', async route => { asked(); await held; await route.continue() })
  await page.route('**/api/move', async route => { await route.fetch(); harbor.cut(); await route.abort() })
  await rename(page, 'Harbor')
  await begun
  let other = await laptop.window('/note/Home.md')
  await expect(other.locator('article')).toHaveText('Crew')
  if (after === 'a start') await other.close()
  go()
  await expect(dialog(page).getByRole('alert')).toContainText('needs a connection')
  await page.close()
  harbor.wire = 'fine'
  if (after === 'a start') other = await laptop.window('/note/Home.md')
  else await wake(other)
  await expect(other.locator('article')).toHaveText('Harbor')
  await expect.poll(() => harbor.read('Home.md')).toBe('[[Harbor]]\n')
  expect(laptop.problems).toEqual([])
})

test('another name for a note or a folder that has moved after all', async ({ harbor }) => {
  test.skip(safari, NO_ROUTE)
  harbor.write('Crew.md', 'Sam\n')
  harbor.write('Old/Plan.md', 'x\n')
  harbor.write('Home.md', '[[Crew]] and [[Old/Plan]]\n')
  const { laptop, page } = await harbor.signedIn('/note/Crew.md')
  await page.route('**/api/move', async route => { await route.fetch(); harbor.cut(); await route.abort() }, { times: 1 })
  await rename(page, 'Harbor')
  await expect(dialog(page).getByRole('alert')).toContainText('needs a connection')
  await name(page).fill('Route')
  harbor.wire = 'fine'
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeHidden()
  await expect.poll(() => harbor.read('Home.md')).toBe('[[Route]] and [[Old/Plan]]\n')
  await expect(page.locator('.sync')).toHaveText('Synced')

  await page.route('**/api/move', async route => { await route.fetch(); harbor.cut(); await route.abort() }, { times: 1 })
  await page.locator('.row[title="Old"]').focus()
  await rename(page, 'New')
  await expect(dialog(page).getByRole('alert')).toContainText('needs a connection')
  await name(page).fill('Newer')
  harbor.wire = 'fine'
  await page.keyboard.press('Enter')
  await expect(dialog(page).getByRole('alert')).toHaveText('An earlier move went through after all. Look at the names again.')
  await page.keyboard.press('Escape')
  await expect(page.locator('.sync')).toHaveText('Synced')
  await expect.poll(() => harbor.read('Home.md')).toBe('[[Route]] and [[Plan]]\n')
  expect(harbor.files()).toEqual(['Home.md', 'New/Plan.md', 'Route.md'])
  expect(laptop.problems).toEqual([])
})

test('a new link leaves a note in its place in Latest first on both devices', async ({ harbor }) => {
  harbor.write('Crew.md', 'Sam\n')
  harbor.write('Plan.md', 'See [[Crew]]\n')
  harbor.write('Home.md', 'Ask [[Crew]]\n')
  harbor.write('Tides.md', 'High at noon\n')
  utimesSync(join(harbor.notes, 'Crew.md'), 0, 1000)
  utimesSync(join(harbor.notes, 'Plan.md'), 0, 2000)
  utimesSync(join(harbor.notes, 'Home.md'), 0, 3000)
  const { laptop, page } = await harbor.signedIn('/note/Crew.md')
  const other = await (await harbor.device('other')).signIn('/note/Plan.md')
  const titles = (page: Page) => page.locator('.row .title')
  for (const one of [page, other]) await one.getByRole('button', { name: 'Latest first' }).click()
  const save = hold(harbor, '/api/save')
  await rename(page, 'Team')
  await save.asked
  const order = ['Tides', 'Home', 'Plan', 'Team']
  await expect(titles(page)).toHaveText(order)
  harbor.cut()
  save.go()
  await page.close()
  harbor.wire = 'fine'
  const next = await laptop.window('/note/Team.md')
  await wake(other)
  for (const one of [next, other]) {
    await expect(one.locator('.row .preview', { hasText: '[[Team]]' })).toHaveCount(2)
    await expect(one.locator('.sync')).toHaveText('Synced')
    await expect(titles(one)).toHaveText(order)
  }
  await titles(next).filter({ hasText: 'Plan' }).click()
  await next.keyboard.press('Control+e')
  await expect(field(next)).toBeVisible()
  await field(next).press('End')
  await next.keyboard.type(' at dawn')
  await expect(next.locator('.sync')).toHaveText('Synced')
  for (const one of [next, other]) await expect(titles(one)).toHaveText(['Plan', 'Tides', 'Home', 'Team'])
})

test('two moves right after each other, and both have their links', async ({ harbor }) => {
  harbor.write('Crew.md', 'Sam\n')
  harbor.write('Plan.md', 'See [[Crew]]\n')
  harbor.write('Home.md', '[[Crew]] and [[Plan]]\n')
  const laptop = await harbor.device()
  const one = await laptop.signIn('/note/Crew.md')
  const two = await laptop.window('/note/Plan.md')
  await Promise.all([rename(one, 'Work/Harbor'), rename(two, 'Work/Route')])
  await expect.poll(() => harbor.read('Home.md')).toBe('[[Harbor]] and [[Route]]\n')
  await expect.poll(() => harbor.read('Work/Route.md')).toBe('See [[Harbor]]\n')
  expect(harbor.files()).toEqual(['Home.md', 'Work/Harbor.md', 'Work/Route.md'])
  expect(laptop.problems).toEqual([])
})

test('a move that never reached the server is forgotten', async ({ harbor }) => {
  test.skip(safari, NO_ROUTE)
  harbor.write(ENTRY, 'one\n')
  const { page } = await harbor.signedIn()
  await page.route('**/api/move', route => route.abort(), { times: 1 })
  await rename(page, 'Projects/One')
  await expect(dialog(page).getByRole('alert')).toBeVisible()
  await page.keyboard.press('Escape')
  await Promise.all([unchanged(page), wake(page)])
  await expect(page.locator('.sync')).toHaveText('Synced')
  harbor.cut()
  await field(page).fill('one two')
  await expect(status(page)).toHaveText('Saved on device')
  // Later there is another note with the same text at that place.
  rmSync(join(harbor.notes, ENTRY))
  harbor.write('Projects/One.md', 'one\n')
  harbor.wire = 'fine'
  await wake(page)
  await expect(status(page)).toHaveText('Needs review')
  expect(harbor.read('Projects/One.md')).toBe('one\n')
})

test('trying again after a lost answer', async ({ harbor }) => {
  test.skip(safari, NO_ROUTE)
  harbor.write(ENTRY, 'one\n')
  const { page } = await harbor.signedIn()
  // Nothing else gets to look at the list in between.
  await page.route('**/api/move', async route => { await route.fetch(); await route.abort() }, { times: 1 })
  await page.keyboard.press('F2')
  await name(page).fill('Projects/One')
  await page.keyboard.press('Enter')
  await expect(dialog(page).getByRole('alert')).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeHidden()
  await expect(path(page)).toHaveText('Projects/One.md')
  expect(harbor.files()).toEqual(['Projects/One.md'])
})

for (const twice of [false, true]) test(`typing in another window during the move${twice ? ', and the browser asks for it twice' : ''}`, async ({ harbor }) => {
  harbor.write(ENTRY, 'one\n')
  const laptop = await harbor.device()
  const a = await laptop.signIn()
  const b = await laptop.window()
  await expect(field(b)).toHaveValue('one')
  const { asked, go } = hold(harbor, '/api/move')
  await a.bringToFront()
  await rename(a, 'Projects/One')
  await asked
  await field(b).press('Control+End')
  await b.keyboard.type(' two')
  await expect(status(b)).toHaveText('Saved on device')
  await b.keyboard.type(' three')
  if (twice) { // the first time it worked, but the answer got lost
    rmSync(join(harbor.notes, ENTRY))
    harbor.write('Projects/One.md', 'one\n')
  }
  go()
  await b.keyboard.type(' four')
  await expect(dialog(a)).toBeHidden()
  for (const page of [a, b]) {
    await expect(path(page)).toHaveText('Projects/One.md', { timeout: 15_000 })
    await expect(field(page)).toHaveValue('one two three four')
    await expect(status(page)).toHaveText('Synced')
  }
  expect(harbor.files()).toEqual(['Projects/One.md'])
  expect(harbor.read('Projects/One.md')).toBe('one two three four\n')
  expect(laptop.problems).toEqual([])
})

test('another device has unsent words in the note under its old name', async ({ harbor }) => {
  harbor.write(ENTRY, 'one\n')
  const [laptop, handheld] = await Promise.all([harbor.device('laptop'), harbor.device('phone')])
  const [a, b] = await Promise.all([laptop.signIn(), handheld.signIn()])
  await handheld.context.setOffline(true)
  await field(b).press('Control+End')
  await b.keyboard.type(' from the phone')
  await expect(status(b)).toHaveText('Saved on device')
  await rename(a, 'Projects/One')
  await expect(path(a)).toHaveText('Projects/One.md')
  await handheld.context.setOffline(false)
  await wake(b)
  // It could be another note with the same text, so the owner says that it is this one.
  const moved = b.getByRole('button', { name: 'It moved there' })
  await expect(b.getByRole('region', { name: 'Needs review' })).toContainText('Projects/One.md')
  await expect(field(b)).toHaveValue('one from the phone')
  await moved.click()
  await expect(path(b)).toHaveText('Projects/One.md')
  await expect(status(b)).toHaveText('Synced')
  expect(harbor.files()).toEqual(['Projects/One.md'])
  expect(harbor.read('Projects/One.md')).toBe('one from the phone\n')

  // The same, but the other device put it in the trash after writing in it.
  await handheld.context.setOffline(true)
  await field(b).press('Control+End')
  await b.keyboard.type(', last words')
  await command(b, 'd')
  await wake(a)
  await expect(field(a)).toHaveValue('one from the phone')
  await rename(a, 'Projects/Two')
  await expect(path(a)).toHaveText('Projects/Two.md')
  await handheld.context.setOffline(false)
  await wake(b)
  await b.getByRole('button', { name: /^Notes \d/ }).click()
  await b.getByRole('button', { name: 'Latest first' }).click()
  await b.locator('.row', { hasText: 'Needs review' }).click()
  await expect(field(b)).toHaveValue('one from the phone, last words')
  await moved.click()
  await expect.poll(() => harbor.read('Projects/Two.md')).toBe('one from the phone, last words\n')
  await expect(b.locator('.row')).toHaveCount(1)
  expect(harbor.files()).toEqual(['Projects/Two.md'])
})

test('a note with two versions is not renamed until one is chosen', async ({ harbor }) => {
  harbor.write(ENTRY, 'one\n')
  const { page } = await harbor.signedIn()
  harbor.wire = 'cut'
  await field(page).press('Control+End')
  await page.keyboard.type(' mine')
  await expect(status(page)).toHaveText('Saved on device')
  harbor.write(ENTRY, 'theirs\n')
  harbor.wire = 'fine'
  await rename(page, 'Projects/One')
  await expect(dialog(page).getByRole('alert')).toContainText('Choose which version to keep first')
  await page.keyboard.press('Escape')
  expect(harbor.files()).toEqual([ENTRY])
  await page.getByRole('button', { name: 'Keep only mine' }).click()
  await expect(status(page)).toHaveText('Synced')
  await rename(page, 'Projects/One')
  await expect(path(page)).toHaveText('Projects/One.md')
  expect(harbor.read('Projects/One.md')).toBe('one mine\n')
})

test('renaming does not take another note that has the same text', async ({ harbor }) => {
  harbor.write(ENTRY, 'template\n')
  const { page } = await harbor.signedIn()
  harbor.cut()
  await page.keyboard.press('F2')
  await name(page).fill('Archive/Monday')
  rmSync(join(harbor.notes, ENTRY))
  harbor.write('Projects/Tuesday.md', 'template\n')
  harbor.wire = 'fine'
  await page.keyboard.press('Enter')
  await expect(dialog(page).getByRole('alert')).toContainText('removed or renamed')
  expect(harbor.files()).toEqual(['Projects/Tuesday.md'])
})

test('both devices rename the same note', async ({ harbor }) => {
  harbor.write(ENTRY, 'one\n')
  const [a, b] = await Promise.all(['laptop', 'phone'].map(async name => (await harbor.device(name)).signIn()))
  await Promise.all([rename(a, 'Projects/A'), rename(b, 'Projects/B')])
  for (const page of [a, b]) await expect(dialog(page).filter({ hasNot: page.getByRole('alert') })).toHaveCount(0) // each has its answer
  expect(harbor.files()).toHaveLength(1)
  for (const page of [a, b]) {
    await page.keyboard.press('Escape')
    await wake(page)
    await expect(path(page)).toHaveText(harbor.files()[0])
    await expect(field(page)).toHaveValue('one')
  }
})

test('links in other notes go along', async ({ harbor }) => {
  harbor.write('Projects/Crew.md', '# Crew\n\nSam\n')
  harbor.write('Projects/Harbor.md', 'See [[Crew]] and [[Projects/Crew#Names|the crew]].\n')
  harbor.write('Garden/Beans.md', 'Ask [them](../Projects/Crew.md)\r\n\r\n```\r\n[[Crew]]\r\n```\r\n')
  harbor.write('Garden/Peas.md', 'Nothing about `[[Crew]]`.\n')
  const { page } = await harbor.signedIn('/note/Projects/Crew.md')
  await page.keyboard.press('F2')
  await expect(dialog(page).getByText('2 other notes link to this one. Update the links.')).toBeVisible()
  await expect(dialog(page).getByRole('checkbox')).toBeChecked()
  await name(page).fill('People/On site #2')
  await expect(dialog(page).getByText('it would lead nowhere')).toBeVisible()
  await name(page).fill('People/On site')
  await page.keyboard.press('Enter')
  await expect(page.getByText('Links updated in 2 notes.')).toBeVisible()
  await expect.poll(() => harbor.read('Projects/Harbor.md')).toBe('See [[On site]] and [[On site#Names|the crew]].\n')
  await expect.poll(() => harbor.read('Garden/Beans.md')).toBe('Ask [them](../People/On%20site.md)\r\n\r\n```\r\n[[Crew]]\r\n```\r\n')
  expect(harbor.read('Garden/Peas.md')).toBe('Nothing about `[[Crew]]`.\n')

  // Both links lead there in the preview.
  await page.locator('.row', { hasText: 'Garden' }).click()
  await page.locator('.row', { hasText: 'Beans' }).click()
  await page.locator('article').getByRole('link', { name: 'them' }).click()
  await expect(page.locator('article h1')).toHaveText('Crew')

  await page.keyboard.press('F2')
  await dialog(page).getByRole('checkbox').uncheck()
  await name(page).fill('People/Ashore')
  await name(page).press('Enter')
  await expect(path(page)).toHaveText('People/Ashore.md')
  await expect(page.locator('.sync')).toHaveText('Synced')
  expect(harbor.read('Projects/Harbor.md')).toContain('[[On site]]')
})

/** What the open note shows: each picture and file by what is in it. */
const shows = (page: Page) => page.locator('article').evaluate(async article =>
  Promise.all([...article.querySelectorAll('a[href*="name="]')].map(async one => /\w+ of [\w/]+/.exec(await (await fetch((one as HTMLAnchorElement).href)).text())?.[0])))

test('a note that goes to another folder still shows the same pictures and files', async ({ harbor }) => {
  const text = '![](map.svg)\n\n![[map.svg|300]]\n\n[[plan.zip]] and [the plan](plan.zip)\n\n| a |\n|---|\n| ![[map.svg\\|30]] |\n\n![x][m] ![[map%20a.svg]]\n\n[m]: map.svg\n'
  harbor.write('A/a.md', text)
  harbor.write('A/other.md', 'See [[A/a]]\n')
  for (const place of ['A', 'B', 'B/C']) {
    for (const name of ['map', 'map%20a', 'map a']) harbor.write(`${place}/${name}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><title>${name.slice(3)}map of ${place}</title></svg>`)
    harbor.write(`${place}/plan.zip`, 'plan of ' + place)
  }
  const { laptop, page } = await harbor.signedIn('/note/A/a.md')
  const before = ['map of A', 'map of A', 'plan of A', 'plan of A', 'map of A', 'map of A', '20amap of A']
  expect(await shows(page)).toEqual(before)
  // The box is about the links in other notes.
  await page.keyboard.press('F2')
  await dialog(page).getByRole('checkbox').uncheck()
  await name(page).fill('B/C/a')
  await page.keyboard.press('Enter')
  await expect(path(page)).toHaveText('B/C/a.md')
  await expect.poll(() => shows(page)).toEqual(before)
  await expect.poll(() => harbor.read('B/C/a.md')).toBe(text.replace('](map.svg)', '](../../A/map.svg)').replace(': map', ': ../../A/map').replaceAll('[[map', '[[A/map').replace('[[plan', '[[A/plan').replace('(plan', '(../../A/plan'))
  expect(harbor.read('A/other.md')).toBe('See [[A/a]]\n')
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click()
  await expect(path(page)).toHaveText('A/a.md')
  await expect.poll(() => harbor.read('A/a.md')).toBe(text)
  expect(await shows(page)).toEqual(before)
  expect(laptop.problems).toEqual([])
})

test('a note shows its pictures from where it is now, also if its text stays the same', async ({ harbor }) => {
  harbor.write('A/a.md', '![](map.svg)\n')
  for (const [file, place] of [['A/map.svg', 'A'], ['map.svg', 'all']]) harbor.write(file, `<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><title>map of ${place}</title></svg>`)
  const { page } = await harbor.signedIn('/note/A/a.md')
  expect(await shows(page)).toEqual(['map of A'])
  await page.locator('.row[title="A"]').press('F2')
  await page.getByRole('textbox', { name: /^Folder/ }).fill('B')
  await page.keyboard.press('Enter')
  await expect(path(page)).toHaveText('B/a.md')
  await expect.poll(() => shows(page)).toEqual(['map of A'])
})

test('without a connection, a new note only leaves its folder if that cannot change what it shows', async ({ harbor }) => {
  harbor.write(ENTRY, 'known\n')
  harbor.write('Projects/map.png', 'x')
  const { page } = await harbor.signedIn()
  harbor.cut()
  await wake(page)
  await expect(page.locator('.sync')).toContainText('No connection')
  await newNote(page)
  await page.keyboard.type('![[map.png]]')
  await page.waitForTimeout(1500) // it was sent by now, if it was
  await rename(page, 'Projects/New')
  await expect(dialog(page).getByRole('alert')).toContainText('needs a connection')
  await name(page).fill('Logs/New') // the same folder
  await page.keyboard.press('Enter')
  await expect(path(page)).toHaveText('Logs/New.md')

  // A picture that was added here a moment ago is the only one with its name.
  await newNote(page)
  await field(page).evaluate(node => {
    const data = new DataTransfer()
    data.items.add(new File(['x'], 'pier.png', { type: 'image/png' }))
    node.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await expect(field(page)).toHaveValue(/pier-\w+\.png/)
  await rename(page, 'Projects/Pier')
  await expect(path(page)).toHaveText('Projects/Pier.md')
})

test('the trash: looking and taking back', async ({ harbor }) => {
  harbor.write('Projects/Harbor.md', 'now\n')
  harbor.write('trash/Projects/Harbor.md', 'what was there before an agent came\n')
  harbor.write('trash/' + ENTRY, 'Fog until ten\nand then sun\n')
  harbor.write('Logs/trash/2026-11-01-080000.md', 'from JotDown\n')
  const { laptop, page } = await harbor.signedIn('/')
  const trash = page.getByRole('tabpanel', { name: 'Trash' })
  await newNote(page)
  await page.keyboard.type('gone in a moment')
  await command(page, 'd')
  await expect(page.getByText('Moved to trash')).toBeVisible()
  await command(page, 'r')
  await expect(trash.locator('.row')).toHaveCount(4)
  await expect(trash.locator('.row', { hasText: 'gone in a moment' })).toBeVisible() // also what was put there just now

  await trash.locator('.row', { hasText: 'Fog until ten' }).click()
  await expect(trash.locator('pre')).toHaveText('Fog until ten\nand then sun')
  await page.keyboard.press('Escape')
  await expect(trash.locator('.row')).toHaveCount(4)
  await trash.locator('.row', { hasText: 'Fog until ten' }).click()
  await trash.getByRole('button', { name: 'Take it back' }).click()
  await expect(field(page)).toHaveValue('Fog until ten\nand then sun')
  await expect(path(page)).toHaveText(ENTRY)
  expect(harbor.read(ENTRY)).toBe('Fog until ten\nand then sun\n')
  expect(harbor.read('trash/' + ENTRY)).toBe(null)

  // The place of this one is taken.
  await page.getByRole('button', { name: 'Settings' }).first().click()
  await page.getByRole('tab', { name: 'Trash' }).click()
  await trash.locator('.row', { hasText: 'Harbor' }).click()
  await expect(page.getByText('A note with this name is there now.')).toBeVisible()
  await page.getByRole('button', { name: 'Take it back' }).click()
  await expect(page.getByText('Its name was taken, so it is now called Projects/Harbor-2.')).toBeVisible()
  await expect(field(page)).toHaveValue('what was there before an agent came')
  expect(harbor.read('Projects/Harbor.md')).toBe('now\n')
  expect(harbor.read('Projects/Harbor-2.md')).toBe('what was there before an agent came\n')

  // The rest of a sentence belongs in the new note, even if another one comes back in the middle.
  await command(page, 'r')
  await trash.locator('.row', { hasText: 'from JotDown' }).click()
  const taking = hold(harbor, '/api/restore')
  await trash.getByRole('button', { name: 'Take it back' }).click()
  await taking.asked
  await page.getByRole('button', { name: 'Close' }).click()
  await newNote(page)
  await page.keyboard.type('Just')
  taking.go()
  await expect(page.locator('.toast')).toHaveText('Taken back from the trash.')
  await page.keyboard.type(' now')
  await expect(field(page)).toHaveValue('Just now')
  expect(harbor.read('Logs/2026-11-01-080000.md')).toBe('from JotDown\n')
  expect(laptop.problems).toEqual([])
})

test('a phone leaves the trash before the note comes back', async ({ harbor }) => {
  for (const name of ['Wind', 'Tide', 'Fog', 'Mist']) harbor.write('trash/' + name + '.md', name + '\n')
  const page = await (await harbor.device('phone', phone)).signIn('/log')
  const trash = page.getByRole('tabpanel', { name: 'Trash' })
  const take = async (name: string) => {
    await command(page, 'r')
    await trash.locator('.row', { hasText: name }).tap()
    const taking = hold(harbor, '/api/restore')
    await trash.getByRole('button', { name: 'Take it back' }).tap()
    await taking.asked
    return async () => {
      taking.go()
      await expect.poll(() => kept(page)).toContain(name + '.md')
    }
  }
  const close = page.getByRole('button', { name: 'Close' })
  const wind = await take('Wind')
  await close.tap()
  await field(page).fill('\n') // no note yet
  await wind()
  await page.keyboard.type('north')
  await expect(field(page)).toHaveValue('\nnorth')

  const tide = await take('Tide')
  await close.tap()
  await field(page).focus()
  await field(page).evaluate(node => (node as HTMLTextAreaElement).setSelectionRange(1, 6))
  await tide()
  await page.keyboard.type('west')
  await expect(field(page)).toHaveValue('\nwest')
  expect(harbor.read('Wind.md')).toBe('Wind\n')
  expect(harbor.read('Tide.md')).toBe('Tide\n')

  const fog = await take('Fog')
  const back = trash.getByRole('button', { name: 'Back to the trash' })
  await back.tap()
  await trash.locator('.row', { hasText: 'Mist' }).tap()
  await fog()
  await expect(trash.locator('pre')).toHaveText('Mist')
  await back.tap()
  await expect(trash.locator('.row .title')).toHaveText(['Mist'])
})

test('the trash without a connection, and with a lost answer', async ({ harbor }) => {
  harbor.write('trash/' + ENTRY, 'Fog until ten\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn('/')
  harbor.wire = 'cut'
  await command(page, 'r')
  await expect(page.getByRole('alert')).toContainText('needs a connection')
  harbor.wire = 'fine'
  await page.getByRole('button', { name: 'Try again' }).click()
  await page.locator('dialog .row').click()
  harbor.wire = 'lose answers'
  await page.getByRole('button', { name: 'Take it back' }).click()
  await expect(page.getByRole('alert')).toContainText('needs a connection')
  harbor.wire = 'fine'
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await wake(page)
  await expect(field(page)).toHaveValue('Fog until ten')
  expect(harbor.files()).toEqual([ENTRY])
})

test('renaming and the trash on a phone', async ({ harbor }) => {
  harbor.write(ENTRY, 'Fog until ten\n')
  harbor.write('Projects/Harbor.md', 'See [[2026-12-01-080000]]\n')
  harbor.write('trash/Projects/Old.md', 'old\n'.repeat(200))
  for (let i = 0; i < 12; i++) harbor.write(`Trips ${i}/Plan.md`, 'April\n')
  const device = await harbor.device('phone', phone)
  const page = await device.signIn()
  await path(page).tap()
  await page.setViewportSize({ width: 393, height: 330 }) // the keyboard opens
  await expect(name(page)).toBeFocused()
  await dialog(page).getByRole('button', { name: 'Projects' }).tap()
  await expect(name(page)).toHaveValue('Projects/Fog until ten')
  await expect(name(page)).toBeFocused()
  await expect(dialog(page).getByRole('button', { name: 'Save' })).toBeInViewport({ ratio: 1 })
  await expect(dialog(page).getByRole('checkbox')).toBeInViewport({ ratio: 1 })
  await dialog(page).getByRole('button', { name: 'Save' }).tap()
  await expect(path(page)).toHaveText('Projects/Fog until ten.md')
  await page.setViewportSize({ width: 393, height: 760 })

  await page.getByRole('button', { name: 'Commands' }).tap()
  await page.getByRole('button', { name: 'Open the trash' }).tap()
  await page.locator('dialog .row').tap()
  await expect(page.getByRole('button', { name: 'Take it back' })).toBeInViewport({ ratio: 1 })
  for (const button of await page.locator('dialog button:visible').all()) {
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(39)
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(393)
  await page.getByRole('button', { name: 'Take it back' }).tap()
  await expect(path(page)).toHaveText('Projects/Old.md')
  expect(device.problems).toEqual([])
})

test('after Back on a phone, a slow rename leaves the next name alone', async ({ harbor }) => {
  harbor.write('Pier.md', 'Berths\n')
  harbor.write('Crew.md', 'Deck hands\n')
  const device = await harbor.device('phone', phone)
  const page = await device.signIn('/')
  await page.locator('.row', { hasText: 'Pier' }).tap()
  await path(page).tap()
  await name(page).fill('Wharf')
  const move = hold(harbor, '/api/move')
  await dialog(page).getByRole('button', { name: 'Save' }).tap()
  await move.asked
  await page.goBack()
  await page.getByRole('button', { name: 'Actions for Crew' }).tap()
  await page.getByRole('button', { name: 'Rename or move' }).tap()
  await name(page).fill('Deck')
  move.go()
  await expect(page.locator('.toast')).toContainText('Renamed to Wharf.')
  await page.keyboard.type(' hands') // at the dots, Space opens the menu and d moves Crew to the trash
  await expect(name(page)).toHaveValue('Deck hands')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeHidden()
  expect(harbor.files()).toEqual(['Deck hands.md', 'Wharf.md'])
  expect(device.problems).toEqual([])
})

test('a new name is only for the name that was shown', async ({ harbor }) => {
  const laptop = await harbor.device()
  const a = await laptop.signIn()
  await laptop.readyOffline()
  await laptop.context.setOffline(true)
  await newNote(a)
  await field(a).fill('Meet at noon')
  await rename(a, 'Logs/Monday')
  const b = await laptop.window()
  await expect(path(b)).toHaveText('Logs/Monday.md')
  await b.keyboard.press('F2')
  await name(b).fill('Logs/Friday')
  await rename(a, 'Logs/Tuesday')
  await expect(path(b)).toHaveText('Logs/Tuesday.md')
  await b.keyboard.press('Enter')
  await expect(dialog(b).getByRole('alert')).toContainText('removed or renamed')
  await expect(path(b)).toHaveText('Logs/Tuesday.md')
})
