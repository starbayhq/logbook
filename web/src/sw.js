// Keeps the app itself on the device, so that it starts without a connection.
// Notes are never in here. They are in the browser's database, which only the
// app reads and writes.
const CACHE = 'logbook-__VERSION__'
const FILES = __FILES__

// Safari's engine sometimes cannot read this for a moment. The server has the same files.
const kept = name => caches.open(CACHE).then(cache => cache.match(name)).catch(() => undefined)

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache =>
    cache.addAll(FILES.map(file => new Request(file, { cache: file.startsWith('/assets/') ? 'default' : 'reload', redirect: 'error' })))))
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith('logbook-') && name !== CACHE) await caches.delete(name)
    await self.clients.claim()
  })())
})

/** The files that were shared into a window, until it asks for them. */
const sent = new Map()

// A new version waits until the owner asks for it or every window is closed.
self.addEventListener('message', event => {
  if (event.data === 'use-now') self.skipWaiting()
  if (event.data !== 'files') return
  event.source.postMessage(sent.get(event.source.id) ?? [])
  sent.delete(event.source.id)
})

self.addEventListener('fetch', event => {
  const { request } = event
  const url = new URL(request.url)
  if (url.origin !== location.origin) return
  // Safari reloads a page that came by POST in the same way, also at the address it has since.
  if (request.method !== 'GET' && request.mode !== 'navigate') return
  if (request.method === 'POST' && url.pathname === '/share') return event.respondWith(shared(request, event.resultingClientId))
  if (/^\/(api|desktop)\//.test(url.pathname) || url.pathname === '/healthz') return
  const name = request.mode === 'navigate' && !FILES.includes(url.pathname) ? '/index.html' : url.pathname
  event.respondWith(kept(name).then(file => file ?? fetch(request)))
})

// Another site or app sends a page here. It stays in this window: the app finds
// it at the end of its own page, and keeps nothing until the owner says so.
async function shared(request, id) {
  const page = await kept('/index.html') ?? await fetch('/index.html')
  const form = [...await request.formData().catch(() => [])], files = form.map(([, value]) => value).filter(value => value.name || value.size)
  sent.set(id, files)
  setTimeout(() => sent.delete(id), 30_000) // a frame that may not show Logbook never asks for its files
  const text = JSON.stringify({ ...Object.fromEntries(form.filter(([, value]) => typeof value === 'string')), files: files.length }).slice(0, 3_000_001) // no more than clip.ts needs to say no
  const headers = new Headers(page.headers)
  headers.delete('Content-Encoding')
  headers.delete('Content-Length')
  return new Response(`${await page.text()}<meta name="shared" content="${text.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}">`, { headers })
}
