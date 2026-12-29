// How the list tells when a note was last changed.
/** One of Intl's own keeps the time zone in which the window was opened, and a laptop travels. */
const local = (options: Intl.DateTimeFormatOptions) => {
  let format: Intl.DateTimeFormat['format']
  return (at: number) => {
    format ??= new Intl.DateTimeFormat(undefined, { ...options, timeZone: 'UTC' }).format
    return format(at - new Date(at).getTimezoneOffset() * 60_000)
  }
}
const time = local({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const weekday = local({ weekday: 'long' })
const shortWeekday = local({ weekday: 'short' })
const month = local({ month: 'long' })
const monthOfYear = local({ month: 'long', year: 'numeric' })
const day = local({ day: 'numeric', month: 'short' })
export const fullDate = local({ dateStyle: 'full', timeStyle: 'short' })
export const dayAndTime = local({ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

const midnight = (at: Date) => new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime()

/** The heading a note stands under, and what is left to say beside its title. */
export function when(modified: number, now: Date, searching = false): { group: string; mark: string } {
  const at = new Date(modified)
  const days = Math.round((midnight(now) - midnight(at)) / 86_400_000)
  if (days <= 0) return { group: 'Today', mark: time(modified) }
  if (searching && days < 14) return { group: '', mark: `${shortWeekday(modified)} ${at.getDate()}` }
  if (days === 1) return { group: 'Yesterday', mark: time(modified) }
  if (days < 7) return { group: weekday(modified), mark: time(modified) }
  return { group: (at.getFullYear() === now.getFullYear() ? month : monthOfYear)(modified), mark: day(modified) }
}

export const shortDate = (modified: number, now: Date) => {
  const { group, mark } = when(modified, now)
  return group === 'Today' ? mark : day(modified)
}
