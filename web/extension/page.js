// What the bookmark in Settings and the extension do in the page that is saved. The bookmark has
// this text in it, so nothing here can use anything from elsewhere.

/** The page: what is selected in it, or else its article. */
function read() {
  const chosen = getSelection(), text = String(chosen).trim(), all = document.createElement('div')
  if (text) for (let i = 0; i < chosen.rangeCount; i++) {
    const range = chosen.getRangeAt(i), at = range.startContainer
    let part = range.cloneContents()
    // In a table, the cells before the first one keep the others in their columns.
    const row = part.querySelector('tr'), cell = (at.closest ? at : at.parentElement)?.closest('td, th')
    if (row && cell) for (let i = cell.cellIndex; i; i--) row.insertCell(0)
    // Several items or cells need the list or the table around them. What is in one of them does not.
    for (let up = range.commonAncestorContainer; up && !up.matches?.('li, td, th'); up = up.parentNode) {
      if (!up.matches?.('ul, ol, table, thead, tbody, tr, pre, code, a[href]')) continue
      const outer = up.cloneNode(false)
      outer.append(part)
      part = outer
    }
    all.append(part)
  } else {
    // The smallest part that has nearly all the words, or most of them and the title. Words in links do not count, or a menu would win.
    const shown = one => one.checkVisibility() || getComputedStyle(one).display === 'contents'
    const size = one => shown(one) ? Array.from(one.querySelectorAll('a')).reduce((sum, link) => sum - (shown(link) ? link.textContent.length : 0), one.innerText?.length ?? 0) : 0
    const articles = Array.from(document.querySelectorAll('article'), size), words = articles.reduce((sum, one) => sum + one, 0)
    let main = document.querySelectorAll('article')[articles.findIndex(one => one > 200 && one > words / 2)] ?? document.body
    for (let next = main, most; next; next = Array.from(main.children).find(one => size(one) > most * (one.querySelector('h1') ? 0.6 : 0.9))) most = size(main = next)
    const copy = main.cloneNode(true), copies = copy.querySelectorAll('*')
    main.querySelectorAll('*').forEach((one, i) => {
      if (one.matches('nav, aside, footer, form, button, script, style, noscript, iframe, svg, [role=navigation], [aria-hidden=true], .mw-editsection')
        || !shown(one)) copies[i].remove()
      else if (one.shadowRoot && !one.shadowRoot.querySelector('slot')) copies[i].replaceChildren(...Array.from(one.shadowRoot.childNodes, part => part.cloneNode(true)))
      else if (one.localName === 'img' && one.clientWidth > 99) copies[i].dataset.picture = one.currentSrc || one.src
    })
    // A front page or a video has no article. Its title and its address are enough.
    const links = Array.from(copy.querySelectorAll('a')).reduce((sum, link) => sum + link.textContent.length, 0), rest = copy.textContent.replace(/\s+/g, ' ').length - links
    if (rest > 400 && rest > links) all.append(copy)
  }
  for (const link of all.querySelectorAll('a[href]')) link.setAttribute('href', link.href)
  // The name without that of the site, where the page says it: as its heading, or for others that link here.
  const whole = document.title, shared = document.querySelector('meta[property="og:title"]')?.content
  const heading = Array.from(document.querySelectorAll('h1'), one => one.textContent.replace(/\s+/g, ' ').trim()).find(one => one && whole.startsWith(one))
  return { title: heading ?? (shared && whole.includes(shared) ? shared : whole), url: location.href, text, html: all.innerHTML }
}

function send(page, share, target) {
  const form = document.createElement('form')
  form.method = 'post'
  form.action = share
  form.target = target
  form.acceptCharset = 'utf-8'
  for (const [name, value] of Object.entries(page)) {
    const field = document.createElement('textarea')
    field.name = name
    field.value = value
    form.append(field)
  }
  // Some sites let no form out. What was selected never goes into an address.
  document.addEventListener('securitypolicyviolation', event => {
    if (event.effectiveDirective === 'form-action') open(share + '#' + new URLSearchParams({ title: page.title, url: page.url }), '_blank', 'noopener')
  }, { signal: AbortSignal.timeout(2000) })
  document.documentElement.append(form)
  form.submit()
  form.remove()
}
