// One set of keys for every system: mod is Command on a Mac or an iPad, and Ctrl elsewhere.
// On a Mac, Ctrl stays free, because there it moves the caret.
const MAC = /Mac|iP/.test(navigator.platform)
const NAMES: Record<string, string> = MAC ? { mod: '⌘', shift: '⇧', alt: '⌥', enter: '↩', delete: '⌘⌫' } : { mod: 'Ctrl' }

/** What was pressed, such as mod+shift+f. */
export function pressed(event: KeyboardEvent): string {
  // On some keyboards \ needs more keys than there are fingers. Its place is the same on all.
  const key = event.code === 'Backslash' ? '\\' : event.key.toLowerCase()
  const all = [event.ctrlKey && (MAC ? 'ctrl' : 'mod'), event.metaKey && (MAC ? 'mod' : 'meta'), event.altKey && 'alt', event.shiftKey && 'shift', key].filter(Boolean).join('+')
  return MAC && all === 'mod+backspace' ? 'delete' : all
}

/** Whether the key was held that opens a link: Command on a Mac, where Ctrl and a click is the right button, and Ctrl elsewhere. */
export const held = (event: MouseEvent) => MAC ? event.metaKey : event.ctrlKey

/** As people write it on this system: ⌘⇧F or Ctrl+Shift+F. */
export const label = (keys: string) => keys.split('+').map(one => NAMES[one] ?? one[0].toUpperCase() + one.slice(1)).join(MAC ? '' : '+')
