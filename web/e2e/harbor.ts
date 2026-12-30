// The place the tests run in: a real server with its own notes, a wire in
// front of it that can be cut, and as many devices as a test needs.
import { test as base, chromium, expect, webkit, type BrowserContext, type BrowserContextOptions, type Page } from '@playwright/test'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'

/** BROWSER=webkit runs the tests in the engine of Safari. */
export const safari = process.env.BROWSER === 'webkit'
export const NO_ROUTE = 'WebKit does not show the tests what a service worker asks for'
const [browser, channel] = safari ? [webkit, undefined] : [chromium, 'chrome']
const BIN = join(import.meta.dirname, '../../bin/logbook')

export class Harbor {
  readonly dir = mkdtempSync(join(tmpdir(), 'logbook-test-'))
  readonly notes = join(this.dir, 'notes')
  readonly state = join(this.dir, 'state')
  key = ''
  url = ''
  /** What the wire does with a request. */
  wire: 'fine' | 'cut' | 'lose answers' | 'stall files' = 'fine'
  /** Every save that reached the server. */
  saves: { text: string }[] = []
  /** Windows that wait for a change now. */
  waits = 0
  /** Changes what the server sends for a file. */
  rewrite: (path: string, body: string) => string = (_, body) => body
  /** Hears of every request, and can hold it up. */
  before: (path: string, body: string, reply: ServerResponse) => unknown = () => {}
  #server: ChildProcess | undefined
  #port = 0
  #wire: Server | undefined
  readonly devices: Device[] = []

  async start() {
    mkdirSync(this.notes, { recursive: true })
    this.newKey()
    await this.#serve()
    this.#wire = createServer((ask, answer) => {
      if (this.wire === 'cut') return void ask.socket.destroy()
      const chunks: Buffer[] = []
      ask.on('data', chunk => chunks.push(chunk))
      ask.on('end', async () => {
        const body = Buffer.concat(chunks)
        await this.before(ask.url!, body.toString(), answer)
        if (ask.socket.destroyed) return
        if (ask.url === '/api/save') this.saves.push(JSON.parse(body.toString()))
        const lose = this.wire === 'lose answers' && ask.method === 'POST'
        const plain = !ask.url!.startsWith('/api/')
        const pass = request({ port: this.#port, method: ask.method, path: ask.url, headers: plain ? { ...ask.headers, 'accept-encoding': '' } : ask.headers }, (back: IncomingMessage) => {
          const parts: Buffer[] = []
          back.on('data', part => parts.push(part))
          back.on('end', () => {
            if (lose) return void ask.socket.destroy()
            let data = Buffer.concat(parts)
            const { 'transfer-encoding': _encoding, ...headers } = back.headers
            if (/javascript|html/.test(headers['content-type'] ?? '')) {
              data = Buffer.from(this.rewrite(ask.url!, data.toString()))
              delete headers['content-length']
            }
            // With this, WebKit sometimes never opens a page: https://bugs.webkit.org/show_bug.cgi?id=327297
            if (safari) delete headers['cross-origin-opener-policy']
            answer.writeHead(back.statusCode!, headers)
            if (this.wire === 'stall files' && ask.url!.startsWith('/api/file/') && back.statusCode === 200) answer.write(data.subarray(0, data.length / 2))
            else answer.end(data)
          })
        })
        pass.on('error', () => ask.socket.destroy())
        if (ask.url === '/api/wait') {
          this.waits++
          answer.on('close', () => { this.waits--; pass.destroy() })
        }
        pass.end(body)
      })
    })
    await new Promise<void>(resolve => this.#wire!.listen(0, '127.0.0.1', resolve))
    this.url = `http://127.0.0.1:${(this.#wire.address() as AddressInfo).port}`
  }

  async #serve() {
    this.#server = spawn(BIN, ['serve', '--vault', this.notes, '--state', this.state, '--listen', '127.0.0.1:0'], { stdio: ['ignore', 'ignore', 'pipe'] })
    this.#port = await new Promise<number>((resolve, reject) => {
      let log = ''
      this.#server!.stderr!.on('data', data => {
        log += data
        const port = /127\.0\.0\.1:(\d+)/.exec(log)?.[1]
        if (port) resolve(Number(port))
      })
      this.#server!.on('exit', () => reject(new Error('The server stopped: ' + log)))
    })
  }

  /** Also cuts the connections that are open. */
  cut() {
    this.wire = 'cut'
    this.#wire!.closeAllConnections()
  }

  /** Stops the server as a service manager does, and starts it again. */
  async restart() {
    this.#server!.removeAllListeners('exit')
    const gone = new Promise(resolve => this.#server!.on('exit', resolve))
    this.#server!.kill('SIGTERM')
    await gone
    await this.#serve()
  }

  /** Lets an agent in that can change notes, and gives back its key. */
  agent(name: string) { return /logbook_\S+/.exec(execFileSync(BIN, ['agent', 'add', name, '--write', '--state', this.state], { stdio: ['ignore', 'pipe', 'ignore'] }).toString())![0] }
  /** What an agent gets to read when it uses a tool. A number is why it may not. */
  async use(key: string, name: string, args: unknown): Promise<string | number> {
    const answer = await fetch(this.url + '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
    return answer.ok ? (await answer.json()).result.content[0].text : answer.status
  }
  /** An agent moves a note to the trash. It hears first which version it has to give. */
  async discard(key: string, path: string) {
    const [, version] = /version as (\w+)/.exec(await this.use(key, 'trash', { path }) as string)!
    return this.use(key, 'trash', { path, version })
  }
  newKey() { this.key = execFileSync(BIN, ['key', '--state', this.state]).toString().trim() }

  write(path: string, text: string | Buffer) {
    const file = join(this.notes, path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, text)
  }
  read(path: string) { return existsSync(join(this.notes, path)) ? readFileSync(join(this.notes, path), 'utf8') : null }
  /** Without what the server is still writing. A note is there a moment before that is gone. */
  files() {
    return readdirSync(this.notes, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile() && !/^\.logbook-[A-Z2-7]{26}\./.test(entry.name))
      .map(entry => join(entry.parentPath, entry.name).slice(this.notes.length + 1)).sort()
  }

  /** A browser with its own storage. The same name is the same device. */
  async device(name = 'laptop', options: BrowserContextOptions = {}): Promise<Device> {
    const profile = join(this.dir, 'device-' + name)
    const context = await browser.launchPersistentContext(profile, { channel, baseURL: this.url, viewport: { width: 1000, height: 700 }, timezoneId: 'America/St_Johns', ...options })
    const device = new Device(this, context, profile)
    this.devices.push(device)
    return device
  }

  /** A laptop on the first page of a test. */
  async signedIn(path?: string) {
    const laptop = await this.device()
    return { laptop, page: await laptop.signIn(path) }
  }

  async onPhone(path?: string) {
    const device = await this.device('phone', phone)
    return { device, page: await device.signIn(path) }
  }

  async stop() {
    await Promise.all(this.devices.map(({ context }) => context.close().catch(() => {})))
    this.#wire?.closeAllConnections()
    this.#wire?.close()
    this.#server?.removeAllListeners('exit')
    this.#server?.kill('SIGKILL')
    rmSync(this.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}

export class Device {
  readonly harbor: Harbor
  readonly context: BrowserContext
  readonly profile: string
  page: Page
  problems: string[] = []

  constructor(harbor: Harbor, context: BrowserContext, profile: string) {
    this.harbor = harbor
    this.context = context
    this.profile = profile
    this.page = context.pages()[0]
    context.on('weberror', error => {
      const message = error.error().message
      // Safari's engine calls it an error when a page is left while it loads a part of the app.
      if (!message.endsWith('Importing a module script failed.')) this.problems.push(message)
    })
  }

  async window(path = '/log'): Promise<Page> {
    const page = await this.context.newPage()
    await page.goto(path)
    await page.locator('main').waitFor()
    // Until the note is there, keys go to a blank page.
    if (path.startsWith('/note/')) await expect(page.locator('main > header .path')).toHaveText(path.slice(6))
    return page
  }

  async signIn(path = '/log') {
    await this.page.goto(path)
    await this.page.getByLabel('Access key').fill(this.harbor.key)
    await this.page.keyboard.press('Enter')
    await this.page.locator('.app').waitFor() // a phone may show the list, and not main
    await expect(this.page.locator('.sync')).toHaveText('Synced')
    return this.page
  }

  /** From now on, /log?small opens as a window of its own, as from desktop/logbook-entry, and not as a tab. */
  async smallWindows() {
    await this.context.addInitScript(() => {
      const real = window.matchMedia.bind(window)
      const small = () => location.search.includes('small') || sessionStorage.getItem('logbook.small') !== null // Chrome runs this before a popup has its address
      window.matchMedia = query => real(query === '(display-mode: browser)' && small() ? 'not all' : query)
    })
  }

  /** Waits until this device would start without a connection. */
  async readyOffline() {
    await this.page.evaluate(async () => {
      await navigator.serviceWorker.ready
      while (!navigator.serviceWorker.controller) await new Promise(resolve => setTimeout(resolve, 20))
    })
  }

  /** As if Android had closed the app: nothing gets to say goodbye. */
  async killed() {
    const gone = new Promise(resolve => this.context.once('close', resolve))
    try { execFileSync('pkill', ['-9', '-f', `user-data-dir=${this.profile}`]) } catch { /* the helpers may be gone first */ }
    await gone
  }
}

/** The editor. It has the text of the note also while the preview is there. */
export const field = (page: Page) => page.getByRole('textbox', { name: 'Note', exact: true, includeHidden: true })
export const status = (page: Page) => page.locator('main > header .status')
export const newNote = async (page: Page) => {
  await expect(page.getByRole('dialog')).toHaveCount(0) // a note has its new name a moment before the dialog goes, and that takes the keys
  await page.keyboard.press(await page.evaluate(() => matchMedia('(display-mode: browser)').matches) ? 'Control+Shift+o' : 'Control+n')
  await expect(field(page)).toHaveValue('')
}

/** A log for tests that need just one. */
export const ENTRY = 'Logs/2026-12-01-080000.md'
export const phone = { viewport: { width: 393, height: 760 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }
/** Something in the menu of Ctrl+K, by its key. */
export const command = async (page: Page, key: string) => { await page.keyboard.press('Control+k'); await page.keyboard.press(key) }
/** Makes a window ask the server at once. */
export const wake = (page: Page) => page.evaluate(() => dispatchEvent(new Event('online')))

/** Holds one kind of request until it is let go. */
export function hold(harbor: Harbor, path: string) {
  const held = Promise.withResolvers<void>()
  const asked = Promise.withResolvers<void>()
  let calls = 0
  harbor.before = url => {
    if (url !== path) return
    calls++
    asked.resolve()
    return held.promise
  }
  return { asked: asked.promise, go: held.resolve, count: () => calls }
}

/** The next file waits until the call of what this gives back. A later one can finish first. */
export async function holdFile(page: Page) {
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer
    File.prototype.arrayBuffer = async function () {
      File.prototype.arrayBuffer = read
      await new Promise(resolve => addEventListener('read-it', resolve, { once: true }))
      return read.call(this)
    }
  })
  return () => page.evaluate(() => dispatchEvent(new Event('read-it')))
}

/** The paths of all notes in the storage of the device. */
export const kept = (page: Page) => page.evaluate(() => new Promise<string[]>((resolve, reject) => {
  const open = indexedDB.open('logbook')
  open.onerror = () => reject(open.error)
  open.onsuccess = () => {
    const all = open.result.transaction('notes').objectStore('notes').getAll()
    all.onsuccess = () => { open.result.close(); resolve(all.result.map(note => note.path).sort()) }
  }
}))

/** From the next page on, reading all notes takes until readAll. The one that was open last is there before. */
export const holdNotes = (page: Page) => page.addInitScript(() => {
  const { getAll } = IDBObjectStore.prototype, held = new WeakSet<IDBTransaction>()
  IDBObjectStore.prototype.getAll = function (...args) {
    // Keep the transaction open, however many requests read the list.
    const turn = () => {
      if ((window as { go?: string }).go?.includes(this.name)) return
      try { this.get('-').onsuccess = turn } catch (error) {
        // WebKit can deliver one last answer after the app aborts the read.
        if (!(error instanceof DOMException && error.name === 'TransactionInactiveError')) throw error
      }
    }
    if (!held.has(this.transaction)) { held.add(this.transaction); turn() }
    return getAll.apply(this, args)
  }
})
export const readAll = (page: Page, go = 'notes files') => page.evaluate(go => { Object.assign(window, { go }) }, go)

export const test = base.extend<{ harbor: Harbor }>({
  harbor: async ({}, use) => {
    const harbor = new Harbor()
    await harbor.start()
    await use(harbor)
    await harbor.stop()
    for (const device of harbor.devices) expect(device.problems, basename(device.profile)).toEqual([])
  },
})
export { expect }
