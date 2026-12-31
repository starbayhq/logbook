// Measures what Logbook promises to be fast at: pnpm speed
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { brotliDecompressSync, gzipSync } from 'node:zlib'
import { join } from 'node:path'
import { command, field, Harbor } from './harbor.ts'

const NOTES = 5000
const WORDS = 'harbor light tide rope anchor crew fog signal deck map wind chart buoy pier lamp storm quiet morning engine paint'.split(' ')
let seed = 1
const word = () => WORDS[(seed = (seed * 48271) % 2147483647) % WORDS.length]
const lines = (n: number) => Array.from({ length: n }, (_, i) => (i % 7 ? '' : '- [ ] ') + Array.from({ length: 9 }, word).join(' ')).join('\n')

const p95 = (all: number[]) => all.sort((a, b) => a - b)[Math.floor(all.length * 0.95)]
const say = (what: string, value: number, unit: string, limit: number) =>
  console.log(`${value <= limit ? 'ok  ' : 'OVER'} ${what.padEnd(46)} ${value.toFixed(value < 10 ? 1 : 0)} ${unit} (limit ${limit})`)

const harbor = new Harbor()
await harbor.start()
try {
  for (let i = 0; i < NOTES; i++) harbor.write(`Archive/${i % 40}/note ${i}.md`, `# ${word()} ${word()} ${i}\n\n${lines(25)}\n`)
  harbor.write('Archive/7/rare.md', 'The zanzibar was lit at dusk.\n')
  harbor.write('Logs/2026-12-01-080000.md', lines(900) + '\n')

  const dist = join(import.meta.dirname, '../dist/assets')
  let gzip = 0, brotli = 0
  for (const name of readdirSync(dist).filter(name => /\.(js|css)$/.test(name))) {
    const code = readFileSync(join(dist, name)), br = readFileSync(join(dist, name + '.br'))
    if (!brotliDecompressSync(br).equals(code)) throw new Error('The compressed copy differs from ' + name)
    gzip += gzipSync(code).length
    brotli += br.length
  }
  say('App code to download with gzip', gzip / 1024, 'KB', 150)
  say('App code to download with Brotli', brotli / 1024, 'KB', 150)
  say('The program', statSync(join(import.meta.dirname, '../../bin/logbook')).size / 1048576, 'MB', 30)

  for (const [name, rate, slack] of [['laptop', 1, 1], ['slow phone', 4, 1.5]] as const) {
    const firsts: number[] = []
    for (let i = 0; i < 4; i++) {
      const { context, page } = await harbor.device(`${name} ${i}`)
      await page.addInitScript(() => addEventListener('keydown', event => {
        if (event.key !== 'Enter') return
        const look = () => {
          const field = document.querySelector('textarea')
          if (field?.value && field === document.activeElement) Object.assign(window, { first: performance.now() - event.timeStamp })
          else requestAnimationFrame(look)
        }
        look()
      }))
      await (await context.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate })
      await page.goto('/log')
      await page.getByLabel('Access key').fill(harbor.key)
      await page.keyboard.press('Enter')
      const first = await page.waitForFunction(() => (window as unknown as { first?: number }).first)
      firsts.push((await first.jsonValue())!)
      await context.close()
    }
    say(`Signing in to the first note, ${name}`, p95(firsts), 'ms', 300 * slack)
  }

  const key = harbor.agent('pilot')
  const searches: number[] = []
  for (let i = 0; i < 20; i++) {
    const from = performance.now()
    if (!`${await harbor.use(key, 'search', { query: 'zanzibar' })}`.includes('Archive/7/rare.md')) throw new Error('The search did not find the note')
    searches.push(performance.now() - from)
  }
  say(`An agent looks for a rare word in ${NOTES} notes`, p95(searches), 'ms', 150)

  const laptop = await harbor.device()
  const page = laptop.page
  const from = performance.now()
  await page.goto('/log')
  await page.getByLabel('Access key').fill(harbor.key)
  await page.keyboard.press('Enter')
  // Sample every frame. A locator's increasing retry intervals can add half a second.
  await page.waitForFunction(() => document.querySelector('.sync')?.textContent?.trim() === 'Synced')
  say(`First sync of ${NOTES} notes`, performance.now() - from, 'ms', 10_000)
  await laptop.readyOffline()
  const pid = execFileSync('pgrep', ['-f', harbor.notes]).toString().trim().split('\n')[0]
  say('Memory of the server', Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))![1]) / 1024, 'MB', 64)

  const devtools = await laptop.context.newCDPSession(page)
  for (const [name, rate, slack] of [['laptop', 1, 1], ['slow phone', 4, 1.5]] as const) {
    await devtools.send('Emulation.setCPUThrottlingRate', { rate })
    const starts: number[] = []
    for (let i = 0; i < 6; i++) {
      await page.goto('/log')
      await page.waitForFunction(() => document.querySelector('textarea')?.value)
      starts.push(await page.evaluate(() => performance.now()))
    }
    say(`Start to text, ${name}`, p95(starts), 'ms', 500 * slack)
    const work = await page.evaluate(() => { const from = performance.now(); let sum = 0; for (let i = 0; i < 3e7; i++) sum += i % 7; return performance.now() - from + sum * 0 })
    console.log(`     (a fixed piece of work took ${work.toFixed(0)} ms)`)
    await page.locator('.row').first().waitFor()
    await page.waitForTimeout(800)

    // From the key to the frame that shows it.
    await field(page).click()
    await page.evaluate(() => {
      const times: number[] = []
      Object.assign(window, { times })
      addEventListener('keydown', event => requestAnimationFrame(() => {
        const channel = new MessageChannel()
        channel.port1.onmessage = () => times.push(performance.now() - event.timeStamp)
        channel.port2.postMessage(0)
      }), true)
    })
    for (let i = 0; i < 80; i++) { await page.keyboard.press('abcdefg hij'[i % 11]); await page.waitForTimeout(25) }
    const times = () => page.evaluate(() => (window as unknown as { times: number[] }).times.splice(0))
    say(`Typing in a 50 KB note, ${name}`, p95(await times()), 'ms', 50 * slack)

    // Chrome may style every line again, and take longer each time.
    for (let i = 0; i < 8; i++) for (const key of ['Control+k', 'Escape', 'Control+,', 'Escape']) { await page.keyboard.press(key); await page.waitForTimeout(100) }
    say(`The menu and the settings over it, ${name}`, Math.max(...await times()), 'ms', 100 * slack)
    for (let i = 0; i < 8; i++) { await page.keyboard.press('Control+e'); await page.waitForTimeout(200) }
    say(`Between writing and reading it, ${name}`, Math.max(...await times()), 'ms', 100 * slack)
    await field(page).focus()
    await page.keyboard.press('Control+End')

    for (const part of ['\n[[', 'harbor', ' lig']) {
      await page.keyboard.type(part, { delay: 60 })
      await page.getByRole('option').first().waitFor()
    }
    say(`A letter of a name after [[, ${name}`, Math.max(...await times()), 'ms', 50 * slack)
    await page.keyboard.press('Escape')

    await command(page, 'o')
    await page.waitForTimeout(500)
    await page.keyboard.press('Control+Shift+f')
    await times()
    for (const query of ['harbor', 'fog sig', 'zzz']) {
      await page.keyboard.type(query, { delay: 60 })
      for (let i = 0; i < query.length; i++) { await page.keyboard.press('Backspace'); await page.waitForTimeout(30) }
    }
    say(`A letter of a search in ${NOTES} notes, ${name}`, p95(await times()), 'ms', 150 * slack)
    await page.keyboard.press('Escape')
    await command(page, 'o')

    // An absent word makes the first search read every checklist.
    await command(page, 'x')
    const tasks = page.getByRole('dialog')
    await tasks.getByRole('checkbox').first().waitFor()
    const start = performance.now()
    await tasks.getByRole('searchbox').fill('zanzibar')
    await page.waitForFunction(() => document.querySelector('#task-list [role=status]')?.textContent?.trim() === 'No matching tasks.')
    say(`Search all tasks in ${NOTES} notes, ${name}`, performance.now() - start, 'ms', 150 * slack)
    await tasks.getByRole('button', { name: 'Close', exact: true }).click()
  }
} finally {
  await harbor.stop()
}
process.exit()
