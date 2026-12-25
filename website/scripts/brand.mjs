#!/usr/bin/env node
// Copy Logbook's logo files, the colors and the fonts from Starbay's branding folder.
//
//   pnpm brand          write them
//   pnpm check:brand    compare them, and write nothing
//
// Never change these files here. BRANDING_DIR is the branding folder (../../starbay-branding).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tagline } from '../src/data/site.ts';

const branding = process.env.BRANDING_DIR ?? '../../starbay-branding';
const files = {
  'public/favicon.svg': 'logbook/favicon.svg',
  'public/favicon.ico': 'logbook/favicon.ico',
  'public/apple-touch-icon.png': 'logbook/icon-180.png',
  'public/social-preview.png': 'logbook/social-preview.png',
  'public/brand/logbook.svg': 'logbook/logo.svg',
  'public/brand/logo-with-name.svg': 'logbook/logo-with-name.svg',
  'public/brand/logo-with-name-dark.svg': 'logbook/logo-with-name-dark.svg',
  'public/brand/icon-192.png': 'logbook/icon-192.png',
  'public/brand/icon-512.png': 'logbook/icon-512.png',
  'public/brand/icon-maskable-512.png': 'logbook/icon-maskable-512.png',
  'src/styles/colors.css': 'tokens/colors.css',
  // All five logos are in the footer.
  ...Object.fromEntries(['starbay', 'pilot', 'outpost', 'logbook', 'deck'].map(name => [`public/brand/${name}-dark.svg`, `${name}/logo-dark.svg`])),
  ...Object.fromEntries(['fraunces', 'literata', 'instrument-sans', 'jetbrains-mono'].flatMap(font =>
    ['variable.woff2', 'LICENSE'].map(name => [`src/assets/fonts/${font}/${name}`, `type/${font}/${name}`])))
};

/** @param {string} words @returns {never} */
const stop = words => { console.error(words); process.exit(1); };
if (!existsSync(join(branding, 'logbook'))) stop(`${branding} has no logbook folder yet. Name the one that has it in BRANDING_DIR.`);
// The share image has the tagline in it, so the two must agree.
if (!readFileSync(join(branding, 'tools/generate.mjs'), 'utf8').includes(`logbook: '${tagline.join(' ')}'`)) stop(`The tagline in src/data/site.ts is not the one in ${branding}/tools/generate.mjs, which makes the share image.`);

const old = Object.entries(files).filter(([to, from]) => !existsSync(to) || !readFileSync(to).equals(readFileSync(join(branding, from))));
if (process.argv.includes('--check')) {
  if (old.length) stop(`These files are not the ones in ${branding}. Run pnpm brand.\n${old.map(([to]) => '  ' + to).join('\n')}`);
  console.log(`${Object.keys(files).length} files match ${branding}.`);
} else {
  for (const [to, from] of old) {
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, readFileSync(join(branding, from)));
  }
  console.log(`Wrote ${old.length} of ${Object.keys(files).length} files.`);
}
