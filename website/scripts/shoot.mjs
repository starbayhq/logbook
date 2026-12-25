#!/usr/bin/env node
// Take pictures of the built site in light and dark, and save them in shots/.
//
//   pnpm shoot                    the first screen, on a desktop and on a phone
//   pnpm shoot --full             the whole page
//   pnpm shoot --width 768,1024   other widths
//   pnpm shoot --path /nowhere/   another address
import { mkdir } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';
import { openDist, origin } from './lib/browser.mjs';

const { values } = parseArgs({ options: { full: { type: 'boolean' }, width: { type: 'string', default: '1440,390' }, path: { type: 'string', default: '/' } } });
await mkdir('shots', { recursive: true });
const browser = await chromium.launch();
/** @param {number} width @param {'light' | 'dark'} colorScheme */
async function shoot(width, colorScheme) {
  const phone = width < 640;
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: phone ? 2 : 1, isMobile: phone, hasTouch: phone, colorScheme });
  await openDist(context);
  const page = await context.newPage();
  await page.goto(origin + values.path, { waitUntil: 'networkidle' });
  // Pictures further down load when they come near the screen.
  await page.evaluate(async full => {
    await document.fonts.ready;
    const shown = [...document.images].filter(image => image.checkVisibility());
    if (full) for (const image of shown) image.loading = 'eager';
    await Promise.all(shown.filter(image => image.loading === 'eager').map(image => image.decode()));
  }, values.full);
  const file = `shots/${width}.${colorScheme}.png`;
  await page.screenshot({ path: file, fullPage: values.full });
  console.log(file);
  await context.close();
}

// Two themes at a time for two widths, so at most four pages are open.
const widths = values.width.split(',').map(Number);
while (widths.length) await Promise.all(widths.splice(0, 2).flatMap(width => [shoot(width, 'light'), shoot(width, 'dark')]));
await browser.close();
