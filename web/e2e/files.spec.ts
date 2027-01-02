import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { command, expect, fetchedFiles, field, holdFile, newNote, phone, reloadForFiles, safari, status, test, wake, type Harbor } from './harbor.ts'

const bytes = (harbor: Harbor, path: string) => readFileSync(join(harbor.notes, path))
const assets = (harbor: Harbor) => harbor.files().filter(file => file.startsWith('assets/'))
const waiting = (page: Page) => page.locator('.sync')

/** Drops files on the page, as if from a folder on the desktop. */
const drop = (page: Page, ...files: { name: string; type: string; text: string }[]) => dropOn(page, 'main', ...files)
async function dropOn(page: Page, where: string, ...files: { name: string; type: string; text: string }[]) {
  const dataTransfer = await page.evaluateHandle(files => {
    const data = new DataTransfer()
    for (const { name, type, text } of files) data.items.add(new File([text], name, { type }))
    return data
  }, files)
  await page.locator(where).dispatchEvent('drop', { dataTransfer })
}

async function pick(page: Page, ...files: { name: string; mimeType: string; buffer: Buffer }[]) {
  const chooser = page.waitForEvent('filechooser')
  await command(page, 'a')
  await (await chooser).setFiles(files)
}

/** Puts something on the clipboard of this browser and presses the key for paste. */
async function paste(page: Page, kinds: ('text' | 'picture')[], text = 'pasted\n**text**') {
  await page.context().grantPermissions(safari ? ['clipboard-read'] : ['clipboard-read', 'clipboard-write'])
  await page.evaluate(async ([kinds, text]) => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 8
    canvas.getContext('2d')!.fillRect(0, 0, 4, 4)
    const picture = await new Promise<Blob>(resolve => canvas.toBlob(blob => resolve(blob!)))
    await navigator.clipboard.write([new ClipboardItem({
      ...kinds.includes('text') && { 'text/plain': text },
      ...kinds.includes('picture') && { 'image/png': picture },
    })])
  }, [kinds, text] as const)
  await page.keyboard.press('Control+v')
}

test('a picture is pasted', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  await page.keyboard.type('Look: ')
  await paste(page, ['picture'])
  await expect(field(page)).toHaveValue(/^Look: \n\[\[\d{4}-\d\d-\d\d-\d{6}-[0-9a-z]{4}\.png\]\]\n$/)
  const link = await field(page).inputValue()
  await page.keyboard.press('Control+z')
  await expect(field(page)).toHaveValue('Look: ')
  await page.keyboard.press('Control+Shift+z')
  await expect(field(page)).toHaveValue(link)
  await page.keyboard.type('Nice')
  await expect(waiting(page)).toHaveText('Synced')
  await expect(status(page)).toHaveText('Synced')
  expect(assets(harbor)).toEqual([`assets/${/\[\[(.*)\]\]/.exec(link)![1]}`])
  expect(bytes(harbor, assets(harbor)[0]).subarray(1, 4).toString()).toBe('PNG')
  expect(harbor.read(harbor.files().find(file => file.endsWith('.md'))!)).toBe(link + 'Nice\n')

  // Just the picture has no plain text. Another note can still use the same file.
  await page.keyboard.press('Control+e')
  await page.locator('article img').evaluate(image => getSelection()!.selectAllChildren(image.parentElement!))
  await page.keyboard.press('Control+c')
  await newNote(page)
  await page.keyboard.press('Control+v')
  await expect(field(page)).toHaveValue('!' + link.split('\n')[1])
  expect(assets(harbor)).toHaveLength(1)
})

test('adding a file keeps its place while the next line is written', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  await page.keyboard.type('sea')
  await page.keyboard.press('Home')
  const read = await holdFile(page)
  await paste(page, ['picture'])
  await page.keyboard.type('Dock')
  await page.keyboard.press('Enter')
  await page.keyboard.type('?')
  await page.keyboard.press('Shift+ArrowLeft')
  await read()
  await expect(field(page)).toHaveValue(/^\[\[.*\.png\]\]\nDock\n\?sea$/)
  const text = await field(page).inputValue()
  await page.keyboard.press('Control+z')
  await expect(field(page)).toHaveValue('Dock\n?sea')
  await page.keyboard.press('Control+Shift+z')
  await expect(field(page)).toHaveValue(text)
  await page.keyboard.type('Calm ')
  await expect(status(page)).toHaveText('Synced')
  expect(harbor.read(harbor.files().find(file => file.endsWith('.md'))!)).toBe(text.replace('?', 'Calm ') + '\n')
})

test('Esc in the small window waits for both a drop and a paste', async ({ harbor }) => {
  const laptop = await harbor.device()
  await laptop.smallWindows()
  const page = await laptop.signIn()
  const [small] = await Promise.all([page.waitForEvent('popup'), page.evaluate(() => void open('/log?small'))])
  await field(small).waitFor()
  const read = await holdFile(small)
  await drop(small, { name: 'plan.txt', type: 'text/plain', text: 'later' })
  const closed = small.waitForEvent('close')
  await field(small).evaluate(field => {
    const data = new DataTransfer()
    data.items.add(new File([new Uint8Array(20 << 20)], 'film.mp4'))
    field.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  })
  await expect.poll(() => assets(harbor).length).toBe(1)
  await read()
  await closed
  await expect(page.locator('.row')).toContainText('film')
  await page.reload() // the other window sends what is left
  await expect.poll(() => assets(harbor).length).toBe(2)
  const notes = harbor.files().filter(path => path.endsWith('.md'))
  expect(notes.map(path => harbor.read(path))).toEqual([expect.stringMatching(/film-.*\n\[\[plan-/)])
})

for (const caption of ['', 'Light']) test('Ctrl+O in Quick Log takes the first file along ' + (caption ? 'with a caption' : 'on a blank page'), async ({ harbor }) => {
  const laptop = await harbor.device()
  await laptop.smallWindows()
  const page = await laptop.signIn()
  const [small] = await Promise.all([page.waitForEvent('popup'), page.evaluate(() => void open('/log?small'))])
  await field(small).waitFor()
  const read = await holdFile(small)
  await drop(small, { name: 'lamp.txt', type: 'text/plain', text: 'light' })
  await small.keyboard.type(caption)
  const opened = laptop.context.waitForEvent('page'), closed = small.waitForEvent('close')
  await small.keyboard.press('Control+o')
  await read()
  const [full] = await Promise.all([opened, closed])
  await expect(field(full)).toHaveValue(caption ? /^Light\n\[\[lamp-\w{4}\.txt\]\]\n$/ : /^\[\[lamp-\w{4}\.txt\]\]\n$/)
  await full.keyboard.type('At dusk')
  await expect(waiting(full)).toHaveText('Synced')
  const notes = harbor.files().filter(path => path.endsWith('.md'))
  expect(notes.map(path => harbor.read(path))).toEqual([(await field(full).inputValue()) + '\n'])
  expect(bytes(harbor, assets(harbor)[0]).toString()).toBe('light')
})

test('text is pasted as it is, and an address gives words a link', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  await page.keyboard.type('one two')
  for (const kinds of [['text'], ['text', 'picture']] as const) { // a table brings a picture of itself
    await page.keyboard.press('Control+Shift+ArrowLeft')
    await paste(page, [...kinds])
    await expect(field(page)).toHaveValue('one pasted\n**text**')
    await page.keyboard.press('Control+z')
    await expect(field(page)).toHaveValue('one two')
    await page.keyboard.press('Control+End')
  }
  // Only an address over words makes a link of them, but not in code.
  const url = 'https://sea.example/tide(2)'
  for (const [before, after] of [['the pier', '[the pier](https://sea.example/tide%282%29)'], ['~~~\nthe pier', '~~~\n' + url], ['https://old.example', url]]) {
    await field(page).fill(before)
    await page.keyboard.press('Shift+Home')
    await paste(page, ['text'], url)
    await expect(field(page)).toHaveValue(after)
  }
  await expect(waiting(page)).toHaveText('Synced')
  expect(assets(harbor)).toEqual([])
})

test('what is copied from a website keeps its form', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  /** False: Logbook put it in. True: the browser puts in its plain text. */
  const put = (html: string) => field(page).evaluate((field, html) => {
    const data = new DataTransfer()
    data.setData('text/html', html)
    data.setData('text/plain', 'plain')
    return field.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, html)
  const code = `<div style="white-space: pre"><div><span style="color: #569cd6">const</span><span> a = 1</span></div></div>`
  for (const [html, markdown] of [
    ['<a href="https://a.example/" data-note="Crew" data-link="Map.md">Bay</a>', '[Bay](https://a.example/)'],
    ['<p>Watch <a href="https://a.example/watch?v=abc_">the ferry</a>.</p>', 'Watch [the ferry](https://a.example/watch?v=abc_).'],
    [`<meta charset='utf-8'><h2 style="font-weight:600">The <em>old</em> pier</h2>
      <p>It has <strong>three lamps</strong>, see <a href="https://a.example/x_(y)">the plan</a>.<sup><a href="https://a.example/#n1">[1]</a></sup><br>Second line</p>
      <ul>
        <li>Paint</li>
        <li>Rope <code>8 mm</code>
          <ul><li>red</li><li><input type="checkbox" checked> blue</li></ul>
        </li>
      </ul>
      <ol start="3"><li><p>Third</p></li><li><p>Fourth</p><p>with more</p></li></ol>
      <blockquote><p>Red to port</p><p>on the way in</p></blockquote>
      <pre><code class="language-sh">lamp --pier 3
  --test
</code></pre><hr><script>alert(1)</script>
      <table><thead><tr><th>Lamp</th><th>Color</th></tr></thead><tbody><tr><td>1</td><td>red | green</td></tr></tbody></table>`,
    '## The *old* pier\n\nIt has **three lamps**, see [the plan](https://a.example/x_%28y%29).\nSecond line\n\n- Paint\n- Rope `8 mm`\n  - red\n  - [x] blue\n\n3. Third\n4. Fourth\n   with more\n\n'
      + '> Red to port\n>\n> on the way in\n\n```sh\nlamp --pier 3\n  --test\n```\n\n---\n\n| Lamp | Color |\n| --- | --- |\n| 1 | red \\| green |'],
    // Google Docs, and a mail
    [`<b style="font-weight:normal;" id="docs-internal-guid-1"><h1><span style="font-weight:700">Plan</span></h1><p><span style="font-weight:700">One </span><a href="https://a.example/"><span>two</span></a></p><br /><ul><li><p><span>a</span></p></li><ul><li aria-checked="false"><p><span>b</span></p></li></ul></ul></b>`,
      '# Plan\n\n**One** [two](https://a.example/)\n\n- a\n  - [ ] b'],
    [`<b style="font-weight:normal;" id="docs-internal-guid-2"><span>One </span><span style="font-weight:700;font-style:italic">two</span></b>`, 'One ***two***'],
    [`<div>Hello Sam,<div><br></div><div>see <a href="https://a.example/">https://a.example</a></div><div>and that</div><div><br></div><div><br></div><div>Ada</div></div>`, 'Hello Sam,\n\nsee https://a.example\nand that\n\nAda'],
    // A heading that leads to itself, code in a link, captions, an empty item, a card, and a chat in which the ends of lines are letters
    [`<h2>Lamps<a href="https://a.example/#lamps">¶</a></h2><p>See <a href="https://a.example/in"><code>&lt;input&gt;</code></a></p><figure><figcaption>First</figcaption></figure><figure><figcaption>Second</figcaption></figure>
      <ul><li> </li><li>One</li></ul><a href="https://a.example/pier"><h3>Pier</h3><p>Old</p></a><span style="white-space: pre-wrap">Hi,\n<b>Ada</b></span>`,
      '## Lamps\n\nSee [`<input>`](https://a.example/in)\n\nFirst\nSecond\n\n- One\n\n### [Pier](https://a.example/pier)\n\nOld\n\nHi,\n**Ada**'],
    ['<b>Ada</b> <img alt="😀"><img alt="Photo"><input value="Reply">', '**Ada** 😀'],
    ['<table><tr><td colspan="2">Lamps</td></tr><tr><td>1</td><td>red</td></tr></table>', '| Lamps |  |\n| --- | --- |\n| 1 | red |'],
    ['<pre><span>let a</span><br><span>  b</span></pre>', '```\nlet a\n  b\n```'],
    ['<pre><div>if ready:</div><div>  go()<br></div><div>  stop()</div></pre>', '```\nif ready:\n  go()\n  stop()\n```'],
    ['<pre><button>Copy</button><code class="language-sh">start<div>  wait</div>stop</code></pre>', '```sh\nstart\n  wait\nstop\n```'],
    ['<h1>Old pier</h1>', 'Old pier'], ['<b>pier</b>', 'pier'], ['<pre>npm i\n</pre>', 'npm i'],
    ['<p>3.14 <b>meters</b></p>', '3.14 **meters**'], ['#sea <i>today</i>', '#sea *today*'], ['&gt; 15 <b>knots</b>', '> 15 **knots**'],
    ['<p>- 5 <b>degrees</b></p>', '- 5 **degrees**'], ['<ol start="3"><li>3.14 <b>meters</b></li></ol>', '3.14 **meters**'],
    ['<ul><li>[x] axis</li></ul>', '[x] axis'], ['<ul><li aria-checked="false">Paint</li></ul>', 'Paint'],
    ['<ul><li>[A] pier</li></ul>', '[A] pier'], ['<ul><li><input type="checkbox" checked> Paint</li></ul>', 'Paint'],
    // Plain text is right for a cell or a column of a spreadsheet, a change on GitHub with its numbers, and what a code editor brings along
    ['<table><tr><td>42</td></tr></table>', null], ['<table><tr><td></td><td>1</td></tr><tr><td></td><td>2</td></tr></table>', null], [code, null],
  ] as const) {
    await field(page).fill('')
    expect(await put(html)).toBe(markdown === null)
    await expect(field(page)).toHaveValue(markdown ?? '')
  }
  await field(page).fill('```\n')
  expect(await put('<ul><li>a</li><li>b</li></ul>')).toBe(true) // code gets the plain text
})

test('what is copied from the page of a note is the same in another one', async ({ harbor }) => {
  const text = '# The old pier\n\nIt has **three lamps** and *one* bell, see [the plan](https://a.example/plan) and [[Crew]], or [[Crew|them]]. #sea\nSecond ~~line~~ with `code`\n\n- Paint\n  - red\n- [ ] Order the lenses\n- [ ] Wire\n\n'
    + '[go](../Trip%232/Plan.md#Pier) [here](#Day%20one) [crew](./Crew.md) ![Map|300](assets/Pier%232.gif) ![[assets/Pier.gif|200]] [[assets/Pier.pdf#page=3|Third]]\n\n'
    + '3. Third\n4. Fourth\n\n> Red to port\n>\n> on the way in\n\n```sh\nlamp --pier 3\n  --test\n```\n\n| Lamp | Color |\n| --- | --- |\n| 1 | red |\n\n![[assets/Pier.gif]]\n\n---\n\nThe ==end=='
  harbor.write('Pier.md', text)
  harbor.write('Crew.md', 'Ada')
  harbor.write('assets/Pier.gif', Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'))
  harbor.write('assets/Pier#2.gif', bytes(harbor, 'assets/Pier.gif'))
  const { page } = await harbor.signedIn('/note/Pier.md')
  await page.getByRole('checkbox', { name: 'Wire' }).check()
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Control+c')
  await newNote(page)
  await page.keyboard.press('Control+v')
  await expect(field(page)).toHaveValue(text.replace('[ ] Wire', '[x] Wire'))
  await page.keyboard.press('Control+z')
  await expect(field(page)).toHaveValue('')
})

test('a PDF is dropped, and then several files', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  await page.keyboard.type('Papers')
  await dropOn(page, '.row', { name: 'lost.zip', type: 'application/zip', text: 'zip' }) // a row is no place for it
  await drop(page, { name: 'Invoice [2026].pdf', type: 'application/pdf', text: '%PDF-1.7 made up' })
  await expect(field(page)).toHaveValue(/^Papers\n\[\[Invoice 2026-[0-9a-z]{4}\.pdf\]\]\n$/)
  await expect(waiting(page)).toHaveText('Synced')
  expect(bytes(harbor, assets(harbor)[0]).toString()).toBe('%PDF-1.7 made up')

  // Dropped on the preview, it still goes where the caret was.
  await page.keyboard.press('Control+e')
  await expect(page.locator('article')).toBeVisible()
  await drop(page, { name: 'plan.zip', type: 'application/zip', text: 'zip' }, { name: 'Crew.md', type: '', text: '# Crew' }, { name: 'map.jpg', type: 'image/jpeg', text: 'jpg' })
  await expect(field(page)).toHaveValue(/^Papers\n\[\[.*\]\]\n\[\[plan-[0-9a-z]{4}\.zip\]\]\n\[\[map-[0-9a-z]{4}\.jpg\]\]\n$/)
  await expect(page.getByText('Crew.md is a note. Open it and copy its text here.')).toBeVisible()
  await expect(waiting(page)).toHaveText('Synced')

  // Notes come with their folder, so they are not added one by one.
  await drop(page, { name: 'One.md', type: '', text: 'One' }, { name: 'Two.md', type: '', text: 'Two' })
  await page.getByRole('button', { name: 'Show where' }).click()
  await expect(page.getByRole('tabpanel')).toContainText(harbor.notes)
  await page.keyboard.press('Escape')
  await page.evaluate(() => { DataTransferItem.prototype.webkitGetAsEntry = () => ({ isDirectory: true }) as FileSystemEntry })
  await drop(page, { name: 'Obsidian', type: '', text: '' })
  await expect(page.getByRole('button', { name: 'Show where' })).toBeVisible()
  expect(assets(harbor)).toHaveLength(3)
})

test('a picture is added without a connection, and the app is closed', async ({ persistent: harbor }) => {
  const picture = randomBytes(300_000)
  const before = await harbor.device('phone')
  await before.signIn()
  await before.readyOffline()
  await before.context.close()
  harbor.wire = 'cut'
  const first = await harbor.device('phone')
  await first.page.goto('/log')
  await expect(field(first.page)).toBeFocused()
  await first.page.keyboard.type('In the tunnel ')
  await pick(first.page, { name: 'Tunnel.png', mimeType: 'image/png', buffer: picture })
  await expect(field(first.page)).toHaveValue(/^In the tunnel \n\[\[Tunnel-[0-9a-z]{4}\.png\]\]\n$/)
  await expect(status(first.page)).toHaveText('Saved on device')
  await expect(waiting(first.page)).toHaveText('No connection, 2 waiting')
  await first.context.close()

  const second = await harbor.device('phone')
  await second.page.goto('/log')
  await expect(field(second.page)).toHaveValue(/Tunnel-/)
  await expect(waiting(second.page)).toHaveText('No connection, 2 waiting')
  expect(harbor.files()).toEqual([])
  const sent: string[] = []
  second.page.on('request', request => { if (request.method() === 'POST') sent.push(new URL(request.url()).pathname) })
  harbor.wire = 'fine'
  await wake(second.page)
  await expect(waiting(second.page)).toHaveText('Synced')
  await expect(status(second.page)).toHaveText('Synced')
  expect(assets(harbor)).toHaveLength(1)
  expect(bytes(harbor, assets(harbor)[0]).equals(picture)).toBe(true)
  expect(sent).toEqual(['/api/save', '/api/file']) // notes go first
})

/** How many pictures and PDFs are on this device. */
const kept = (page: Page) => page.evaluate(async () => (await (await caches.open('logbook-files')).keys()).length)
const loads = (page: Page, src: string) => page.evaluate(src => new Promise<boolean>(resolve => {
  const picture = new Image()
  picture.onload = () => resolve(true)
  picture.onerror = () => resolve(false)
  picture.src = src
}), src)

test('keeping pictures offline checks an upload once and gets a replacement', async ({ harbor }) => {
  const { laptop, page } = await harbor.signedIn()
  await laptop.readyOffline()
  await fetchedFiles(page)
  await drop(page, { name: 'pier.png', type: 'image/png', text: 'pier' }, { name: 'boat.png', type: 'image/png', text: 'boat' },
    { name: 'tide.csv', type: 'text/csv', text: 'tide' }) // only the pictures are kept
  await expect.poll(() => kept(page)).toBe(2)
  await expect(waiting(page)).toHaveText('Synced')
  harbor.write(assets(harbor).find(path => path.includes('boat-'))!, 'another boat')
  let pier = 0
  harbor.before = path => { if (path.includes('name=pier-')) pier++ }
  await reloadForFiles(page)
  await expect.poll(() => kept(page)).toBe(3) // the new boat, after checking the pier
  expect(pier).toBe(1)
})

test('keeping files offline skips a file that grew after the size check', async ({ harbor }) => {
  harbor.write('Pinned.md', '[[Trip]]\n')
  harbor.write('Trip.md', '[[map.pdf]] [[plan.pdf]]\n')
  utimesSync(join(harbor.notes, 'Trip.md'), 1, 1) // only the pin brings it along
  harbor.write('Today.md', '[[ticket.pdf]] [[map.pdf]] [[missing.pdf]]\n')
  const { laptop, page } = await harbor.signedIn('/note/Today.md')
  await laptop.readyOffline()
  await fetchedFiles(page)
  for (const name of ['map', 'plan', 'ticket']) harbor.write('assets/' + name + '.pdf', name)
  let plan = 0, map = 0, missing = 0
  harbor.before = path => {
    if (path.includes('name=plan.pdf') && ++plan === 2) harbor.write('assets/plan.pdf', 'a larger plan')
    if (path.includes('name=map.pdf')) map++
    if (path.includes('name=missing.pdf')) missing++
  }
  await reloadForFiles(page)
  await expect.poll(() => missing).toBe(1)
  expect(await kept(page)).toBe(2) // the map and ticket
  expect(plan).toBe(2)
  await reloadForFiles(page)
  await expect.poll(() => missing).toBe(2)
  expect(await kept(page)).toBe(3) // now the larger plan fits
  expect(map).toBe(2) // one HEAD and one GET for both notes and visits
})

test('another window can keep files offline when the first one freezes', async ({ harbor }) => {
  // A PDF alone on its line would make a separate request for a preview.
  harbor.write('Trip.md', 'Ticket [[ticket.pdf]]\n')
  const { laptop, page } = await harbor.signedIn()
  await laptop.readyOffline()
  await fetchedFiles(page)
  harbor.write('assets/ticket.pdf', '%PDF-1.4\nFrom the harbor.\n%%EOF')
  const slow = Promise.withResolvers<void>()
  let asked = 0, closed = 0
  harbor.before = (path, _, reply) => {
    if (path.includes('name=ticket.pdf')) {
      asked++
      reply.once('close', () => closed++)
      return slow.promise
    }
  }
  await reloadForFiles(page)
  await expect.poll(() => asked).toBe(1)
  await page.evaluate(() => document.dispatchEvent(new Event('freeze')))
  await expect.poll(() => closed).toBe(1)
  const other = await laptop.window('/note/Trip.md')
  try {
    await expect(waiting(other)).toHaveText('Synced')
    await other.clock.fastForward(3000)
    await expect.poll(() => asked).toBe(2) // the other window can start before the first has an answer
  } finally { slow.resolve() }
  await expect.poll(() => kept(other)).toBe(1)

  // A replacement that stops halfway leaves the saved ticket readable.
  const ticket = () => other.locator('article a').evaluate(async link =>
    (await fetch(link.getAttribute('href')!, { signal: AbortSignal.timeout(5000) })).text())
  harbor.write('assets/ticket.pdf', '%PDF-1.4\nA later crossing.\n%%EOF')
  harbor.wire = 'stall files'
  try { expect(await ticket()).toContain('From the harbor.') } finally { harbor.cut() }
  harbor.wire = 'fine'
  await expect.poll(ticket).toContain('A later crossing.') // after a second without an answer, it is the saved one once more
  harbor.wire = 'cut'
  expect(await ticket()).toContain('A later crossing.')
})

test('a picture is shown before it is sent', async ({ harbor }) => {
  const { laptop, page } = await harbor.signedIn()
  await laptop.readyOffline()
  harbor.wire = 'cut'
  await paste(page, ['picture'])
  await expect(field(page)).toHaveValue(/png/)
  const drawing = '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><script>document.title = "hacked"</script></svg>'
  await drop(page, { name: 'evil.svg', type: 'image/svg+xml', text: drawing })
  await expect(field(page)).toHaveValue(/svg/)
  await drop(page, { name: 'page.html', type: 'text/html', text: '<script>document.title = "hacked"</script>' })
  await expect(field(page)).toHaveValue(/html/)
  await page.keyboard.press('Control+e')
  const picture = page.locator('article img').first()
  await expect(picture).toHaveAttribute('src', /^blob:/)
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(8)
  const blob = await picture.getAttribute('src')
  expect(await loads(page, blob!)).toBe(true)
  // A drawing could run something, so until then it is a file and not a picture.
  await expect(page.locator('article .missing')).toHaveText(/evil-....\.svg/)
  // A page is only ever downloaded, with its own name.
  const download = page.waitForEvent('download')
  await page.locator('article').getByRole('link', { name: 'page-' }).click()
  expect((await download).suggestedFilename()).toMatch(/^page-....\.html$/)

  harbor.wire = 'fine'
  await wake(page)
  await expect(waiting(page)).toHaveText('Synced')
  await page.keyboard.press('Control+e')
  await page.keyboard.press('Control+e')
  await expect(picture).toHaveAttribute('src', /^\/api\/file/)
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(8)
  await expect.poll(() => loads(page, blob!)).toBe(false) // the memory is free again
  // The picture and the drawing stay on this device, as the server would send them.
  // The same picture can be saved twice, by name and by the address that asked for it.
  await expect.poll(() => page.evaluate(async () => {
    const keys = await (await caches.open('logbook-files')).keys()
    return keys.map(key => {
      const query = new URL(key.url).searchParams
      return query.get('added') ?? query.get('name')
    })
  })).toEqual(expect.arrayContaining([expect.stringMatching(/\.png$/), expect.stringMatching(/\.svg$/)]))
  harbor.cut()
  await page.reload()
  await expect(field(page)).toHaveValue(/png/)
  await page.keyboard.press('Control+e')
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(8)
  const alone = await laptop.context.newPage()
  await alone.goto((await page.locator('article img').nth(1).getAttribute('src'))!)
  await expect(alone.locator('svg')).toHaveCount(1)
  expect(await alone.title()).not.toBe('hacked')
  // A navigation must not wait for the window it is about to open.
  harbor.wire = 'fine'
  harbor.write(assets(harbor).find(path => path.endsWith('.svg'))!, drawing.replace('width="9"', 'width="18"'))
  await expect(async () => { // as with the ticket above
    await alone.reload()
    await expect(alone.locator('svg')).toHaveAttribute('width', '18', { timeout: 3000 })
  }).toPass()
  harbor.cut()
  await page.bringToFront()
  await page.getByRole('button', { name: 'Settings' }).first().click()
  await page.getByRole('button', { name: 'Sign out…' }).click()
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await expect(page.getByLabel('Access key')).toBeVisible()
  expect(await kept(page)).toBe(0)
})

test('a file arrives, but the answer gets lost', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  await page.clock.install()
  let tries = 0
  harbor.after = (path, reply) => {
    // A proxy loses the answer. Chrome may silently retry a closed connection.
    if (path.startsWith('/api/file?') && ++tries === 1) reply.writeHead(502).end()
  }
  await drop(page, { name: 'a.zip', type: '', text: 'once' })
  await expect.poll(() => assets(harbor).length).toBe(1)
  await expect(waiting(page)).toHaveText('1 waiting to sync')
  await page.clock.fastForward(5000)
  await expect(waiting(page)).toHaveText('Synced', { timeout: 10_000 }) // after a while, by itself
  expect(tries).toBe(2)
  expect(assets(harbor)).toHaveLength(1)
  expect(bytes(harbor, assets(harbor)[0]).toString()).toBe('once')
})

test('a slow or refused file holds nothing up', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  const { promise: held, resolve: release } = Promise.withResolvers<void>()
  harbor.before = (path, _, reply) => {
    if (!path.startsWith('/api/file?')) return
    if (path.includes('slow')) return held
    if (path.includes('refused')) reply.writeHead(413).end('a proxy says no')
  }
  await drop(page, { name: 'slow.zip', type: '', text: 'slow' })
  await expect(field(page)).toHaveValue(/slow/)
  await page.keyboard.type('and on')
  await expect.poll(() => harbor.files().map(file => harbor.read(file)).join()).toMatch(/slow.*\nand on/)
  await expect(waiting(page)).toHaveText('1 waiting to sync')
  await drop(page, { name: 'refused'.repeat(8) + '.zip', type: '', text: 'no' }, { name: 'last.zip', type: '', text: 'the last one' })
  await expect(waiting(page)).toHaveText('3 waiting to sync')
  release()
  await expect(page.getByText(/The server refused (?:refused){8}-[0-9a-z]{4}\.zip as too large\. This device still has it\./)).toBeVisible()
  await expect(waiting(page)).toHaveText('1 waiting to sync')
  expect(assets(harbor)).toHaveLength(2)

  await page.reload()
  const notice = page.getByRole('alert').filter({ hasText: 'The server refused' })
  await page.setViewportSize({ width: 320, height: 380 })
  expect(await notice.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true)
  await page.setViewportSize({ width: 1000, height: 700 })
  const download = page.waitForEvent('download')
  await notice.getByRole('button', { name: 'Download' }).click()
  expect(readFileSync(await (await download).path(), 'utf8')).toBe('no')

  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Sign out…' }).click()
  await expect(page.getByText('1 file is not on the server yet and would be lost.')).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('button', { name: 'Close' }).click()

  harbor.before = undefined
  await notice.getByRole('button', { name: 'Try again' }).click()
  await expect(waiting(page)).toHaveText('Synced')
  expect(assets(harbor)).toHaveLength(3)
})

test('there is no room for a file', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  await page.keyboard.type('before')
  await page.evaluate(() => {
    const { add } = IDBObjectStore.prototype
    let left = 2
    IDBObjectStore.prototype.add = function (...all) { if (left-- > 0) throw new DOMException('No room', 'QuotaExceededError'); return add.apply(this, all) }
  })
  await drop(page, { name: 'big.zip', type: '', text: 'x' })
  await expect(page.getByText('This device has no room for big.zip, so it was not added.')).toBeVisible()
  await expect(field(page)).toHaveValue('before')
  await expect(waiting(page)).toHaveText('Synced')
  expect(assets(harbor)).toEqual([])
  // The pictures that stayed here go first. The server has them too.
  await page.evaluate(async () => { await (await caches.open('logbook-files')).put('/x', new Response('x')) })
  await drop(page, { name: 'small.zip', type: '', text: 'x' })
  await expect(field(page)).toHaveValue(/^before\n\[\[small-\w{4}\.zip\]\]/)
  expect(await kept(page)).toBe(0)
})

test('a late file leaves the next letters in the search', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  await page.keyboard.type('Dock')
  const read = await holdFile(page)
  await drop(page, { name: 'chart.zip', type: '', text: 'here' })
  await page.keyboard.press('Control+Shift+f')
  await page.keyboard.type('har')
  await read()
  await expect(field(page)).toHaveValue(/chart-/)
  await page.keyboard.type('bor')
  expect(await page.getByRole('searchbox').inputValue()).toBe('harbor')
  await expect(waiting(page)).toHaveText('Synced')
  const notes = harbor.files().filter(path => path.endsWith('.md'))
  expect(notes.map(path => harbor.read(path))).toEqual([expect.stringMatching(/^Dock\n\[\[chart-\w{4}\.zip\]\]\n+$/)])
})

for (const words of ['newer\n', '']) test('another note is opened before the file ' + (words ? 'is stored' : 'on a blank page is stored'), async ({ harbor }) => {
  const older = 'Logs/2026-12-01-080000.md'
  harbor.write(older, 'older\n')
  const { page } = await harbor.signedIn()
  await newNote(page)
  await page.keyboard.type(words.trim())
  const read = await holdFile(page)
  await drop(page, { name: 'late.zip', type: '', text: 'x' })
  await page.locator('.row', { hasText: 'older' }).click()
  await expect(field(page)).toHaveValue('older')
  await read()
  const others = () => harbor.files().filter(file => file.endsWith('.md') && file !== older).map(file => harbor.read(file)!.replace(/-\w{4}\.zip\]\]\n+$/, ''))
  await expect.poll(others).toEqual([words + '[[late'])
  expect(harbor.read(older)).toBe('older\n')
  await expect(field(page)).toHaveValue('older')
})

test('the largest file', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  const sent: string[] = []
  page.on('request', request => { if (request.method() === 'POST') sent.push(new URL(request.url()).pathname) })
  await page.evaluate(() => {
    const data = new DataTransfer()
    const half = new Uint8Array(25 << 20).fill(7)
    data.items.add(new File([half, half], 'film.mp4'))
    data.items.add(new File([half, half, '!'], 'longer.mp4'))
    document.querySelector('main')!.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }))
  })
  await expect(page.getByText('longer.mp4 is over 50 MB, so it was not added.')).toBeVisible()
  await expect(field(page)).toHaveValue(/^\[\[film-....\.mp4\]\]\n$/)
  await expect(waiting(page)).toHaveText('Synced', { timeout: 15_000 })
  const file = bytes(harbor, assets(harbor)[0])
  expect(file.length).toBe(50 << 20)
  expect(file.every(byte => byte === 7)).toBe(true)
  expect(sent).toEqual(['/api/save', '/api/file'])
})

test('two windows send a file once', async ({ harbor }) => {
  const { laptop, page: a } = await harbor.signedIn()
  const b = await laptop.window()
  const sent: string[] = []
  for (const page of [a, b]) page.on('request', request => { if (request.url().includes('/api/file?')) sent.push(request.url()) })
  await drop(a, { name: 'a.zip', type: '', text: 'a' })
  await Promise.all([wake(a), wake(b)])
  await expect(waiting(a)).toHaveText('Synced')
  await expect(waiting(b)).toHaveText('Synced')
  await expect.poll(() => assets(harbor).length).toBe(1)
  expect(sent).toHaveLength(1)
})

test('another window finishes an upload when the first freezes', async ({ harbor }) => {
  const { laptop, page } = await harbor.signedIn()
  const asked = Promise.withResolvers<void>(), held = Promise.withResolvers<void>()
  harbor.before = path => {
    if (!path.startsWith('/api/file?')) return
    harbor.before = () => {}
    asked.resolve()
    return held.promise
  }
  await drop(page, { name: 'map.zip', type: '', text: 'island' })
  await asked.promise
  await page.evaluate(() => document.dispatchEvent(new Event('freeze')))
  try {
    const other = await laptop.window()
    await expect(field(other)).toHaveValue(/map-\w+\.zip/)
    await expect.poll(() => assets(harbor)).toHaveLength(1)
    await expect(waiting(other)).toHaveText('Synced')
  } finally {
    held.resolve()
    await page.evaluate(() => document.dispatchEvent(new Event('resume')))
  }
  await expect(waiting(page)).toHaveText('Synced')
  expect(assets(harbor)).toHaveLength(1)
  expect(harbor.read(assets(harbor)[0])).toBe('island')
})

for (const answer of ['accepted', 'refused']) test(`another window sends the next file when the first freezes after a file is ${answer}`, async ({ harbor }) => {
  const { laptop, page } = await harbor.signedIn()
  const refused = answer === 'refused'
  const sent: string[] = []
  const held = Promise.withResolvers<void>()
  harbor.before = (path, body) => {
    if (!path.startsWith('/api/file?')) return
    sent.push(body)
    if (body === 'chart') return held.promise
    if (refused) harbor.write(new URL(path, harbor.url).searchParams.get('path')!, 'taken')
  }
  await page.evaluate(refused => {
    // The change reached disk, but Chrome has not delivered the answer yet.
    const { put, delete: remove } = IDBObjectStore.prototype
    const pause = (store: IDBObjectStore) => {
      if (store.name !== 'files') return
      Object.assign(IDBObjectStore.prototype, { put, delete: remove })
      const tx = store.transaction, done = tx.oncomplete!
      tx.oncomplete = event => {
        document.addEventListener('resume', () => done.call(tx, event), { once: true })
        document.dispatchEvent(new Event('freeze'))
        Object.assign(window, { frozen: true })
      }
    }
    if (refused) IDBObjectStore.prototype.put = function (...args) { pause(this); return put.apply(this, args) }
    else IDBObjectStore.prototype.delete = function (key) { pause(this); return remove.call(this, key) }
  }, refused)
  await drop(page, { name: 'map.zip', type: '', text: 'map' }, { name: 'chart.zip', type: '', text: 'chart' })
  await page.waitForFunction(() => 'frozen' in window)
  const other = await laptop.window()
  try {
    await expect.poll(() => sent).toEqual(['map', 'chart'])
    await page.evaluate(() => document.dispatchEvent(new Event('resume')))
    // The first window must learn what reached disk before the next file changes the queue.
    if (refused) await expect(page.getByText(/The server refused map-\w+\.zip/)).toBeVisible()
    else await expect(waiting(page)).toHaveText('1 waiting to sync')
  } finally { held.resolve() }
  for (const tab of [page, other]) await expect(waiting(tab)).toHaveText(refused ? '1 waiting to sync' : 'Synced')
  expect(sent).toEqual(['map', 'chart'])
})

// Pictures for people to look at: SHOTS=folder.
const SHOTS = process.env.SHOTS
test('how it looks', async ({ harbor }) => {
  test.skip(!SHOTS, 'only on request')
  mkdirSync(SHOTS!, { recursive: true })
  harbor.before = (path, _, reply) => {
    if (path.startsWith('/api/file?')) reply.writeHead(413).end()
  }
  for (const [name, options] of [['desktop', {}], ['phone', phone]] as const) for (const colorScheme of ['light', 'dark'] as const) {
    const device = await harbor.device(name + colorScheme, { ...options, colorScheme })
    const page = await device.signIn()
    const shot = (what: string) => page.screenshot({ path: join(SHOTS!, `${name}-${colorScheme}-${what}.png`) })
    await newNote(page)
    await field(page).focus()
    await page.keyboard.type('# Harbor walk\n\nThe new crane is up.\n\n')
    await drop(page, { name: 'Crane at dusk.png', type: 'image/png', text: 'x' }, { name: 'Timetable.pdf', type: 'application/pdf', text: 'x' }, { name: 'Tide tables.zip', type: '', text: 'x' })
    await expect(page.getByText('The server refused 3 files')).toBeVisible()
    expect(assets(harbor)).toEqual([])
    await shot('refused')
    await page.getByRole('button', { name: 'Commands' }).click()
    await shot('menu')
    await page.keyboard.press('Escape')
    if (name === 'phone') await page.getByRole('button', { name: 'Show the list' }).click()
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('button', { name: 'Sign out…' }).click()
    await shot('settings')
    await device.context.close()
  }
})
