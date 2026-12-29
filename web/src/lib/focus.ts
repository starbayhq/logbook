// What was pressed may be gone once something else takes its place, and the focus with it.
import { flushSync } from 'svelte'

/** Keep a chosen row in sight while the keyboard or larger text leaves less
 *  room. Scrolling away counts, hiding the list to read does not. */
export function keepInView(box: HTMLElement, row: HTMLElement) {
  const show = () => row.scrollIntoView({ block: 'nearest' })
  show()
  // The first resize notification also fires without a resize. The owner may
  // already have scrolled away by then, before the first intersection report.
  const { clientWidth, clientHeight } = box
  let here: boolean | undefined
  const seen = new IntersectionObserver(([one]) => {
    if (box.checkVisibility()) here = one.isIntersecting
  }, { root: box })
  const resize = new ResizeObserver(() => {
    if (here ?? (box.clientWidth !== clientWidth || box.clientHeight !== clientHeight)) show()
  })
  seen.observe(row)
  resize.observe(box)
  return () => { resize.disconnect(); seen.disconnect() }
}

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
