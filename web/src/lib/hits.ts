// A search in the open note. Nothing is added to the page, so places in the
// text still mean the same thing when the reader goes on writing.
import { textOf, titleOf, type Note } from './model.ts'
import { pattern } from './search.ts'
import { frontMatter, plain } from './text.ts'

export const LIMIT = 999
/** `bare` has no mark until it is the current one. */
export interface Hit { range: Range; at: number; bare: boolean }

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
export function hits(root: HTMLElement, note: Note, query: string, writing: boolean): Hit[] {
  const mark = pattern(query), all: Hit[] = []
  if (!mark) return all
  const [from, to] = titleLine(note, root, writing)
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let at = 0
  while (walk.nextNode()) {
    const one = walk.currentNode as Text, parent = one.parentElement!
    if (writing && parent.classList.contains('hint')) continue
    const start = at
    at += one.length
    mark.lastIndex = 0
    let found = mark.exec(one.data)
    if (!found || parent.closest(writing ? '.md-url' : '.embed, .from')) continue
    const code = !writing && parent.closest('pre')
    let end = -1, bare = false
    const alias = writing && parent.classList.contains('md-link') && parent.previousSibling?.textContent?.endsWith('[[') ? one.data.indexOf('|') : -1
    do {
      if (start + found.index >= from && start + found.index < to || found.index < alias) continue
      if (code && found.index > end) {
        // For each mark in a line of code, Safari measures all of the line again.
        const begin = one.data.lastIndexOf('\n', found.index)
        end = one.data.indexOf('\n', found.index)
        if (end < 0) end = one.length
        bare = end - begin > 1000
      }
      const range = document.createRange()
      range.setStart(one, found.index)
      range.setEnd(one, mark.lastIndex)
      all.push({ range, at: start + found.index, bare })
      if (all.length > LIMIT) return all
    } while (found = mark.exec(one.data))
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
  const wide = parent.closest('pre, table')
  if (wide) {
    const box = wide.getBoundingClientRect()
    if (left < box.left || right > box.right) wide.scrollLeft += left - box.left - 16
  }
}
