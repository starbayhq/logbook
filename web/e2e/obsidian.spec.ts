// A made-up Obsidian vault, read in Logbook.
import type { Page } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, safari, field, status, test, type Harbor } from './harbor.ts'

/** A black picture, 640 by 240. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAoAAAADwAQAAAAC4C+hmAAAAKklEQVR42u3BMQEAAADCoPVPbQo/oAAAAAAAAAAAAAAAAAAAAAAAAICXAUvwAAEsTjcvAAAAAElFTkSuQmCC', 'base64')

const PDF = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>>>>>>>endobj
4 0 obj<</Length 44>>stream
BT /F 24 Tf 40 100 Td (Pier plan) Tj ET     
endstream endobj
trailer<</Root 1 0 R>>
`

const HARBOR = `---
tags: [harbor]
---
# Harbor

The pier opens in ==spring==.[^1] %%not before Sam agrees%% The crane is new^[It came by boat.]. ^intro

![[pier.png|320]]

![Missing](img/nowhere.png)

> [!warning] Fog
> Wait for the **horn**.
> - [ ] test the horn

> [!tip]- Later
> - [ ] paint the rail

^later

%%
- [ ] hidden

not for guests
%%

![[Crew#Names]]

- [ ] order the lenses

See [[#Lights]], [[Crew#Boats]], [[plan.pdf]] and [[horn.mp3]].

![[plan.pdf]]

${'Words about the sea.\n\n'.repeat(40)}
## Lights

Red to port. See [[#^intro|the start]] and [[#^Later|the rail]].

[^1]: If the ice is gone.
`

function vault(harbor: Harbor): Record<string, Buffer> {
  const files: Record<string, Buffer> = {
    'Plans/Harbor.md': Buffer.from(HARBOR.replaceAll('\n', '\r\n')),
    'People/Crew.md': Buffer.from(`# Crew\n\nEveryone.\n\n## Names\n\nSam and Ines.\n\n- [ ] ask Bo\n\n${'More.\n\n'.repeat(60)}## Boats\n\nThree.\n`),
    'Attachments/pier.png': PNG,
    'Attachments/plan.pdf': Buffer.from(PDF),
    'Attachments/horn.mp3': Buffer.from('not really music'),
    '.obsidian/app.json': Buffer.from('{}'),
  }
  for (const [path, data] of Object.entries(files)) {
    mkdirSync(join(harbor.notes, path, '..'), { recursive: true })
    writeFileSync(join(harbor.notes, path), data)
  }
  return files
}

async function readHarbor(page: Page) {
  await page.goto('/note/Plans/Harbor.md')
  await expect(field(page)).toHaveValue(/# Harbor/)
  return page.locator('article')
}

test('an Obsidian vault reads as expected, and stays as it is', async ({ harbor }) => {
  const files = vault(harbor)
  const { laptop, page } = await harbor.signedIn('/')
  const read = await readHarbor(page)

  const picture = read.getByAltText('pier.png')
  await expect(picture).toHaveJSProperty('naturalWidth', 640)
  expect((await picture.boundingBox())!.width).toBe(320)
  await expect(read.locator('.missing')).toHaveText(['img/nowhere.png'])
  await expect(read.locator('mark')).toHaveText('spring')
  await expect(read).not.toContainText(/%%|\^|hidden|guests|not before/)
  await expect(read.locator('.callout').first()).toHaveText(/^Fog\s*Wait for the horn\.\s*test the horn\s*$/)
  await expect(read.locator('.embed')).toContainText('Sam and Ines.')
  await expect(read.locator('.embed')).not.toContainText('Everyone.')

  // Links go to their places.
  await read.locator('sup a').first().click()
  await expect(read.locator('.footnotes li').first()).toBeInViewport()
  await read.locator('.footnotes li a').first().click()
  await expect(read.locator('mark')).toBeInViewport()
  await read.getByRole('link', { name: 'Lights' }).click()
  await expect(read.getByRole('heading', { name: 'Lights' })).toBeInViewport()
  await read.getByRole('link', { name: 'the start' }).click()
  await expect(read.locator('p:has(mark)')).toBeFocused()
  await read.getByRole('link', { name: 'the rail' }).click()
  await expect(read.locator('details')).toBeFocused()
  await read.getByRole('link', { name: 'Crew > Boats' }).click()
  await expect(read.getByRole('heading', { name: 'Boats' })).toBeInViewport()
  await readHarbor(page)

  // Files.
  const [tab] = await Promise.all([laptop.context.waitForEvent('page'), picture.click()])
  await tab.waitForLoadState()
  expect(tab.url()).toMatch(/\/api\/file\/[0-9a-f]{32}\?name=pier.png/)
  await tab.close()
  const [saved] = await Promise.all([page.waitForEvent('download'), read.getByRole('link', { name: 'horn.mp3' }).click()])
  expect(saved.suggestedFilename()).toBe('horn.mp3')
  expect(readFileSync(await saved.path())).toEqual(files['Attachments/horn.mp3'])
  await expect(read.getByRole('link', { name: 'plan.pdf' })).toHaveCount(2)
  if (!safari) await expect.poll(() => page.frames().some(frame => frame.url().startsWith('chrome-extension:'))).toBe(true) // Chrome's PDF viewer

  for (const [path, data] of Object.entries(files)) expect(readFileSync(join(harbor.notes, path)).equals(data), path).toBe(true)
  expect(harbor.files()).toEqual(Object.keys(files).sort())
  expect(harbor.saves).toEqual([])

  // A box in the note works. One in the other note does not.
  await expect(read.locator('.embed input')).toBeDisabled()
  await read.getByText('Later').click()
  await read.getByRole('listitem').filter({ hasText: 'paint the rail' }).getByRole('checkbox').click()
  await expect(read.getByRole('listitem').filter({ hasText: 'paint the rail' }).getByRole('checkbox')).toBeChecked()
  await read.getByRole('listitem').filter({ hasText: 'order the lenses' }).getByRole('checkbox').click()
  await expect(status(page)).toHaveText('Synced')
  const ticked = HARBOR.replace('[ ] paint', '[x] paint').replace('[ ] order', '[x] order').replaceAll('\n', '\r\n')
  expect(harbor.read('Plans/Harbor.md')).toBe(ticked)
  expect(harbor.read('People/Crew.md')).toBe(files['People/Crew.md'].toString())
  await expect(read.getByText('paint the rail')).toBeVisible() // it is still open
})

test('a %23 in a Markdown link belongs to the name, and a # goes to a heading', async ({ harbor }) => {
  harbor.write('Trip/Logs/Home.md', '[plan](../Plan%232.md) and [pier](../Plan%232.md#Old%20pier)\n')
  harbor.write('Trip/Plan.md', 'Another plan.\n')
  harbor.write('Plan#2.md', 'A different trip.\n')
  harbor.write('Trip/Plan#2.md', '# This trip\n\n## Old pier\n')
  const { page } = await harbor.signedIn('/note/Trip/Logs/Home.md')
  const read = page.locator('article')
  await expect(read.getByRole('link', { name: 'plan' })).not.toHaveClass('unmade')
  await read.getByRole('link', { name: 'plan' }).click()
  await expect(read.getByRole('heading', { name: 'This trip' })).toBeVisible()
  await expect(page.locator('.toast')).toHaveCount(0)
  await page.goBack()
  await read.getByRole('link', { name: 'pier' }).press('Enter')
  await expect(read.getByRole('heading', { name: 'Old pier' })).toBeFocused()
})

test('the title of an embed leads to the passage it shows, even with two notes of the same name', async ({ harbor }) => {
  harbor.write('Plan.md', 'Go by ferry. ^transport\n')
  harbor.write('Trip/Plan.md', 'Go by train. ^transport\n\n![[#^transport]]\n')
  harbor.write('Trip/Notes/Log.md', '![[../Plan.md#^transport]]\n')
  const { page } = await harbor.signedIn('/note/Trip/Notes/Log.md')
  for (const name of ['../Plan.md > ^transport', 'Plan > ^transport']) {
    await expect(page.locator('.embed')).toContainText('Go by train.')
    await page.locator('.embed').getByRole('link', { name }).click()
    await expect(page.locator('article > p', { hasText: 'Go by train.' })).toBeFocused()
  }
})

test('the same note without a connection, and pictures after signing out', async ({ harbor }) => {
  vault(harbor)
  const asked: string[] = []
  const { laptop, page } = await harbor.signedIn('/')
  await laptop.readyOffline()
  page.on('response', answer => { if (answer.url().includes('pier.png')) asked.push(`${answer.status()} ${answer.fromServiceWorker()}`) })

  const read = await readHarbor(page)
  await expect(read.getByAltText('pier.png')).toHaveJSProperty('naturalWidth', 640)
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press('Control+e')
    await expect(read).toHaveCount(0)
    await page.keyboard.press('Control+e')
    await expect(read.getByAltText('pier.png')).toHaveJSProperty('naturalWidth', 640)
  }
  expect(asked).toEqual(['200 true'])
  const src = await read.getByAltText('pier.png').getAttribute('src')
  const kept = () => page.evaluate(async src => !!await caches.match(src), src!)
  await expect.poll(kept).toBe(true)

  harbor.cut()
  await readHarbor(page)
  // The open note can appear before the other notes have been read from the device.
  await expect(read.locator('.embed')).toContainText('Sam and Ines.')
  await expect(read.locator('.missing')).toHaveText(['img/nowhere.png'])
  await expect(read.getByAltText('pier.png')).toHaveJSProperty('naturalWidth', 640)
  await expect(read.locator('.footnotes')).toContainText('If the ice is gone.')

  harbor.wire = 'fine'
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Sign out…' }).click()
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await page.getByLabel('Access key').waitFor()
  expect(await kept()).toBe(false)
})
