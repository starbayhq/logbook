// The browser's database, with promises. Three tables: notes, a few values that
// belong to this device, and files that the server does not have yet.
export const ask = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error)
})

/** Lets go of the pictures and PDFs that sw.js keeps here, and says if there were any. The server has them too. One by
 *  one, as Chrome frees the room of all together only once sw.js has let go of them too. */
async function forgetPictures(): Promise<boolean> {
  try {
    const files = await caches.open('logbook-files'), all = await files.keys()
    for (const one of all) await files.delete(one)
    await caches.delete('logbook-files') // so one that is still on its way goes nowhere
    return all.length > 0
  } catch { return false } // without https there are none
}

export class Db {
  /** A newer Logbook in another window needs this one to let go. */
  onstale = () => {}
  /** Another window signed out and erased everything. */
  onerased = () => {}
  #erased = false
  #open: Promise<IDBDatabase> | null = null

  async #connect(): Promise<IDBDatabase> {
    // A sync that still runs must not bring the notes back.
    if (this.#erased) throw new Error('This device was signed out')
    this.#open ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('logbook', 2)
      request.onupgradeneeded = () => {
        request.result.createObjectStore('notes', { keyPath: 'id' })
        request.result.createObjectStore('device')
        request.result.createObjectStore('files', { keyPath: 'name' })
      }
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result
        db.onclose = () => { this.#open = null }
        db.onversionchange = ({ newVersion }) => {
          db.close()
          this.#open = null
          this.#erased = newVersion === null
          if (this.#erased) this.onerased()
          else this.onstale()
        }
        resolve(db)
      }
    }).catch(error => { this.#open = null; throw error })
    return this.#open
  }

  run<T>(mode: IDBTransactionMode, work: (notes: IDBObjectStore, device: IDBObjectStore) => Promise<T>, stop?: AbortSignal): Promise<T> {
    return this.#run(['notes', 'device'], mode, tx => work(tx.objectStore('notes'), tx.objectStore('device')), stop)
  }

  /** Apart from the notes, which do not wait until a large file is written. */
  files<T>(mode: IDBTransactionMode, work: (files: IDBObjectStore) => Promise<T>, stop?: AbortSignal): Promise<T> {
    return this.#run(['files'], mode, tx => work(tx.objectStore('files')), stop)
  }

  async #run<T>(...all: [tables: string[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => Promise<T>, stop?: AbortSignal]): Promise<T> {
    try {
      return await this.#once(...all)
    } catch (error) {
      if ((error as Error).name !== 'QuotaExceededError' || !await forgetPictures()) throw error
      return this.#once(...all) // what the owner writes and adds needs the room more
    }
  }

  /** Runs work in one transaction. Once this returns, a change is on the disk
   *  and not only on its way there. */
  async #once<T>(tables: string[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => Promise<T>, stop?: AbortSignal): Promise<T> {
    stop?.throwIfAborted()
    let tx: IDBTransaction
    const begin = async () => (await this.#connect()).transaction(tables, mode, { durability: mode === 'readwrite' ? 'strict' : 'default' })
    try {
      tx = await begin()
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== 'InvalidStateError') throw error
      this.#open = null // the browser had closed the connection
      tx = await begin()
    }
    let cancel: (() => void) | undefined
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error ?? new DOMException('Aborted', 'AbortError'))
      // A background sync must give up its turn before Chrome stops delivering
      // database events. It checks what reached disk when it starts again.
      if (stop) {
        cancel = () => reject(stop.reason)
        stop.addEventListener('abort', cancel)
      }
    })
    done.catch(() => {})
    // A frozen window cannot finish a read, so a writer in another window would
    // have to wait for it to wake. Only reads can be abandoned and repeated.
    let resumed: Promise<void> | undefined
    const pause = () => {
      try { tx.abort() } catch { return } // already done
      resumed = new Promise(resolve => document.addEventListener('resume', () => resolve(), { once: true }))
    }
    if (mode === 'readonly' && !stop) document.addEventListener('freeze', pause, { once: true })
    try {
      stop?.throwIfAborted()
      const [result] = await Promise.all([work(tx), done])
      return result
    } catch (error) {
      if (resumed) {
        await resumed
        return this.#once(tables, mode, work)
      }
      try { tx.abort() } catch { /* it has already ended */ }
      throw tx.error ?? error
    } finally {
      if (cancel) stop?.removeEventListener('abort', cancel)
      document.removeEventListener('freeze', pause)
    }
  }

  async erase(): Promise<void> {
    // First what is in it. To delete it, the browser waits for every other window, and it may be closed before that.
    const empty = this.#run(['notes', 'device', 'files'], 'readwrite', async tx => { for (const name of tx.objectStoreNames) tx.objectStore(name).clear() })
    this.#erased = true
    await empty.catch(() => {})
    await forgetPictures()
    if (this.#open) (await this.#open).close()
    this.#open = null
    await ask(indexedDB.deleteDatabase('logbook'))
    await forgetPictures() // one can have come meanwhile
  }
}
