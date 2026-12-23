// What a panel asks of the server: one thing at a time, and nothing of the
// answer gets into a panel that was closed meanwhile.
import { why, type App } from './app.svelte.ts'

export class Work {
  busy = $state(false)
  /** Why it did not work, in words. */
  problem = $state('')
  #open = true
  #app: App

  constructor(app: App) {
    this.#app = app
    $effect(() => () => { this.#open = false })
  }

  /** Done gets the answer. In a closed panel the owner still hears why something they pressed did
   *  not work, but not that a list could not be loaded. */
  async ask<T>(get: () => Promise<T>, done: (answer: T) => void, loading = false) {
    if (this.busy) return
    this.busy = true
    this.problem = ''
    try {
      const answer = await get()
      if (this.#open) done(answer)
    } catch (error) {
      if (this.#open) this.problem = why(error)
      else if (!loading) this.#app.say(why(error))
    }
    this.busy = false
  }
}
