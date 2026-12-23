/** Asks for more rows when the end of those that are there comes into view. */
export const atEnd = (more: () => void) => (node: HTMLElement) => {
  const watch = new IntersectionObserver(([seen]) => { if (seen.isIntersecting) more() }, { rootMargin: '600px' })
  watch.observe(node)
  return () => watch.disconnect()
}
