// The browser's database, with promises. Three tables: notes, a few values that
// belong to this device, and files that the server does not have yet.
export const ask = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error)
})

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
      request.onupgradeneeded = ({ oldVersion }) => {
        if (oldVersion < 1) {
          request.result.createObjectStore('notes', { keyPath: 'id' })
          request.result.createObjectStore('device')
        }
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

  run<T>(mode: IDBTransactionMode, work: (notes: IDBObjectStore, device: IDBObjectStore) => Promise<T>): Promise<T> {
    return this.#run(['notes', 'device'], mode, tx => work(tx.objectStore('notes'), tx.objectStore('device')))
  }

  /** Apart from the notes, which do not wait until a large file is written. */
  files<T>(mode: IDBTransactionMode, work: (files: IDBObjectStore) => Promise<T>): Promise<T> {
    return this.#run(['files'], mode, tx => work(tx.objectStore('files')))
  }

  /** Runs work in one transaction. Once this returns, a change is on the disk
   *  and not only on its way there. */
  async #run<T>(tables: string[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => Promise<T>): Promise<T> {
    let tx: IDBTransaction
    const begin = async () => (await this.#connect()).transaction(tables, mode, { durability: mode === 'readwrite' ? 'strict' : 'default' })
    try {
      tx = await begin()
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== 'InvalidStateError') throw error
      this.#open = null // the browser had closed the connection
      tx = await begin()
    }
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error ?? new DOMException('Aborted', 'AbortError'))
    })
    done.catch(() => {})
    let result: T
    try {
      result = await work(tx)
    } catch (error) {
      try { tx.abort() } catch { /* it has already ended */ }
      throw tx.error ?? error
    }
    await done
    return result
  }

  async erase(): Promise<void> {
    // First what is in it. To delete it, the browser waits for every other window, and it may be closed before that.
    const empty = this.#run(['notes', 'device', 'files'], 'readwrite', async tx => { for (const name of tx.objectStoreNames) tx.objectStore(name).clear() })
    this.#erased = true
    await empty.catch(() => {})
    if (this.#open) (await this.#open).close()
    this.#open = null
    await ask(indexedDB.deleteDatabase('logbook'))
  }
}
