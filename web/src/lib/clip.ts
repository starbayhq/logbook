// A page from another site or app that becomes an entry. sw.js takes it from a
// form that was sent to /share, and puts it into the app's own page.

interface Shared { title?: string; text?: string; url?: string }

/** More letters than anybody wants in one entry. */
const MOST = 500_000

/** What this page was opened with, and what the owner should know about it. */
export function received(): { text: string; problem?: string } {
  const sent = document.querySelector<HTMLMetaElement>('meta[name="shared"]')?.content ?? '{}'
  if (sent.length + location.hash.length > MOST) return { text: '', problem: 'That was too long for one entry. Go back and select less.' }
  const text = fromForm(JSON.parse(sent))
  if (text) return { text }
  if (!location.hash) return { text, problem: 'Nothing arrived. Go back to the page and save it once more.' }
  return { text: clipping(Object.fromEntries(new URLSearchParams(location.hash.slice(1)))), problem: 'That site let only the title and the address through.' }
}

/** Hatchway sends the owner's own words. Only a posted draft skips the page formatting. */
export function fromForm(form: Shared & { mode?: string }): string {
  if (form.mode !== 'draft') return clipping(form)
  return form.text?.trim() ? form.text.replace(/\r\n?/g, '\n') : ''
}

/** The entry: a link to the page, and what was selected there as a quote. */
export function clipping({ title = '', text = '', url = '' }: Shared): string {
  title = title.trim().replace(/\s+/g, ' ')
  text = text.replace(/\r\n?/g, '\n').trim()
  // Android puts the address at the end of the text, and often nowhere else.
  const end = /(?:^|\s)(https?:\/\/\S+)$/.exec(text)
  if (end && (!url || url === end[1])) {
    url = end[1]
    text = text.slice(0, end.index).trim()
  }
  if (text === title) text = ''
  const link = url.trim().replace(/[\0- ()<>\\]/g, one => '%' + one.charCodeAt(0).toString(16).padStart(2, '0'))
  const name = title.replace(/[\\[\]`<]/g, '\\$&')
  const first = name && link ? `[${name}](${link})` : name || link
  const quote = text && text.split('\n').map(line => `> ${line}`.trimEnd()).join('\n')
  return [first, quote].filter(Boolean).join('\n\n')
}

/** The bookmark that sends the page it is pressed on to Logbook. */
export const bookmark = () => 'javascript:' + encodeURIComponent(`(${send})(${JSON.stringify(location.origin + '/share')})`)

/** Runs on that page, so it can use nothing from here. */
function send(share: string) {
  const page = { title: document.title, url: location.href }
  const form = document.createElement('form')
  form.method = 'post'
  form.action = share
  form.target = '_blank'
  form.acceptCharset = 'utf-8'
  for (const [name, value] of Object.entries({ ...page, text: String(getSelection()) })) {
    const field = document.createElement('textarea')
    field.name = name
    field.value = value
    form.append(field)
  }
  // Some sites let no form out. What was selected never goes into an address.
  document.addEventListener('securitypolicyviolation', event => {
    if (event.effectiveDirective === 'form-action') open(share + '#' + new URLSearchParams(page), '_blank', 'noopener')
  }, { signal: AbortSignal.timeout(2000) })
  document.documentElement.append(form)
  form.submit()
  form.remove()
}
