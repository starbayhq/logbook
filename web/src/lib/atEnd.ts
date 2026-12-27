/** Asks for more rows shortly before the end of those that are there comes into view. */
export const atEnd = (more: () => void) => (node: HTMLElement) => {
  const watch = new IntersectionObserver(([seen]) => { if (seen.isIntersecting) more() }, { scrollMargin: '600px' })
  watch.observe(node)
  return () => watch.disconnect()
}
