// The calls to the server, and nothing else. What a note says is never in the address
// of a request, and its path only where the browser itself asks for a file in it.
import type { Listed, Version } from './model.ts'
import type { Skipped } from './store.ts'

/** The server answered, but not with a yes. */
export class Refused extends Error {
  status: number
  reason: string
  current?: (Version & { path: string }) | null
  turnChecked: boolean
  saved?: string
  constructor(status: number, reason: string, current?: (Version & { path: string }) | null, checked = false, saved?: string) {
    super(`${status} ${reason}`)
    this.status = status
    this.reason = reason
    this.current = current
    this.turnChecked = checked
    this.saved = saved
  }
}

/** There was no answer. */
export class Unreachable extends Error {}

/** What this device signs in with. It is not a cookie, because a browser sends
 *  those to every port of a host name, and another app may answer there. Files
 *  have a cookie of their own, for a path that only this app knows. */
const SESSION = 'logbook.session'
function session(): { secret?: string; files?: string } {
  try { return JSON.parse(localStorage.getItem(SESSION)!) ?? {} } catch { return {} } // damaged: sign in again
}

/** Where the browser gets the file that the note at from names. Only the folder of that note counts. */
export const fileAddress = (name: string, from: string) => (session().files ?? '/api/file/none') + '?' + new URLSearchParams({ name, from: from.slice(0, from.lastIndexOf('/') + 1) })

/** The address of a file that is only on this device. Just a picture that cannot run
 *  anything keeps its type. Everything else can only be downloaded. */
export const deviceAddress = (data: Blob) =>
  URL.createObjectURL(new Blob([data], { type: /^image\/(?:png|jpeg|gif|webp|avif)$/.test(data.type) ? data.type : 'application/octet-stream' }))

async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}, stop?: AbortSignal): Promise<Response> {
  const text = body === undefined ? undefined : JSON.stringify(body)
  const late = AbortSignal.timeout(text && text.length > 500_000 ? 120_000 : 30_000)
  return reach(path, {
    method,
    body: text,
    headers: text === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
    // A small save goes through even if the window closes. 64 KB is the most a browser allows.
    keepalive: text !== undefined && text.length < 20_000,
    signal: stop ? AbortSignal.any([late, stop]) : late,
  })
}

/** The server's last release and its commit, once it has answered. */
export let build = { version: '', commit: '' }

/** The next save this device can make. Another window may have taken its turn. */
export let nextSave = ''

async function reach(path: string, request: RequestInit): Promise<Response> {
  let answer: Response
  try {
    const { secret } = session()
    // With the zone, agents see the hours that the owner sees.
    const headers = { ...request.headers, 'X-Logbook-Zone': new Intl.DateTimeFormat().resolvedOptions().timeZone, ...secret && { Authorization: 'Bearer ' + secret } }
    answer = await fetch(path, { ...request, headers, cache: 'no-store', redirect: 'error' })
  } catch (error) {
    throw new Unreachable(String(error))
  }
  const version = answer.headers.get('X-Logbook-Version')
  if (version !== null) build = { version, commit: answer.headers.get('X-Logbook-Commit') ?? '' }
  if (path === '/api/notes' || path === '/api/save' && (answer.ok || answer.status === 412)) {
    nextSave = answer.headers.get('X-Logbook-Save') ?? ''
  }
  if (answer.ok || answer.status === 304) return answer
  const problem = await answer.json().catch(() => ({}))
  // A gateway that answers for a server that is down is no answer either.
  if (!problem.error && answer.status >= 500) throw new Unreachable(String(answer.status))
  throw new Refused(answer.status, problem.error ?? 'unknown', problem.current, answer.headers.has('X-Logbook-Save'), problem.saved)
}

/** Fails if the server does not answer. */
export const knock = (stop: AbortSignal) => call('GET', '/healthz', undefined, {}, stop)

async function json<T>(answer: Response): Promise<T> {
  try {
    return await answer.json() as T
  } catch (error) {
    throw new Unreachable(String(error)) // it was cut off, or something else answered
  }
}

const begin = async (answer: Response) => localStorage.setItem(SESSION, JSON.stringify(await json(answer)))
export const signIn = async (key: string) => begin(await call('POST', '/api/session', { key }))

/** What a device signed to show that it has a passkey, in base64. */
interface Proof { id: string; client: string; device: string; signature: string }
/** What the device has to sign. '' if no passkey works at this address. */
export const askPasskey = async () => (await json<{ challenge: string }>(await call('GET', '/api/session/passkey'))).challenge
export const signInPasskey = async (proof: Proof) => begin(await call('POST', '/api/session/passkey', proof))

const LEAVING = 'logbook.leaving'
export const leaving = () => localStorage.getItem(LEAVING) !== null

/** Only the server can end a session. Without a connection it hears of it
 *  later, and until then this device asks it for nothing else. */
export async function signOut() {
  const ended = JSON.stringify({ secret: session().secret })
  localStorage.setItem(SESSION, ended) // without the address of the files, there is room for the next line on a full device too
  localStorage.setItem(LEAVING, '1')
  await call('DELETE', '/api/session', {}) // with a body, it goes out even if the window closes
  if (localStorage.getItem(SESSION) !== ended) return // the owner has signed in again since
  localStorage.removeItem(SESSION)
  localStorage.removeItem(LEAVING)
}

export interface List {
  hasFiles?: boolean
  vault: string; folder: string; logs: string; notes: Listed[]; skipped: Skipped[]; empty: string[] | null; etag: string
  /** What the server calls this list. An older server gives no name. */
  name?: string
  /** Only in an answer that builds on another list: the notes that are not there any more, and what the
   *  whole list adds up to. Then notes are just the ones that are new or changed. */
  gone?: string[]
  sum?: number
}

/** Null: nothing changed since the list with this tag. Last is the name of the list that the answer may build on. */
export async function list(etag?: string, last?: string, stop?: AbortSignal): Promise<List | null> {
  const answer = await call('GET', '/api/notes', undefined, { ...etag && { 'If-None-Match': etag }, ...last && { 'X-Logbook-List': last } }, stop)
  if (answer.status === 304) return null
  return { ...await json<Omit<List, 'etag'>>(answer), etag: answer.headers.get('ETag') ?? '' }
}

/** Waits until the server's list is another than the one with this tag, and
 *  gives the new tag. After 25 seconds it gives back the same. */
export async function changed(etag: string, stop: AbortSignal): Promise<string> {
  const answer = await call('GET', '/api/wait', undefined, { 'If-None-Match': etag }, stop)
  return answer.status === 304 ? etag : answer.headers.get('ETag') ?? ''
}

/** The tag after a save of this device. The server knows what a save does to
 *  it, so the device need not load the whole list for its own note. */
export const stepped = (etag: string, step: string) => etag.replace(/[0-9a-f]{32}(?="$)/, old =>
  (BigInt('0x' + old) ^ BigInt('0x' + step)).toString(16).padStart(32, '0'))

const change = async <T>(vault: string, path: string, body: unknown, stop?: AbortSignal) =>
  json<T>(await call('POST', path, body, { 'X-Logbook-Vault': vault }, stop))

export const read = (vault: string, paths: string[], stop?: AbortSignal) =>
  change<{ notes: (Version & { path: string })[]; done: number }>(vault, '/api/read', { paths }, stop)
// Only a server that gives out turns can stop a late save overtaking another.
export const save = (vault: string, turn: string, path: string, base: string, text: string, links?: boolean, stop?: AbortSignal) =>
  change<Listed & { step?: string; written?: boolean }>(vault, '/api/save', { path, base, text, links, turn }, turn ? stop : undefined)
/** What a note said from then on, and until when. The first of them is what it says now, and has no ID. If neither is
 *  set, nobody knows who wrote it. Next is the hash of what took its place. */
export interface Past { id?: string; modified: number; until?: number; lines: number; owner?: boolean; agent?: string; hash?: string; next?: string }
export const versions = async (vault: string, path: string) => (await change<{ versions: Past[] }>(vault, '/api/history', { path })).versions
/** With a base, the note says it again, if it still has that hash. */
export const version = async (vault: string, path: string, id: string, base?: string) => (await change<{ text: string }>(vault, '/api/history', { path, id, base })).text
/** Deletes the version with this ID and all before it. */
export const forget = (vault: string, path: string, id: string) => change<unknown>(vault, '/api/history/forget', { path, id })
/** Base is the note hash or the mark of the Files list. */
export const trash = (vault: string, path: string, base: string) =>
  change<{ path: string; base?: string }>(vault, '/api/trash', { path, base })
/** From is a note or a folder. */
export const move = (vault: string, from: string, to: string) =>
  change<{ path: string }>(vault, '/api/move', { from, to })
export const makeFolder = (vault: string, path: string) => change<{ path: string }>(vault, '/api/folder', { path })
/** Only one with nothing in it. */
export const removeFolder = (vault: string, path: string) => change<{ path: string }>(vault, '/api/folder/remove', { path })
/** Everything in it goes along. One with nothing in it is removed, and has no path then. */
export const trashFolder = (vault: string, path: string, seen: string) =>
  change<TrashedFolder>(vault, '/api/folder/trash', { path, seen })
/** The path is another one if there is a folder at to. */
export const restoreFolder = (vault: string, from: string, to: string) => change<{ path: string }>(vault, '/api/folder/restore', { from, to })
export const restore = (vault: string, from: string, to: string) =>
  change<Version & { path: string }>(vault, '/api/restore', { from, to })

/** The largest file the server takes. */
export const MAX_FILE = 50 << 20

/** The server allows half an hour for the largest upload. */
const upload = async <T>(vault: string, path: string, data: Blob, stop: AbortSignal) =>
  json<T>(await reach(path, {
    method: 'POST',
    body: data,
    headers: { 'Content-Type': 'application/octet-stream', 'X-Logbook-Vault': vault },
    signal: AbortSignal.any([stop, AbortSignal.timeout(60_000 + data.size / 30)]),
  }))

export async function sendFile(vault: string, name: string, data: Blob, stop: AbortSignal): Promise<void> {
  const { size } = await upload<{ size: number }>(vault, '/api/file?path=' + encodeURIComponent('assets/' + name), data, stop)
  if (size !== data.size) throw new Unreachable('The file did not arrive as it was')
}

export interface ImportPreview {
  id: string; folder: string; notes: number; files: number; bytes: number; empty: number; skipped: number; unreadable: number
}
export async function previewImport(vault: string, file: File, stop: AbortSignal) {
  // Go can close the connection with this much left to send. Safari may lose the busy reply.
  if (file.size >= 256 << 10) {
    const ready = await call('POST', '/api/import', { action: 'check' }, { 'X-Logbook-Vault': vault }, stop).catch(error => {
      // Older ZIP servers treat a missing preview ID as expired.
      if (error.status !== 410 || error.reason !== 'expired') throw error
    })
    if (ready && ready.status !== 204) throw new Unreachable('Unexpected import check reply')
  }
  return upload<ImportPreview>(vault, '/api/import/preview', file, stop)
}
export const finishImport = (vault: string, id: string, action: 'confirm' | 'discard' | 'status', folder?: string, stop?: AbortSignal) =>
  change<{ folder: string; checkDisk?: boolean } | null>(vault, '/api/import', { id, action, folder }, stop)

/** An address that gives all notes and files once, as a ZIP file. */
export const exported = async (vault: string) => (await change<{ address: string }>(vault, '/api/export', {})).address

/** A file on the server that is not a note. */
export interface Asset { path: string; size: number; modified: number }
export const files = async (stop?: AbortSignal) => (await json<{ files: Asset[] }>(await call('GET', '/api/files', undefined, {}, stop))).files

/** Only the Files panel needs a mark for removal. Older servers give none. */
export interface Inventory { files: Asset[]; base?: string }
export const inventory = async (stop: AbortSignal) => json<Inventory>(await call('GET', '/api/files', undefined, { 'X-Logbook-Inventory': '1' }, stop))

/** A note or another file in the trash, and where it was. */
export interface Trashed { path: string; from: string; modified: number }
/** A whole folder there. What is in it is in the list of notes too, but not what is hidden. */
export interface TrashedFolder extends Trashed { notes: number; files: number }
export interface Trash { notes: Trashed[]; folders: TrashedFolder[] }
export const trashed = async () => json<Trash>(await call('GET', '/api/trashed'))

/** A program that may use the notes: all of them, or only those in some folders. */
export interface Agent { name: string; readOnly?: boolean; only?: string[] }
/** Something an agent did to a note or a folder. A note is only written once, and then edited. */
export interface Change { agent: string; did: 'wrote' | 'edited' | 'added' | 'moved' | 'trashed' | 'restored' | 'made' | 'removed' | 'trashed folder'; path: string; at: string; from?: string; /** How many notes had links to it. */ links?: number }
export interface Agents { agents: (Agent & { used?: string })[]; changes: Change[] }
export const agents = async () => json<Agents>(await call('GET', '/api/agents'))
/** Takes the access key, and returns the key of the agent. What it may do is always said: only is null for all notes. */
export const addAgent = async (vault: string, key: string, agent: { name: string; readOnly: boolean; only: string[] | null }) =>
  (await change<{ key: string }>(vault, '/api/agents', { ...agent, key })).key
export const removeAgent = (vault: string, name: string) => change<Agents>(vault, '/api/agents/remove', { name })

export interface Passkey { id: string; name: string; origin: string; added: string; used?: string }
export const passkeys = async () => (await json<{ passkeys: Passkey[] }>(await call('GET', '/api/passkeys'))).passkeys
/** Takes the access key, and returns what the new passkey has to sign. */
export const allowPasskey = async (vault: string, key: string) => (await change<{ challenge: string }>(vault, '/api/passkeys/allow', { key })).challenge
export const addPasskey = async (vault: string, made: Omit<Proof, 'signature'> & { public: string; name: string }) =>
  (await change<{ passkeys: Passkey[] }>(vault, '/api/passkeys', made)).passkeys
export const removePasskey = async (vault: string, id: string) =>
  (await change<{ passkeys: Passkey[] }>(vault, '/api/passkeys/remove', { id })).passkeys
