// Finding Quick Log, trying it, and putting it on a key. What happens in the small window is in editor.spec.ts.
import type { Page } from '@playwright/test'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, field, safari, status, test, type Harbor } from './harbor.ts'

const phone = { viewport: { width: 393, height: 760 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }
const hint = (page: Page) => page.getByRole('region', { name: 'Quick Log' }).filter({ hasText: 'Capture a thought from anywhere' })
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Settings' })
const section = (page: Page) => dialog(page).getByRole('region', { name: 'Quick Log' })
const on = (page: Page, platform: string) => page.addInitScript(platform => { Object.defineProperty(navigator, 'platform', { get: () => platform }) }, platform)
const choose = (page: Page, name: string) => section(page).getByRole('radio', { name, exact: true }).check()
const openSetup = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await section(page).getByRole('button', { name: 'Set up keyboard shortcut' }).click()
}

test('Logs tell about Quick Log once, until it is answered', async ({ harbor }) => {
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await expect(hint(page)).toBeVisible()
  // It does not get in the way of writing.
  await expect(field(page)).toBeFocused()
  await page.keyboard.type('one two')
  await page.keyboard.press('ArrowLeft')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button', { name: /^Notes/ }).click()
  await expect(hint(page)).toBeHidden()
  await page.getByRole('group', { name: 'Which notes' }).getByRole('button', { name: /^Logs/ }).click()
  await expect(hint(page)).toBeVisible()
  await page.reload() // as an update does
  await expect(hint(page)).toBeVisible()

  await field(page).click()
  await page.keyboard.press('Control+Home')
  await hint(page).getByRole('button', { name: 'Maybe later' }).click()
  await expect(hint(page)).toBeHidden()
  await page.keyboard.type('zero ')
  await expect(field(page)).toHaveValue('zero one two')
  await page.reload()
  await expect(field(page)).toHaveValue('zero one two')
  await expect(hint(page)).toHaveCount(0)
  const other = await laptop.window()
  await expect(hint(other)).toHaveCount(0)
  await other.getByRole('button', { name: 'Settings', exact: true }).click()
  await other.getByRole('button', { name: 'Sign out…' }).click()
  await other.getByRole('button', { name: 'Sign out', exact: true }).click()
  await page.getByLabel('Access key').waitFor()
  await laptop.signIn()
  await expect(hint(page)).toHaveCount(0) // it is still the same computer
  expect(laptop.problems).toEqual([])
})

test('the hint is there for somebody who has used Logbook for long, and in one window only', async ({ harbor }) => {
  harbor.write('Logs/2026-12-01-080000.md', 'an entry\n')
  const laptop = await harbor.device()
  await laptop.smallWindows()
  let page = await laptop.signIn('/log?small')
  await page.locator('.row').waitFor()
  await expect(hint(page)).toHaveCount(0)
  page = await laptop.window('/')
  await expect(hint(page)).toHaveCount(0) // these are the notes
  await page.evaluate(() => localStorage.setItem('logbook.rail', 'hidden'))
  await page.close()
  page = await laptop.window()
  await expect(hint(page)).toHaveCount(0) // it was not seen like this, so it still comes
  await page.keyboard.press('Control+\\')
  await expect(hint(page)).toBeVisible()
  const other = await laptop.window()
  await other.locator('.row').waitFor()
  await expect(hint(other)).toHaveCount(0)
  await expect(hint(page)).toBeVisible()
})

test('windows that are open together have one hint, and one answer', async ({ harbor }) => {
  const laptop = await harbor.device()
  const page = await laptop.signIn('/') // the notes, where it does not show
  const other = await laptop.window('/')
  const logs = (page: Page) => page.getByRole('group', { name: 'Which notes' }).getByRole('button', { name: /^Logs/ }).click()
  await logs(page)
  await expect(hint(page)).toBeVisible()
  await logs(other)
  await expect(hint(other)).toHaveCount(0)
  await expect(hint(page)).toBeVisible()
  // Set up in the other one, so this one need not tell any more. Nor after a reload.
  await other.keyboard.press('Control+k')
  await other.keyboard.press('q')
  await expect(section(other)).toBeFocused()
  await expect(hint(page)).toHaveCount(0)
  await page.reload()
  await page.locator('main').waitFor()
  await expect(hint(page)).toHaveCount(0)
})

test('a hint that nobody could see still comes', async ({ harbor }) => {
  const laptop = await harbor.device('laptop', { viewport: { width: 500, height: 700 } })
  const page = await laptop.signIn()
  await page.getByRole('button', { name: 'Hide or show the list' }).click()
  await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeVisible()
  await expect(hint(page)).toHaveCount(0) // there is no room for it
  const seen = () => page.evaluate(() => localStorage.getItem('logbook.hint'))
  expect(await seen()).toBe(null)
  // A window in the background does not count either.
  await page.evaluate(() => Object.defineProperty(document, 'hidden', { value: true, configurable: true }))
  await page.setViewportSize({ width: 1000, height: 700 })
  await expect(hint(page)).toBeVisible()
  expect(await seen()).toBe(null)
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false }); document.dispatchEvent(new Event('visibilitychange')) })
  expect(await seen()).toBe('seen')
  await expect(hint(page)).toBeVisible()
})

test('a window that has not heard of the other one yet looks before it shows the hint', async ({ harbor }) => {
  const page = await (await harbor.device()).signIn('/')
  await page.evaluate(() => localStorage.setItem('logbook.hint', 'seen')) // which tells other windows, but not this one
  await page.getByRole('group', { name: 'Which notes' }).getByRole('button', { name: /^Logs/ }).click()
  await expect(page).toHaveURL(/\/log/)
  await expect(hint(page)).toHaveCount(0)
})

test('the hint and Ctrl+K lead to Quick Log in Settings', async ({ harbor }) => {
  const laptop = await harbor.device('laptop', { viewport: { width: 900, height: 480 } })
  const page = await laptop.signIn()
  await page.keyboard.type('writing')
  await hint(page).getByRole('button', { name: 'Set up Quick Log' }).click()
  const there = async () => {
    await expect(section(page)).toBeFocused()
    await expect(section(page)).toBeInViewport({ ratio: 1 })
    await expect(dialog(page).getByRole('tab', { name: 'General' })).toHaveAttribute('aria-selected', 'true')
    await expect(section(page).getByRole('radio')).toHaveCount(0) // nothing about systems before it is asked for
  }
  await there()
  await page.keyboard.press('Escape')
  await expect(hint(page)).toHaveCount(0)
  await page.keyboard.type(' on')
  await expect(field(page)).toHaveValue('writing on')

  await page.keyboard.press('Control+k')
  await page.getByRole('button', { name: 'Set up Quick Log' }).click()
  await there()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+k')
  await page.keyboard.press('q')
  await there()
  // The keys go on from there, and the sections still take them.
  await page.keyboard.press('Tab')
  await expect(section(page).getByRole('button', { name: 'Try Quick Log' })).toBeFocused()
  await dialog(page).getByRole('tab', { name: 'General' }).click()
  await page.keyboard.press('ArrowDown')
  await expect(dialog(page).getByRole('tab', { name: 'Files' })).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(dialog(page).getByRole('tab', { name: 'General' })).toBeFocused()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+,')
  await expect(dialog(page).getByRole('tab', { name: 'General' })).toBeFocused()
  expect(laptop.problems).toEqual([])
})

test('Ctrl+K before the hint is answered answers it too', async ({ harbor }) => {
  const page = await (await harbor.device()).signIn()
  await expect(hint(page)).toBeVisible()
  await page.keyboard.press('Control+k')
  await page.keyboard.press('q')
  await page.keyboard.press('Escape')
  await expect(hint(page)).toHaveCount(0)
})

test('trying Quick Log leaves this window as it is', async ({ harbor }) => {
  harbor.write('Harbor.md', '# Harbor\n')
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await laptop.readyOffline()
  await page.keyboard.type('half a thou')
  await expect(status(page)).toHaveText('Synced')
  // A page that was shared and is not saved yet stays with this window too.
  await page.evaluate(() => { sessionStorage.setItem('logbook.shared', 'from a site'); Object.assign(window, { same: true }) })
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.evaluate(() => {
    const { open } = window
    window.open = (...all) => { Object.assign(window, { features: all[2] }); return open(...all) }
  })
  const [small] = await Promise.all([laptop.context.waitForEvent('page'), section(page).getByRole('button', { name: 'Try Quick Log' }).click()])
  await small.locator('main').waitFor()
  await expect(small).toHaveURL(harbor.url + '/log')
  expect(await page.evaluate(() => (window as { features?: string }).features)).toMatch(/popup,width=860,height=580,/)
  await expect(small.getByLabel('Access key')).toHaveCount(0) // the same sign-in
  await expect(field(small)).toBeFocused()
  await expect(small.getByText('This page is not saved yet.')).toHaveCount(0)
  await expect(small.getByRole('button', { name: 'Settings', exact: true })).toHaveCount(0) // it is Quick Log
  await expect(small.getByRole('region', { name: 'Quick Log' })).toHaveCount(0)
  if (!safari) expect(await small.evaluate(() => innerWidth)).toBe(await small.evaluate(() => outerWidth)) // no list of tabs beside it
  await small.reload() // as an update does
  await expect(field(small)).toBeFocused()
  await expect(small.getByRole('button', { name: 'Settings', exact: true })).toHaveCount(0)
  // The browser remembers the address. In a tab it is all of Logbook.
  const tab = await laptop.window('/log?small')
  await expect(tab.getByRole('button', { name: 'Settings', exact: true })).toBeVisible()
  await tab.close()
  await small.keyboard.press('Control+Shift+o')
  await small.keyboard.type('a quick one')
  await expect(status(small)).toHaveText('Synced')
  await Promise.all([small.waitForEvent('close'), small.keyboard.press('Escape').catch(() => {})]) // it may be gone before the key is up

  await expect(dialog(page)).toBeVisible()
  expect(await page.evaluate(() => (window as { same?: boolean }).same && sessionStorage.getItem('logbook.shared'))).toBe('from a site')
  expect(await page.evaluate(() => sessionStorage.getItem('logbook.small'))).toBe(null)
  await page.keyboard.press('Escape')
  await page.keyboard.type('ght')
  await expect(field(page)).toHaveValue('half a thought')
  await expect(page.locator('.row')).toHaveCount(2)
  await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeVisible()
  expect(laptop.problems).toEqual([])
})

test('Quick Log can be tried without a connection', async ({ harbor }) => {
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await laptop.readyOffline()
  harbor.cut()
  await openSetup(page)
  await choose(page, 'GNOME')
  await expect(section(page).locator('code').first()).toContainText('--program')
  const [small] = await Promise.all([laptop.context.waitForEvent('page'), section(page).getByRole('button', { name: 'Try Quick Log' }).click()])
  await expect(field(small)).toBeFocused()
  await small.keyboard.type('at sea')
  await expect(status(small)).toHaveText('Saved on device')
})

test('each desktop has its own steps, with the address of this Logbook', async ({ harbor }) => {
  const laptop = await harbor.device('laptop', safari ? {} : { permissions: ['clipboard-read', 'clipboard-write'] })
  const page = await laptop.signIn()
  await openSetup(page)
  const codes = section(page).locator('code')
  // Which one this Linux has, no browser says. So nothing is chosen for the owner.
  await expect(section(page).getByRole('radio', { name: 'Linux' })).toBeChecked()
  await expect(section(page).getByRole('radiogroup', { name: 'Desktop' }).getByRole('radio', { checked: true })).toHaveCount(0)
  await expect(codes).toHaveCount(0)
  await expect(section(page)).toContainText('Choose your desktop.')

  for (const desktop of ['Omarchy', 'Hyprland']) {
    await choose(page, desktop)
    await expect(codes).toHaveText([`curl -fsS ${harbor.url}/desktop/quick-log.sh | sh -s -- ${harbor.url}`, `curl -fsS ${harbor.url}/desktop/quick-log.sh | sh -s -- --remove`])
    await expect(section(page)).toContainText('hides it again')
  }
  for (const desktop of ['GNOME', 'KDE', 'Other']) {
    await choose(page, desktop)
    await expect(codes).toHaveCount(3)
    await expect(codes.nth(1)).toHaveText(`sh -c '~/.local/bin/logbook-entry ${harbor.url}'`)
    await expect(codes.first()).toHaveText(`curl -fsS ${harbor.url}/desktop/quick-log.sh | sh -s -- --program`)
    await expect(section(page)).toContainText('This is not tested yet. Each press opens another window.')
  }
  await choose(page, 'macOS')
  await expect(codes).toHaveText([`open -na "Google Chrome" --args '--app=${harbor.url}/log?small'`])
  await expect(section(page)).toContainText('not tested yet')
  await choose(page, 'Windows')
  await expect(codes).toHaveText(['chrome.exe', `--app=${harbor.url}/log?small`])
  await expect(section(page)).toContainText('not tested yet')
  await expect(section(page)).not.toContainText(harbor.key)

  if (!safari) {
    const copy = section(page).getByRole('button', { name: /^Cop/ })
    await copy.nth(1).click()
    await expect(copy).toHaveText(['Copy', 'Copied'])
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`--app=${harbor.url}/log?small`)
  }
  // Without https, a browser lets nothing copy. Then it is at least selected.
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }))
  await section(page).getByRole('button', { name: 'Copy' }).first().click()
  const problem = section(page).getByRole('alert')
  await expect(problem).toContainText('It is selected now')
  expect(await page.evaluate(() => String(getSelection()).trim())).toBe('chrome.exe')
  // It is about this command, so it is under it, and gone with it.
  const [first, said, second] = await Promise.all([codes.first(), problem, codes.last()].map(async one => (await one.boundingBox())!.y))
  expect(first < said && said < second).toBe(true)
  await choose(page, 'macOS')
  await expect(problem).toHaveCount(0)
  expect(laptop.problems).toEqual([])
})

for (const [platform, system] of [['MacIntel', 'macOS'], ['Win32', 'Windows']]) test(`the steps for ${system} are there at once on ${system}`, async ({ harbor }) => {
  const laptop = await harbor.device()
  await on(laptop.page, platform)
  const page = await laptop.signIn()
  await openSetup(page)
  await expect(section(page).getByRole('radio', { name: system })).toBeChecked()
  await expect(section(page).getByRole('radiogroup')).toHaveCount(1)
  await expect(section(page).locator('code').last()).toContainText('/log?small')
})

test('a phone has nothing of it', async ({ harbor }) => {
  const device = await harbor.device('phone', phone)
  const page = await device.signIn()
  await expect(hint(page)).toHaveCount(0)
  await page.getByRole('button', { name: 'Hide or show the list' }).click()
  await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeVisible()
  await expect(hint(page)).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('logbook.hint'))).toBe(null)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(dialog(page)).toContainText('This device')
  await expect(dialog(page)).not.toContainText('Quick Log')
  await page.keyboard.press('Escape')
  await page.locator('.row, footer .main').first().click()
  await page.getByRole('button', { name: 'Commands' }).click()
  await expect(page.getByRole('dialog', { name: 'Commands' })).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'Commands' })).not.toContainText('Quick Log')
})

/** A desktop of its own for the commands: a home folder, and programs that cannot reach the desktop of this computer. */
function desktopFor(harbor: Harbor) {
  const home = join(harbor.dir, 'home'), bin = join(harbor.dir, 'programs'), settings = join(home, '.config/hypr/bindings.lua')
  mkdirSync(join(home, '.config/hypr'), { recursive: true })
  mkdirSync(bin)
  writeFileSync(join(home, '.config/hypr/hyprland.lua'), 'require("default.hypr.omarchy")\nrequire("hypr.bindings")\n')
  writeFileSync(settings, '-- Mine\n')
  for (const one of ['sh', 'script', 'curl', 'awk', 'sed', 'grep', 'cat', 'cp', 'mv', 'ln', 'rm', 'mkdir', 'chmod', 'mktemp', 'readlink', 'tr', 'cmp', 'find', 'sort', 'sleep']) symlinkSync('/usr/bin/' + one, join(bin, one))
  const program = (name: string, text: string) => writeFileSync(join(bin, name), '#!/bin/sh\n' + text, { mode: 0o755 })
  program('hyprctl', `case $1 in reload) echo ok; exit ;; configerrors) echo; exit ;; esac
echo bind; echo '	modmask: 64'; echo '	key: B'; echo '	description: Browser'
if grep -q logbook-entry '${settings}'; then echo bind; echo '	modmask: 8'; echo '	key: A'; echo '	description: Quick Log'; fi\n`)
  /** Runs it as somebody who pastes it into a terminal, and presses Enter if it asks. The server is behind this process, so nothing here may wait. */
  const run = (command: string) => new Promise<string>((resolve, reject) => {
    const terminal = spawn('script', ['-qec', command, '/dev/null'], { env: { HOME: home, PATH: bin }, stdio: ['pipe', 'pipe', 'inherit'], timeout: 10_000 })
    let said = ''
    terminal.stdout.on('data', data => {
      said += data
      if (/to stop: $/.test(said)) terminal.stdin.write('\n')
    })
    terminal.on('error', reject)
    terminal.on('exit', code => { terminal.stdin.destroy(); if (code) reject(new Error(`It ended with ${code}: ${said}`)); else resolve(said) })
  })
  return { home, settings, program, run }
}

test('the commands from Settings put Quick Log on a key, and take it off again', async ({ harbor }) => {
  test.skip(process.platform !== 'linux')
  const page = await (await harbor.device()).signIn()
  await openSetup(page)
  await choose(page, 'Omarchy')
  const [add, remove] = await section(page).locator('code').allTextContents()
  const { home, settings, program, run } = desktopFor(harbor)
  const installed = join(home, '.local/bin/logbook-entry')

  const said = await run(add)
  expect(said).toContain('This will')
  expect(said).toContain('Done. Hyprland has Alt+A for Quick Log.')
  expect(said).not.toContain(harbor.key)
  expect(readFileSync(settings, 'utf8')).toBe(`-- Mine\no.bind("ALT + A", "Quick Log", "~/.local/bin/logbook-entry ${harbor.url}") -- from quick-log.sh\n`)
  expect(readFileSync(installed, 'utf8')).toBe(readFileSync(join(import.meta.dirname, '../../desktop/logbook-entry'), 'utf8'))
  expect(await run(remove)).toContain('Done.')
  expect(readFileSync(settings, 'utf8')).toBe('-- Mine\n')
  expect(existsSync(installed)).toBe(false)

  // The steps for the others: the program, and what their shortcut runs.
  await choose(page, 'GNOME')
  const [get, start, undo] = await section(page).locator('code').allTextContents()
  const opened = join(harbor.dir, 'opened')
  program('xdg-settings', 'echo firefox.desktop\n')
  program('chromium', `echo "$*" >'${opened}'\n`)
  expect(await run(get)).toContain('Now add the shortcut')
  await run(start + '; sleep 0.5')
  expect(readFileSync(opened, 'utf8')).toBe(`--app=${harbor.url}/log?small\n`)
  await run(undo)
  expect(existsSync(installed)).toBe(false)
})

test('the script can be read in the browser', async ({ harbor }) => {
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await laptop.readyOffline()
  await openSetup(page)
  await choose(page, 'Omarchy')
  const [script] = await Promise.all([laptop.context.waitForEvent('page'), section(page).getByRole('link', { name: 'Read the script' }).click()])
  await expect(script.locator('body')).toContainText('It says what it will change, asks first, and needs no sudo.')
})

test('Logbook starts without a connection also if something keeps the script from it', async ({ harbor }) => {
  const asked: string[] = []
  harbor.before = path => { if (path.startsWith('/desktop/')) asked.push(path) }
  const laptop = await harbor.device()
  const page = await laptop.signIn()
  await laptop.readyOffline()
  expect(asked).toEqual([]) // so a proxy that blocks it cannot stop the rest either
  harbor.cut()
  await page.reload()
  await expect(field(page)).toBeFocused()
})
