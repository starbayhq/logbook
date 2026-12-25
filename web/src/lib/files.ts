// The files on the server that are not notes, and which notes use them.
import type { Asset } from './api.ts'
import { textOf, type Note } from './model.ts'
import { beside, decoded, same } from './text.ts'

// What may name a file. This finds everything that preview.ts takes for one,
// and more: also in code, in comments and in HTML. A file only counts as unused
// if there is no doubt.
const WIKI = /(?<!\[)\[\[+((?:(?!\[\[)[^\]|\n])+)/g
// An address can have brackets in brackets. Nobody has more of them than this in a name.
const BRACKETS = Array.from({ length: 4 }).reduce((inner: string) => `\\((?:[^\\s()]|${inner})*\\)`, '(?!)')
const LINK = new RegExp(`\\](?:\\(|:)\\s*(?:<([^<>\\n]+)>|((?:\\\\\\S|${BRACKETS}|[^\\s()\\\\])+))|\\b(?:src|href)\\s*=\\s*["']([^"'\\n]+)`, 'gi')

/** The names of files in a text, and other things that are none. */
export function named(text: string): string[] {
  const wiki = Array.from(text.matchAll(WIKI), ([, name]) => name.split('#')[0].replace(/\\$/, '').trim()) // \| in a table
  const plain = Array.from(text.matchAll(LINK), ([, angle, bare, html]) =>
    decoded((angle ?? bare ?? html).replace(/\\([!-/:-@[-`{-~])/g, '$1').split('#')[0]))
  return wiki.concat(plain)
}

const last = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const size = (text: string) => new TextEncoder().encode(text).length

/** Finds the file that the note at from means by a name, as Find in vault.go
 *  does. Files are in the order of the server. */
export function finder(files: Asset[]): (name: string, from: string) => Asset | undefined {
  const all = new Map(files.map(file => [file.path, file]))
  const called = Map.groupBy(files, file => same(last(file.path)))
  for (const some of called.values()) if (some.length > 1) some.sort((a, b) => size(a.path) - size(b.path))
  return (name, from) => {
    const way = beside('', name)
    return all.get(beside(from, name)) ?? all.get(way) ?? all.get('assets/' + way) ??
      called.get(same(last(way)))?.find(file => same('/' + file.path).endsWith(same('/' + way)))
  }
}

/** The notes that use each file, by its path. */
export function uses(files: Asset[], notes: Note[]): Map<string, Note[]> {
  const find = finder(files)
  const found = new Map<string, Note[]>()
  for (const note of notes) {
    const other = note.conflict && note.conflict !== 'gone' ? note.conflict.text : ''
    for (const file of new Set(named(`${textOf(note)}\n${other}`).map(name => find(name, note.path)))) {
      if (!file) continue
      const some = found.get(file.path)
      if (some) some.push(note)
      else found.set(file.path, [note])
    }
  }
  return found
}

/** 3.4 MB */
export function sizeName(bytes: number): string {
  const step = Math.min(4, Math.floor(Math.log2(bytes || 1) / 10))
  const count = bytes / 1024 ** step
  return `${step && count < 10 ? count.toFixed(1) : Math.round(count)} ${['B', 'KB', 'MB', 'GB', 'TB'][step]}`
}
