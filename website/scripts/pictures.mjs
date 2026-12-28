#!/usr/bin/env node
// Take the pictures of Logbook: the real app with made-up notes, in both themes.
//
//   Build bin/logbook as described in ../README.md, then run pnpm pictures here.
//
// The script starts that program on a new folder with the notes below, on a free port, and deletes the
// folder again. Every note is made up. Look at each new picture for private details before you commit it.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { chromium } from '@playwright/test';

const sharp = createRequire(createRequire(import.meta.url).resolve('astro/package.json'))('sharp');
const program = resolve(process.env.LOGBOOK_DIR ?? '..', 'bin/logbook');
if (!existsSync(program)) throw new Error('Build bin/logbook first. See ../README.md or set LOGBOOK_DIR to another checkout.');

// The notes tell of a ferry on Saturday. The computer shows the Wednesday before it, the phone that morning.
const wednesday = new Date('2026-12-23T09:12:00Z'), saturday = new Date('2026-12-26T09:12:00Z');
/** @type {[path: string, changed: string, text: string][]} */
const notes = [
  ['Logs/2026-12-23-084106.md', '2026-12-23T08:41:06Z', `Ferry on Saturday, 9:30 from pier 4

- [x] Book the cabin
- [ ] Ask Ines about the tide
- [ ] Charge the handheld

14 nautical miles to km
4 * 18.50 + 32 =
`],
  ['Logs/2026-12-23-071530.md', '2026-12-23T07:15:30Z', 'The harbor was frozen at the edge this morning\n\nFirst ice of the winter. The ducks walked home.\n'],
  ['Logs/2026-12-22-201122.md', '2026-12-22T20:11:22Z', 'Soup for six\n\n2 leeks, 1 kg potatoes, the good stock\n12 fl oz to ml = 354.88 ml\n'],
  ['Logs/2026-12-22-133045.md', '2026-12-22T13:30:45Z', 'Call the sailmaker about the jib\n\nBefore the holidays. Ask what a patch costs. #boat\n'],
  ['Logs/2026-12-21-184410.md', '2026-12-21T18:44:10Z', 'Name for the harbor cat: Fennel\n'],
  ['Logs/2026-12-21-080212.md', '2026-12-21T08:02:12Z', 'Clear sky until ten\n\nSaw Jupiter from the dock. Bring the small telescope next time.\n'],
  ['Logs/2026-12-20-101500.md', '2026-12-20T10:15:00Z', 'Books to give away\n\nTwo boxes. The library takes them on Tuesdays.\n'],
  ['Logs/2026-12-19-164018.md', '2026-12-19T16:40:18Z', 'Paint for the railing\n\n2 tins of white, 1 of red\n820 fl oz to l = 24.25 L\n'],
  ['Logs/2026-12-14-092700.md', '2026-12-14T09:27:00Z', 'What Bo said about old maps\n\nThe coast moves. The names stay.\n'],
  ['Logs/2026-12-11-211300.md', '2026-12-11T21:13:00Z', 'A song about a lighthouse, in three verses\n'],
  ['Logs/2026-12-04-073000.md', '2026-12-04T07:30:00Z', 'Moved the clock in the kitchen five minutes ahead\n'],
  ['Trips/Island weekend.md', '2026-12-23T08:55:00Z', `# Island weekend

The ferry leaves from pier 4 on **Saturday at 9:30**. Ines has the key to the cabin.

## To pack

- [x] Handheld and charger
- [x] Rain jackets
- [ ] The good thermos
- [ ] Chart of the bay, see [[Tides]]

## What it costs

| | Each | Together |
| --- | ---: | ---: |
| Ferry, 4 people | 18.50 | 74.00 |
| Car | | 32.00 |
| Cabin, 2 nights | 95.00 | 190.00 |

> The lighthouse opens on Sunday at ten. Bring coins, they take no cards.

If the wind turns, there is a later boat on Monday.
`],
  ['Trips/Tides.md', '2026-12-18T19:00:00Z', '# Tides\n\nLow water on Sunday at 11:40, in time for the [[Island weekend]].\nThe path to the lighthouse is dry for two hours.\n'],
  ['Trips/Packing list.md', '2026-10-02T10:00:00Z', '# Packing list\n\nFor any trip shorter than a week.\n'],
  ['Boat/Hull and paint.md', '2026-11-28T15:00:00Z', '# Hull and paint\n\nSand in March, paint in April.\n'],
  ['Boat/Rigging.md', '2026-11-15T15:00:00Z', '# Rigging\n\nReplace the port shroud.\n'],
  ['Garden/Beans.md', '2026-06-01T09:00:00Z', '# Beans\n\nSow after the last frost, 12 in apart.\n'],
  ['Garden/Pear tree.md', '2026-09-12T09:00:00Z', '# Pear tree\n\nFirst fruit in its fourth year.\n'],
  ['Recipes/Leek soup.md', '2026-12-22T21:00:00Z', '# Leek soup\n\nServes six.\n'],
  ['Recipes/Rye bread.md', '2026-11-02T09:00:00Z', '# Rye bread\n\nStart the evening before.\n'],
  ['Reading/A Guide to Quiet Stars.md', '2026-10-20T21:00:00Z', '# A Guide to Quiet Stars\n\nRead to page 112.\n'],
  ['Home.md', '2026-08-08T08:00:00Z', '# Home\n\nWhere everything is.\n']
];

const folder = mkdtempSync(join(tmpdir(), 'logbook-pictures-'));
const vault = join(folder, 'notes'), state = join(folder, 'state');
for (const [path, changed, text] of notes) {
  mkdirSync(dirname(join(vault, path)), { recursive: true });
  writeFileSync(join(vault, path), text);
  utimesSync(join(vault, path), new Date(changed), new Date(changed));
}

const key = execFileSync(program, ['key', '--state', state]).toString().trim();
const server = spawn(program, ['serve', '--vault', vault, '--state', state, '--listen', '127.0.0.1:0'], { stdio: ['ignore', 'ignore', 'pipe'] });
const browser = await chromium.launch();
try {
  const port = await new Promise((done, failed) => {
    let log = '';
    server.stderr.on('data', data => { const found = /127\.0\.0\.1:(\d+)/.exec(log += data); if (found) done(found[1]); });
    server.on('exit', () => failed(new Error(`Logbook stopped. ${log}`)));
  });
  const address = `http://127.0.0.1:${port}`;

  /** A signed-in device. @param {Date} time @param {import('@playwright/test').BrowserContextOptions} options */
  async function device(time, options) {
    const context = await browser.newContext({ baseURL: address, locale: 'en-GB', timezoneId: 'UTC', reducedMotion: 'reduce', deviceScaleFactor: 2, ...options });
    await context.clock.install({ time });
    const page = await context.newPage();
    await page.goto('/log');
    await page.getByLabel('Access key').fill(key);
    await page.keyboard.press('Enter');
    await page.locator('.sync', { hasText: 'Synced' }).waitFor({ state: 'attached' });
    return page;
  }

  /** @param {import('@playwright/test').Page} page @param {string} name */
  async function shoot(page, name) {
    await page.evaluate(() => document.fonts.ready);
    const png = await page.screenshot({ caret: 'initial' });
    await sharp(png).webp({ lossless: false, quality: 86, smartSubsample: true }).toFile(`src/assets/pictures/${name}.webp`);
    console.log(`src/assets/pictures/${name}.webp`);
  }

  mkdirSync('src/assets/pictures', { recursive: true });
  for (const [colorScheme, theme] of /** @type {const} */ ([['light', 'day'], ['dark', 'dawn']])) {
    // A note as a finished page, with the folders beside it.
    const desk = await device(wednesday, { colorScheme, viewport: { width: 1440, height: 900 } });
    await desk.goto(`/note/${encodeURIComponent('Trips/Island weekend.md')}`);
    await desk.getByRole('heading', { name: 'Island weekend' }).first().waitFor();
    for (const name of ['Boat', 'Garden', 'Recipes']) await desk.locator('aside').getByRole('button', { name, exact: true }).click();
    await desk.locator('article').focus();
    await desk.mouse.move(1400, 450);
    await shoot(desk, `note-${theme}`);
    await desk.context().close();

    // The same note on a phone, for small screens.
    const phone = await device(saturday, { colorScheme, viewport: { width: 390, height: 624 }, isMobile: true, hasTouch: true });
    await phone.goto(`/note/${encodeURIComponent('Trips/Island weekend.md')}`);
    await phone.getByRole('heading', { name: 'Island weekend' }).first().waitFor();
    await phone.locator('article').focus();
    await shoot(phone, `note-phone-${theme}`);

    // The list on that phone without a connection: two new logs wait on it.
    await phone.setViewportSize({ width: 390, height: 656 });
    await phone.goto('/log');
    await phone.locator('.sync', { hasText: 'Synced' }).waitFor({ state: 'attached' });
    await phone.context().setOffline(true);
    for (const [minutes, text] of /** @type {const} */ ([[24, 'Two seals on the red buoy\n\nOne of them waved. Ines says that they do that.'], [17, 'Cabin 12 has the better view\n\nAsk for it next time']])) {
      await phone.clock.fastForward(minutes * 60_000);
      await phone.getByRole('main').getByRole('button', { name: 'New note' }).click();
      await phone.getByRole('textbox', { name: 'Note', exact: true }).fill(text);
    }
    await phone.locator('main .status:not([hidden])', { hasText: 'Saved on device' }).waitFor();
    await phone.getByRole('button', { name: 'Show the list' }).click();
    await phone.locator('.sync', { hasText: 'No connection, 2 waiting' }).waitFor();
    await shoot(phone, `phone-${theme}`);
    await phone.context().close();
  }
} finally {
  await browser.close();
  server.removeAllListeners('exit');
  server.kill();
  rmSync(folder, { recursive: true, force: true });
}
