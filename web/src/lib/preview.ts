// A note as it reads, the way Obsidian shows it too. HTML in a note is shown
// as text, never run, and only links the reader presses lead anywhere.
import { Marked, Renderer, Tokenizer, type Token, type TokenizerAndRendererExtension, type TokenizerExtension, type Tokens } from 'marked'
import { ALONE, unnamed } from './hits.ts'
import { esc, tasks } from './markdown.ts'
import { textOf, type Note } from './model.ts'
import { inLink as shownIn, isHeading } from './names.ts'
import { EACH, LISTED, low } from './search.ts'
import { decoded, ENDING, fileName, frontMatter, isBlank, PDF, PICTURE, plain as unmarked, TAG } from './text.ts'

/** What a note needs from the world around it to be shown. */
export interface Around {
  /** The note that a link in the note at from means. */
  find: (target: string, from: string) => Note | undefined
  /** The text of a note that is shown inside this one. */
  text: (note: Note) => string
  /** Where the browser gets the file that the note at from names. */
  address: (name: string, from: string) => string
  /** Whether a PDF can be shown inside the page. */
  frames: boolean
}

/** A page has no more than this in embedded notes, and in addresses, as every [x] gets the one that stands after [x]: */
const MOST = 8 << 20
let added = 0

const plain = new Renderer()

/** Some texts would take marked minutes, such as thousands of ** that never end. After a second, and one more for
 *  every 50 KB, but never more than ten, the rest of the note is shown as it is written. So is what comes after this
 *  many parts, or the browser would take a minute for them. */
const MANY = 100_000
let until = 0
let latest = 0
let parts = 0
const late = (level: 'block' | 'inline'): TokenizerExtension => ({
  name: 'late-' + level, level,
  // marked runs every start function at this level. One search covers all our extensions.
  start: level === 'block' ? blockStart : inlineStart,
  tokenizer: raw => ++parts > MANY || performance.now() > Math.min(until, latest) ? { type: 'text', raw, text: raw } : undefined,
})
/** How many of the first cells in the row of a table have words. */
const cells = (row: string, wide?: number) => row.replace(/^\s*\|/, '').split(/(?<!\\)(?:\\\\)*\|/, wide).filter(cell => !isBlank(cell)).length

/** marked goes through a whole list or quote again and again, so it gets a very long one in parts. */
const part = (text: string) => text.length > 100_000 ? text.slice(0, text.lastIndexOf('\n', 100_000) + 1 || undefined) : text

const WEB = /^(?:(?:https?:)?\/\/|mailto:)/i

const WIKI = /^(!?)\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/
const EMBED = /^ {0,3}!\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\][ \t]*(?:\n|$)/
const CODE = [
  /^(?:[ \t>]|[-*+] |\d+[.)] )*(?<fence>`{3,}(?!`)(?!.*`)|~{3,}).*(?:\n(?![ \t>]*\k<fence>[`~]*[ \t]*$).*)*(?:\n.*)?/,
  /(?<=\n\n)(?:(?: {4}|\t).*\n?)+/,
  /(?<!`)(?<tick>`{1,9})(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\k<tick>(?!`)/,
].map(one => one.source).join('|')
// A comment can hold several blocks, so it goes before they are told apart, and
// with it the line that it had for itself. A picture or a PDF that has the line
// for itself is shown, with or without the ! that Obsidian wants.
const BEFORE = new RegExp(`(?<code>${CODE})|^[ \\t]*%%(?:(?!%%)[^])*%%[ \\t]*\\n|%%[^]*?%%|` +
  `^(?<alone>[ \\t>]*)(?=${ALONE})|(?<link>\\[\\[[^[\\]\\n]+\\]\\])`, 'gim') // a name can have %% in it
const HIGHLIGHT = /^==(?![\s=])((?:`[^`\n]*`|[^`\n])+?)(?<!\s)==/
const FOOTNOTE = /^\[\^([^\]\s]+)\]/
const INLINE_FOOTNOTE = /^\^\[((?:\[+[^[\]]*\]+|[^[\]])+)\]/
/** The text of a footnote goes on in the lines that are indented. */
const FOOTNOTE_TEXT = /^ {0,3}\[\^([^\]\s]+)\]:[ \t]*(.*(?:\n(?:[ \t]*\n)*(?: {2,}|\t).*)*)(?:\n|$)/
const BLOCK_MARK = /(?:^|\s)\^([\w-]+)\s*$/
const CALLOUT = /^\[!([^\]|\n]+)(?:\|[^\]\n]*)?\]([-+]?)[ \t]*/

// Where the text before one of these ends. Both stop at the end of the line or
// the paragraph, and in a long line at a space, so that a long note is not
// searched again and again.
const inlineStart = (text: string) => {
  const at = text.slice(0, 300).search(/!?\[\[|==|\[\^|\^\[|\n/)
  return at < 0 && text.length > 300 ? text.slice(0, 290).lastIndexOf(' ') : at
}
const blockStart: TokenizerExtension['start'] = function (text) {
  // In a list item marked asks on every line, but only uses the answer for top-level paragraphs.
  if (!this.lexer.state.top) return
  // A heading ends the paragraph too. A log can have thousands of them without a blank line.
  const found = /\n(?:[ \t]*\n| {0,3}(?:#{1,6}[ \t]|(!\[\[|\[\^[^\]\s]+\]:)))/.exec(text)
  return found?.[1] ? found.index : undefined
}

const TONES: [string, RegExp][] = [
  ['good', /^(?:tip|hint|important|success|check|done)$/],
  ['warning', /^(?:warning|caution|attention|question|help|faq)$/],
  ['danger', /^(?:danger|error|bug|failure|fail|missing)$/],
]

/** Where a link leads in the page: to a heading, or to the text with a mark such as ^plan at its end. */
export function heading(page: Element, target: string): HTMLElement | undefined {
  if (target[1] !== '^') {
    const is = isHeading(target.slice(1))
    return [...page.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')].find(one => !one.closest('.embed, .from') && is(Number(one.tagName[1]), one.textContent))
  }
  const mark = page.querySelector(`[data-mark="${CSS.escape(target.slice(2))}" i]`), box = mark?.closest('li, p')
  return (mark?.closest('blockquote, .callout') ?? (mark?.previousSibling ? box : box?.previousElementSibling) ?? undefined) as HTMLElement | undefined
}

/** The same before there is a page. A mark with a line of its own is for what is above it. */
function marked(rows: Tokens.Generic[], id: string): Token | undefined {
  for (const [i, one] of rows.entries()) {
    if (one.type === 'list') {
      for (const item of one.items) {
        const found = marked(item.tokens, id)
        if (found) return /^(?:list|blockquote)$/.test(found.type) ? found : { ...one, start: parseInt(item.raw), items: [item] }
      }
    } else if (one.type === 'blockquote') {
      if (marked(one.tokens!, id)) return one as Token
    } else if (one.tokens) {
      const mark = one.tokens.find(token => token.type === 'mark' && token.id.toLowerCase() === id)
      if (mark) return mark === one.tokens[0] ? rows.slice(0, i).findLast(above => above.type !== 'space') : one
    }
  }
}

/** Something that marked does not know: how it looks, and what it becomes. */
const extra = (name: string, level: 'block' | 'inline', look: RegExp, show: (found: string[]) => string): TokenizerAndRendererExtension => ({
  name, level,
  tokenizer(text) {
    if (level === 'inline') text = text.slice(0, 5000) // or a long line takes minutes
    if (look === WIKI && (text[1] !== '[' || !text.includes(']'))) return
    const found = look.exec(text)
    return found ? { type: name, raw: found[0], found } : undefined
  },
  renderer: token => show(token.found),
})

/** A box is called what stands beside it, without what is below that. */
const called = (box: string, beside: string) => {
  const words = beside.replace(/<[^>]*>|\ufdd0\d+\ufdd1/g, '').replace(/\s+/g, ' ').trim()
  return words ? box.replace('Done', () => words) : box
}

/** A note, or one of its sections. An embedded note has a number, and its own
 *  embedded notes are only links, so there is never a circle. */
function read(text: string, path: string, around: Around, number = 0, section = ''): string {
  until += text.length / 50
  let embeds = 0
  let inLink = false
  let underlined = false
  const footnotes = new Map<string, string>()
  const used = new Map<string, number>()

  // A copy needs the Markdown address, before decoding %23 or looking up a file on this server.
  const original = (href?: string, label?: string) =>
    (href ? ` data-link="${esc(href)}"` : '') + (label === undefined ? '' : ` data-label="${esc(label)}"`)
  const note = (target: string, inner: string, href?: string) => `<a href="/" data-note="${esc(target)}"${original(href)}>${inner}</a>`
  const isFile = (name: string) => PICTURE.test(name) || PDF.test(name) || ENDING.test(name) && !around.find(name, path)

  const tab = (to: string, inner: string, copy = '') => `<a href="${to}" target="_blank" rel="noopener"${copy}>${inner}</a>`
  function file(name: string, part: string | undefined, inner: string, href?: string, label?: string): string {
    const suffix = part ? '#' + part : ''
    const to = esc(around.address(name, path) + suffix)
    const copy = (href ? '' : ` data-name="${esc(name + suffix)}"`) + original(href, label)
    if (PICTURE.test(name) || PDF.test(name)) return tab(to, inner, copy)
    return `<a href="${to}" download="${esc(name.slice(name.lastIndexOf('/') + 1))}"${copy}>${inner}</a>`
  }

  /** A file in the page itself, if it is one that can be shown. The label can end in a width. */
  function shown(name: string, part: string | undefined, label: string, href?: string): string {
    const [, words, width] = /^(.*?)(?:\|\s*(\d{1,4})(?:x\d+)?\s*)?$/.exec(href ? label : '|' + label)!
    const title = esc(words.replace(/^\|/, '').trim() || name.slice(name.lastIndexOf('/') + 1))
    if (PICTURE.test(name)) {
      const to = esc(around.address(name, path))
      const picture = `<img src="${to}" data-name="${esc(name)}"${original(href, label)} alt="${title}"${width ? ` width="${width}"` : ''} loading="lazy">`
      return inLink ? picture : tab(to, picture)
    }
    if (inLink) return title
    const link = file(name, part, title, href, label)
    return PDF.test(name) ? `<span class="pdf">${link}${around.frames ? `<iframe title="${title}" loading="lazy"></iframe>` : ''}</span>` : link
  }

  function wiki(embed: string, target: string, label?: string): string {
    target = target.trim()
    const [name, part] = target.split('#')
    if (isFile(name)) return embed ? shown(name, part, label ?? '') : file(name, part, esc(label ?? target))
    const inner = esc(label?.trim() ?? target.replace(/^#/, '').replaceAll('#', ' > '))
    return embed && !around.find(target, path) ? `<span class="missing">${inner}</span>` : note(target, inner)
  }

  // An address can break after each / and leaves no hole in the line before it.
  const web = (href: string, inner: string) => `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${WEB.test(inner) && !inner.includes('<') ? inner.replace(/(?<=[^/]\/)(?=[^/])/g, () => ++parts > MANY ? '' : '<wbr>') : inner}</a>`

  /** The file that an ordinary link means. */
  function local(href: string): [name: string, part?: string] | undefined {
    const [name, part] = href.split('#')
    return !href.includes(':') && !href.startsWith('//') && isFile(decoded(name)) ? [decoded(name), part] : undefined
  }

  function footnote(text: string): string {
    const known = used.get(text), n = known ?? used.size + 1
    used.set(text, n)
    const id = `foot-${number}-${n}`
    return `<sup><a href="#${id}"${known ? '' : ` id="${id}-from"`}>${n}</a></sup>`
  }

  const markdown: Marked = new Marked({
    gfm: true,
    breaks: true, // a new line in a note is a new line to its writer
    hooks: /[^\s*]\*+[^\s*]/.test(text) ? {
      // A run of stars after whitespace, or between punctuation and a word, can only open.
      // When none can close, spare marked a search to the end from each one.
      emStrongMask(text) {
        if (!text.includes('*') || /[_~]/.test(text)) return text
        return /[^\s\p{P}\p{S}]\*|[^\s*]\*+(?![*\p{L}\p{N}])/u.test(text) ? text : text.replaceAll('*', ' ')
      },
    } : undefined,
    tokenizer: {
      lheading() { return underlined ? false : undefined },
      list(text) {
        const found = Tokenizer.prototype.list.call(this, part(text))
        parts += found?.items.length ?? 0
        return found
      },
      blockquote(text) { return Tokenizer.prototype.blockquote.call(this, part(text)) },
      table(text) {
        const table = this.rules.block.table.exec(text)
        if (!table) return
        const wide = cells(table[2])
        for (const row of table[0].split('\n')) parts += wide - cells(row, wide) // marked fills up every row, so 7 KB can have a million cells
        return parts <= MANY ? false : undefined
      },
    },
    renderer: {
      html: ({ text }) => esc(text),
      // After a tag such as <kbd> marked would leave the text as it is.
      text(token) {
        if ('escaped' in token) token.escaped = false
        if (inLink || 'tokens' in token && token.tokens || !token.text.includes('#')) return false
        return plain.text(token).replace(TAG, (all, tag) => ++parts > MANY ? all : `<a href="/" data-tag="${tag}">${all}</a>`)
      },
      link({ href, tokens }) {
        inLink = true
        const inner = this.parser.parseInline(tokens)
        inLink = false
        if ((added += href.length) > MOST) return inner
        if (WEB.test(href)) return web(href, inner)
        if (/^(?:[^:]+\.(?:md|markdown))?(?:#[^]+)?$/i.test(href)) return note(decoded(href), inner, href)
        const found = local(href)
        return found ? file(found[0], found[1], inner, href) : inner
      },
      // A picture on another website is a link, because Logbook asks no other server for anything.
      image({ href, text }) {
        if ((added += href.length) > MOST) return esc(text)
        const found = local(href)
        if (found) return shown(found[0], found[1], text, href)
        const name = `[${esc(text || href)}]`
        return WEB.test(href) && !inLink ? web(href, name) : name
      },
      br: () => '\n<br>', // or the last word of this line and the first one of the next would be one
      checkbox: ({ checked }) => `<input type="checkbox"${checked ? ' checked' : ''} disabled aria-label="Done"> `,
      listitem({ raw, tokens, task }) {
        const inner = this.parser.parse(tokens)
        // The browser supplies its own numbers. Keep the ones in the file
        // and the x inside a tick for finding the same word when editing.
        const mark = number ? null : /^\s*(?:(\d{1,9})[.)]|[-*+])(?:\s+\[([xX])\])?/.exec(raw)
        const label = [mark?.[1], task && mark?.[2]].filter(Boolean).join(' ')
        return `<li${label ? ` data-marker="${label}"` : ''}>${task ? inner.replace(/aria-label="Done">([^]*?)(?=<(?:[ou]l|pre|blockquote|div|details|section|table|h\d|hr|\/p)\b|$)/, called) : inner}</li>\n`
      },
      blockquote({ tokens: [first, ...rest] }) {
        const start = first?.type === 'paragraph' && (first as Tokens.Paragraph).tokens[0]
        const found = start && start.type === 'text' && CALLOUT.exec(start.text)
        if (!found) return false
        const type = found[1].trim().toLowerCase()
        const line = [{ ...start, text: start.text.slice(found[0].length) }, ...(first as Tokens.Paragraph).tokens.slice(1)]
        const end = line.findIndex(one => one.type === 'br')
        const title = this.parser.parseInline(end < 0 ? line : line.slice(0, end)).trim() || esc(type[0].toUpperCase() + type.slice(1))
        const body = (end < 0 ? '' : `<p>${this.parser.parseInline(line.slice(end + 1))}</p>`) + this.parser.parse(rest)
        const tone = TONES.find(([, types]) => types.test(type))?.[0] ?? ''
        return found[2]
          ? `<details class="callout ${tone}"${found[2] === '+' ? ' open' : ''}><summary>${title}</summary>${body}</details>`
          : `<div class="callout ${tone}"><p class="title">${title}</p>${body}</div>`
      },
    },
    extensions: [
      extra('wiki', 'inline', WIKI, ([, embed, target, label]) => wiki(embed, target, label)),
      extra('highlight', 'inline', HIGHLIGHT, ([, inner]) => `<mark>${markdown.parseInline(inner)}</mark>`),
      extra('footnote', 'inline', FOOTNOTE, ([raw, name]) => footnotes.has(name) ? footnote(footnotes.get(name)!) : esc(raw)),
      extra('inline-footnote', 'inline', INLINE_FOOTNOTE, ([, inner]) => footnote(inner)),
      extra('footnote-text', 'block', FOOTNOTE_TEXT, () => ''),
      { name: 'mark', renderer: ({ id }) => number ? '' : `<span data-mark="${id}"></span>` },
      extra('embed', 'block', EMBED, ([, target, label]) => {
        const found = number || isFile(target.split('#')[0]) ? undefined : around.find(target.trim(), path)
        const inner = found ? around.text(found) : ''
        added += 4 * inner.length + 10_000 // the browser has to lay it out too
        if (!found || added > MOST) return `<p>${wiki('!', target, label)}</p>`
        const title = target.startsWith('#') ? fileName(path) + target.replaceAll('#', ' > ') : undefined
        return `<section class="embed" data-from="${esc(found.path)}">${wiki('', target, label ?? title)}` +
          read(inner.slice(frontMatter(inner)), found.path, around, ++embeds, target.split('#').slice(1).join('#')).replace(PLACE, '\ufffd') + '</section>'
      }),
      late('block'), late('inline'),
    ],
  })

  function parse(text: string, section = ''): string {
    // Otherwise marked looks for a heading underline again from every line of a long list item.
    underlined = /[-=][ \t]*$/m.test(text)
    let tokens: Token[] = markdown.lexer(text)
    // Both footnotes and block marks need a ^, which marked can also read from &#94;.
    if (/[&^]/.test(text)) markdown.walkTokens(tokens, token => {
      if (token.type === 'footnote-text') footnotes.set(token.found[1], token.found[2].replace(/\n(?: {1,4}|\t)/g, '\n'))
      else if ((token.type === 'paragraph' || token.type === 'text') && token.tokens) {
        token.tokens = token.tokens.flatMap((one, i, all) => {
          const mark = one.type === 'text' && (all[i + 1]?.type ?? 'br') === 'br' && BLOCK_MARK.exec(one.text)
          if (!mark) return one
          one.text = one.text.slice(0, mark.index)
          const marker = { type: 'mark', raw: '', id: mark[1] }
          return one.text ? [one, marker] : marker
        })
      }
    })
    if (section[0] === '^') {
      const found = marked(tokens, section.slice(1).toLowerCase())
      tokens = found ? [found] : []
    } else if (section) {
      const is = isHeading(section), from = tokens.findIndex(one => one.type === 'heading' && is(one.depth, shownIn(unmarked(one.text.slice(0, 500))), one.text))
      tokens = from < 0 ? [] : tokens.slice(from)
      const end = tokens.findIndex((one, i) => i > 0 && one.type === 'heading' && one.depth <= (tokens[0] as Tokens.Heading).depth)
      if (end > 0) tokens.length = end
    }
    return markdown.parser(tokens)
  }

  let html = parse(text.replace(BEFORE, (...found) => {
    const { code, alone, link } = found.at(-1)
    return code ?? link ?? (alone === undefined ? '' : alone + '!')
  }), section)
  if (used.size) html += '<ol class="footnotes">'
  for (const [text, n] of used) { // a footnote can bring in another one
    const id = `foot-${number}-${n}`
    html += `<li>${parse(text).replace(/(?:<\/p>\s*)?$/, end => ` <a href="#${id}-from" id="${id}" aria-label="Back to the text">↑</a>${end}`)}</li>`
  }
  return html + (used.size ? '</ol>' : '')
}

/** Count only words the page shows. In code even a link address or a
 *  comment is visible. Change punctuation to spaces to keep the offsets. */
export function source(text: string): string {
  if (!/\]\(|\[\[|!\[|%%|&/.test(text)) return text
  const plain = text.replace(BEFORE, (...found) => found.at(-1).code?.replace(/[\[\]%&]/g, ' ') ?? found[0])
  return unnamed(plain.replace(/&(?:amp|lt|gt|quot|apos|nbsp);/g, one => ' '.repeat(one.length)))
}

const PLACE = /[\ufdd0\ufdd1]/g

/** The properties at the top, to the letter. Their tags and addresses lead somewhere, and links to notes in quotes, as Obsidian has them. */
function properties(text: string): string {
  if (text.length > 10_000) return esc(text)
  const plain = (part: string) => part.split(/(https?:\/\/(?:[^\s"'<>,\]]|,(?!\s|$|http))+)/).map((one, i) => i % 2 ? `<a href="${esc(one)}" target="_blank" rel="noopener noreferrer">${esc(one)}</a>` : esc(one)).join('')
  const links = (part: string, each: RegExp, kind: string) => part.split(each).map((one, i) => {
    const [to] = one.split('|')
    return i % 2 && !ENDING.test(to) ? `<a href="/" data-${kind}="${esc(to)}">${esc(one)}</a>` : plain(one)
  }).join('')
  return text.split(LISTED).map((part, i) => i % 2 ? links(part, EACH, 'tag') : links(part, /(?<="\[\[)([^[\]"\n]+)(?=\]\]")/, 'note')).join('')
}

/** The note as HTML. Behind each box that can be ticked is where its line starts,
 *  between two characters that mean nothing in any text. */
function drawn(text: string, path: string, around: Around): string {
  let placed = ''
  let last = 0
  text = text.replace(PLACE, '\ufffd')
  for (const at of tasks(text)) {
    const end = text.indexOf(']', at) + 1
    placed += `${text.slice(last, end)} \ufdd0${at}\ufdd1`
    last = end
  }
  placed += text.slice(last)
  const top = frontMatter(text)
  const front = text.slice(0, top).split('\n').slice(1).join('\n').replace(/(?:---|\.\.\.)\s*$/, '').trim()
  let page: string
  until = performance.now() + 1000
  latest = until + 9000
  parts = added = 0
  try {
    page = read(placed.slice(top), path, around)
  } catch { // thousands of quotes in each other are too deep
    page = `<pre>${esc(placed.slice(top))}</pre>`
  }
  return (front ? `<pre class="front">${properties(front)}</pre>` : '') + page
}

/** Now each box knows its place itself. */
export const render = (text: string, path: string, around: Around) => drawn(text, path, around)
  .replace(/disabled aria-label="([^"]*)"> \ufdd0(\d+)\ufdd1/g, 'data-at="$2" aria-label="$1">').replace(/ ?\ufdd0\d+\ufdd1/g, '')

export interface TaskGroup { note: Note; text: string; rows: { at: number; box: number; html: string; heading: string; words: string }[] }

/** The words on the page, without e.g. the address behind a link. */
const wordsOf = (html: string) => html.replace(/<[^>]*>/g, '').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&')

function taskRow(text: string, at: number, heading: string, label: string) {
  const html = label.trim().slice(0, 2000) || 'Untitled task'
  return { at, box: text.indexOf('[', at) + 1, html, heading, words: low(wordsOf(html)) }
}

/** Skip rendering a page for plain checklists. A bare www address makes a link.
 *  If any line might need Markdown, the preview decides for the whole note. */
function checklist(text: string): TaskGroup['rows'] | undefined {
  if (text.length > 100_000 || /www\./i.test(text)) return
  const rows: TaskGroup['rows'] = []
  let heading = '', at = 0
  for (const line of text.split('\n')) {
    const match = /^(?:(#{1,6}) |[-*+] \[([ xX])\](?: |$))?([\p{L}\p{N}][\p{L}\p{N}\p{M} .,!?'’"()-]*)?$/u.exec(line)
    if (!match) return
    const [, level, box, words = ''] = match
    if (level) heading = words.trimEnd().slice(0, 500)
    if (box === ' ') rows.push(taskRow(text, at, heading, esc(words)))
    at += line.length + 1
  }
  return rows
}

/** Only boxes the reader can tick, or could if the page did not end before them. An embedded note has its own place in the list.
 *  They come one note at a time, so even a large notebook opens at once. A note can take a
 *  while and have none of them, so it comes without rows then. */
export function* openTasks(notes: Note[], pins: Note[], seen?: ReadonlyMap<string, Pick<TaskGroup, 'note' | 'rows'>>): Generator<TaskGroup> {
  const around = { find: () => undefined, address: () => '', text: () => '', frames: false }
  const order = new Map(pins.map(({ id }, i) => [id, i]))
  notes = notes.filter(note => note.trashed === undefined && (note.draft ?? note.raw).includes('[ ]'))
  for (const note of notes.sort((a, b) => (order.get(a.id) ?? pins.length) - (order.get(b.id) ?? pins.length) || b.modified - a.modified)) {
    // A refresh keeps the parsed rows of unchanged notes until the dialog closes.
    const text = textOf(note), old = seen?.get(note.id)
    const ready = old?.note === note ? old.rows : checklist(text)
    if (ready) { yield { note, text, rows: ready }; continue }
    const page = drawn(text, note.path, around).replace(/<pre><code[^]*?<\/pre>/g, '')
    const rows: TaskGroup['rows'] = []
    let heading = ''
    for (const [, name, at, words] of page.matchAll(/<h\d>(.*?)<\/h\d>|(?:<input type="checkbox" disabled aria-label="[^"]*">|\[ \]) \ufdd0(\d+)\ufdd1(.*?)(?=<(?:br|[ou]l|pre|blockquote|div|details|section|table|h\d|hr|\/p|\/li)\b|$)/gm)) {
      if (name !== undefined) { heading = wordsOf(name).slice(0, 500); continue }
      rows.push(taskRow(text, Number(at), heading, words.replace(/<(\/?)a\b[^>]*>/g, '<$1span>').replace(/<img [^>]*>/g, '')))
    }
    yield { note, text, rows }
  }
}
