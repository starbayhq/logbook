import { expect, test as base, type Page } from '@playwright/test';
import { createRequire } from 'node:module';
import { openDist, origin } from '../scripts/lib/browser.mjs';
import { setup, site, sky, starbay } from '../src/data/site';

// Astro brings its own sharp.
const sharp = createRequire(createRequire(import.meta.url).resolve('astro/package.json'))('sharp');

/** A page that opens the built site, and fails the test if it asks another server or a script breaks. */
const test = base.extend({
  baseURL: origin,
  page: async ({ page, context }, use) => {
    const problems: string[] = [];
    await openDist(context);
    page.on('pageerror', error => problems.push(error.message));
    page.on('request', request => { if (new URL(request.url()).origin !== origin) problems.push(request.url()); });
    page.on('response', response => { if (response.status() >= 400 && !response.url().endsWith('/nowhere/')) problems.push(response.url()); });
    await use(page);
    expect(problems).toEqual([]);
  }
});

const themes = ['light', 'dark'] as const;
const field = (page: Page) => page.getByRole('textbox', { name: 'Log' });

const rgb = (hex: string) => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16));

/** The number of pixels that have another color. */
function strangers(data: Uint8Array, channels: number, color: number[]) {
  let count = 0;
  for (let at = 0; at < data.length; at += channels) if (color.some((part, index) => Math.abs(part - data[at + index]) > 3)) count++;
  return count;
}

/** Nothing is wider than the place it is in. */
async function fits(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => [document.documentElement, ...document.querySelectorAll('header, main, footer, section, h1, h2, h3, p, li, dl, figure, .log, .terminal')]
    .filter(element => element.scrollWidth > element.clientWidth + 1 && !element.matches('.visually-hidden') && getComputedStyle(element).display !== 'inline')
    .map(element => `${element.tagName}.${element.className} ${element.textContent!.trim().slice(0, 40)}`))).toEqual([]);
}

for (const width of [320, 390, 640, 768, 832, 1024, 1440, 1920]) {
  test(`fits ${width} px, also with large text`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ['/', '/nowhere/']) {
      await page.goto(path);
      await fits(page);
      await page.addStyleTag({ content: 'html { font-size: 200% }' });
      await fits(page);
    }
  });
}

test('the footer says who makes Logbook, and shows where you are', async ({ page }) => {
  await page.goto('/');
  const { maker } = site, footer = page.locator('footer');
  await expect(footer.getByRole('link', { name: maker.name })).toHaveAttribute('href', maker.website);
  await expect(footer.locator('.fleet a').first()).toHaveAttribute('href', starbay.url);
  await expect(footer.locator('.fleet strong')).toHaveText(['Starbay', 'Pilot', 'Outpost', 'Logbook', 'Deck']);
  await expect(footer.locator('.fleet a').filter({ hasText: 'You are here' })).toHaveText(/Logbook/);
  await expect(page.locator('meta[name="author"]')).toHaveAttribute('content', maker.name);
  const facts = JSON.parse((await page.locator('script[type="application/ld+json"]').textContent())!);
  expect(facts.author).toMatchObject({ name: maker.name, url: maker.website });
});

for (const colorScheme of themes) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme });

    test('text has a contrast of 4.5 to 1', async ({ page }) => {
      await page.goto('/');
      const low = await page.evaluate(() => {
        const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
        const light = (color: string) => {
          canvas.fillStyle = color;
          canvas.fillRect(0, 0, 1, 1);
          const [r, g, b] = [...canvas.getImageData(0, 0, 1, 1).data].map(part => (part /= 255) <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4);
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        return [...document.querySelectorAll('body *:not(svg, svg *, textarea, script, style)')].flatMap(element => {
          if (!element.checkVisibility() || ![...element.childNodes].some(node => node.nodeType === 3 && node.textContent!.trim())) return [];
          let behind = element;
          while (getComputedStyle(behind).backgroundColor === 'rgba(0, 0, 0, 0)' && behind.parentElement) behind = behind.parentElement;
          const [front, back] = [light(getComputedStyle(element).color), light(getComputedStyle(behind).backgroundColor)];
          const ratio = (Math.max(front, back) + 0.05) / (Math.min(front, back) + 0.05);
          return ratio < 4.5 ? [`${ratio.toFixed(2)} ${element.textContent!.slice(0, 40)}`] : [];
        });
      });
      expect(low).toEqual([]);
    });

    const time = colorScheme === 'light' ? 'day' : 'dawn';

    for (const [width, size] of [[390, '-phone'], [831, '-phone'], [832, ''], [1440, '']] as const) {
      test(`one drawing loads early at ${width} px, and none on the 404 page`, async ({ page }) => {
        const drawings: string[] = [];
        page.on('request', request => { if (/dock-.*\.svg/.test(request.url())) drawings.push(request.url()); });
        await page.setViewportSize({ width, height: 900 });
        await page.goto('/nowhere/', { waitUntil: 'networkidle' });
        expect(drawings).toEqual([]);

        // The cache is off in these tests, so Chromium would ask again if the page were complete before
        // its first frame. The fonts wait for that frame.
        await page.route('**/*.woff2', async route => {
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
          await route.fallback();
        });
        await page.goto('/', { waitUntil: 'networkidle' });
        expect(drawings).toEqual([expect.stringContaining(`dock-${time}${size}.`)]);
        // The link in the head asked for it. The image itself would ask later.
        expect(await page.evaluate(() => performance.getEntriesByType('resource').filter(entry => entry.name.includes('/dock-'))
          .map(entry => (entry as PerformanceResourceTiming).initiatorType))).toEqual(['link']);
      });
    }

    test('the drawing leaves its sky to the words', async ({ page }) => {
      await page.goto('/', { waitUntil: 'networkidle' });
      const color = rgb(sky[time]);
      // No seam: the first row of each drawing is the sky, and the last row is the page.
      for (const size of ['', '-phone']) {
        const { data, info } = await sharp(`src/assets/art/dock-${time}${size}.svg`).removeAlpha().raw().toBuffer({ resolveWithObject: true });
        const row = info.width * info.channels, ground = rgb(time === 'day' ? '#fff8e9' : '#1e282b');
        expect(strangers(data.subarray(0, row), info.channels, color)).toBe(0);
        expect(strangers(data.subarray(-row), info.channels, ground)).toBe(0);
      }
      for (const [width, height] of [[390, 844], [768, 1024], [832, 900], [1024, 768], [1440, 900], [1920, 1080], [2560, 1440]]) {
        await page.setViewportSize({ width, height });
        await page.waitForLoadState('networkidle');
        await page.evaluate(() => Promise.all([...document.images].filter(image => image.closest('.hero') && image.checkVisibility()).map(image => image.decode())));
        // The place of every line of text and of both links, without the words themselves.
        const places = await page.evaluate(() => [...document.querySelectorAll('.hero :is(h1, p, .actions a)')].flatMap(element => {
          const range = document.createRange();
          range.selectNodeContents(element);
          return [...range.getClientRects()].map(({ x, y, width, height }) => ({ x: x - 8, y, width: width + 16, height }));
        }));
        const hide = await page.addStyleTag({ content: '.hero .wrap { opacity: 0 }' });
        for (const clip of places) {
          const { data, info } = await sharp(await page.screenshot({ clip })).removeAlpha().raw().toBuffer({ resolveWithObject: true });
          expect(strangers(data, info.channels, color), `pixels of the drawing behind the words at ${width} px, ${JSON.stringify(clip)}`).toBe(0);
        }
        await hide.evaluate(style => (style as Element).remove());
      }
    });
  });
}

test('writing in the log feels like Logbook', async ({ page }) => {
  await page.goto('/');
  await field(page).focus();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Tab');
  await expect(field(page)).toHaveValue(/3 \* 4\.80 \+ 2\.60 = 17$/);
  await page.keyboard.press('Control+z');
  await expect(field(page)).toHaveValue(/2\.60 =$/);

  await page.keyboard.press('Control+a');
  await page.keyboard.type('[] Rope\nLantern');
  await expect(field(page)).toHaveValue('- [ ] Rope\n- [ ] Lantern');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('12 oz to g');
  await expect(page.locator('#write .hint')).toHaveText('340.19 g');
  await page.locator('#write .hint').click();
  await expect(field(page)).toHaveValue(/12 oz to g = 340\.19 g$/);
  await page.locator('#write .md-box').first().click();
  await expect(field(page)).toHaveValue(/^- \[x\] Rope/);

  await field(page).fill('- Pack\n  gloves');
  await field(page).evaluate((box: HTMLTextAreaElement) => box.setSelectionRange(2, 8, 'backward'));
  await page.keyboard.press('Shift+Tab');
  await expect(field(page)).toHaveValue('- Pack\ngloves');
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.type(' Bring ');
  await expect(field(page)).toHaveValue('- Bring gloves');

  // Tab belongs to the text, so Esc lets the keyboard out.
  await field(page).focus();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  await expect(page.locator('#write .tools button').first()).toBeFocused();
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('lines and answers go in by touch, and what one touches is large enough', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: '6 * 8.50 =' }).tap();
    await expect(page.locator('#write .hint').last()).toHaveText('51');
    await field(page).tap();
    await page.keyboard.press('Control+End');
    await page.locator('#write .answer').tap();
    await expect(field(page)).toHaveValue(/6 \* 8\.50 = 51$/);
    const small = await page.evaluate(() => [...document.querySelectorAll('button, .button, .actions a, header a')]
      .filter(element => element.checkVisibility() && !element.closest('.paint') && element.getBoundingClientRect().height < 44).map(element => element.outerHTML));
    expect(small).toEqual([]);
  });
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the log shows a finished example, and nothing that would not work', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#write noscript p')).toContainText('Turn on JavaScript'); // getByText does not look in there
    for (const live of ['Press Tab', 'Nothing you write']) await expect(page.getByText(live)).toBeHidden();
    await expect(page.locator('#write .paint')).toContainText('232.22 °C');
    await expect(page.locator('#write .hint')).toBeVisible();
    await expect(field(page)).toBeHidden();
    await expect(page.locator('main button:visible:not(.hint)')).toHaveCount(0);
  });
});

test('the theme switch works and is remembered, and a command can be copied', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  await page.goto('/');
  await page.locator('header button').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.locator('#setup [data-copy]').click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(setup);
});

test('nothing moves while the page loads or is read', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).moved = [];
    new PerformanceObserver(list => (window as any).moved.push(...list.getEntries().map(entry => (entry as any).value))).observe({ type: 'layout-shift', buffered: true });
  });
  await page.goto('/', { waitUntil: 'networkidle' });
  for (let at = 0; at < 12; at++) { await page.mouse.wheel(0, 700); await page.waitForTimeout(60); }
  expect(await page.evaluate(() => (window as any).moved)).toEqual([]);
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});
