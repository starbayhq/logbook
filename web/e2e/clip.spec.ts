// Saving a page from another site: the bookmark, and the form it sends to /share.
import type { Page } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { AUTOSAVE, command, expect, field, finishAutosave, holdNotes, newNote, safari, status, stopClock, test, wake, type Device } from './harbor.ts'

let site: Server
let address = ''
const POLICIES: Record<string, string> = {
  '/strict': "default-src 'none'; form-action 'self'; require-trusted-types-for 'script'",
  '/sandbox': 'sandbox allow-scripts',
}
const LONG = 'Nobody knows for sure why they sing, but it can be heard on the other side of an ocean. '.repeat(5).trim()
const ARTICLE = `<!doctype html><title>Whales: a guide - The Sea</title><header><h1>The Sea</h1></header>
  <nav><a href="/">${'All the animals of the sea '.repeat(40)}</a></nav>
  <div><div><h1>Whales: a guide</h1><button>Share</button><p>They eat <a href="krill">krill</a>, and <b>a lot</b> of it.</p>
  <h2>Songs</h2><p>${LONG}</p><p hidden>Not here</p><ul><li>low<ul><li>slow</li></ul></li><li>loud, <b>very</b></li></ul>
  <pre><code class="language-js">sing(20)\n  .wait()</code></pre><table><tr><th>Whale</th><th>Hz</th></tr><tr><td>Fin</td><td>20</td></tr></table>
  <div id="more"></div><img src="/whale.svg" width="1"><a href="/whale.svg"><img src="/whale.svg" alt="A whale" width="300"></a></div>
  <aside>Read this next</aside></div><footer>Write to us</footer>
  <script>document.getElementById('more').attachShadow({ mode: 'open' }).innerHTML = '<style>p { margin: 0 }</style><p>From a part of its own</p>'</script>`
test.beforeAll(async () => {
  site = createServer((ask, answer) => {
    const policy = POLICIES[ask.url!]
    if (ask.url === '/whale.svg') return void answer.writeHead(200, { 'content-type': 'image/svg+xml' }).end('<svg xmlns="http://www.w3.org/2000/svg" width="3" height="2"/>')
    answer.writeHead(200, { 'content-type': 'text/html; charset=windows-1252', ...policy ? { 'content-security-policy': policy } : {} })
    answer.end(ask.url === '/whales,_a_guide' ? ARTICLE : '<!doctype html><title>Whales [1] &amp; "ships" $&amp;</title><p>Blue whales &#8364; &#26972;</p><p>&lt;b&gt;&quot; $\' &amp;amp;</p>')
  })
  await new Promise<void>(resolve => site.listen(0, '127.0.0.1', resolve))
  address = `http://localhost:${(site.address() as AddressInfo).port}` // another site than 127.0.0.1
})
test.afterAll(() => { site.close() })

const link = (path: string) => `[Whales \\[1\\] & "ships" $&](${address}${path})`
const entry = (path = '/page') => link(path) + '\n\n> Blue whales € 楜\n>\n> <b>" $\' &amp;'
const notice = (page: Page) => page.getByText('This is not saved yet')
const button = (page: Page) => page.getByRole('button', { name: 'Save', exact: true })
/** The first second belongs to the site that opened Logbook. Give the new windows a clock
 *  so the tests can advance past it, or send more clicks while it lasts. */
async function ready(device: Device) {
  await device.readyOffline()
  await device.context.clock.install()
}

async function save(page: Page) {
  await notice(page).waitFor()
  await page.clock.fastForward(1050)
  await button(page).click()
}

async function openBookmark(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('tab', { name: 'Capture' }).click()
  await page.getByRole('button', { name: 'Add to browser' }).click()
  return page.getByRole('link', { name: 'Save to Logbook' })
}

/** What the bookmark in Settings runs. */
async function bookmark(page: Page) {
  const href = await (await openBookmark(page)).getAttribute('href')
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  expect(href).toMatch(/^javascript:/)
  return decodeURIComponent(href!.slice(11))
}

/** Selects something on a page, or nothing, and presses the bookmark there. */
async function clip(device: Device, code: string, path = '/page', from = path === '/whales,_a_guide' ? '' : 'body', to = from) {
  const other = await device.context.newPage()
  await other.goto(address + path)
  if (from) await other.evaluate(([from, to]) => getSelection()!.setBaseAndExtent(from!, 0, to!, to!.childNodes.length), await Promise.all([from, to].map(one => other.$(one))))
  const opened = device.context.waitForEvent('page')
  await other.evaluate(code)
  const page = await opened
  await page.locator('main').waitFor()
  await expect(other.locator('form')).toHaveCount(0)
  return page
}

test('a page is saved only when the owner says so', async ({ harbor }) => {
  const { laptop, page: first } = await harbor.signedIn()
  await ready(laptop)
  await first.keyboard.type('Still writing')
  await finishAutosave(first)
  const code = await bookmark(first)

  await stopClock(laptop.context) // or a slow test would be past the first second
  const page = await clip(laptop, code)
  await expect(field(page)).toHaveValue(entry())
  // A click and keys that were meant for the other site, which can open this window under them.
  await button(page).click()
  await page.keyboard.press('ControlOrMeta+s')
  await page.keyboard.type('oh')
  await expect(field(page)).toHaveValue(entry())
  await expect(notice(page)).toBeVisible()
  expect(new URL(page.url()).pathname).toBe('/log')
  await page.clock.fastForward(1500)
  await laptop.context.clock.resume()
  expect(harbor.files()).toHaveLength(1)
  await expect(page.locator('.row')).toHaveCount(1)
  await page.setViewportSize({ width: 500, height: 200 })
  await page.reload()
  await expect(field(page)).toHaveValue(entry())
  await page.waitForTimeout(100)
  await expect(page.locator('.scroll')).toHaveJSProperty('scrollTop', 0) // its title is in sight
  await page.close() // nothing is left
  await first.reload()
  await expect(field(first)).toHaveValue('Still writing')
  await expect(first.locator('.row')).toHaveCount(1)

  const again = await clip(laptop, code), sheet = again.locator('.scroll')
  await again.setViewportSize({ width: 500, height: 200 })
  await sheet.evaluate(node => { node.scrollTop = 20 })
  await save(again)
  await expect(notice(again)).toHaveCount(0)
  await finishAutosave(again)
  await expect(sheet).toHaveJSProperty('scrollTop', 20)
  expect(harbor.files()).toHaveLength(2)
  expect(harbor.files().map(file => harbor.read(file)).sort()).toEqual(['Still writing\n', entry() + '\n'].sort())
  await again.reload()
  await expect(field(again)).toHaveValue(entry())
  await expect(notice(again)).toHaveCount(0)
  await expect(again.locator('.row')).toHaveCount(2)
  await expect(again.locator('.row').filter({ hasText: 'Whales [1] & "ships" $&' })).toHaveCount(1)
  await expect(field(first)).toHaveValue('Still writing')
})

test('a Hatchway draft waits for review and saves as a new log with the original text', async ({ harbor }) => {
  const manifest = await fetch(harbor.url + '/manifest.webmanifest', { redirect: 'error' })
  expect(await manifest.json()).toMatchObject({
    short_name: 'Logbook', x_logbook_drafts: true, share_target: { action: '/share', method: 'POST' },
  })
  const laptop = await harbor.device()
  await laptop.smallWindows()
  const quick = await laptop.signIn('/log?small')
  await ready(laptop)
  await quick.keyboard.type('Still writing')
  await finishAutosave(quick)

  const text = '  - [ ] Café ⛵ & "tea"\nRead https://example.com/a?b=1&c=2'
  const page = await laptop.context.newPage()
  // Hatchway's web test verifies this exact page. Only the destination changes.
  const html = readFileSync(join(import.meta.dirname, 'hatchway.html'), 'utf8')
  const file = join(harbor.dir, 'draft.html')
  writeFileSync(file, html.replace('https://notes.example.test/share', harbor.url + '/share'), { mode: 0o600 })
  await page.goto(pathToFileURL(file).href, { waitUntil: 'commit' })
  await expect(field(page)).toHaveValue(text)
  await expect(notice(page)).toBeVisible()
  expect(harbor.files()).toHaveLength(1)
  await save(page)
  await expect(notice(page)).toHaveCount(0)
  await finishAutosave(page)
  await expect(field(quick)).toHaveValue('Still writing')
  const logs = harbor.files().filter(file => file.startsWith('Logs/'))
  expect(logs.map(file => harbor.read(file)).sort()).toEqual([text + '\n', 'Still writing\n'])
})

test('with nothing selected, the article becomes a note, or only a link to it an entry', async ({ harbor }) => {
  const { laptop, page: first } = await harbor.signedIn()
  await ready(laptop)
  await first.clock.setFixedTime(new Date('2026-12-02T03:29:00Z')) // the previous day in St. John's
  const code = await bookmark(first), page = await clip(laptop, code, '/whales,_a_guide')
  const text = `---
source: ${address}/whales,_a_guide
created: 2026-12-01
---

# Whales: a guide

They eat [krill](${address}/krill), and **a lot** of it.

## Songs

${LONG}

- low
  - slow
- loud, **very**

\`\`\`js
sing(20)
  .wait()
\`\`\`

| Whale | Hz |
| --- | --- |
| Fin | 20 |

From a part of its own

![A whale](${address}/whale.svg)`
  await expect(field(page)).toHaveValue(text)
  await expect(page.locator('.path')).toHaveText('New note in Clippings')
  await page.clock.fastForward(1050)
  await page.getByRole('button', { name: 'Save only the link' }).click()
  await expect(notice(page)).toHaveCount(0)
  await expect(field(page)).toHaveValue(`[Whales: a guide](${address}/whales,_a_guide)`)
  await finishAutosave(page)

  const whole = await clip(laptop, code, '/whales,_a_guide')
  await save(whole)
  await expect(whole.getByRole('heading', { name: 'Whales: a guide' })).toBeVisible() // to read
  await expect(whole.getByRole('link', { name: address + '/whales,_a_guide' })).toHaveAttribute('href', address + '/whales,_a_guide')
  await finishAutosave(whole)
  expect(new URL(whole.url()).pathname).toBe('/note/Clippings/Whales%20a%20guide.md')
  expect(harbor.read('Clippings/Whales a guide.md')).toBe(text + '\n')
  expect(harbor.files().filter(file => file.startsWith('Logs/')).map(file => harbor.read(file))).toEqual([`[Whales: a guide](${address}/whales,_a_guide)\n`])

  // A part of a list, and one that begins in the middle of a table.
  for (const [from, to, want] of [['li + li', 'li + li', '> loud, **very**'], ['th + th', 'td + td', '> |  | Hz |\n> | --- | --- |\n> | Fin | 20 |']]) {
    const part = await clip(laptop, code, '/whales,_a_guide', from, to)
    await expect(field(part)).toHaveValue(`[Whales: a guide](${address}/whales,_a_guide)\n\n${want}`)
    await part.close()
  }
})

test('keys and clicks that go on from another site do not save a shared page', async ({ harbor }) => {
  const { laptop, page: first } = await harbor.signedIn()
  await ready(laptop)
  const code = (await bookmark(first)).replace('/share', '/share?search')
  await stopClock(laptop.context)
  const page = await clip(laptop, code) // a site can add what gives the keys to the search
  await notice(page).waitFor()
  const box = (await field(page).boundingBox())!
  await page.locator('main').dispatchEvent('drop', { dataTransfer: await page.evaluateHandle(() => {
    const data = new DataTransfer()
    data.items.add(new File(['oh'], 'oh.txt'))
    return data
  }) })
  await page.keyboard.press('ArrowDown') // to the note below, which would offer to save this one
  await page.mouse.click(box.x + 300, box.y + 200) // the second half of a double click
  await page.keyboard.type('oh')
  await page.keyboard.down('Control')
  for (let i = 0; i < 26; i++) { await page.keyboard.down('s'); await page.clock.fastForward(50) }
  await page.keyboard.up('s')
  await page.keyboard.up('Control')
  for (let i = 0; i < 8; i++) { await button(page).click(); await page.clock.fastForward(150) }
  await page.mouse.down() // too early as well, however long it is held
  await page.clock.fastForward(1050)
  await page.mouse.up()
  await expect(field(page)).toHaveValue(entry())
  await expect(notice(page)).toBeVisible()
  // Nor does a click that was on its way when the window in front of it closed. The tests have all windows in front.
  await page.clock.fastForward(1050)
  await page.keyboard.type('h') // nor a letter, before somebody clicks into it
  await page.evaluate(() => dispatchEvent(new Event('focus')))
  await button(page).click()
  await expect(notice(page)).toBeVisible()
  await save(page)
  await expect(notice(page)).toHaveCount(0)
})

test('typing saves a shared page, and leaving it offers it once more', async ({ harbor }) => {
  const { laptop, page: first } = await harbor.signedIn()
  await ready(laptop)
  const code = await bookmark(first)
  const page = await clip(laptop, code)
  await field(page).press('ControlOrMeta+End')
  await page.keyboard.type('!')
  await finishAutosave(page)
  await expect(notice(page)).toHaveCount(0)
  expect(harbor.read(harbor.files()[0])).toBe(entry() + '!\n')
  await page.close()

  const other = await clip(laptop, code)
  await notice(other).waitFor()
  await other.clock.fastForward(1050)
  await newNote(other)
  await expect(notice(other)).toHaveCount(0)
  await other.keyboard.type('Something else')
  await other.getByRole('button', { name: 'Save it' }).click()
  await expect(field(other)).toHaveValue(entry())
  await other.clock.fastForward(AUTOSAVE)
  await expect.poll(() => harbor.files().map(file => harbor.read(file)).sort()).toEqual([entry() + '!\n', entry() + '\n', 'Something else\n'].sort())
  await other.close()

  const emptied = await clip(laptop, code)
  await field(emptied).fill('')
  await expect(notice(emptied)).toHaveCount(0)
  await emptied.reload()
  await expect(notice(emptied)).toHaveCount(0)
  await emptied.close()

  const moved = await clip(laptop, code)
  await notice(moved).waitFor()
  await moved.clock.fastForward(1050)
  await field(moved).press('ControlOrMeta+a')
  await command(moved, 'v')
  await expect(notice(moved)).toHaveCount(0)
  await expect(field(moved)).toHaveValue(/^\[\[Whales .*\]\]$/)
})

async function fromPhone(page: Page, url: string, title: string, text: string, files: string[][]) {
  await page.goto(address + '/page')
  await page.evaluate(({ to, title, text, files }) => {
    const form = Object.assign(document.createElement('form'), { method: 'post', action: to, enctype: 'multipart/form-data' })
    for (const [name, value] of [['title', title], ['text', text], ['url', '']]) {
      form.append(Object.assign(document.createElement('input'), { name, value }))
    }
    const photos = new DataTransfer()
    for (const [name, type, ...data] of files) photos.items.add(new File(data, name, { type }))
    form.append(Object.assign(document.createElement('input'), { type: 'file', multiple: true, name: 'files', files: photos.files }))
    document.body.append(form)
    form.submit()
  }, { to: url + '/share', title, text, files })
  await page.waitForURL(url + '/**', { waitUntil: 'commit' }) // WebKit can lose a key while it changes sites
}

test('long file names leave room to read and save a share with large text', async ({ harbor }) => {
  const { device, page } = await harbor.onPhone()
  await ready(device)
  const files = [1, 2, 3].map(i => [`Screenshot_20261229-10351${i}_Harbor-summer-trip-day-4-final.jpg`, 'image/jpeg', 'photo'])
  await fromPhone(page, harbor.url, '', 'At the pier', files)
  await notice(page).waitFor()
  await page.evaluate(() => { document.documentElement.style.fontSize = '24px' })
  await page.setViewportSize({ width: 667, height: 320 })
  await expect(page.locator('.paint').getByText('At the pier')).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('toolbar')).toBeInViewport({ ratio: 1 })
  await expect(button(page)).toBeInViewport({ ratio: 1 })
  const before = await button(page).boundingBox()
  await page.locator('.notice').evaluate(node => { node.scrollTop = node.scrollHeight })
  await expect(button(page)).toBeInViewport({ ratio: 1 })
  expect(await button(page).boundingBox()).toEqual(before)
  await page.clock.fastForward(1050)
  await button(page).tap()
  await expect(notice(page)).toHaveCount(0)
  await expect.poll(() => harbor.files().filter(name => name.endsWith('.jpg'))).toHaveLength(3)
})

async function holdSecondFile(page: Page, until: string) {
  await page.evaluate(until => {
    const ready = new Promise(resolve => addEventListener(until, resolve, { once: true }))
    const { add } = IDBObjectStore.prototype
    let added = 0
    IDBObjectStore.prototype.add = function (...args) {
      if (this.name === 'files' && ++added === 2) {
        const tx = this.transaction, done = tx.oncomplete!
        tx.oncomplete = event => ready.then(() => done.call(tx, event))
      }
      return add.apply(this, args)
    }
  }, until)
}

test('sharing into the window of an entry that is being written', async ({ harbor }) => {
  const phone = await harbor.device('phone', { hasTouch: true, isMobile: true, viewport: { width: 390, height: 800 } })
  const page = await phone.signIn()
  await ready(phone)
  await field(page).focus()
  await page.keyboard.type('Half a tho')
  await finishAutosave(page)
  await page.addInitScript(() => { // the phone is slow
    const { postMessage } = ServiceWorker.prototype
    ServiceWorker.prototype.postMessage = function (what: unknown) {
      if (what === 'files') navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { replaced: 'pier.png' } }))
      setTimeout(() => postMessage.call(this, what), 300)
    }
  })
  // Android puts the address in the text.
  await fromPhone(page, harbor.url, 'Whales', 'https://example.com/whales',
    [['whale 0', 'image/*', 'whale'], ['whale 1.csv', 'text/csv'], ['whale 2', 'application/pdf', 'whale']])
  while (!await notice(page).isVisible()) await page.keyboard.press('o') // meant for the other app
  await expect(page.getByText('This is not saved yet: whale 0, whale 1.csv, whale 2.')).toBeVisible()
  await expect(field(page)).toHaveValue('[Whales](https://example.com/whales)')
  await expect.poll(() => harbor.files().map(file => harbor.read(file))).toEqual(['Half a tho\n'])
  harbor.cut()
  await holdSecondFile(page, 'input') // until the owner starts typing
  await save(page)
  await page.keyboard.press('Control+,') // to sign out now would lose them
  await expect(page.locator('.toast')).toHaveText('Files are being saved. Try again in a moment.')
  await expect(field(page)).toHaveValue(/whales\)\n\n\[\[whale 0-\w{4}\.jpeg\]\]$/) // at once, as the phone can close the app
  await field(page).focus()
  await page.keyboard.type(' with Ines', { delay: 150 }) // the others arrive in the middle of it
  await expect(status(page)).toHaveText('Saved on device')
  const text = await field(page).inputValue()
  expect(text).toMatch(/^\[Whales\]\(https:\/\/example\.com\/whales\) with Ines\n\n\[\[whale 0-\w{4}\.jpeg\]\]\n\[\[whale 1-\w{4}\.csv\]\]\n\[\[whale 2-\w{4}\.pdf\]\]$/)
  await page.reload() // all three are on the device by then
  harbor.wire = 'fine'
  await expect.poll(() => harbor.files().map(file => harbor.read(file)).sort(), { timeout: 30_000 }).toEqual(['', 'Half a tho\n', text + '\n', 'whale', 'whale'])

  // With no caption the next words go below all the photos.
  await fromPhone(page, harbor.url, '', '', [['one.png', 'image/png', 'one'], ['two.png', 'image/png', 'two']])
  await save(page)
  await expect(field(page)).toHaveValue(/^\[\[one-\w{4}\.png\]\]\n\[\[two-\w{4}\.png\]\]\n$/)
  await field(page).focus()
  await page.keyboard.type('At the pier')
  await finishAutosave(page)
  await page.reload()
  await expect(field(page)).toHaveValue(/\[\[two-\w{4}\.png\]\]\nAt the pier$/)
})

test('shared photos reach the note even if the phone switches apps while opening the notebook', async ({ persistent: harbor }) => {
  test.skip(safari, 'Only Chrome can discard the page here.')
  const { device, page } = await harbor.onPhone()
  await ready(device)
  await holdNotes(page) // the photos can be written before the note
  harbor.cut()
  await fromPhone(page, harbor.url, '', 'At the pier', [['pier.png', 'image/png', 'pier'], ['whale.png', 'image/png', 'whale']])
  await holdSecondFile(page, 'next-share')
  await page.evaluate(() => addEventListener('click', () => { // right after Save, before either photo is ready
    Object.defineProperty(document, 'visibilityState', { value: 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  }, { once: true }))
  await save(page)
  await expect(field(page)).toHaveValue(/\[\[pier-\w{4}\.png\]\]$/)
  // Another share starts opening the notebook while only the first link is there.
  const again = await device.context.newPage()
  await fromPhone(again, harbor.url, '', 'Out at sea', [])
  await again.waitForFunction(() => history.state?.receiving)
  await page.evaluate(() => dispatchEvent(new Event('next-share')))
  await expect(field(page)).toHaveValue(/^> At the pier\n\n\[\[pier-\w{4}\.png\]\]\n\[\[whale-\w{4}\.png\]\]$/)
  const text = await field(page).inputValue()
  // The phone discards the page without giving it another chance to save.
  const chrome = await device.context.newCDPSession(page)
  const gone = page.waitForEvent('crash')
  void chrome.send('Page.crash').catch(() => {})
  await gone
  await page.close() // the clock visits every tab, even one that crashed

  await expect(field(again)).toHaveValue('> Out at sea')
  await expect(notice(again)).toBeVisible()
  await again.clock.fastForward(1050)
  await again.getByRole('button', { name: 'Hide or show the list' }).tap()
  await again.locator('.row').tap()
  await expect(field(again)).toHaveValue(text)
  await expect(status(again)).toHaveText('Saved on device')
  harbor.wire = 'fine'
  await wake(again)
  await expect.poll(() => harbor.files().map(file => harbor.read(file))).toEqual([text + '\n', 'pier', 'whale'])
  for (const name of harbor.files().slice(1)) expect(text).toContain(`[[${name.slice('assets/'.length)}]]`)
})

test('without a connection, and a form with a file or too much text', async ({ harbor }) => {
  const { laptop, page: first } = await harbor.signedIn()
  await ready(laptop)
  const code = await bookmark(first)
  harbor.cut()
  const page = await clip(laptop, code)
  await save(page)
  await expect(status(page)).toHaveText('Saved on device')
  await page.reload()
  await expect(field(page)).toHaveValue(entry())

  const send = async (fill: string, name = 'text') => {
    const other = await laptop.context.newPage()
    await other.goto(address + '/page')
    await other.evaluate(([to, fill, name]) => {
      const form = Object.assign(document.createElement('form'), { method: 'post', action: to, enctype: 'multipart/form-data' })
      const input = document.createElement('input')
      input.name = name
      if (fill) input.value = fill
      else {
        form.append(Object.assign(document.createElement('input'), { name: 'text', value: 'Hump' }))
        input.type = 'file'
        const files = new DataTransfer()
        files.items.add(new File(['whale'], 'whale.txt'))
        input.files = files.files
      }
      form.append(input)
      document.body.append(form)
      form.submit()
    }, [harbor.url + '/share', fill, name])
    await other.locator('main').waitFor()
    return other
  }
  const quotes = '<blockquote>'.repeat(500) + '<p>whale</p>'.repeat(20_000) // small, but every line gets 500 marks
  const whale = await send('')
  await expect(whale.getByText('This is not saved yet: whale.txt.')).toBeVisible()
  await expect(field(whale)).toHaveValue('> Hump')
  await whale.clock.fastForward(1050) // see save
  await whale.locator('.row', { hasText: 'Whales' }).click()
  await expect(field(whale)).toHaveValue(entry())
  await whale.getByRole('button', { name: 'Save it' }).click()
  await expect(field(whale)).toHaveValue(/^> Hump\n\n\[\[whale-\w{4}\.txt\]\]$/)
  await expect(status(whale)).toHaveText('Saved on device')
  const [, name] = /\[\[(.+)\]\]/.exec(await field(whale).inputValue())!
  for (const [fill, says, name] of [['x'.repeat(600_000), 'too long'], [quotes, 'too long', 'html']]) {
    const other = await send(fill, name)
    await other.keyboard.press('o') // meant for the other site, also when the share failed
    await expect(other.getByRole('status').filter({ hasText: says })).toBeVisible()
    await expect(field(other)).toHaveValue('')
    await expect(notice(other)).toHaveCount(0)
  }
  // The address can have as much, and nothing else limits it.
  const other = await laptop.window('/share#text=' + 'x'.repeat(600_000))
  await expect(other.getByRole('status').filter({ hasText: 'too long' })).toBeVisible()
  await expect(field(other)).toHaveValue('')
  await laptop.context.addInitScript(() => { // the app starts over while waiting for the file
    if (location.pathname === '/share') ServiceWorker.prototype.postMessage = () => location.replace('/log')
  })
  const interrupted = await send('')
  await expect(field(interrupted)).toHaveValue('> Hump')
  await expect(notice(interrupted)).toBeVisible()
  await expect(interrupted.getByRole('status').filter({ hasText: 'files did not arrive' })).toBeVisible()
  harbor.wire = 'fine'
  await expect.poll(() => harbor.read('assets/' + name), { timeout: 30_000 }).toBe('whale')
})

test('signed out, and before the app is on the device', async ({ harbor }) => {
  const asked: string[] = []
  harbor.rewrite = (path, body) => { asked.push(path); return body }
  const laptop = await harbor.device()
  await laptop.page.goto('/log')
  await laptop.page.getByLabel('Access key').waitFor()
  await laptop.readyOffline()
  const other = await harbor.device('other')
  const made = await bookmark(await other.signIn())
  const page = await clip(laptop, made)
  await page.getByLabel('Access key').fill(harbor.key)
  await page.keyboard.press('Enter')
  await expect(field(page)).toHaveValue(entry())
  await expect(notice(page)).toBeVisible()
  expect(harbor.files()).toEqual([])

  const fresh = await harbor.device('fresh')
  await fresh.context.addInitScript(() => { // a message goes after 8 seconds, and on a slow machine that is too soon
    const wait = window.setTimeout
    Object.assign(window, { setTimeout: (run: () => void, ms?: number) => wait(run, ms === 8000 ? 60_000 : ms) })
  })
  const lost = await clip(fresh, made)
  await expect(lost.getByRole('status')).toContainText('Nothing arrived')
  await lost.evaluate(() => navigator.serviceWorker.ready)
  const found = await clip(fresh, made)
  await found.getByLabel('Access key').fill(harbor.key)
  await found.keyboard.press('Enter')
  await expect(field(found)).toHaveValue(entry())
  expect(asked.filter(path => path.includes('hale'))).toEqual([])
})

test('sites that let no form out', async ({ harbor }) => {
  const { laptop, page: first } = await harbor.signedIn()
  await laptop.readyOffline()
  const code = await bookmark(first)
  const page = await clip(laptop, code, '/strict')
  await expect(field(page)).toHaveValue(link('/strict'))
  await expect(page.getByRole('status').filter({ hasText: 'only the title and the address' })).toBeVisible()
  await expect(notice(page)).toBeVisible()
  expect(page.url()).toBe(harbor.url + '/log')

  const closed = await laptop.context.newPage()
  await closed.goto(address + '/sandbox')
  const before = laptop.context.pages().length
  await closed.evaluate(code)
  await closed.waitForTimeout(1000)
  expect(laptop.context.pages()).toHaveLength(before) // nothing helps here
})

test('the bookmark does nothing inside Logbook', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  const link = await openBookmark(page)
  await link.click()
  await link.click({ button: 'middle' })
  await link.press('Enter')
  await link.evaluate(link => { const plain = link.cloneNode() as HTMLElement; link.closest('dialog')!.append(plain); plain.click() }) // the policy stops it too
  await page.waitForTimeout(500)
  expect(await page.evaluate(() => location.pathname)).toBe('/log')
  await expect(link).toBeVisible()
  expect(harbor.files()).toEqual([])
  const dragged = await link.evaluate(link => {
    const data = new DataTransfer()
    return link.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: data })) && (link as HTMLElement).draggable
  })
  expect(dragged).toBe(true)
})
