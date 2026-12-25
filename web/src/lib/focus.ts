// What was pressed may be gone once something else takes its place, and the focus with it.
import { flushSync } from 'svelte'

/** For what takes its place. */
export const focus = (node: HTMLElement) => node.focus()

/** For what comes back afterwards. The keys go on there, and not where they never were. */
export class Left {
  #name: string | undefined

  leave(name: string) { this.#name = name }

  back = (name: string) => (node: HTMLElement) => {
    if (name !== this.#name) return
    this.#name = undefined
    node.focus()
  }
}

/** For the button beside the one that went, which was at this place in the list. Without one, the section is next. */
export function goOn(list: HTMLElement | undefined, at: number) {
  flushSync()
  if (document.activeElement !== document.body) return // the owner went on already
  const all = list?.querySelectorAll<HTMLElement>('li > .link') ?? []
  ;(all[at] ?? all[at - 1] ?? document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]'))?.focus()
}
