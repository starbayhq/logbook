#!/usr/bin/env node
// Check the built site: local links, metadata, private paths and requests to other servers.
//
//   pnpm check:dist            offline
//   pnpm check:dist --online   also open every address the pages link to
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import { site } from '../src/data/site.ts';

const problems = [], outside = new Set();
const text = new Set(['.html', '.css', '.js', '.svg', '.txt', '.xml', '.webmanifest']);
const files = readdirSync('dist', { recursive: true, withFileTypes: true }).filter(file => file.isFile()).map(file => join(file.parentPath, file.name));

for (const file of files.filter(file => text.has(extname(file)) || file.endsWith('_headers'))) {
  // The setup tells people to open Logbook on their own computer, and that is the only local address.
  const content = readFileSync(file, 'utf8').replaceAll(site.address, '');
  const report = message => problems.push(`${file}: ${message}`);
  if (/\/(?:home|Users)\/\w+|\/tmp\/|localhost|127\.0\.0\.1/.test(content)) report('contains a path or an address of a development machine');
  if (extname(file) === '.css' && /url\(["']?(?:https?:)?\/\//.test(content)) report('loads something from another server');
  if (extname(file) !== '.html') continue;

  if (content.includes('—')) report('contains an em dash');
  for (const [tag, address] of content.matchAll(/<(?:a|link|img|script|source)\b[^>]*?\s(?:href|src)="([^"]+)"[^>]*>/g)) {
    if (address.startsWith('https://')) {
      if (tag.startsWith('<a')) outside.add(address);
      else if (!tag.includes('rel="canonical"')) report(`loads ${address}`);
    } else if (address.startsWith('data:')) {
      continue;
    } else if (address.startsWith('#')) {
      if (!content.includes(`id="${address.slice(1)}"`)) report(`has no ${address}`);
    } else if (!existsSync(join('dist', address.endsWith('/') ? `${address}index.html` : address))) report(`links to ${address}, which doesn’t exist`);
  }
  for (const part of ['<title>', 'name="description"', 'property="og:image"', 'property="og:image:alt"', 'lang="en"']) if (!content.includes(part)) report(`has no ${part}`);
  if (content.split('<h1').length !== 2) report('needs exactly one h1');
}
if (!readFileSync('dist/index.html', 'utf8').includes('rel="canonical" href="https://logbook.starbayhq.com/"')) problems.push('The homepage needs its canonical address.');
if (!readFileSync('dist/404.html', 'utf8').includes('content="noindex"')) problems.push('The 404 page must not be indexed.');

if (process.argv.includes('--online')) {
  await Promise.all([...outside].map(async address => {
    const [page, section] = address.split('#');
    const response = await fetch(page).catch(() => undefined);
    // A redirect to another place means that the page isn't up yet.
    if (!response?.ok || response.url !== new URL(page).href) problems.push(`${address} answers ${response ? `${response.status} at ${response.url}` : 'nothing'}`);
    // GitHub puts user-content- before the names of headings.
    else if (section && !RegExp(`id="(user-content-)?${section}"`).test(await response.text())) problems.push(`${page} has no #${section}`);
    else console.log(`${response.status} ${address}`);
  }));
}
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log(`Checked ${files.length} files and ${outside.size} addresses.`);
