#!/usr/bin/env node
// Copy the parts of Logbook that the page on this site is written with, unchanged.
//
//   pnpm run sync            copy them and note the commit
//   pnpm run sync --check    compare them, and write nothing
//
// After a change, look at what happened to web/src/Editor.svelte since that commit, and bring
// src/scripts/editor.ts up to date by hand.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const logbook = process.env.LOGBOOK_DIR ?? '..';
const files = ['vendor/calc.js', 'vendor/calc.d.ts', 'lib/markdown.ts', 'lib/text.ts', 'lib/keys.ts'];
const here = path => join('src/logbook', path), there = path => readFileSync(join(logbook, 'web/src', path), 'utf8');

if (process.argv.includes('--check')) {
  const old = files.filter(path => readFileSync(here(path), 'utf8') !== there(path));
  if (old.length) throw new Error(`Logbook differs in ${old.join(', ')}. Run pnpm run sync in website/.`);
  console.log(`${files.length} files match Logbook’s source.`);
} else {
  for (const path of files) {
    mkdirSync(dirname(here(path)), { recursive: true });
    writeFileSync(here(path), there(path));
  }
  const commit = execFileSync('git', ['-C', logbook, 'log', '-1', '--format=%H', '--', 'web/src'], { encoding: 'utf8' });
  writeFileSync(here('commit.txt'), commit);
  console.log(`Copied ${files.length} files from ${commit.slice(0, 7)}.`);
}
