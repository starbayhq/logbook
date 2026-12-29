// What is copied from a website, a chat or a page of Logbook itself becomes Markdown.

/** An address without what ends a link. */
export const address = (url = '') => url.trim().replace(/[\0- ()<>\\]/g, one => '%' + one.charCodeAt(0).toString(16).padStart(2, '0'))

const MARKS: Record<string, string> = { b: '**', strong: '**', i: '*', em: '*', s: '~~', del: '~~', mark: '==' }
const HEADINGS = 'h1, h2, h3, h4, h5, h6'
const BLOCKS = HEADINGS + ', p, ul, ol, pre, blockquote, table, hr'
const LINES = 'div, dt, dd, li, figcaption, section, article, header, footer, address, summary'
const FORM = `${HEADINGS}, a[href], li, pre, blockquote, code, ${Object.keys(MARKS)}`

/** Null if plain text loses nothing. */
export function markdown(body: Element): string | null {
  const all = blocks(body), [one = ''] = all, [, code] = /^```\S*\n(.*)\n```$/.exec(one) ?? []
  if (!body.querySelector(FORM) && !all.some(one => one.startsWith('| '))) return null
  if (all.length > 1 || one.includes('\n') && code === undefined) return all.join('\n\n')
  // One line goes on in the line where it is put. If all of it has the same mark, somebody wants just the words.
  // Only strip markers we added. A line may start with a decimal, a tag or a label such as [x].
  let line = one
  if (body.querySelector(HEADINGS + ', blockquote, ul, ol')) line = line.replace(/^(?:#+|>|-|-?\d+\.) +/, '')
  if (body.querySelector('li[aria-checked], li input[type=checkbox]')) line = line.replace(/^\[[ x]\] +/, '')
  return code ?? line.replace(/^(\*{1,3}|~~|==|`)([^*~=`]+)\1$/, '$2')
}

/** The same for a whole page, with every paragraph. Any site can send one, also one that would take minutes, so this throws after some seconds. */
export function whole(body: Element): string {
  until = performance.now() + 3000
  try { return blocks(body).join('\n\n') } finally { until = Infinity }
}
let until = Infinity
const inTime = () => { if (performance.now() > until) throw new Error('This page takes too long') }

/** What is in it, one string for each block. */
function blocks(node: Node): string[] {
  inTime()
  const all: string[] = []
  let line = ''
  const end = () => {
    // An empty <div> between two makes a gap.
    line = line.replace(/ +/g, ' ').replace(/ ?([\v\n]) ?/g, '$1').replace(/[\v\n]+/g, run => run.includes('\n') ? run.replace(/\v+/g, '\n').slice(0, 2) : '\n').trim()
    if (line) all.push(line)
    line = ''
  }
  for (const child of node.childNodes) {
    if (child instanceof Element && (child.matches(BLOCKS) || child.querySelector(BLOCKS))) {
      end()
      all.push(...block(child))
    } else line += words(child)
  }
  end()
  inTime() // quotes in quotes get longer on the way back
  return all.filter(Boolean)
}

function block(node: Element): string[] {
  const name = node.localName
  if (name === 'hr') return ['---']
  if (name === 'pre') {
    for (const button of node.querySelectorAll('button')) button.remove()
    for (const br of node.querySelectorAll('br')) br.replaceWith('\n') // as code editors by JetBrains do it
    // Some sites put each line in a div. It may already end with a break.
    for (const line of node.querySelectorAll('div')) {
      if (/[^\n]$/.test(line.previousSibling?.textContent ?? '')) line.before('\n')
      if (line.nextSibling && /[^\n]$/.test(line.textContent)) line.after('\n')
    }
    const code = node.textContent.trimEnd(), fence = code.includes('```') ? '````' : '```'
    return [fence + (/language-([\w-]+)/.exec(node.outerHTML)?.[1] ?? '') + '\n' + code + '\n' + fence]
  }
  if (name === 'ul' || name === 'ol') return [list(node, name === 'ol')]
  if (node instanceof HTMLTableElement && !node.querySelector('table')) {
    const cells = Array.from(node.rows, row => Array.from(row.cells, cell => blocks(cell).join(' ').replace(/\s+/g, ' ').replaceAll('|', '\\|')))
    const filled = [...new Set(cells.flatMap(row => [...row.keys()].filter(i => row[i])))].sort((a, b) => a - b)
    const rows = cells.map(row => filled.map(i => row[i] ?? ''))
    if (filled.length < 2) return [rows.flat().join('\n')] // one cell or column of a spreadsheet, or lines of code with their numbers
    rows.splice(1, 0, filled.map(() => '---'))
    return [rows.map(row => `| ${row.join(' | ')} |`).join('\n')]
  }
  const all = blocks(node)
  if (name === 'a' && all[0]) all[0] = all[0].replace(/^(#* ?)(.+)$/, (_, mark, inner) => mark + linked(inner, node)) // a card with a heading
  if (name === 'blockquote') return [all.join('\n\n').replace(/^/gm, '> ').replace(/ $/gm, '')]
  return /^h\d$/.test(name) && all.length ? ['#'.repeat(Number(name[1])) + ' ' + all.join(' ').replace(/\n/g, ' ')] : all
}

function list(node: Element, ordered: boolean): string {
  let n = Number(node.getAttribute('start') ?? 1)
  return Array.from(node.children, item => {
    // Google Docs puts a list in a list beside the items.
    const own = item.localName === 'li', all = (own ? blocks(item) : block(item)).join('\n')
    const mark = !own ? '  ' : ordered ? `${n++}. ` : '- ', box = { true: '[x] ', false: '[ ] ' }[item.ariaChecked ?? '']
    return all && mark + (box ?? '') + all.replace(/\n/g, '\n' + ' '.repeat(mark.length))
  }).filter(Boolean).join('\n')
}

/** Words that lead somewhere, unless they are the address itself. */
function linked(words: string, node: Element): string {
  const to = node.getAttribute('href') ?? ''
  if (!/^(?:https?|mailto):/i.test(to) || words.startsWith('![') || to.replace(/\/$/, '') === words.replace(/\/$/, '')) return words
  return link(words, to)
}

function link(words: string, to: string): string {
  const name = words.replace(/\s+/g, ' ').replace(/`[^`]*`|[\\[\]<`]/g, one => one[1] ? one : '\\' + one) // code stays as it is
  return `[${name}](${address(to)})`
}

/** Text in a line, with its marks. */
function words(node: Node): string {
  inTime()
  if (node instanceof Text) {
    // In many chats the ends of lines are letters of the text.
    const style = node.parentElement?.closest('[style*="white-space"]')?.getAttribute('style') ?? ''
    return node.data.replace(/white-space(?:-collapse)?: *(?:pre|break)/.test(style) ? /[^\S\n]+/g : /\s+/g, ' ')
  }
  if (!(node instanceof HTMLElement) || node.matches('style, script, button, sup:has(a[href*="#"])')) return '' // also the numbers of footnotes
  const name = node.localName, text = Array.from(node.childNodes, words).join('')
  if (name === 'br') return '\n'
  if (node.matches(LINES)) return `\v${text}\v`
  if (node instanceof HTMLInputElement) return node.type !== 'checkbox' ? '' : node.checked ? '[x] ' : '[ ] '
  // Only a selection from our own page has local links. Pasted HTML is parsed in a separate document.
  const { note, tag, link: to, name: file, label } = node.ownerDocument === document ? node.dataset : {}
  if (label !== undefined) return to ? '!' + link(label, to) : `![[${file}${label ? '|' + label : ''}]]`
  if (node instanceof HTMLImageElement) {
    return /^https?:/.test(node.dataset.picture ?? '') ? `![${node.alt.replace(/[[\]\s]+/g, ' ').trim() || 'Picture'}](${address(node.dataset.picture)})` : /^[\p{Extended_Pictographic}\p{Emoji_Component}]+$/u.test(node.alt) ? node.alt : ''
  }
  const inner = text.trim(), start = text.indexOf(inner), before = text.slice(0, start), after = text.slice(start + inner.length)
  if (!inner) return text
  if (to) return before + (node.querySelector('img') ? `[${inner}](${address(to)})` : link(inner, to)) + after
  if (node.matches(`:is(${HEADINGS}) a[href*="#"]:not([target])`)) return /[\p{L}\p{N}]/u.test(inner) ? text : '' // a heading that leads to itself
  const style = node.getAttribute('style') ?? '' // node.style is empty, as the app allows none in a page
  let mark = name === 'code' ? '`' : MARKS[name] ?? ''
  if (node.closest('[id^="docs-internal-guid"]')) // Google Docs has styles in place of marks, and puts everything in a <b> that is none
    mark = node.closest(HEADINGS) ? '' : (/weight: *700/.test(style) ? '**' : '') + (/style: *italic/.test(style) ? '*' : '')
  const wiki = note ?? file
  return before + (wiki ? `[[${wiki}${wiki === inner ? '' : '|' + inner}]]` : name === 'a' && !tag ? linked(inner, node) : mark + inner + mark) + after
}
