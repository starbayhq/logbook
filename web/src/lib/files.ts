// The files on the server that are not notes, and which notes use them.
import { deviceAddress, fileAddress, type Asset } from './api.ts'
import { textOf, type Note } from './model.ts'
import type { Store } from './store.ts'
import { beside, decoded } from './text.ts'

// What may name a file. This finds everything that preview.ts takes for one,
// and more: also in code, in comments and in HTML. A file only counts as unused
// if there is no doubt.
const WIKI = /(?<!\[)\[\[+((?:(?!\[\[)[^\]|\n])+)/g
// An address can have brackets in brackets. Nobody has more of them than this in a name.
const BRACKETS = Array.from({ length: 4 }).reduce((inner: string) => `\\((?:\\\\\\S|[^\\s()\\\\]|${inner})*\\)`, '(?!)')
/** Where [a link](to/a.md) leads, without the < and > that it can have. */
export const ADDRESS = `(?:\\\\\\S|${BRACKETS}|[^\\s()\\\\])+`
const LINK = new RegExp(`\\](?:\\(|:)\\s*(?:<([^<>\\n]+)>|(${ADDRESS}))|\\b(?:src|href)\\s*=\\s*["']([^"'\\n]+)`, 'gi')

/** An address without the \ before a sign that would mean something else. */
export const unescaped = (address: string) => address.replace(/\\([!-/:-@[-`{-~])/g, '$1')

/** The names of files in a text, and other things that are none. */
export function named(text: string): string[] {
  const wiki = text.includes('[[') ? Array.from(text.matchAll(WIKI), ([, name]) => name.split('#')[0].replace(/\\$/, '').trim()) : [] // \| in a table
  if (!text.includes('](') && !text.includes(']:') && !text.includes('=')) return wiki
  const plain = Array.from(text.matchAll(LINK), ([, angle, bare, html]) =>
    decoded(unescaped(angle ?? bare ?? html).split('#')[0]))
  return wiki.concat(plain)
}

const last = (path: string) => path.slice(path.lastIndexOf('/') + 1)

// Chrome remembers the picture this window showed even after the worker has kept a newer one.
// Give just that picture another address the next time the window shows it.
const replaced = new Map<string, number>()
navigator.serviceWorker?.addEventListener('message', ({ data }) => {
  if (data?.replaced) replaced.set(data.replaced, (replaced.get(data.replaced) ?? 0) + 1)
})

/** A file that was not sent yet is shown from this device. Keep one address per name until the page lets it go. */
export function addresses(store: Store) {
  const made = new Map<string, string>()
  function address(name: string, from: string): string {
    const own = last(name)
    const data = store.files.get(own)?.data
    if (data && !made.has(own)) made.set(own, deviceAddress(data))
    const url = made.get(own) ?? fileAddress(name, from), revision = replaced.get(url)
    return revision ? `${url}&revision=${revision}` : url
  }
  function forget() { for (const url of made.values()) URL.revokeObjectURL(url) }
  return { address, forget }
}

const encoder = new TextEncoder()

// The server takes the shortest path, in bytes. A move can change the order of
// two equally short ones. It visits the folders in name order, one level at a time.
function byPath(left: Uint8Array, right: Uint8Array, moved: boolean): number {
  if (!moved || left.length !== right.length) return left.length - right.length
  const order = (byte: number) => byte === 47 ? 0 : byte // the end of a name comes before any other letter
  for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return order(left[i]) - order(right[i])
  return 0
}

// Group σ and ς together. This also groups ß with ss, so check each match below.
const key = (path: string) => last(path).toLowerCase().toUpperCase()

// Find compares a suffix of the same byte length with strings.EqualFold.
// The iu flags give the same simple case folding, without normalizing accents.
function ending(way: string) {
  const want = '/' + way
  let pattern: RegExp | undefined
  return ({ path }: Asset) => {
    // Simple case folding preserves the number of UTF-16 units, but can change the byte count.
    const end = ('/' + path).slice(-want.length)
    if (end === want) return true
    if (end.length !== want.length || encoder.encode(end).length !== encoder.encode(want).length) return false
    pattern ??= new RegExp('^' + want.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'iu')
    return pattern.test(end)
  }
}

/** Finds the file that the note at from means by a name, as Find in vault.go
 *  does. Files are in the order of the server. */
export function finder(files: Asset[], moved = false): (name: string, from: string) => Asset | undefined {
  if (!files.length) return () => undefined
  const all = new Map(files.map(file => [file.path, file]))
  const called = Map.groupBy(files, file => key(file.path))
  for (const [name, some] of called) if (some.length > 1) {
    const paths = some.map(file => ({ file, bytes: encoder.encode(file.path) }))
    paths.sort((a, b) => byPath(a.bytes, b.bytes, moved))
    called.set(name, paths.map(one => one.file))
  }
  // Only split a group further when a link names a folder and several files share the name.
  const folders = new Map<Asset[], Map<string, Asset[]>>()
  return (name, from) => {
    // Empty parts do not give .. a folder to go back over.
    if (name.startsWith('/') || name.includes('//')) name = name.split('/').filter(Boolean).join('/')
    const way = name.includes('/') || name === '.' || name === '..' ? beside('', name) : name
    let candidates = called.get(key(way))
    // A path with a last part can only lead to a file with that name.
    if (way && !candidates) return
    const exact = all.get(beside(from, name)) ?? all.get(way) ?? all.get('assets/' + way)
    if (exact || !candidates) return exact
    if (candidates.length > 1 && way.includes('/')) {
      const parts = way.split('/')
      for (let depth = 2; depth <= parts.length && candidates.length > 1; depth++) {
        let next = folders.get(candidates)
        if (!next) {
          next = Map.groupBy(candidates, file => key(file.path.split('/').at(-depth) ?? ''))
          folders.set(candidates, next)
        }
        candidates = next.get(key(parts.at(-depth)!))
        if (!candidates) return
      }
    }
    return candidates.find(ending(way))
  }
}

// Remember the names in a note. A move or removal can change which files they mean.
const mentioned = new WeakMap<Note, string[]>()

/** The notes that use each file, by its path. */
export function uses(files: Asset[], notes: Note[]): Map<string, Note[]> {
  const find = finder(files)
  const found = new Map<string, Note[]>()
  for (const note of notes) {
    let names = mentioned.get(note)
    if (!names) {
      const text = textOf(note), { conflict } = note
      mentioned.set(note, names = named(conflict && conflict !== 'gone' ? `${text}\n${conflict.text}` : text))
    }
    if (!names.length) continue
    for (const file of new Set(names.map(name => find(name, note.path)))) {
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
