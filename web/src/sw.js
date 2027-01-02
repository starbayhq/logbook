// Keeps the app itself on the device, so that it starts without a connection,
// and pictures and PDFs. Notes are never in here. They are in the browser's
// database, which only the app reads and writes.
const CACHE = 'logbook-__VERSION__'
const FILES = __FILES__
/** Pictures and PDFs that this device has shown or added. Signing out removes it. */
const SHOWN = 'logbook-files'

// Safari's engine sometimes cannot read this for a moment. The server has the same files, and without it a second look helps.
const kept = name => caches.open(CACHE).then(cache => cache.match(name)).catch(() => undefined)
const shell = (name, request = name) => kept(name).then(file => file ?? fetch(request).catch(async error => {
  await new Promise(resolve => setTimeout(resolve, 500))
  return await kept(name) ?? Promise.reject(error)
}))

self.addEventListener('install', event => {
  const requests = FILES.map(file => new Request(file, {
    cache: file.startsWith('/assets/') ? 'default' : 'reload', redirect: 'error',
    // The server can change again while we install. Its new page would ask for files we don't have offline.
    integrity: file === '/index.html' ? 'sha256-__INDEX__' : '',
  }))
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(requests)))
  // A request that comes here just as the next version takes over can keep Chrome from ever finishing that. So these go past.
  const past = ['/healthz', '/api/notes', '/api/read', '/api/wait'].map(urlPattern => ({ condition: { urlPattern }, source: 'network' }))
  event.waitUntil(event.addRoutes?.(past).catch(() => {}))
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith('logbook-') && name !== CACHE && name !== SHOWN) await caches.delete(name)
    await self.clients.claim()
  })())
})

/** The files that were shared into a window, until it asks for them. */
const sent = new Map()

// A new version waits until the owner asks for it or every window is closed.
self.addEventListener('message', event => {
  if (event.data === 'use-now') {
    self.registration.active?.postMessage('stop')
    self.skipWaiting()
  }
  if (event.data === 'stop') over.abort() // the next version would wait for the files that are on their way
  if (event.data === 'stop-preload' && along?.client === event.source.id) along.stop.abort()
  if (event.data.added) event.waitUntil(add(event.data))
  const { left, stopPictures } = event.data
  if (left || stopPictures) for (const [stop, { client, url, method, checking }] of pictures) {
    if (client === event.source.id && (stopPictures === 'all' || stopPictures === method || !checking && left?.has(url))) stop.abort()
  }
  if (event.data !== 'files') return
  event.source.postMessage(sent.get(event.source.id) ?? [])
  sent.delete(event.source.id)
})

self.addEventListener('fetch', event => {
  const { request } = event
  const url = new URL(request.url)
  if (url.origin !== location.origin) return
  // A cached picture can still be checking for a replacement after we leave. A save goes first.
  if (request.method === 'POST' && url.pathname === '/api/save') for (const [stop, { client, checking }] of pictures) {
    if (checking && client === event.clientId) stop.abort()
  }
  // Safari reloads a page that came by POST in the same way, also at the address it has since.
  if (request.method !== 'GET' && request.method !== 'HEAD' && request.mode !== 'navigate') return
  if (request.method === 'POST' && url.pathname === '/share') return event.respondWith(shared(request, event.resultingClientId))
  if (url.pathname.startsWith('/api/file/') && /\.(?:avif|gif|jpe?g|pdf|png|svg|webp)$/i.test(url.searchParams.get('name'))) {
    const stop = new AbortController(), preload = request.headers.get('X-Logbook-Preload')
    return event.respondWith(file(event, url, stop, preload).catch(() => {
      pictures.delete(stop)
      return preload || stop.signal.aborted ? Response.error() : fetch(request)
    }))
  }
  if (/^\/(api|desktop)\//.test(url.pathname) || url.pathname === '/healthz') return
  const name = request.mode === 'navigate' && !FILES.includes(url.pathname) ? '/index.html' : url.pathname
  event.respondWith(shell(name, request))
})

// Another site or app sends a page here. It stays in this window: the app finds
// it at the end of its own page, and keeps nothing until the owner says so.
async function shared(request, id) {
  const page = await shell('/index.html')
  const form = [...await request.formData().catch(() => [])], files = form.map(([, value]) => value).filter(value => value.name || value.size)
  sent.set(id, files)
  setTimeout(() => sent.delete(id), 30_000) // a frame that may not show Logbook never asks for its files
  const text = JSON.stringify({ ...Object.fromEntries(form.filter(([, value]) => typeof value === 'string')), files: files.length }).slice(0, 3_000_001) // no more than clip.ts needs to say no
  const headers = new Headers(page.headers)
  headers.delete('Content-Encoding')
  headers.delete('Content-Length')
  return new Response(`${await page.text()}<meta name="shared" content="${text.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}">`, { headers })
}

/** Where a file is kept here: at the address that asked for it, and one that was added on this device by its name. */
const places = ({ href, searchParams }) => [href, `${href.split('?')[0]}?added=${encodeURIComponent(searchParams.get('name').split('/').at(-1))}`]

/** What is on its way to this device, how to stop all of it, and how to stop the one that nobody waits for. */
const coming = new Set(), pictures = new Map(), over = new AbortController()
let along

// The server is asked each time whether a picture or PDF is still the same. If it is, or if no answer comes within a
// second, it is the one from this device. A new one that comes later than that is there the next time.
async function file(event, url, stop, preload) {
  if (url.searchParams.has('revision')) url.searchParams.delete('revision') // only the window needs it
  const { method, destination } = event.request, [asked, added] = places(url)
  const match = preload && event.request.headers.get('If-Match')
  if (preload) {
    // An older window sent "1" for both requests and cannot ask for the version it measured.
    if (method === 'HEAD' ? preload !== 'check' : !match) return new Response(null, { status: 412 })
    // Only one window holds the preload lock. Its predecessor may still be waiting for a reply.
    if (along && along.client !== event.clientId) along.stop.abort()
    along = { client: event.clientId, stop, method }
    if (method === 'GET') while (coming.size) await Promise.allSettled(coming) // it may be among them
  }
  // The window can leave while we look for either copy.
  if (!preload && (destination === 'image' || method === 'HEAD')) pictures.set(stop, { client: event.clientId, url: event.request.url, method })
  const files = await caches.open(SHOWN), seen = await saved(files, asked)
  // An older version kept the file without its size on the key, or another window got here first.
  if (preload && seen) return method === 'HEAD' ? fileHead(seen) : new Response(null, { status: 204 })
  const own = seen ?? await saved(files, added)
  // A replacement for a saved picture may arrive after the window has gone on.
  const checking = own && destination === 'image'
  if (checking) pictures.get(stop).checking = true
  if (destination && !own) {
    stop.signal.throwIfAborted()
    if (along?.method === 'GET') along.stop.abort() // what somebody looks at goes first
  }
  let after, late = false
  const signal = AbortSignal.any([stop.signal, over.signal])
  const priority = checking ? 'low' : 'auto' // a new picture goes before a check on a saved one
  const headers = match ? { 'If-Match': match } : own ? { 'If-None-Match': own.headers.get('ETag') } : {}
  const answer = fetch(asked, { method, cache: 'no-store', priority, signal, headers }).then(async answer => {
    // A file added here is kept by name. Once the server confirms it is the right one, the window can skip the GET.
    if (own && method === 'HEAD' && answer.status === 304) return fileHead(own)
    if (preload) {
      // Never discard a saved copy on a speculative miss or download more than the window allowed.
      if (method === 'HEAD') return fileHead(answer, answer.headers.get('ETag') ?? '')
      if (answer.status === 200 && answer.headers.get('ETag') === match && answer.headers.get('Content-Length') === preload) await keep(files, asked, answer)
      else await answer.body?.cancel()
      return signal.aborted ? Response.error() : new Response(null, { status: 204 })
    }
    if (answer.ok && method === 'GET') {
      if (own) {
        // Give the whole replacement the same second. The window and the cache can share one blob.
        let body
        try { body = await answer.blob() } catch { return own }
        const changed = destination === 'image' && answer.headers.get('ETag') !== own.headers.get('ETag')
        after = keep(files, asked, new Response(body, answer), { tell: late && changed && event.clientId })
        return late ? own : new Response(body, answer)
      }
      const id = event.resultingClientId, copy = answer.clone()
      after = keep(files, asked, id ? new Response(copy.body.pipeThrough(whileOpen(id)), copy) : copy)
    }
    if (answer.status === 404) after = Promise.all([asked, added].map(one => files.delete(one)))
    return own && (answer.status === 304 || answer.status >= 500) ? own : answer // a gateway can answer for a server that is down
  }, () => preload ? Response.error() : own ?? Response.error())
  const all = answer.then(() => after)
  event.waitUntil(all)
  coming.add(all)
  all.catch(() => {}).then(() => { coming.delete(all); pictures.delete(stop) })
  if (preload || !own) return answer
  // A bad connection can take minutes to say no.
  const fallback = new Promise(resolve => setTimeout(() => { late = true; resolve(own) }, 1000))
  return Promise.race([answer, fallback])
}

/** As long as the frame or window that wants the file is there. A PDF that somebody left would hold up the next one. */
function whileOpen(id) {
  let seen
  return new TransformStream({ async transform(part, to) {
    const here = await clients.get(id)
    seen ??= here
    if (seen && !here) to.error()
    else to.enqueue(part)
  } })
}

/** What this device has just sent, with what the server says about it, such as that a drawing may run nothing. */
async function add({ added, data }) {
  const body = data.stream() // open it before WebKit removes the file from IndexedDB
  const files = await caches.open(SHOWN) // the one from before, so that it goes nowhere if the owner signs out meanwhile
  const url = new URL(added, location), { ok, headers } = await fetch(url, { method: 'HEAD', signal: over.signal })
  if (ok && headers.has('ETag') && Number(headers.get('Content-Length')) === data.size) await keep(files, places(url)[1], new Response(body, { headers })) // another program can have put a new one there
}

// An empty tag tells the window to keep counting sizes, but skip this download.
function fileHead(answer, tag = '') {
  const head = new Response(null, answer)
  head.headers.set('X-Logbook-Preload', tag)
  return head
}

// Reading a file while replacing it can lose it in WebKit. Take turns just for the write, after the download.
const lock = place => SHOWN + new URL(place).search
const saved = (files, place) => navigator.locks.request(lock(place), { mode: 'shared' }, () => files.match(place))

let room = 0 // for how much, until the next look

/** About the newest 500 MB of this session stay. This looks for the others when it starts, and after each 50 MB more. */
async function keep(files, place, answer, replacement) {
  try {
    const size = Number(answer.headers.get('Content-Length'))
    // Store the size with the address so a window can count the bytes without opening the file.
    const put = () => files.put(new Request(place, { headers: { 'X-Logbook-Size': String(size) } }), answer)
    if (replacement) await navigator.locks.request(lock(place), put)
    else await put()
    if (replacement?.tell) (await clients.get(replacement.tell))?.postMessage({ replaced: place.slice(location.origin.length) })
    if ((room -= size) > 0) return
    room = 500e6
    for (const one of (await files.keys()).reverse()) {
      room -= one.headers.get('X-Logbook-Size') ?? (await saved(files, one.url)).headers.get('Content-Length')
      if (room < 0 || one.url.split('?')[0] !== place.split('?')[0]) await files.delete(one)
    }
    room = 50e6
  } catch { /* the device is full, so it needs a connection the next time */ }
}
