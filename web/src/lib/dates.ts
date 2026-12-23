// How the list tells when a note was last changed.
const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'long' })
const month = new Intl.DateTimeFormat(undefined, { month: 'long' })
const monthOfYear = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' })
const day = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' })
const full = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeStyle: 'short' })

const midnight = (at: Date) => new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime()

/** The heading a note stands under, and what is left to say beside its title. */
export function when(modified: number, now: Date): { group: string; mark: string } {
  const at = new Date(modified)
  const days = Math.round((midnight(now) - midnight(at)) / 86_400_000)
  if (days <= 0) return { group: 'Today', mark: time.format(at) }
  if (days === 1) return { group: 'Yesterday', mark: time.format(at) }
  if (days < 7) return { group: weekday.format(at), mark: time.format(at) }
  return { group: (at.getFullYear() === now.getFullYear() ? month : monthOfYear).format(at), mark: day.format(at) }
}

export const shortDate = (modified: number, now: Date) => {
  const { group, mark } = when(modified, now)
  return group === 'Today' ? mark : day.format(modified)
}
export const fullDate = (modified: number) => full.format(modified)
