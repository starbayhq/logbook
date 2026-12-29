// A search in the open note. Nothing is added to the page, so places in the
// text still mean the same thing when the reader goes on writing.
import { textOf, titleOf, type Note } from './model.ts'
import { flat, type Pattern } from './search.ts'
import { frontMatter, plain } from './text.ts'

export const LIMIT = 999
export interface Hit { range: Range; at: number }

/** The pieces of text in this part of the page. */
export function texts(root: Node): Text[] {
  const all: Text[] = [], walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  while (walk.nextNode()) all.push(walk.currentNode as Text)
  return all
}

/** A picture or a PDF that has the rest of the line for itself. */
export const ALONE = String.raw`\[\[[^\]|#\n]+\.(?:png|jpe?g|gif|webp|avif|svg|pdf)(?:[#|][^\]\n]*)?\]\][ \t]*$`
const SHOWN = new RegExp(String.raw`!\[\[[^[\]\n]*|!\[[^[\]\n]*\](?!\(https?:)(?:\((?:[^()\n]+|\([^()\n]*\))*)?|(?<=\])\([ \t]*(?:(?:<[^<>\n]*>|(?:[^()<\s]|\([^()\s]*\))+)(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'))?[ \t]*)?\)|^[ \t>]*` + ALONE, 'gim')

/** The text of a note without what names its pictures and the like, as those are on the page themselves, and without where
 *  its links go. All else keeps its place. */
export const unnamed = (text: string) => text.replace(SHOWN, all => ' '.repeat(all.length))

/** The title has its own place in the list. Go to the line below it that the list shows. */
function titleLine(note: Note, root: HTMLElement, writing: boolean) {
  const text = textOf(note).slice(0, 4096), start = frontMatter(text)
  const line = /\S.*/.exec(text.slice(start))
  if (!line || plain(line[0]) !== titleOf(note)) return [0, 0]
  if (writing) return [start + line.index, start + line.index + line[0].length]
  const front = root.firstElementChild?.matches('.front') ? root.firstElementChild : null
  const first = front ? front.nextElementSibling : root.firstElementChild
  const from = front?.textContent.length ?? 0
  // A heading can have a link with a shorter name on the page.
  const title = first && /^H[1-6]$/.test(first.tagName) ? first.textContent : titleOf(note)
  return [from, from + title.length]
}

/** Each hit has a place in the painted copy and, for the caret, in the text. */
export function hits(root: HTMLElement, note: Note, match: Pattern | undefined, writing: boolean): Hit[] {
  const all: Hit[] = []
  if (!match) return all
  const [from, to] = titleLine(note, root, writing)
  let at = 0
  for (const one of texts(root)) {
    const parent = one.parentElement!
    if (writing && parent.classList.contains('hint')) continue
    const start = at, data = flat(one.data), mark = match(data)
    at += one.length
    mark.lastIndex = 0
    let found = mark.exec(data)
    if (!found || parent.closest(writing ? '.md-url' : '.embed, .from, .missing')) continue
    const alias = writing && parent.classList.contains('md-link') && parent.previousSibling?.textContent?.endsWith('[[') ? one.data.indexOf('|') : -1
    do {
      if (start + found.index >= from && start + found.index < to || found.index < alias) continue
      const range = document.createRange()
      range.setStart(one, found.index)
      range.setEnd(one, mark.lastIndex)
      all.push({ range, at: start + found.index })
      if (all.length > LIMIT) return all
    } while (found = mark.exec(data))
  }
  return all
}

/** The same height as the line that a link leads to. */
export function reveal(page: HTMLElement, range?: Range) {
  if (!range) { page.scrollTop = 0; return }
  const parent = range.startContainer.parentElement!
  for (let box = parent.closest('details'); box; box = box.parentElement?.closest('details') ?? null) box.open = true
  const { top, height, left, right } = range.getBoundingClientRect()
  page.scrollTop += top + height / 2 - page.getBoundingClientRect().top - page.clientHeight / 4
  const wide = parent.closest('pre code, table')
  if (wide) {
    const box = wide.getBoundingClientRect()
    if (left < box.left || right > box.right) wide.scrollLeft += left - box.left - 16
  }
}
