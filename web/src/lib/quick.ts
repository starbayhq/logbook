// Quick Log on a key of the whole computer. docs/entry-window.md says the same at more length.

export const SYSTEMS = ['Linux', 'macOS', 'Windows'] as const
export type System = typeof SYSTEMS[number]
/** What Linux can have. No browser tells which one it is. */
export const DESKTOPS = ['Omarchy', 'Hyprland', 'GNOME', 'KDE', 'Other'] as const
export type Desktop = typeof DESKTOPS[number]

/** Something to do, and what to copy for it. */
export interface Step { text: string; copy?: string[] }
export interface Setup { steps: Step[]; /** What to know about it. */ note?: string; /** What a command runs. */ read?: string; undo?: Step }

/** The system of this browser, as far as it says. */
export function systemOf(platform: string): System | undefined {
  return /^Mac/.test(platform) ? 'macOS' : /^Win/.test(platform) ? 'Windows' : /Linux|BSD/.test(platform) ? 'Linux' : undefined
}

/** One word for a shell, whatever is in it. */
export const quoted = (word: string) => /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`

const SCRIPT = '/desktop/quick-log.sh'

/** How to do it on one desktop, with the address of this Logbook. Nothing in it is secret. */
export function setup(on: Exclude<System, 'Linux'> | Desktop, origin: string): Setup {
  const script = `curl -fsS ${quoted(origin + SCRIPT)} | sh -s -- `
  const app = `--app=${origin}/log?small`
  const undo = { text: 'To take it off again, run this.', copy: [script + '--remove'] }
  // There, logbook-entry finds its window by this address, which it cannot do with such a one.
  if (origin.includes('[') && (on === 'Omarchy' || on === 'Hyprland')) {
    return { steps: [{ text: 'This does not work with an IPv6 address. Open Logbook at an address with a name, and come back here.' }] }
  }
  switch (on) {
    case 'Omarchy': case 'Hyprland': return {
      steps: [{ text: 'Run this in a terminal on this computer. It shows what it will change, and asks first.', copy: [script + quoted(origin)] }],
      note: 'The key is Alt+A, unless that is taken or you want another one. It shows Quick Log, and hides it again.'
        + (on === 'Hyprland' ? ' This needs a version with settings in Lua, and was tested with 0.57.' : ''),
      read: SCRIPT,
      undo,
    }
    case 'macOS': return {
      steps: [
        { text: 'In the Shortcuts app, make a shortcut with the action Run Shell Script, and this in it.', copy: [`open -na "Google Chrome" --args ${quoted(app)}`] },
        { text: 'In its details, add a keyboard shortcut, such as Option+A.' },
      ],
      note: 'This is not tested yet. Each press opens another window. Esc closes it.',
      undo: { text: 'To take it off again, delete it in the Shortcuts app.' },
    }
    case 'Windows': return {
      steps: [{ text: 'In PowerToys, open Keyboard Manager and remap a shortcut, such as Alt+A. Let it run this program with these arguments.', copy: ['chrome.exe', app] }],
      note: 'This is not tested yet. Each press opens another window. Esc closes it.',
      undo: { text: 'To take it off again, delete it in Keyboard Manager.' },
    }
  }
  const where = { GNOME: 'In Settings, under Keyboard, add a custom shortcut', KDE: 'In System Settings, under Shortcuts, add a command', Other: 'In the keyboard settings of your desktop, add a shortcut' }[on]
  return {
    steps: [
      { text: 'Run this in a terminal on this computer. It puts a small program there, and asks first.', copy: [script + '--program'] },
      // Most desktops start it without a shell, which would not know what ~ means.
      { text: `${where}, such as Alt+A, that runs this.`, copy: [`sh -c ${quoted(`~/.local/bin/logbook-entry ${quoted(origin)}`)}`] },
    ],
    note: 'This is not tested yet. Each press opens another window. Esc closes it.',
    read: SCRIPT,
    undo: { ...undo, text: 'To take it off again, delete the shortcut there and run this.' },
  }
}

/** Opens Quick Log in a small window of its own, in the middle of this one. It gets nothing of this one, such as a
 *  shared page that is not saved yet. */
export function tryIt() {
  try { localStorage.setItem('logbook.try', String(Date.now())) } catch { /* it is all of Logbook then */ }
  const [width, height] = [860, 580] // as in desktop/logbook-entry
  const left = Math.max(0, Math.round(screenX + (outerWidth - width) / 2))
  const top = Math.max(0, Math.round(screenY + (outerHeight - height) / 2))
  open('/log?small', '_blank', `noopener,popup,width=${width},height=${height},left=${left},top=${top}`)
}

/** Whether tryIt opened this window. The browser calls it a tab, so tryIt leaves word for it. From then on it has a
 *  name, which stays after a reload, and which no tab gets that is opened at the same address later. */
export function tried(): boolean {
  const NAME = 'quick-log'
  const word = localStorage.getItem('logbook.try')
  if (word && new URLSearchParams(location.search).has('small')) {
    localStorage.removeItem('logbook.try')
    if (Date.now() - Number(word) < 30_000) window.name = NAME
  }
  return window.name === NAME
}
