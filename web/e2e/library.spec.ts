import type { Locator, Page } from '@playwright/test'
import { readFileSync, rmSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { command, ENTRY, expect, field, hold, holdNotes, kept, newNote, readAll, safari, status, stopClock, test, wake, type Harbor } from './harbor.ts'
import { writeSample } from './sample.ts'

const row = (page: Page, name: string) => page.locator('.row').filter({ has: page.getByText(name, { exact: true }) })
const names = (page: Page) => page.locator('.row .name')
/** Up to the question before signing out. */
async function toSignOut(page: Page) {
  await page.bringToFront()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Sign out…' }).click()
}

test('folders open and close, and stay that way', async ({ harbor }) => {
  writeSample(harbor.notes)
  harbor.write('Projects/Pier 3/Relay.md', 'x\n')
  const { page } = await harbor.signedIn()
  await page.getByRole('button', { name: /^Notes/ }).click()
  // The open entry is in a folder that nobody opened.
  await expect(names(page)).toHaveText(['Garden', 'Letters', 'Logs', 'Projects', 'Logbook'])
  await expect(row(page, 'Logs')).toHaveClass(/holds/)
  await row(page, 'Projects').click()
  await expect(names(page)).toHaveText(['Garden', 'Letters', 'Logs', 'Projects', 'Pier 3', 'Crew', 'Harbor', 'Logbook'])
  await row(page, 'Logs').click()
  await expect(names(page).nth(3)).toHaveText('Harbor launch moved to Friday')
  await expect(names(page).nth(4)).toHaveText('Paint for the hull')
  await row(page, 'Logs').click()
  await row(page, 'Logbook').click()

  await page.reload()
  await expect(names(page)).toHaveText(['Garden', 'Letters', 'Logs', 'Projects', 'Pier 3', 'Crew', 'Harbor', 'Logbook'])
  await expect(page.locator('.row[aria-current]')).toHaveText('Logbook')

  await page.goto('/note/Projects/Pier%203/Relay.md') // a link
  await expect(page.locator('.row[aria-current]')).toHaveText('Relay')
  await page.keyboard.press('Control+Shift+f')
  await page.keyboard.type('frost') // a search, which has no folders
  await expect(page.locator('.row')).toHaveCount(1)
  await expect(page.locator('.row')).toContainText('Garden')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Control+Shift+f')
  await page.keyboard.press('Escape')
  await expect(row(page, 'Garden')).toHaveAttribute('aria-expanded', 'true')
  await expect(page.locator('.row[aria-current]')).toHaveText('Beans')

  await toSignOut(page)
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await page.getByLabel('Access key').waitFor()
  expect(await page.evaluate(() => localStorage.getItem('logbook.folders'))).toBe(null)
})

test('another app at the same host name gets nothing to sign in with', async ({ harbor }) => {
  writeSample(harbor.notes)
  const { page } = await harbor.signedIn()
  const got: (string | undefined)[] = []
  const other = createServer((ask, answer) => { got.push(ask.headers.cookie ?? ask.headers.authorization); answer.end('hello') })
  await new Promise<void>(resolve => other.listen(0, '127.0.0.1', resolve))
  const address = `http://127.0.0.1:${(other.address() as AddressInfo).port}`
  await page.goto(address + '/api/file/none')
  await page.evaluate(() => Promise.all(['/', '/api/notes', '/api/file?name=a.png'].map(path => fetch(path, { credentials: 'include' }))))
  other.close()
  expect(got).toEqual([undefined, undefined, undefined, undefined])
  await page.goto('/')
  await expect(page.locator('.sync')).toHaveText('Synced')
})

test('the export has every note', async ({ harbor }) => {
  writeSample(harbor.notes)
  const { page } = await harbor.signedIn()
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.getByRole('dialog')).toContainText(harbor.notes)
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export' }).click()
  expect((await download).suggestedFilename()).toMatch(/^logbook_\d{4}-\d\d-\d\d_\d{6}\.zip$/)
  const zip = readFileSync(await (await download).path())
  for (const file of harbor.files()) expect(zip.includes(file)).toBe(true)
})

test('a ZIP waits for confirmation and a lost reply cannot import it twice', async ({ harbor }) => {
  harbor.write('Map.md', '![Port](files/port.png)\r\n')
  harbor.write('files/port.png', Buffer.from([137, 80, 78, 71, 0, 255]))
  const { page, device } = await harbor.onPhone('/')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Settings').tap()
  const download = page.waitForEvent('download')
  await button('Export').tap()
  const buffer = readFileSync(await (await download).path())
  await button('Settings').tap()
  const pick = async () => {
    const chooser = page.waitForEvent('filechooser')
    await button('Import').tap()
    await (await chooser).setFiles({ name: 'Trip.zip', mimeType: 'application/zip', buffer })
    await expect(page.getByRole('tabpanel')).toContainText('1 note and 1 file')
  }
  await pick()
  // A second device should hear why it must wait before it sends a large ZIP.
  const { page: other, laptop } = await harbor.signedIn('/')
  await other.getByRole('button', { name: 'Settings', exact: true }).click()
  const chooser = other.waitForEvent('filechooser')
  await other.getByRole('button', { name: 'Import', exact: true }).click()
  const requests: string[] = []
  harbor.before = url => { if (url.startsWith('/api/import')) requests.push(url) }
  await (await chooser).setFiles({ name: 'More.zip', mimeType: 'application/zip', buffer: Buffer.alloc(256 << 10) })
  await expect(other.getByRole('alert')).toContainText('Another import is open')
  expect(requests).toEqual(['/api/import'])
  harbor.before = () => {}
  await laptop.context.close()
  await page.keyboard.press('Escape')
  await expect(button('Import')).toBeFocused()
  await expect.poll(() => harbor.files()).toEqual(['Map.md', 'files/port.png'])
  await pick()
  // A reload can drop the last request. Release the preview when the phone reconnects.
  await device.readyOffline()
  harbor.cut()
  await page.reload()
  await expect(page.locator('.sync')).toContainText('No connection')
  harbor.wire = 'fine'
  await wake(page)
  await expect.poll(() => harbor.files()).toEqual(['Map.md', 'files/port.png'])
  await button('Settings').tap()
  await pick()
  const folder = page.getByRole('textbox', { name: 'New folder' })
  await folder.fill('Trip')
  expect(harbor.read('Trip/Map.md')).toBeNull()
  harbor.write('Trip/Map.md', 'Already here')
  await page.setViewportSize({ width: 667, height: 320 })
  await folder.press('Enter')
  const problem = page.getByRole('tabpanel').getByRole('alert')
  await expect(problem).toBeFocused()
  await expect(problem).toBeInViewport()
  await expect(folder).toHaveAttribute('aria-invalid', 'true')
  await expect(folder).toHaveAccessibleDescription(await problem.innerText())
  await folder.fill('Charts')
  let after: ReturnType<typeof hold>
  harbor.before = url => {
    if (url !== '/api/import') return
    // The phone may still be reading Trip/Map.md. Only lose the confirmation.
    harbor.wire = 'lose answers'
    after = hold(harbor, '/api/notes')
  }
  await button('Import').tap()
  await expect(button('Check import')).toBeVisible()
  await expect(page.locator('.sync')).toHaveText('Getting notes') // the folder can already be on the server
  harbor.wire = 'fine'
  after!.go()
  await expect(problem).toBeFocused()
  await expect(folder).not.toHaveAttribute('aria-invalid', 'true')
  await button('Check import').tap()
  await expect(page.getByText('Imported into Charts.')).toBeFocused()
  expect(harbor.read('Trip/Map.md')).toBe('Already here')
  expect(harbor.read('Charts/Map.md')).toBe(harbor.read('Map.md'))
  expect(readFileSync(join(harbor.notes, 'Charts/files/port.png'))).toEqual(readFileSync(join(harbor.notes, 'files/port.png')))
  expect(harbor.files()).toHaveLength(5)
  await button('Show notes').tap()
  await expect(row(page, 'Charts')).toBeVisible()
})

test('the address an agent gets opens that note, also for a log', async ({ harbor }) => {
  const key = harbor.agent('pilot'), path = 'Pläne & Karten/Plan 50% + #3?.md'
  const link = async (tool: string, args: object) => String(await harbor.use(key, tool, args)).split('\n').at(-1)!
  const note = await link('write', { path, text: 'The first draft.' })
  expect(note).toBe(harbor.url + '/note/Pl%C3%A4ne%20%26%20Karten/Plan%2050%25%20%2B%20%233%3F.md')
  expect(await link('edit', { path, append: 'Meet at noon.' })).toBe(note)
  const log = await link('write', { text: 'The tide is in.' })
  const { page } = await harbor.signedIn(note)
  await expect(page.locator('article')).toContainText('Meet at noon.')
  await page.goto(log)
  await expect(page.locator('article')).toHaveText('The tide is in.')
  await holdNotes(page)
  await page.reload()
  await expect(page.locator('article')).toHaveText('The tide is in.') // before the rest of the notebook
  await readAll(page)
})

test('an agent gets a key, changes a note, and is removed', async ({ harbor }) => {
  writeSample(harbor.notes)
  const { page } = await harbor.signedIn()
  const panel = page.getByRole('dialog')
  const agents = async () => {
    await page.getByRole('button', { name: 'Settings' }).first().click()
    await page.getByRole('tab', { name: 'Agents' }).click()
  }
  await agents()
  await expect(panel).toContainText('No agent can use your notes yet.')
  await expect(panel).toContainText('Nothing yet.')
  await panel.getByRole('button', { name: 'Add an agent…' }).click()
  await page.keyboard.type('pilot')
  await panel.getByLabel('Your access key').fill(harbor.key)
  await page.keyboard.press('Enter')
  // Nothing is chosen for the owner that would give more than reading.
  await expect(panel.getByRole('alert')).toHaveText('Choose which notes it can use.')
  await expect(panel.getByRole('radio', { name: 'Only read' })).toBeChecked()
  await panel.getByRole('radio', { name: 'Read and change' }).check()
  await panel.getByRole('radio', { name: 'Only some folders' }).check()
  await panel.getByRole('button', { name: 'Projects', exact: true }).click()
  await panel.getByLabel('Your access key').fill('wrong')
  await page.keyboard.press('Enter')
  await expect(panel.getByRole('alert')).toHaveText('That is not the access key.')
  await panel.getByLabel('Your access key').fill(harbor.key)
  await page.keyboard.press('Enter')
  await expect(panel.getByRole('heading', { level: 2 })).toHaveText('The key for pilot')
  const key = (await panel.locator('code').textContent())!
  await page.evaluate(() => { navigator.clipboard.writeText = async text => { document.title = text } })
  await panel.getByRole('button', { name: 'Copy for Claude Code' }).click()
  await expect(page).toHaveTitle(`claude mcp add --transport http logbook ${harbor.url}/mcp --header "Authorization: Bearer ${key}"`)
  await expect(panel.getByRole('button', { name: 'Copied' })).toHaveCount(1)
  await panel.getByRole('button', { name: 'Copy for Codex' }).click()
  await expect(page).toHaveTitle(`[mcp_servers.logbook] url = "${harbor.url}/mcp" http_headers = { Authorization = "Bearer ${key}" }`)
  await panel.getByRole('button', { name: 'Copy as JSON for others' }).click()
  await expect.poll(async () => JSON.parse(await page.title())).toEqual({ mcpServers: { logbook: { type: 'http', url: harbor.url + '/mcp', headers: { Authorization: 'Bearer ' + key } } } })
  await panel.getByRole('button', { name: 'Close' }).click()
  await expect(page.locator('body')).not.toContainText(key)
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, location.href, history.state]))).not.toContain(key)

  expect(await harbor.use(key, 'write', { path: 'Projects/Draft.md', text: '# Plan\n\nFrom the pilot.\n' })).toContain('Saved')
  expect(await harbor.use(key, 'move', { from: 'Projects/Draft.md', to: 'Projects/Plan.md' })).toContain('Moved')
  expect(await harbor.use(key, 'write', { path: 'Garden/Plan.md', text: 'x' })).toContain('You can use only these folders: ["Projects"].')
  expect(await harbor.use(key, 'write', { path: 'Projects/Old.md', text: 'x' })).toContain('Saved')
  expect(await harbor.discard(key, 'Projects/Old.md')).toContain('Moved to trash')
  const [, secret, to] = /Bearer (\w+)' '(\S+)'$/.exec(await harbor.use(key, 'add', { name: 'Pier.pdf', size: 6 }) as string)!
  const put = () => fetch(to, { method: 'PUT', headers: { Authorization: 'Bearer ' + secret }, body: '%PDF-1' })
  const link = /\[\[(.+)\]\]/.exec(await (await put()).text())![1]
  expect((await put()).status).toBe(403) // it works once
  expect(harbor.read(`Projects/assets/${link}`)).toBe('%PDF-1')
  await agents()
  await expect(panel.locator('li')).toContainText(/pilot.*Can read and change Projects\. Last used/)
  await expect(panel.locator('.row .place')).toHaveText(['File added by pilot, Projects/assets', 'Moved to the trash by pilot, Projects', 'Written by pilot, Projects',
    'Moved by pilot from Projects/Draft.md to Projects/Plan.md', 'Written by pilot, Projects'])
  await expect.poll(async () => (await kept(page)).filter(path => path.startsWith('Projects/'))).toEqual(['Projects/Crew.md', 'Projects/Harbor.md', 'Projects/Plan.md'])
  const [tab] = await Promise.all([page.waitForEvent('popup'), panel.locator('.row', { hasText: link }).click()])
  await tab.close()
  await panel.locator('.row', { hasText: 'Plan' }).click()
  await expect(field(page)).toHaveValue('# Plan\n\nFrom the pilot.')
  await expect(page.locator('main > header .path')).toHaveText('Projects/Plan.md')
  await agents()
  await panel.locator('.row', { hasText: 'Old' }).first().click()
  await expect(panel.getByRole('tab', { selected: true })).toHaveText('Trash')
  await panel.getByRole('button', { name: 'Close' }).click()

  // One note tells every agent what it should know, also one that gets only some folders.
  await agents()
  await panel.getByRole('button', { name: 'Write this note' }).click()
  await page.keyboard.type('Call me Ada.')
  await expect.poll(() => harbor.read('For my agents.md')).toMatch(/## Who I am\n\nCall me Ada\.\n\n## Where/)
  expect(await harbor.use(key, 'read', { paths: ['For my agents.md'] })).toContain('Call me Ada.')
  await page.keyboard.press('Alt+ArrowDown')
  await agents()
  await panel.getByRole('button', { name: 'Open this note' }).click()
  await expect(page.locator('main > header .path')).toHaveText('For my agents.md')

  // The history opens at what the owner had written, not at the last step of the agent.
  const file = 'Projects/Harbor.md', mine = harbor.read(file)!
  expect(await harbor.use(key, 'edit', { path: file, edits: [{ find: 'at dusk', replace: 'at dawn' }] })).toContain('Changed')
  expect(await harbor.use(key, 'edit', { path: file, append: 'Fog.' })).toContain('Changed')
  const theirs = harbor.read(file)
  await agents()
  await panel.locator('.row', { hasText: 'Harbor' }).last().click()
  const past = page.getByRole('dialog', { name: 'History of Harbor' })
  await expect(past.getByRole('radio').nth(2)).toBeChecked()
  await expect(past.locator('b')).toHaveText(['dusk', 'dawn'])
  await past.getByRole('button', { name: 'Bring this version back' }).click()
  await expect(past).toHaveCount(0)
  expect(harbor.read(file)).toBe(mine)
  // Undo leaves alone what was written since.
  await page.keyboard.press('Control+e')
  await page.keyboard.type('Bring a torch. ')
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click()
  await expect(page.locator('main > header .path')).toHaveText('Projects/Harbor-2.md')
  await expect.poll(() => [harbor.read(file), harbor.read('Projects/Harbor-2.md')]).toEqual([expect.stringContaining('Bring a torch. '), theirs])

  await agents()
  await panel.getByRole('button', { name: 'Remove pilot' }).click()
  await panel.getByRole('button', { name: 'Cancel' }).click()
  expect(await harbor.use(key, 'read', { paths: ['Projects/Plan.md'] })).toMatch(/ -0[23]:30, .*From the pilot\./s) // the hour that this device shows
  await panel.getByRole('button', { name: 'Remove pilot' }).click()
  await panel.getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(panel).toContainText('No agent can use your notes yet.')
  await expect(panel.locator('.row')).toHaveCount(7)
  expect(await harbor.use(key, 'read', { paths: ['Projects/Plan.md'] })).toBe(401)

  await page.keyboard.press('Escape')
  harbor.wire = 'cut'
  await agents()
  await expect(panel.getByRole('alert')).toHaveText('The server does not answer. This needs a connection, so try again later.')
  harbor.wire = 'fine'
  await panel.getByRole('button', { name: 'Try again' }).click()
  await expect(panel).toContainText('Written by pilot')
})

test('About links to the releases and the commit the server was built from', async ({ harbor }) => {
  const laptop = await harbor.device()
  const notes = laptop.page.waitForResponse(one => one.url().endsWith('/api/notes') && one.ok())
  const page = await laptop.signIn()
  const { 'x-logbook-version': running, 'x-logbook-commit': commit } = (await notes).headers()
  // Between releases Go also puts the start of the commit in the version.
  const prefix = /-([0-9a-f]{12})(?:\+dirty)?$/.exec(running)?.[1]
  if (prefix) expect(commit?.slice(0, 12)).toBe(prefix)
  await page.keyboard.press('Control+,')
  const about = page.getByRole('heading', { name: 'About' }).locator('..')
  const links = about.getByRole('link')
  const version = /^(Logbook v\d+\.\d+\.\d+|Development build)$/
  const short = commit?.slice(0, 8)
  await expect(links).toHaveText([version, ...(short ? [short] : []), 'Website', 'Source code'])
  await expect(links.first()).toHaveAttribute('href', 'https://github.com/starbayhq/logbook/releases')
  if (short) await expect(about.getByRole('link', { name: 'Commit ' + short })).toHaveAttribute('href', 'https://github.com/starbayhq/logbook/commit/' + commit)
  if (running.endsWith('+dirty')) await expect(about).toContainText('+ local changes')
})

test('the sections of the settings do one thing at a time, and nothing once they are closed', async ({ harbor }) => {
  harbor.write('Old/Plan.md', 'old plan\n')
  harbor.write('Projects/Harbor.md', 'x\n')
  harbor.agent('one')
  await harbor.use(harbor.agent('two'), 'trash', { path: 'Old', notes: 1 })
  const { page } = await harbor.signedIn()
  const panel = page.getByRole('dialog')
  const toast = page.locator('.toast')
  const open = async (section: string) => {
    if (!await panel.isVisible()) await page.keyboard.press('Control+,')
    await panel.getByRole('tab', { name: section }).click()
  }
  const NO_ANSWER = 'The server does not answer. This needs a connection, so try again later.'

  // Pressed twice, it is asked for once.
  await open('Agents')
  await panel.getByRole('button', { name: 'Remove one' }).click()
  const removing = hold(harbor, '/api/agents/remove')
  await panel.getByRole('button', { name: 'Remove', exact: true }).evaluate((node: HTMLButtonElement) => { node.click(); node.click() })
  await expect.poll(removing.count).toBe(1)
  await expect(panel.getByRole('button', { name: 'Remove', exact: true })).toBeDisabled()
  removing.go()
  await expect(panel.locator('li .title')).toHaveText(['two'])
  expect(removing.count()).toBe(1)

  // The key of a new agent comes when its section is closed. It is shown nowhere.
  await panel.getByRole('button', { name: 'Add an agent…' }).click()
  await panel.getByLabel('Name', { exact: true }).fill('late')
  await panel.getByRole('radio', { name: 'All notes' }).check()
  await panel.getByLabel('Your access key').fill(harbor.key)
  const adding = hold(harbor, '/api/agents')
  const answer = page.waitForResponse(one => one.url().endsWith('/api/agents') && one.request().method() === 'POST')
  await page.keyboard.press('Enter')
  await expect.poll(adding.count).toBe(1)
  await open('General')
  adding.go()
  const { key } = await (await answer).json()
  await open('Agents')
  await expect(panel.locator('li', { hasText: 'late' })).toContainText('Can only read all notes.')
  expect(await page.content()).not.toContain(key)

  // What was pressed did not work. That is said where it was pressed, or in the window if the section is closed.
  await open('Trash')
  await panel.locator('.row', { hasText: 'Old' }).click()
  await expect(panel.locator('.row')).toHaveText(/Plan/)
  harbor.wire = 'cut'
  const back = panel.getByRole('button', { name: 'Take back the whole folder' })
  await back.click()
  await expect(panel.getByRole('alert')).toHaveText(NO_ANSWER)
  await expect(panel.locator('.list').getByRole('alert')).toHaveCount(0) // which can be long
  harbor.wire = 'fine'
  const taking = hold(harbor, '/api/folder/restore')
  await back.click()
  await expect.poll(taking.count).toBe(1)
  await panel.getByRole('button', { name: 'Close' }).click()
  harbor.wire = 'lose answers'
  taking.go()
  await expect(toast).toHaveText(NO_ANSWER)
  harbor.wire = 'fine'
})

test('signing out without a connection still ends the session', async ({ harbor }) => {
  writeSample(harbor.notes)
  const { laptop, page } = await harbor.signedIn()
  await laptop.readyOffline()
  harbor.cut() // Chrome's own offline mode lets some requests of a closing page through
  await toSignOut(page)
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await expect(page.locator('main')).toContainText('There is no connection')
  expect((await laptop.context.cookies()).map(cookie => cookie.name).sort()).toEqual(['logbook_files', 'logbook_save'])

  harbor.wire = 'fine'
  await expect(page.locator('main')).toContainText('Enter the access key once', { timeout: 20_000 })
  await expect.poll(async () => (await laptop.context.cookies()).length).toBe(0)
  await expect(page.locator('.row')).toHaveCount(0)
  await laptop.signIn()
})

test('signing out always tells what would be lost', async ({ harbor }) => {
  const { laptop, page } = await harbor.signedIn()
  await laptop.readyOffline()
  const start = page.getByRole('button', { name: 'Sign out…' }), sure = page.getByRole('button', { name: 'Sign out', exact: true })
  harbor.cut()
  await page.keyboard.type('Only here')
  await expect(status(page)).toHaveText('Saved on device')
  await newNote(page)
  await holdNotes(page)
  await page.reload()
  await page.getByRole('button', { name: 'Settings' }).click()
  // It does not know yet what is here.
  await expect(page.getByRole('dialog')).toContainText('Reading the notes on this device')
  await expect(start).toBeDisabled()
  await readAll(page)
  await start.click()
  await expect(page.getByRole('dialog')).toContainText('1 note is not on the server yet and would be lost.')

  // Another window keeps one more, and this one does not hear of it.
  const other = await laptop.window('/log/new')
  await other.evaluate(() => { BroadcastChannel.prototype.postMessage = () => {} })
  await field(other).fill('Also only here')
  await expect(status(other)).toHaveText('Saved on device')
  await expect.poll(() => kept(other)).toHaveLength(2)
  await page.bringToFront()
  await page.clock.install()
  await signOutAndWait(page, other)
  await page.clock.fastForward(3000)
  await expect(page.getByRole('dialog')).toContainText('2 notes are not on the server yet and would be lost.')
  await expect(page.getByRole('dialog')).toContainText('could not read everything')
  await page.clock.fastForward(1000)
  await expect(sure).toBeEnabled()
  await signOutAndWait(page, other)
  await page.clock.fastForward(3000)
  for (const one of [page, other]) await expect(one.getByLabel('Access key')).toBeVisible()
})

/** Two windows of a device that has no connection any more. */
async function apart(harbor: Harbor) {
  harbor.write(ENTRY, 'before\n')
  const { laptop, page } = await harbor.signedIn()
  await laptop.readyOffline()
  harbor.cut()
  const other = await laptop.window()
  await expect(field(other)).toHaveValue('before')
  return { laptop, page, other }
}

for (const closed of [true, false]) test(`signing out tells of words that ${closed ? 'a closed window could not write' : 'no place on this device had room for'}`, async ({ harbor }) => {
  const { page, other } = await apart(harbor)
  const words = closed ? 'last words' : 'last words '.repeat(2000)
  await other.evaluate(closed => {
    IDBObjectStore.prototype.put = () => { throw new DOMException('No room', 'QuotaExceededError') }
    for (let size = closed ? 0 : 5 << 20; size >= 1000;) try { localStorage.setItem('other', (localStorage.getItem('other') ?? '') + 'x'.repeat(size)) } catch { size /= 2 }
  }, closed)
  await field(other).fill(words)
  await expect(status(other)).toHaveText('Not saved')
  if (closed) await other.close()
  await toSignOut(page)
  await expect(page.getByRole('dialog')).toContainText('Every note is on the server.') // as far as this window knows
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('1 note is not on the server yet and would be lost.')
  await page.getByRole('button', { name: 'Cancel' }).click()
  if (!closed) await expect(field(other)).toHaveValue(words)
  await page.keyboard.press('Escape')
  await expect(field(page)).toHaveValue(words)
  harbor.wire = 'fine'
  await wake(page)
  await expect.poll(() => harbor.read(ENTRY), { timeout: 20_000 }).toBe(words + '\n')
  expect(harbor.files()).toHaveLength(1)
})

/** Keep the other window's reply in transit until the test delivers it. */
async function signOutAndWait(page: Page, other: Page) {
  const reply = await other.evaluateHandle(() => {
    const { postMessage } = BroadcastChannel.prototype
    const reply = Promise.withResolvers<() => void>()
    BroadcastChannel.prototype.postMessage = function (data) {
      if (!data.typed) return postMessage.call(this, data)
      BroadcastChannel.prototype.postMessage = postMessage
      reply.resolve(() => postMessage.call(this, data))
    }
    return reply
  })
  await page.getByRole('button', { name: 'Sign out', exact: true }).press('Enter')
  await reply.evaluate(async reply => { await reply.promise })
  return () => reply.evaluate(async reply => (await reply.promise)())
}

for (const [what, busy] of [['waits for a window that is busy', 1500], ['tells of a window that does not answer', 6000]] as const) test('signing out ' + what, async ({ harbor }) => {
  const { page, other } = await apart(harbor)
  await toSignOut(page)
  // The other window has words that it did not write yet.
  await page.clock.install()
  await stopClock(page)
  await field(other).evaluate((field: HTMLTextAreaElement) => {
    field.value = 'last words'
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const answer = await signOutAndWait(page, other)
  await page.clock.fastForward(busy)
  if (busy < 3000) await answer()
  await expect(page.getByRole('dialog')).toContainText(busy > 3000 ? 'could not read everything on this device or in its other windows' : '1 note is not on the server yet and would be lost.')
})

test('signing out works when this device has no room to write that down, also without a connection', async ({ harbor }) => {
  const { laptop, page } = await harbor.signedIn()
  await laptop.readyOffline()
  await page.evaluate(() => {
    let size = 5 << 20
    while (size >= 1) try { localStorage.setItem('other', (localStorage.getItem('other') ?? '') + 'x'.repeat(size)) } catch { size = Math.floor(size / 2) }
  })
  harbor.cut()
  await toSignOut(page)
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await expect(page.getByLabel('Access key')).toBeVisible()
  harbor.wire = 'fine'
  await page.reload()
  await expect(page.getByLabel('Access key')).toBeVisible()
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter(key => /session|leaving/.test(key)))).toEqual([])
})

test('signing out asks again if words are newer than what was told', async ({ harbor }) => {
  const { page, other } = await apart(harbor)
  await field(other).fill('a draft')
  await expect(status(other)).toHaveText('Saved on device')
  await other.evaluate(() => { IDBObjectStore.prototype.put = () => { throw new DOMException('No room', 'QuotaExceededError') } })
  await field(other).fill('a draft and the last words')
  await expect(status(other)).toHaveText('Not saved')
  const dialog = page.getByRole('dialog')
  const downloaded = async () => {
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download it' }).click()])
    return readFileSync(await download.path(), 'utf8')
  }
  await toSignOut(page)
  await expect(dialog).toContainText('1 note is not on the server yet and would be lost.')
  expect(await downloaded()).not.toContain('the last words')
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await expect(dialog).toContainText('1 note is not on the server yet and would be lost. Some of it is newer than a moment ago.')
  expect(await downloaded()).toContain('a draft and the last words')
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await expect(page.getByLabel('Access key')).toBeVisible()
})

async function twice(button: Locator, position?: { x: number; y: number }) {
  const page = button.page()
  // The second click is on whatever is there then. The page makes it, as a slow machine could bring one of the mouse too late.
  await page.evaluate(() => Object.assign(window, { twice: new Promise<void>(done => addEventListener('click', ({ clientX, clientY }) => setTimeout(() => {
    (document.elementFromPoint(clientX, clientY) as HTMLElement).click()
    done()
  }, 150), { once: true, capture: true })) }))
  await button.click({ position })
  await page.evaluate(() => (window as unknown as { twice: Promise<void> }).twice)
}

test('a double click or Enter twice does not say yes to what nobody has read yet', async ({ harbor }) => {
  const { page, other } = await apart(harbor)
  await other.clock.install()
  const write = async (text: string) => {
    await field(other).fill(text)
    await other.clock.fastForward(500)
    await expect(status(other)).toHaveText('Saved on device')
  }
  await write('a draft')
  const dialog = page.getByRole('dialog'), out = page.getByRole('button', { name: 'Sign out', exact: true })
  await page.bringToFront()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Sign out…' }).dblclick()
  await expect(dialog).toContainText('1 note is not on the server yet and would be lost.')
  await write('a newer draft')
  await twice(out)
  await expect(dialog).toContainText('Some of it is newer than a moment ago.')
  await write('one more')
  await expect(out).toBeEnabled()
  await out.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await expect(page.getByRole('button', { name: 'Cancel' })).toHaveAccessibleDescription(/Some of it is newer than a moment ago/)
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'Sign out…' }).click()
  // What was downloaded is what they know of. After Undo it is something else again.
  await write('another one')
  await expect(field(page)).toHaveValue('another one') // or it downloads the one before
  await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download it' }).click()])
  await expect(dialog).not.toContainText('newer')
  await write('a newer draft')
  await out.click()
  await expect(dialog).toContainText('Some of it is newer than a moment ago.')
  await page.getByRole('button', { name: 'Cancel' }).click()
  await page.keyboard.press('Escape')
  await expect(field(page)).toHaveValue('a newer draft')
})

test('a double click on a phone only asks', async ({ harbor }) => {
  const { page } = await harbor.onPhone('/')
  await page.getByRole('button', { name: 'Settings' }).click()
  await twice(page.getByRole('button', { name: 'Sign out…' }), { x: 9, y: 9 })
  await expect(page.getByRole('dialog')).toContainText('Every note is on the server.')
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible()
})

test('Cancel and Escape still stop signing out while it waits for another window', async ({ harbor }) => {
  harbor.write(ENTRY, 'before\n')
  const { laptop, page } = await harbor.signedIn()
  const other = await laptop.window()
  await expect(field(other)).toHaveValue('before')
  for (const how of ['Cancel', 'Escape']) {
    await toSignOut(page)
    const answer = await signOutAndWait(page, other)
    if (how === 'Cancel') await page.getByRole('button', { name: 'Cancel' }).press('Enter')
    else await page.keyboard.press('Escape')
    await page.keyboard.press('Escape') // and out of the settings
    await answer()
    await field(page).fill('on after ' + how)
    await expect.poll(() => harbor.read(ENTRY)).toBe(`on after ${how}\n`)
    await expect(field(page)).toHaveValue('on after ' + how)
  }
})

test('signing out says so if this device cannot tell what would be lost', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  await page.evaluate(() => { localStorage.setItem('logbook.left.x', 'no JSON') })
  await toSignOut(page)
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('Logbook could not read everything on this device or in its other windows, so more may be lost.')
  await expect(page.getByRole('dialog')).not.toContainText('Every note is on the server.')
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await expect(page.getByLabel('Access key')).toBeVisible()
  expect(await page.evaluate(() => Object.keys(localStorage))).not.toContain('logbook.left.x')
})

test('signing out in one window empties the other, also if the server does not answer', async ({ harbor }) => {
  harbor.write(ENTRY, 'private')
  const { laptop, page } = await harbor.signedIn()
  const other = await laptop.window()
  await expect(field(other)).toHaveValue('private')
  const { asked } = hold(harbor, '/api/session') // nothing ever comes back
  // The other window still tells of a change while this one erases everything.
  await page.evaluate(() => {
    const { deleteDatabase } = IDBFactory.prototype
    IDBFactory.prototype.deleteDatabase = function (name) {
      new BroadcastChannel('logbook').postMessage({ ids: ['x'] })
      return deleteDatabase.call(this, name)
    }
  })
  await toSignOut(page)
  // From here on, everything is erased. What was typed before that would be asked about.
  await Promise.all([asked, page.getByRole('button', { name: 'Sign out', exact: true }).click()])
  await other.keyboard.type(' and more')
  for (const one of [page, other]) {
    await expect(one.getByLabel('Access key')).toBeVisible()
    await expect(field(one)).toHaveCount(0)
  }
  await page.waitForTimeout(500) // longer than a letter waits to be written
  expect(await kept(page)).toEqual([])
  expect(await page.evaluate(() => Object.values(localStorage).join())).not.toContain('private')
})

test('signing in again before the server has ended the last session', async ({ harbor }) => {
  harbor.write(ENTRY, 'private')
  const { page } = await harbor.signedIn()
  const late = hold(harbor, '/api/session')
  await toSignOut(page)
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  // The sign-in page asks again. WebKit can also repeat the request while navigating.
  await page.getByLabel('Access key').fill(harbor.key)
  await page.waitForFunction(async () => (await navigator.locks.query()).held?.some(lock => lock.name === 'logbook.sync'))
  await expect.poll(late.count).toBeGreaterThanOrEqual(2)
  harbor.before = undefined
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => localStorage.getItem('logbook.leaving'))).toBe(null)
  late.go()
  await expect(field(page)).toHaveValue('private')
  await expect(page.locator('.sync')).toHaveText('Synced')
})

test('a sign-out leaves nothing, also if the browser is closed in the middle of it', async ({ persistent: harbor }) => {
  harbor.write(ENTRY, 'private words\n')
  let laptop = await harbor.device()
  const page = await laptop.signIn()
  await expect(field(page)).toHaveValue('private words')
  // The other window answers the draft check but never closes its database.
  await laptop.context.addInitScript(() => {
    Object.defineProperty(IDBDatabase.prototype, 'onversionchange', { set() {} })
  })
  const other = await laptop.window()
  await expect(other.locator('.sync')).toHaveText('Synced')
  await toSignOut(page)
  const secret = await page.evaluate(() => {
    const erase = IDBFactory.prototype.deleteDatabase
    IDBFactory.prototype.deleteDatabase = function (name) {
      const request = erase.call(this, name)
      request.onblocked = () => Object.assign(window, { blocked: true })
      return request
    }
    return JSON.parse(localStorage.getItem('logbook.session')!).secret as string
  })
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await page.waitForFunction(() => 'blocked' in window)
  await expect.poll(async () => (await fetch(harbor.url + '/api/notes', { headers: { Authorization: 'Bearer ' + secret } })).status).toBe(401)
  await laptop.killed()

  laptop = await harbor.device()
  await laptop.page.goto('/')
  await expect(laptop.page.getByLabel('Access key')).toBeVisible()
  await expect(laptop.page.getByText('private words')).toHaveCount(0)
  expect(await kept(laptop.page)).toEqual([])
  await laptop.signIn()
  await expect(field(laptop.page)).toHaveValue('private words')
})

test('what a closed window left does not take the place of what is typed at that moment', async ({ harbor }) => {
  harbor.write(ENTRY, 'start\n')
  const { laptop, page } = await harbor.signedIn()
  const other = await laptop.window()
  await expect(field(other)).toHaveValue('start')
  // The other window is closed right after the last letter, before that is written.
  await other.evaluate(() => {
    const box = document.querySelector('textarea')!
    box.value = 'start and old words'
    box.dispatchEvent(new InputEvent('input', { bubbles: true }))
    IDBObjectStore.prototype.put = () => { throw new DOMException('Gone', 'AbortError') }
    dispatchEvent(new Event('pagehide'))
  })
  await other.close()
  await field(page).press('Control+End')
  await page.keyboard.type(' and many new words')
  await expect(status(page)).toHaveText('Synced')
  // A window that hangs is waited for. Meanwhile the owner changes their mind, and goes on writing.
  await page.evaluate(() => { void navigator.locks.request('logbook.left.hangs', () => new Promise(() => {})) })
  await toSignOut(page)
  await page.clock.install()
  await stopClock(page) // or a slow test would be too late for the letter below
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.evaluate(() => { // the next letter comes while what is left is compared with the note
    const { transaction } = IDBDatabase.prototype
    IDBDatabase.prototype.transaction = function (...args) {
      if (args[1] === 'readonly' && Object.keys(localStorage).some(key => key.startsWith('logbook.left.') && localStorage.getItem(key)!.includes('old words'))) {
        IDBDatabase.prototype.transaction = transaction
        queueMicrotask(() => {
          const box = document.querySelector('textarea')!
          box.value += '!'
          box.dispatchEvent(new InputEvent('input', { bubbles: true }))
        })
      }
      return transaction.apply(this, args)
    }
  })
  await page.clock.resume()
  await page.clock.fastForward(3000)
  await expect(field(page)).toHaveValue('start and many new words!')
  await expect(status(page)).toHaveText('Synced')
  expect(harbor.read(ENTRY)).toBe('start and many new words!\n')
})

test('a damaged session only asks for the key again', async ({ harbor }) => {
  harbor.write(ENTRY, '![[pier.png]]')
  const { laptop, page } = await harbor.signedIn()
  for (const damaged of ['{"secret":', 'null']) {
    await page.evaluate(text => localStorage.setItem('logbook.session', text), damaged)
    await page.reload()
    await expect(page.locator('.sync')).toContainText('Signed out')
    await page.keyboard.press('Control+e')
    await expect(page.locator('article')).toContainText('pier.png')
    await toSignOut(page)
    await page.getByRole('button', { name: 'Sign out', exact: true }).click()
    await page.waitForURL('/')
    await laptop.signIn()
  }
})

test('there is always a note to show', async ({ harbor }) => {
  writeSample(harbor.notes)
  const { page } = await harbor.signedIn('/note/Projects/Crew.md') // a link, before this device had any note
  const open = page.locator('main > header .path')
  await expect(open).toHaveText('Projects/Crew.md')
  await page.goto('/note/Garden/Crew.md') // from before it was moved
  await expect(page.locator('.toast')).toHaveText('There is no note at Garden/Crew.md. This one has the same name.')
  await expect(open).toHaveText('Projects/Crew.md')
  await row(page, 'Projects').click() // closes the folder
  await expect(names(page)).toHaveText(['Garden', 'Letters', 'Logs', 'Projects', 'Logbook'])
  await command(page, 'd')
  await expect(page.getByText('Moved to trash')).toBeVisible()
  await expect(open).toHaveText(/^Logs\//) // the latest one
  await expect(field(page)).not.toHaveValue('')
  await page.goto('/note/Projects/Crew.md#Names')
  await expect(page.locator('.toast')).toHaveText('There is no note at Projects/Crew.md.')
  await expect(open).toHaveText(/^Logs\//)
  harbor.write('Projects/Dues.csv', 'Köln,3\n')
  const download = page.waitForEvent('download')
  await page.goto('/note/Projects/Dues.csv')
  expect((await download).suggestedFilename()).toBe('Dues.csv')
  await expect(open).toHaveText(/^Logs\//)
  const latest = (await open.textContent())!
  await command(page, 'u')
  await page.locator('.toast').hover() // or it goes after 8 seconds
  await harbor.discard(harbor.agent('codex'), latest)
  await expect(page.locator('.toast')).toHaveText(`Pinned to the top of the list. There is no note at ${latest}.Undo`)
})

test('the keys in the folders', async ({ harbor }) => {
  writeSample(harbor.notes)
  const { page } = await harbor.signedIn()
  await command(page, 'o')
  await page.getByRole('button', { name: 'Latest first' }).press('Tab')
  await expect(row(page, 'Garden')).toBeFocused() // the open log is in a closed folder
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown')
  await expect(row(page, 'Projects')).toBeFocused()
  // It is closed at first, and open before the second Right.
  for (const [key, count] of [['ArrowLeft', 5], ['ArrowRight', 7], ['ArrowRight', 7], ['ArrowLeft', 5], ['Enter', 7]] as const) {
    await page.keyboard.press(key)
    await expect(page.locator('.row')).toHaveCount(count)
  }
  await expect(row(page, 'Projects')).toBeFocused()

  // Up and down go through the notes in the order they are seen.
  for (const name of ['Crew', 'Harbor', 'Logbook']) {
    await page.keyboard.press('ArrowDown')
    await expect(page.locator('.row[aria-current]')).toHaveText(name)
    await expect(page.locator('.row[aria-current]')).toBeFocused()
  }
  await page.keyboard.press('Alt+ArrowUp')
  await expect(field(page)).toHaveValue(/# Harbor/)
  await page.getByRole('button', { name: 'Latest first' }).press('Tab')
  await expect(row(page, 'Harbor')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Actions for Harbor' })).toBeFocused()
  await page.keyboard.press('Alt+ArrowDown') // the keys go along, or Delete would hit Harbor
  await expect(page.locator('.row[aria-current]')).toHaveText('Logbook')
  await expect(page.locator('.row[aria-current]')).toBeFocused()
  await page.keyboard.press('Alt+ArrowUp')
  for (let i = 0; i < 2; i++) await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: 'Settings' })).toBeFocused()
  await command(page, 'd')
  await expect(page.locator('.row[aria-current]')).toHaveText('Logbook')
})

test('a note can be left before its preview is there', async ({ harbor }) => {
  writeSample(harbor.notes)
  const laptop = await harbor.device('laptop', { serviceWorkers: 'block' })
  const page = await laptop.signIn()
  const { promise: held, resolve: go } = Promise.withResolvers<void>()
  await page.route(/assets\/(preview|Tasks)-.*\.(?:js|css)/, async route => { await held; await route.continue() })
  const asked = page.waitForRequest(/assets\/preview-.*\.js/)
  await page.goto('/note/Projects/Crew.md')
  await asked
  await page.keyboard.press('Control+Shift+o')
  await expect(field(page)).toBeFocused()
  // Escape also leaves a dialog that is still on its way. The next command belongs to Search.
  const tasks = page.waitForRequest(/assets\/Tasks-.*\.(?:js|css)/)
  await command(page, 'x')
  await tasks
  await page.keyboard.press('Escape')
  await command(page, 'f')
  await page.keyboard.type('c') // with the stylesheet still on its way, WebKit once wrote this into the note
  const search = page.getByRole('searchbox', { name: 'Search' })
  await expect(search).toBeFocused()
  await expect(search).toHaveValue('c')
  await expect(field(page)).toHaveValue('')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  const came = page.waitForResponse(/assets\/preview-.*\.js/)
  go()
  await (await came).finished()
  await page.keyboard.type('New')
  await expect(status(page)).toHaveText('Synced')
  await row(page, 'Crew').click()
  await expect(page.getByRole('article')).toBeVisible()

  // While History loads, a sync opens a different note.
  const past = Promise.withResolvers<void>()
  await page.route(/assets\/History-.*\.js/, async route => { await past.promise; await route.continue() })
  const history = page.waitForRequest(/assets\/History-.*\.js/)
  await command(page, 'y')
  await history
  rmSync(join(harbor.notes, 'Projects/Crew.md'))
  await wake(page)
  await expect(row(page, 'Crew')).toHaveCount(0)
  await expect(page.locator('.sync')).toHaveText('Synced')
  // The list can be up to date before the next note opens.
  await expect(page.getByRole('article')).toHaveText('New')
  past.resolve()
  await expect(page.locator('.toast')).toHaveText('The note you chose is no longer open.')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('a note that is shown in another one changes there too', async ({ harbor }) => {
  harbor.write('Home.md', '![[Gate]]\n\n> [!note]- More\n> inside\n')
  harbor.write('Gate.md', 'Open at dawn\n')
  const other = '2026-12-01-080000.md'
  harbor.write(other, 'Else\n')
  const { laptop, page: a } = await harbor.signedIn('/note/Home.md')
  const b = await laptop.window('/note/Gate.md')
  const read = a.locator('article')
  await b.getByRole('button', { name: 'Edit', exact: true }).click()
  await expect(read.locator('.embed')).toContainText('Open at dawn')
  await a.bringToFront()
  await read.locator('summary').click()

  // An edit elsewhere leaves the callout open and the links untouched.
  const touched = await read.locator('.embed a').evaluateHandle(link => {
    let changed = false
    new MutationObserver(() => { changed = true }).observe(link, { attributes: true })
    return () => changed
  })
  harbor.write(other, 'Changed elsewhere\n')
  await wake(a)
  await expect(row(a, 'Changed elsewhere')).toBeVisible()
  expect(await touched.evaluate(check => check())).toBe(false)
  await expect(read.getByText('inside')).toBeVisible()

  await b.bringToFront()
  await field(b).fill('Closed until noon')
  await expect(read.locator('.embed')).toContainText('Closed until noon')
  await expect(read.locator('.embed')).not.toContainText('Open at dawn')
})

test('a new note goes into the folder', async ({ harbor }) => {
  writeSample(harbor.notes)
  const { page } = await harbor.signedIn()
  await page.goto('/note/Projects/Crew.md')
  const path = page.locator('main > header .path')
  const made = (folder: string) => harbor.files().filter(file => new RegExp(`^${folder}\\d{4}-\\d\\d-\\d\\d-\\d{6}(-\\d)?\\.md$`).test(file) && /^New/.test(harbor.read(file)!))
  await expect(page.locator('.row[aria-current]')).toHaveText('Crew')
  await page.keyboard.press('Control+Shift+o')
  await expect(path).toHaveText('New note in Projects') // where the open note was
  await row(page, 'Garden').click()
  await expect(path).toHaveText('New note in Garden')
  await row(page, 'Garden').click() // closed again, but the note will be seen
  await field(page).focus()
  await page.keyboard.type('New for the garden')
  await expect(page.locator('.row[aria-current]')).toHaveText(/^New for the garden/)
  await expect(status(page)).toHaveText('Synced')
  expect(made('Garden/')).toHaveLength(1)
  expect(page.url()).toContain('/note/Garden/')

  await row(page, 'Logbook').click() // a note ends what the folder began
  await page.keyboard.press('Control+Shift+o')
  await expect(path).toHaveText('New note')
  await page.keyboard.type('New at the top')
  await expect(status(page)).toHaveText('Synced')
  expect(made('')).toHaveLength(1)

  await row(page, 'Garden').click()
  await page.getByRole('button', { name: /^Logs \d/ }).click()
  await page.keyboard.press('Control+Shift+o')
  await expect(path).toHaveText('New entry')
  await page.keyboard.type('New entry')
  await expect(status(page)).toHaveText('Synced')
  expect(made('Logs/')).toHaveLength(1)
})

test('the latest notes first', async ({ harbor }) => {
  writeSample(harbor.notes)
  const { page } = await harbor.signedIn('/')
  const latest = page.getByRole('button', { name: 'Latest first' })
  await latest.click()
  await expect(latest).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.row')).toHaveCount(11)
  await expect(page.locator('.row').nth(4)).toContainText('Projects · The starship docks')
  const actions = page.getByRole('button', { name: 'Actions for Crew', exact: true })
  await row(page, 'Crew').press('Tab')
  await expect(actions).toBeFocused()
  await harbor.use(harbor.agent('mira'), 'edit', { path: 'Projects/Crew.md', append: 'At sea.' })
  await expect(page.locator('.row').first()).toContainText('Crew')
  await expect(actions).toBeFocused()
  await page.keyboard.press('F2')
  await expect(page.getByRole('textbox', { name: 'Folder and name' })).toHaveValue('Projects/Crew')
  await page.keyboard.press('Escape')
  await page.reload()
  await expect(page.locator('.row')).toHaveCount(11)
  await page.getByRole('button', { name: /^Logs \d/ }).click()
  await expect(latest).toBeHidden()
  await page.keyboard.press('Control+k')
  await expect(page.getByRole('dialog').getByRole('button', { name: /folders/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: /^Notes/ }).click()
  await command(page, 'l')
  await expect(latest).toHaveAttribute('aria-pressed', 'false')
  await expect(row(page, 'Projects')).toBeVisible()
})

test('a new match under a finger does not take the tap', async ({ harbor }) => {
  for (const name of ['North', 'South', 'West']) harbor.write(name + '.md', `# ${name}\n\nBring an extra length of rope.\n`)
  const { page } = await harbor.onPhone('/')
  await page.getByRole('searchbox').fill('rope')
  const first = page.locator('.row').first()
  const name = await first.locator('.title').innerText()
  await first.dispatchEvent('pointerdown', { pointerType: 'touch', pointerId: 2 })
  await harbor.use(harbor.agent('pilot'), 'write', { path: 'Rope.md', text: '# Rope\n' })
  await expect(first.locator('.title')).toHaveText('Rope')
  await fingerUp(first)
  await expect(page.locator('article h1')).toBeVisible()
  await expect(page.locator('article h1')).toHaveText(name)
})

test('the dots of a note removed during a tap do not open another menu', async ({ harbor }) => {
  for (const name of ['North', 'South']) harbor.write(name + '.md', `# ${name}\n`)
  const { page } = await harbor.onPhone('/')
  const dots = page.locator('li .more').first()
  await expect(dots).toHaveAccessibleName('Actions for North')
  await dots.dispatchEvent('pointerdown', { pointerType: 'touch', pointerId: 2 })
  await harbor.discard(harbor.agent('pilot'), 'North.md')
  await expect(dots).toHaveAccessibleName('Actions for South')
  await fingerUp(dots)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(dots).toBeVisible()
  await dots.tap()
  await expect(page.getByRole('dialog').locator('h2')).toHaveText('South')
})

// Chrome sends this click to the button now under the finger.
const fingerUp = (button: Locator) => button.evaluate(at => at.dispatchEvent(new PointerEvent('click', { pointerType: 'touch', pointerId: 2, bubbles: true })))

test('search excerpts follow the words and the number of matches', async ({ harbor }) => {
  for (const name of ['North', 'South', 'West']) harbor.write(name + '.md', `# ${name}\n\nBring an extra length of rope.\nMeet at the pier.\n`)
  const { page } = await harbor.signedIn('/')
  const find = page.getByRole('searchbox')
  await find.fill('rope')
  const excerpt = row(page, 'North').locator('.preview')
  await expect(excerpt).toHaveText('Bring an extra length of rope.')
  const pilot = harbor.agent('pilot')
  await harbor.use(pilot, 'write', { path: 'Rope.md', text: '# Rope\n' })
  await expect(excerpt).toContainText('…') // four matches have shorter excerpts
  await harbor.discard(pilot, 'Rope.md')
  await expect(excerpt).toHaveText('Bring an extra length of rope.')
  await find.fill('pier')
  await expect(excerpt).toHaveText('Meet at the pier.')
  await harbor.use(pilot, 'edit', { path: 'North.md', edits: [{ find: 'the pier', replace: 'the south pier' }] })
  await expect(excerpt).toHaveText('Meet at the south pier.')
})

for (const way of ['Forward', 'tapping the same row']) test(`Down scrolls the note on a phone after Back and ${way}`, async ({ harbor }) => {
  harbor.write('First.md', '# First\n\n' + 'Still on watch.\n\n'.repeat(40))
  harbor.write('Second.md', '# Second\n')
  const { page } = await harbor.onPhone('/')
  const first = row(page, 'First'), note = page.locator('article')
  await first.tap()
  await expect(note.locator('h1')).toHaveText('First')
  await page.goBack()
  await expect(first).toBeVisible()
  await expect(note).not.toBeFocused()
  if (way === 'Forward') await page.goForward()
  else await first.tap()
  await expect(note).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect.poll(() => note.evaluate(node => node.scrollTop)).toBeGreaterThan(0)
  await page.keyboard.press('Enter')
  await page.keyboard.press('z')
  await page.keyboard.press('Control+s')
  await expect.poll(() => harbor.read('First.md')).toContain('z')
  expect(harbor.read('Second.md')).toBe('# Second\n')
})

test('Back on a phone keeps the place and names in a long list of results', async ({ harbor }) => {
  for (let i = 0; i < 96; i++) harbor.write(`Trips/${i}.md`, `# Voyage ${i}${i % 2 ? ' at sea' : '\n\nStill at sea.'}\n`)
  const { device, page } = await harbor.onPhone('/')
  await page.getByRole('searchbox').fill('sea')
  const list = page.locator('nav[aria-label="Notes"]'), rows = list.locator('.row')
  await expect.poll(() => list.evaluate(node => { node.scrollTop = node.scrollHeight; return node.querySelectorAll('.row').length })).toBe(96)
  await expect(rows.last()).toBeInViewport({ ratio: 1 })
  const top = await list.evaluate(node => node.scrollTop)
  await rows.last().tap()
  await expect(page.locator('article h1')).toContainText('Voyage')
  await page.goBack()
  await expect(rows.last()).toBeInViewport({ ratio: 1 })
  expect(await list.evaluate(node => node.scrollTop)).toBe(top)
  if (!safari) {
    // Find the names that Chrome offers to a screen reader, including those far out of sight.
    const chrome = await device.context.newCDPSession(page)
    const { nodes } = await chrome.send('Accessibility.getFullAXTree')
    expect(nodes.filter(node => node.role?.value === 'button' && node.name?.value.includes('Voyage'))).toHaveLength(2 * 96)
  }
  await page.setViewportSize({ width: 393, height: 450 })
  await expect(rows.last()).toBeInViewport({ ratio: 1 })
  const height = await list.evaluate(node => { document.documentElement.style.fontSize = '24px'; return node.scrollHeight })
  await expect(rows.last()).toBeInViewport({ ratio: 1 })
  await rows.first().focus()
  await expect(rows.first()).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('ArrowDown')
  await expect(rows.nth(1)).toBeFocused()
  expect(await list.evaluate(node => node.scrollHeight)).toBe(height)
  await list.locator('.more').nth(1).tap()
  await expect(page.getByRole('dialog', { name: /Actions for Voyage/ })).toBeVisible()
})

test('a search after a long way down the list begins with few notes', async ({ harbor }) => {
  for (let i = 0; i < 500; i++) harbor.write(`Projects/note ${i}.md`, `# harbor ${i}\n`)
  const { page } = await harbor.signedIn('/')
  await page.getByRole('button', { name: 'Latest first' }).click()
  const list = page.locator('nav[aria-label="Notes"]')
  await expect.poll(() => list.evaluate(node => { node.scrollTop = node.scrollHeight; return node.querySelectorAll('.row').length })).toBeGreaterThan(400)
  await page.getByRole('button', { name: 'Hide or show the list' }).click()
  await page.keyboard.press('Control+Shift+f')
  await expect(page.getByRole('searchbox')).toBeFocused()
  expect(await list.evaluate(node => node.scrollTop)).toBeGreaterThan(0)
  await list.evaluate(node => {
    const seen = new Set()
    Object.assign(window, { seen })
    new MutationObserver(all => { for (const { addedNodes } of all) for (const one of addedNodes) if (one instanceof Element && one.matches('mark')) seen.add(one.closest('li')) }).observe(node, { childList: true, subtree: true })
  })
  await page.getByRole('searchbox').fill('harbor')
  await expect(page.locator('.found')).toHaveText('500 found')
  await expect(page.locator('.row mark').first()).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { seen: Set<Element> }).seen.size)).toBeLessThanOrEqual(160)
  expect(await list.evaluate(node => node.scrollTop)).toBe(0)
  for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowDown')
  await page.setViewportSize({ width: 960, height: 380 })
  await expect(list.locator('.row[aria-current]')).toBeInViewport({ ratio: 1 })
})

test('a closed folder shows that a note in it needs review', async ({ harbor }) => {
  writeSample(harbor.notes)
  const { page } = await harbor.signedIn()
  await page.goto('/note/Projects/Crew.md')
  await expect(page.locator('.row[aria-current]')).toHaveText('Crew')
  await page.keyboard.press('Enter')
  harbor.wire = 'cut'
  await page.keyboard.type('mine ')
  await expect(status(page)).toHaveText('Saved on device')
  await expect(row(page, 'Crew').locator('.dot')).toBeVisible()
  harbor.write('Projects/Crew.md', '# Theirs\n')
  harbor.wire = 'fine'
  await page.keyboard.press('Control+s')
  await expect(row(page, 'Crew').getByText('Needs review')).toBeVisible()
  await expect(row(page, 'Projects').getByText('Needs review')).toHaveCount(0)
  await row(page, 'Projects').click()
  await expect(row(page, 'Projects').getByText('Needs review')).toBeVisible()
})

test('a folder with 1,000 notes', async ({ harbor }) => {
  for (let i = 1; i <= 1000; i++) harbor.write(`Archive/Note ${i}.md`, `text ${i}\n`)
  const { page } = await harbor.signedIn()
  await page.goto('/note/Archive/Note%20900.md')
  await expect(page.locator('.row[aria-current]')).toHaveText('Note 900')
  await expect(page.locator('.row[aria-current]')).toBeInViewport()
  expect(await page.locator('.row').count()).toBeLessThan(200)
  await page.locator('.row[aria-current]').click()
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown')
  await expect(row(page, 'Note 903')).toBeFocused()
  await page.keyboard.press('Control+\\')
  await expect(page.locator('aside')).toBeHidden()
  await expect(page.locator('article')).toBeFocused()
  for (let i = 0; i < 40; i++) await page.keyboard.press('Alt+ArrowUp')
  await page.keyboard.press('Control+\\')
  await expect(page.locator('.row[aria-current]')).toHaveText('Note 863')
  await expect(page.locator('.row[aria-current]')).toBeInViewport()
  const list = page.getByRole('navigation', { name: 'Notes' })
  // The rows change height without the list scrolling. Keep the open note,
  // or the place the owner has scrolled to instead.
  await page.evaluate(() => { document.documentElement.style.fontSize = '32px' })
  await expect(row(page, 'Note 863')).toBeInViewport()
  await list.evaluate(node => { node.scrollTop = node.querySelector('li')!.getBoundingClientRect().height * 300 })
  await expect(row(page, 'Note 301')).toBeInViewport()
  await page.evaluate(() => { document.documentElement.style.fontSize = '' })
  await expect(row(page, 'Note 301')).toBeInViewport()
  await row(page, 'Note 301').click()
  await expect(page.locator('article')).toContainText('text 301')
  await list.evaluate(node => { node.scrollTop = node.scrollHeight })
  await expect(row(page, 'Note 1000')).toBeInViewport()
  await list.evaluate(node => { node.scrollTop = 0 })
  await expect(row(page, 'Note 1')).toBeInViewport()
  await list.evaluate(node => { node.scrollTop = node.scrollHeight })
  await expect(row(page, 'Note 1000')).toBeInViewport()
  await page.evaluate(() => document.querySelector('nav')!.scrollTo(0, 0))
  await row(page, 'Archive').click()
  await expect(names(page)).toHaveText(['Archive'])
})

test('many notes that arrive above leave the list and the keys where they are', async ({ harbor }) => {
  const write = (from: number, to: number) => {
    for (let i = from; i < to; i++) {
      harbor.write(`Day ${i}.md`, `# Day ${i}\n\nAt sea.\n`)
      utimesSync(join(harbor.notes, `Day ${i}.md`), 1e9, 1e9 - i)
    }
  }
  write(500, 700)
  const { page } = await harbor.signedIn('/')
  for (const from of [300, 100]) { // in the folders, then by time
    const day = row(page, `Day ${from + 250}`), top = () => day.evaluate(node => Math.round(node.getBoundingClientRect().top))
    await day.focus()
    await expect(day).toBeInViewport()
    const before = await top()
    write(from, from + 200)
    await wake(page)
    await expect(page.getByRole('button', { name: `Notes ${700 - from}` })).toBeVisible()
    await expect(day).toBeFocused()
    expect(await top()).toBe(before)
    await page.getByRole('button', { name: 'Latest first' }).click()
  }
})

test('folders on a phone', async ({ harbor }) => {
  writeSample(harbor.notes)
  const deep = 'Projects/Harbor/Lights/Pier 3/Relays/Suppliers/2026/Quotes/October'
  harbor.write(`${deep}/Lens and housing from the works in Aberdeen.md`, 'x\n')
  const { page } = await harbor.onPhone()
  await page.getByRole('button', { name: 'Hide or show the list' }).tap()
  await page.getByRole('button', { name: /^Notes/ }).tap()
  for (const name of deep.split('/')) await row(page, name).first().tap()
  const last = row(page, 'Lens and housing from the works in Aberdeen')
  await expect(last).toBeInViewport()
  expect((await last.boundingBox())!.height).toBe(44)
  expect((await last.locator('.name').boundingBox())!.width).toBeGreaterThan(200)
  expect(await page.evaluate(() => [document.documentElement.scrollWidth, document.querySelector('nav')!.scrollWidth])).toEqual([393, 393])
  await page.getByRole('button', { name: 'New note' }).last().tap()
  await expect(page.locator('main > header .path')).toHaveText(`New note in ${deep}`)
  await page.goBack()
  await last.tap()
  await expect(field(page)).toHaveValue('x')
  await expect(page.locator('aside')).toBeHidden()
  await expect(last).toBeHidden()
  await page.setViewportSize({ width: 393, height: 350 }) // the keyboard leaves less room for the list
  await page.goBack()
  await expect(last).toBeInViewport({ ratio: 1 })
  await page.goBack()
  await expect(field(page)).toHaveValue(/^Harbor launch/)
  await page.goForward()
  await expect(last).toHaveAttribute('aria-current', 'true')
  await expect(field(page)).toHaveValue('x') // the note behind the list
})

test('Enter in the search opens the first note, whichever was open', async ({ harbor }) => {
  harbor.write('Kitchen.md', 'It all depends on the budget.\n')
  harbor.write('Money.md', 'The budget again.\n')
  harbor.write('Budget.md', 'What it costs.\n')
  const { page } = await harbor.signedIn()
  const search = page.getByRole('searchbox', { name: 'Search' })
  const open = page.locator('.row[aria-current]')
  for (const keys of [['Enter'], ['ArrowDown', 'Enter']]) {
    await page.goto('/note/Kitchen.md')
    await expect(page.locator('article')).toHaveText('It all depends on the budget.')
    await page.keyboard.press('Control+Shift+f')
    await page.keyboard.type('budget')
    await expect(page.locator('.row')).toHaveCount(3)
    for (const key of keys) await page.keyboard.press(key)
    await expect(page.locator('article')).toHaveText('What it costs.')
    await expect(page.locator('article')).toBeFocused()
  }

  // The arrow keys go on from there, and then Enter stays.
  await search.focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(open).not.toContainText('What it costs')
  const chosen = await open.textContent()
  await page.keyboard.press('Enter')
  await expect(page.locator('article')).toBeFocused()
  expect(await open.textContent()).toBe(chosen)

  await search.fill('receipt')
  await expect(page.locator('.row')).toHaveCount(0)
  await harbor.use(harbor.agent('pilot'), 'edit', { path: 'Budget.md', append: 'Keep receipts.' })
  await expect(page.locator('.row')).toHaveCount(1)
  await page.keyboard.press('s')
  await page.keyboard.press('Enter')
  await expect(page.locator('article')).toContainText('Keep receipts.')

  await newNote(page)
  await search.fill('budget')
  await page.getByRole('button', { name: /^Notes/ }).press('Tab')
  await expect(page.locator('.row').first()).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('.row').nth(1)).toBeFocused() // the preview opens, but the keys stay in the list
})

test('tags, from the search and from a note', async ({ harbor }) => {
  writeSample(harbor.notes)
  harbor.write('Projects/Orbit.md', '# Orbit\n\nFuel first. #ship/fuel #pilot\n')
  harbor.write('Logs/2026-12-23-101000.md', 'Said the tower\n\nFrom [Chat](https://pilot.example/chats/3) #pilot\n')
  const { page } = await harbor.signedIn()
  const search = page.getByRole('searchbox', { name: 'Search' })
  const tag = (name: string) => page.getByRole('group', { name: 'Tags' }).getByRole('button', { name })
  await page.keyboard.press('Control+k')
  await page.getByText('Find by tag').click()
  await expect(search).toHaveValue('#')
  await expect(page.getByRole('group', { name: 'Tags' }).getByRole('button')).toHaveText(['#pilot 2', '#harbor 1', '#launch 1', '#ship/fuel 1'])
  await page.keyboard.type('pi')
  await tag('#pilot').click()
  await expect(search).toHaveValue('#pilot ')
  await expect(page.locator('.row')).toHaveCount(2)
  await expect(page.locator('.row').filter({ hasText: 'Said the tower' })).not.toContainText('chats/3')
  await page.keyboard.type('fuel') // the keys stayed in the search
  await expect(page.locator('.row')).toHaveCount(1)
  await page.keyboard.press('Enter')
  await page.locator('article').getByRole('link', { name: '#ship/fuel' }).click()
  await expect(search).toHaveValue('#ship/fuel')
  await expect(page.locator('.row')).toHaveCount(1)
  await search.fill('#harbor') // from the list at the top of the note
  await expect(page.locator('.row')).toContainText('Harbor')

  const { page: small } = await harbor.onPhone()
  await small.goto('/note/Projects/Orbit.md')
  await small.locator('article').getByRole('link', { name: '#pilot' }).tap()
  await expect(small.locator('aside')).toBeVisible()
  await expect(small.locator('.row')).toHaveCount(2)
  await small.locator('.row').filter({ hasText: 'Orbit' }).tap()
  await expect(small.locator('article')).toBeVisible()
})
