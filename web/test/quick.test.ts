import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { DESKTOPS, quoted, setup, SYSTEMS, systemOf } from '../src/lib/quick.ts'

const LOCAL = 'http://127.0.0.1:1248', OWN = 'https://notes.example.com', PORT = 'https://notes.example.com:8444'
const all = [...DESKTOPS, 'macOS', 'Windows'] as const
const copies = (on: typeof all[number], origin: string) => {
  const { steps, undo } = setup(on, origin)
  return [...steps, undo].flatMap(step => step?.copy ?? [])
}

test('every command has the address of this Logbook', () => {
  for (const origin of [LOCAL, OWN, PORT]) {
    for (const on of ['Omarchy', 'Hyprland'] as const) assert.deepEqual(copies(on, origin), [
      `curl -fsS ${origin}/desktop/quick-log.sh | sh -s -- ${origin}`,
      `curl -fsS ${origin}/desktop/quick-log.sh | sh -s -- --remove`,
    ])
    for (const on of ['GNOME', 'KDE', 'Other'] as const) assert.deepEqual(copies(on, origin), [
      `curl -fsS ${origin}/desktop/quick-log.sh | sh -s -- --program`,
      `sh -c '~/.local/bin/logbook-entry ${origin}'`,
      `curl -fsS ${origin}/desktop/quick-log.sh | sh -s -- --remove`,
    ])
    assert.deepEqual(copies('macOS', origin), [`open -na "Google Chrome" --args '--app=${origin}/log?small'`])
    assert.deepEqual(copies('Windows', origin), ['chrome.exe', `--app=${origin}/log?small`])
  }
})

test('nothing in an address gets out of its word in a shell', () => {
  for (const word of ['http://[::1]:1248', "https://a'b.example.com", 'https://a$(id)`id`.example.com', 'a b;c&d|e*?', '']) {
    assert.equal(execFileSync('sh', ['-c', `printf '<%s>' ${quoted(word)}`]).toString(), `<${word}>`)
    // One shell in another.
    assert.equal(execFileSync('sh', ['-c', `sh -c ${quoted(`printf '<%s>' ${quoted(word)}`)}`]).toString(), `<${word}>`)
  }
  assert.equal(quoted(PORT), PORT)
})

test('there is no command that would not work', () => {
  const origin = 'http://[::1]:1248'
  for (const on of ['Omarchy', 'Hyprland'] as const) {
    assert.deepEqual(copies(on, origin), [])
    assert.match(setup(on, origin).steps[0].text, /IPv6/)
  }
  assert.equal(copies('GNOME', origin)[0], `curl -fsS 'http://[::1]:1248/desktop/quick-log.sh' | sh -s -- --program`)
})

test('each desktop says how to undo it, and what is not tested or only opens', () => {
  for (const on of all) {
    const { steps, note, undo } = setup(on, OWN)
    const tested = on === 'Omarchy' || on === 'Hyprland'
    assert.ok(steps.length && undo?.text && note, on)
    assert.equal(/not tested/.test(note), !tested, on)
    assert.equal(/hides it/.test(note), tested, on)
    assert.equal(/another window/.test(note), !tested, on)
  }
})

test('the system is what the browser says', () => {
  assert.deepEqual(['Linux x86_64', 'Linux aarch64', 'MacIntel', 'Win32', 'FreeBSD amd64', ''].map(systemOf), ['Linux', 'Linux', 'macOS', 'Windows', 'Linux', undefined])
  assert.equal(SYSTEMS.length, 3)
})
