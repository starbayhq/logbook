// A page from another site or app that becomes an entry. sw.js takes it from a
// form that was sent to /share, and puts it into the app's own page.
import { address, whole } from './paste.ts'
import { entryName, plain } from './text.ts'

interface Shared { title?: string; text?: string; url?: string; html?: string; files?: number }

/** More letters than anybody wants in one entry. */
const MOST = 500_000

/** What this page was opened with, how many files came along, and what the owner should know about it. */
export function received(): { text: string; files?: number; problem?: string } {
  const sent = document.querySelector<HTMLMetaElement>('meta[name="shared"]')?.content ?? '{}'
  const long = { text: '', problem: 'That was too long for one entry. Go back and select less.' }
  if (sent.length > 6 * MOST) return long // the HTML of a page is longer than its text
  let text: string, files: number | undefined
  try {
    const form = JSON.parse(sent) as Shared
    files = form.files
    text = fromForm(form)
  } catch { return long } // it would take minutes
  if (text.length + location.hash.length > MOST) return long
  if (text || files) return { text, files }
  if (!location.hash) return { text, problem: 'Nothing arrived. Go back to the page and save it once more.' }
  return { text: clipping(Object.fromEntries(new URLSearchParams(location.hash.slice(1)))), problem: 'That site let only the title and the address through.' }
}

/** The files that came along. The service worker has them, as a page only gets text. */
export const files = () => new Promise<File[]>(resolve => {
  const worker = navigator.serviceWorker
  const finish = (all: File[]) => {
    clearTimeout(timer)
    worker.removeEventListener('message', receive)
    resolve(all)
  }
  const receive = ({ data }: MessageEvent) => { if (Array.isArray(data)) finish(data) } // a picture update can come first
  const timer = setTimeout(() => finish([]), 4000)
  worker.addEventListener('message', receive)
  worker.controller?.postMessage('files')
})

/** Hatchway sends the owner's own words. Only a posted draft skips the page formatting. */
export function fromForm(form: Shared & { mode?: string }): string {
  if (form.mode === 'draft') return form.text?.trim() ? form.text.replace(/\r\n?/g, '\n') : ''
  const page = form.html && whole(new DOMParser().parseFromString(form.html, 'text/html').body)
  if (!page || !form.url || form.text) return clipping({ ...form, text: page || form.text })
  // Nothing was selected, so this is the article.
  const title = form.title?.trim().replace(/\s+/g, ' ') || 'A page'
  return `---\nsource: ${address(form.url)}\ncreated: ${entryName(new Date()).slice(0, 10)}\n---\n\n# ${title}\n\n` + page.replace(/^# (.+)\n*/m, (all, name) => title.includes(plain(name.slice(0, 500))) ? '' : all)
}

/** A whole article, which becomes a note. Anything less is an entry. */
export const ARTICLE = /^---\nsource: (\S+)\ncreated: \S+\n---\n\n# (.+)\n/

/** The entry: a link to the page, and what was selected there as a quote. */
export function clipping({ title = '', text = '', url = '' }: Shared): string {
  title = title.trim().replace(/\s+/g, ' ')
  text = text.replace(/\r\n?/g, '\n').trim()
  // Android puts the address at the end of the text, and often nowhere else.
  const end = /(?:^|\s)(https?:\/\/\S+)$/i.exec(text)
  if (end && (!url || url === end[1])) {
    url = end[1]
    text = text.slice(0, end.index).trim()
  }
  if (text === title) text = ''
  let link = address(url)
  // Without a title, Markdown can miss a host like 例子.test or leave the last character outside the link.
  if (!title && /^https?:\/\/(?:[^a-z\d-]|.*[.,;:!?'"*_~]$)/i.test(link)) link = `<${link}>`
  const name = title.replace(/[\\[\]`<]/g, '\\$&')
  const first = name && link ? `[${name}](${link})` : name || link
  const quote = text && text.split('\n').map(line => `> ${line}`.trimEnd()).join('\n')
  return [first, quote].filter(Boolean).join('\n\n')
}

/** The bookmark that sends the page it is pressed on to Logbook. The code is extension/page.js, which then runs on that page. */
export const bookmark = (code: string) => 'javascript:' + encodeURIComponent(`(() => {${code}\nsend(read(), ${JSON.stringify(location.origin + '/share')}, '_blank')})()`)
