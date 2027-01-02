import { copyFileSync, mkdirSync, renameSync, rmSync, utimesSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { AUTOSAVE, command, expect, field, hold, holdFile, holdNotes, newNote, phone, readAll, safari, status, test, wake } from './harbor.ts'
import { SAMPLE, writeSample } from './sample.ts'

test('the calculator beside the text', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  await page.keyboard.type('2 + 12 * 3 =\n67 miles to km\n2026-09-03\nlast')
  await expect(page.locator('.hint')).toHaveText(['38', '107.83 km'])
  await expect(status(page)).toHaveText('Synced')
  expect(harbor.read(harbor.files()[0])).toBe('2 + 12 * 3 =\n67 miles to km\n2026-09-03\nlast\n')
  await page.locator('.hint').nth(1).click()
  await expect(field(page)).toHaveValue('2 + 12 * 3 =\n67 miles to km = 107.83 km\n2026-09-03\nlast')
  await expect(page.locator('.md-answer')).toHaveText('107.83 km')
  await page.keyboard.press('Control+z')
  await expect(field(page)).toHaveValue('2 + 12 * 3 =\n67 miles to km\n2026-09-03\nlast')
  await page.keyboard.press('Control+Home')
  await page.keyboard.press('Tab')
  await expect(field(page)).toHaveValue('2 + 12 * 3 =\n67 miles to km\n2026-09-03\nlast') // not from the start of the line
  await field(page).focus()
  await page.keyboard.press('Control+Home')
  await page.keyboard.press('End')
  await expect(page.getByRole('status').filter({ hasText: /^38$/ })).toBeAttached() // a screen reader says it
  await page.keyboard.press('Tab')
  await expect(field(page)).toHaveValue('2 + 12 * 3 = 38\n67 miles to km\n2026-09-03\nlast')
  await expect(field(page)).toBeFocused()
  await page.keyboard.press('Tab') // nothing more to take, so it leaves the field
  await expect(field(page)).not.toBeFocused()
  await page.setViewportSize({ width: 400, height: 700 })
  await newNote(page)
  await page.keyboard.type(' '.repeat(15) + '67 miles to km\nShip')
  await expect(page.locator('.hint')).toBeHidden() // it has no room
  await page.setViewportSize({ width: 1200, height: 700 })
  await expect(page.locator('.hint')).toBeVisible()
})

test('the number of words follows the writing and the open note', async ({ harbor }) => {
  harbor.write('Harbor.md', 'one two\n')
  const { page } = await harbor.signedIn('/')
  const words = page.locator('header .words:not(.idle)')
  await expect(words).toHaveText('2 words')
  await page.keyboard.press('ControlOrMeta+Shift+O')
  await expect(words).toHaveCount(0)
  await page.setViewportSize({ width: 560, height: 600 })
  await expect(field(page)).toBeFocused()
  await page.setViewportSize({ width: 960, height: 600 })
  await page.keyboard.type('one')
  await expect(words).toHaveText('1 word')
  await page.locator('.row', { hasText: 'Harbor' }).click()
  await page.setViewportSize({ width: 560, height: 600 })
  await expect(page.locator('article')).toBeInViewport()
})

test('For my agents counts the bytes in the file, including its last newline', async ({ harbor }) => {
  const text = 'é'.repeat(1499) + 'a'
  harbor.write('For my agents.md', text + '!\n')
  harbor.write('Projects/For my agents.md', text + '!\n')
  const { page } = await harbor.signedIn('/note/For%20my%20agents.md')
  const warning = page.getByText(/Too long to give agents/)
  await expect(warning).toBeVisible()
  await page.setViewportSize({ width: 412, height: 760 })
  await page.keyboard.press('Control+e')
  await expect(field(page)).toBeVisible()
  await field(page).fill(text)
  await expect(warning).toBeHidden()
  await page.keyboard.type('!')
  await expect(warning).toBeVisible()
  await expect(status(page)).toHaveText('Synced')
  await page.goto('/note/Projects/For%20my%20agents.md')
  await expect(page.locator('article')).toBeVisible()
  await expect(warning).toBeHidden()
})

test('keys', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  await page.evaluate(() => { const now = performance.now(); performance.now = () => now }) // a second between two letters would begin another step for Undo
  await page.keyboard.type('- [ ] one\ntwo\n')
  await expect(field(page)).toHaveValue('- [ ] one\n- [ ] two\n- [ ] ')
  await page.keyboard.press('Enter')
  await expect(field(page)).toHaveValue('- [ ] one\n- [ ] two\n\n')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Control+Enter')
  await page.keyboard.press('Tab')
  await expect(field(page)).toHaveValue('- [ ] one\n  - [x] two\n\n')
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Control+z')
  await expect(field(page)).toHaveValue('- [ ] one\n- [ ] two\n\n')
  await page.keyboard.press('Control+Home')
  await page.keyboard.press('Control+Shift+ArrowRight')
  await page.keyboard.press('Control+End')
  await page.keyboard.type('word')
  await page.keyboard.press('Control+Shift+ArrowLeft')
  await page.keyboard.press('Control+b')
  await expect(field(page)).toHaveValue('- [ ] one\n- [ ] two\n\n**word**')
  await page.keyboard.press('Control+b')
  await expect(field(page)).toHaveValue('- [ ] one\n- [ ] two\n\nword')
  await page.keyboard.press('Control+Home')
  for (const text of ['**one**', 'one', '**one**']) { // of a whole line, only the words
    await page.keyboard.press('Home')
    await page.keyboard.press('Shift+ArrowDown')
    await page.keyboard.press('Control+b')
    await expect(field(page)).toHaveValue(`- [ ] ${text}\n- [ ] two\n\nword`)
  }
  await page.keyboard.press('Control+End')
  await page.keyboard.type('\n- [ ]')
  for (const text of ['- [ ] **one**\n- [ ] **two**\n\n**word**\n- [ ]', '- [ ] one\n- [ ] two\n\nword\n- [ ]']) { // of more lines, those of each
    await page.keyboard.press('Control+a')
    await page.keyboard.press('Control+b')
    await expect(field(page)).toHaveValue(text)
  }
  for (const key of ['Control+End', 'Shift+Home', 'Control+b', 'Control+End', 'ArrowUp', 'ArrowUp', 'Shift+ArrowRight', 'Control+b']) await page.keyboard.press(key)
  await expect(field(page)).toHaveValue('- [ ] one\n- [ ] two\n\nword\n- [ ]') // an empty task or line has none, and those of the next are not chosen

  await newNote(page)
  await page.keyboard.type('second')
  await page.keyboard.press('Control+z')
  await expect(field(page)).toHaveValue('') // all of it, also the first letter, which makes the note
  for (const key of ['Control+Shift+z', 'Home', 'Alt+ArrowDown']) await page.keyboard.press(key)
  await expect(field(page)).toHaveValue(/^- \[ \] one/)
  await page.keyboard.press('Alt+ArrowUp')
  await expect(field(page)).toHaveValue('second')
  await page.keyboard.type('My ') // the caret is where it was
  await page.keyboard.press('End')
  await page.keyboard.type(' thought')
  await page.setViewportSize({ width: 560, height: 800 })
  await expect(page.locator('aside')).toBeHidden() // it has noticed that
  await page.keyboard.press('Control+\\')
  await expect(page.locator('aside')).toBeVisible()
  for (const key of ['Control+b', 'Control+z', 'Control+e']) await page.keyboard.press(key) // the text behind the list takes no command
  await expect(page.locator('article')).toHaveText('My second thought')
  await page.keyboard.press('Control+e')
  await page.keyboard.press('Control+Shift+f')
  await page.keyboard.type('two')
  await expect(page.locator('.row')).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect(field(page)).toBeFocused()
  await expect(field(page)).toHaveValue(/^- \[ \] one/)

  // Over chosen words and after Undo, typing is another step.
  await newNote(page)
  await page.keyboard.type('sea')
  for (const key of ['Control+a', 'x', 'Control+z']) await page.keyboard.press(key)
  await expect(field(page)).toHaveValue('sea')
  for (const key of ['Control+a', 'Control+b', 'Control+z', 'ArrowLeft', '?', 'Control+z', '!']) await page.keyboard.press(key)
  await expect(field(page)).toHaveValue('!sea') // the words are chosen again, so the arrow goes before them
  await page.keyboard.press('Control+z')
  await expect(field(page)).toHaveValue('sea')
  for (let i = 0; i < 2; i++) await page.keyboard.press('Control+z')
  await expect(field(page)).toHaveValue('') // and it ends where this note began
  // Redo loses nothing after all of the text was deleted, and Undo of two commands leaves no words chosen.
  for (const key of ['s', 'Control+a', 'Delete', ...'one', 'Enter', ...'two', ...Array(6).fill('Control+z'), ...Array(6).fill('Control+Shift+z')]) await page.keyboard.press(key)
  await expect(field(page)).toHaveValue('one\ntwo')
  for (const key of ['Alt+Shift+ArrowUp', 'Control+Enter', 'Control+z', 'Control+z', '!']) await page.keyboard.press(key)
  await expect(field(page)).toHaveValue('one\ntwo!')

  await page.keyboard.press('Control+Shift+f')
  await page.keyboard.press('Control+z') // Chrome alone would take back words in the note
  await expect(field(page)).toHaveValue('one\ntwo!')
  await page.keyboard.type('brand new')
  await page.keyboard.press('Enter')
  await page.keyboard.type(' idea')
  await expect(field(page)).toHaveValue('brand new idea')
  await command(page, 'd')
  await page.keyboard.press('Control+Shift+f')
  await page.keyboard.type('no such match')
  await page.keyboard.press('Escape')
  await expect(page.locator('.row')).toHaveCount(3)
  await page.keyboard.press('Escape')
  await expect(field(page)).toBeFocused()
  await expect(page.locator('aside')).toBeHidden()
  await page.keyboard.press('Control+Shift+f')
  await expect(page.getByRole('searchbox')).toBeFocused()

  await newNote(page)
  const lines = '# check rates\nrates north\nrates south'
  await field(page).fill(lines)
  await page.keyboard.press('Control+a')
  await command(page, '`')
  await expect(field(page)).toBeFocused()
  await expect(field(page)).toHaveValue('```\n' + lines + '\n```')
  await page.keyboard.press('Control+z')
  await expect(field(page)).toHaveValue(lines)
  await page.keyboard.press('Control+End')
  await page.keyboard.press('Control+Shift+ArrowLeft')
  await command(page, '`')
  await expect(field(page)).toHaveValue(lines.replace('south', '`south`'))
})

test('a list ends with an empty line, several tasks change together, and code stays as it is typed', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  for (const last of ['1. a', '- a\n  - [ ] b']) {
    await field(page).fill(last + '\n')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('Enter')
    const next = await field(page).inputValue()
    await page.keyboard.press('Enter')
    await expect(field(page)).toHaveValue(last + '\n\n') // or the next words would be a part of the last item
    await page.keyboard.press('Control+z')
    await expect(field(page)).toHaveValue(next)
  }
  await field(page).fill('- a\n- \n- c')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('b')
  await expect(field(page)).toHaveValue('- a\n\nb\n- c')

  await field(page).fill('pack\n\n  - bring\n- [x] done')
  await page.keyboard.press('Control+a')
  for (const boxes of ['- [ ] pack\n\n  - [ ] bring\n- [x] done', '- [x] pack\n\n  - [x] bring\n- [x] done', '- [ ] pack\n\n  - [ ] bring\n- [ ] done']) {
    await page.keyboard.press('Control+Enter')
    await expect(field(page)).toHaveValue(boxes)
  }
  await page.keyboard.press('Control+z')
  await expect(field(page)).toHaveValue(/^- \[x\] pack\n\n {2}- \[x\] bring/)

  await field(page).fill('\n- a\n- b\n- c')
  await page.keyboard.press('Shift+ArrowUp')
  for (const moved of ['\n- b\n- c\n- a', '- b\n- c\n\n- a', '- b\n- c\n\n- a']) { // there is nothing above it any more
    await page.keyboard.press('Alt+Shift+ArrowUp')
    await expect(field(page)).toHaveValue(moved)
  }
  for (const moved of ['\n- b\n- c\n- a', '\n- a\n- b\n- c', '\n- a\n- b\n- c']) {
    await page.keyboard.press('Alt+Shift+ArrowDown')
    await expect(field(page)).toHaveValue(moved)
  }
  await page.keyboard.type('!') // the same words are chosen
  await expect(field(page)).toHaveValue('\n- a\n- b!')

  // After Undo and Redo, the same end of the selection still moves.
  for (const key of ['Control+z', 'Control+z', 'Control+Shift+z', 'Shift+ArrowLeft', '!']) await page.keyboard.press(key)
  await expect(field(page)).toHaveValue('\n- a\n- !')

  // Undo chooses nothing that somebody else wrote in between, or the next letter would take its place.
  const pilot = harbor.agent('pilot')
  const by = (find: string, replace: string) => harbor.use(pilot, 'edit', { path: harbor.files()[0], edits: [{ find, replace }] })
  await field(page).fill('- [ ] Call Ada\n- [ ] Buy ice')
  for (const key of ['Control+Home', 'End', ...Array(3).fill('ArrowLeft'), 'Control+Shift+End', 'Control+Enter']) await page.keyboard.press(key)
  await expect(status(page)).toHaveText('Synced')
  await by('- [x] Buy', '- [ ] Email Ada\n- [x] Buy')
  await expect(field(page)).toHaveValue('- [x] Call Ada\n- [ ] Email Ada\n- [x] Buy ice')
  for (const key of ['Control+z', '!']) await page.keyboard.press(key)
  await expect(field(page)).toHaveValue('- [ ] Call Ada\n- [ ] Email Ada\n- [ ] Buy ice!')
  // When somebody sorts them, the caret goes along with its line.
  await expect(status(page)).toHaveText('Synced')
  await by('- [ ] Call Ada\n- [ ] Email Ada\n- [ ] Buy ice!', '- [ ] Buy ice!\n- [ ] Call Ada\n- [ ] Email Ada')
  await expect(field(page)).toHaveValue(/Email Ada$/)
  await page.keyboard.press('!')
  await expect(field(page)).toHaveValue('- [ ] Buy ice!!\n- [ ] Call Ada\n- [ ] Email Ada')

  const code = '~~~sh\n[] words\n> status\n- one\n2 + 2 ='
  await field(page).fill('')
  await page.keyboard.type(code)
  await page.keyboard.press('Tab')
  await expect(field(page)).toHaveValue(code)
  await field(page).focus()
  await page.keyboard.type('\n~~~\n[] milk')
  await expect(field(page)).toHaveValue(code + '\n~~~\n- [ ] milk')
})

test('a quick box', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  await page.keyboard.type('[] milk')
  await expect(field(page)).toHaveValue('- [ ] milk')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await page.keyboard.type('[] ')
  await expect(field(page)).toHaveValue('- [ ] milk\n\n- [ ] ')
  await page.keyboard.press('Control+z') // Undo gives back what was typed
  await expect(field(page)).toHaveValue('- [ ] milk\n\n[]')
  await page.keyboard.type('!') // and the caret
  await expect(field(page)).toHaveValue('- [ ] milk\n\n[]!')
})

test('names of notes after [[', async ({ harbor }) => {
  writeSample(harbor.notes)
  harbor.write('Garden/Crew.md', 'Bees\n')
  const { page } = await harbor.signedIn()
  const note = field(page)
  const names = page.getByRole('option')
  await newNote(page)
  await page.keyboard.type('See [[')
  await expect(names).toHaveText(['CrewGarden', 'Harbor', 'CrewProjects', 'Beans', 'नमस्तेहिन्दी नोट', 'Logbook', /^Harbor launch/])
  await page.setViewportSize({ width: 320, height: 380 })
  await expect(page.getByRole('listbox')).toBeInViewport({ ratio: 1 })
  await page.keyboard.type('ha')
  await expect(names).toHaveText(['Harbor', /^Harbor launch/])
  await expect(note).toBeFocused()
  await expect(note).toHaveAttribute('aria-haspopup', 'listbox')
  await expect(note).toHaveAttribute('aria-autocomplete', 'list')
  await expect(page.getByRole('listbox')).toHaveAttribute('id', (await note.getAttribute('aria-controls'))!)
  await page.keyboard.press('ArrowUp')
  await expect(names.nth(1)).toHaveAttribute('aria-selected', 'true')
  await expect(note).toHaveAttribute('aria-activedescendant', (await names.nth(1).getAttribute('id'))!)
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(note).toHaveValue('See [[Harbor]]')
  await expect(names).toHaveCount(0)
  await expect(note).not.toHaveAttribute('role')
  await expect(note).not.toHaveAttribute('aria-controls')
  await expect(note).not.toHaveAttribute('aria-activedescendant')
  await page.keyboard.press('Control+z') // Undo gives back what was typed, without the list
  await expect(note).toHaveValue('See [[ha')
  await expect(names).toHaveCount(0)
  await page.keyboard.type('r')
  await page.keyboard.press('Tab')
  await page.keyboard.type(', [[crew')
  await names.nth(1).click()
  await page.keyboard.type('.')
  await expect(note).toHaveValue('See [[Harbor]], [[Projects/Crew]].')
  await expect(note).toBeFocused()

  // With no name that fits, and after Esc, Enter makes a line.
  await page.keyboard.type('\n[[Nobody')
  await expect(names).toHaveCount(0)
  await page.keyboard.type('\n[[H')
  await expect(names.first()).toHaveText('Harbor')
  await page.keyboard.press('Escape')
  await expect(names).toHaveCount(0)
  await page.keyboard.type('a')
  await expect(names).toHaveCount(0)
  await page.keyboard.type('\n[[Harbor')
  await expect(names).toHaveCount(2)
  await page.keyboard.type('#') // and now its headings
  await expect(names).toHaveText(['Harbor', 'Lights'])
  await page.keyboard.type('li')
  await page.keyboard.press('Enter')
  await page.keyboard.type('\n`[[Harbor')
  await expect(names).toHaveCount(0)
  await page.keyboard.type('`\n```\n[[Harbor')
  await expect(names).toHaveCount(0)
  await expect(note).toHaveValue('See [[Harbor]], [[Projects/Crew]].\n[[Nobody\n[[Ha\n[[Harbor#Lights]]\n`[[Harbor`\n```\n[[Harbor')
  // Moving the caret away closes the list.
  await page.keyboard.type('\n```\n[[Har')
  await expect(names).toHaveCount(2)
  await page.keyboard.press('Home')
  await expect(names).toHaveCount(0)

  // A note that is named after a moment comes with its first line, or the link would read as a number.
  await note.fill('')
  await page.keyboard.type('[[launch')
  await expect(names).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect(note).toHaveValue(/^\[\[\d{4}-\d\d-\d\d-\d{6}\|Harbor launch[^\]]*\]\]$/)

  await expect(status(page)).toHaveText('Synced')
})

test('the menu', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  const menu = page.getByRole('dialog', { name: 'Commands' })
  await page.keyboard.type('first note')
  await newNote(page)
  await page.keyboard.type('- a space')
  await page.keyboard.press('Control+k')
  await expect(menu).toBeVisible()
  await page.keyboard.press('t')
  await expect(menu).toBeHidden()
  await expect(field(page)).toHaveValue('- [ ] a space')
  await expect(field(page)).toBeFocused()
  await page.keyboard.type('!')
  await page.keyboard.press('Escape') // does nothing here, so the next letters are not lost
  await page.keyboard.type('?')
  await expect(field(page)).toHaveValue('- [ ] a space!?')

  await page.keyboard.press('Control+k')
  for (let i = 0; i < 9; i++) await page.keyboard.press('ArrowDown')
  await page.setViewportSize({ width: 320, height: 380 })
  await expect(menu.locator('button:focus')).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1000, height: 700 })
  await expect(page.getByRole('searchbox')).toBeVisible()

  // The arrows walk through the menu, and through the list.
  await page.keyboard.press('Control+k')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('searchbox')).toBeFocused()
  await page.locator('.row').first().click()
  await page.keyboard.press('ArrowDown')
  await expect(field(page)).toHaveValue('first note')
  await page.keyboard.press('Control+e')
  await page.keyboard.press('?')
  await expect(menu).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()

  await page.getByRole('button', { name: 'Commands' }).click()
  await menu.getByRole('button', { name: /^j New log entry/ }).click()
  await page.keyboard.type('just writing')
  await expect(field(page)).toHaveValue('just writing')
  // After a click too, the next letters go into the note.
  await page.keyboard.press('Control+k')
  await page.mouse.click(5, 5)
  await page.keyboard.type('!')
  await page.getByRole('button', { name: 'Commands' }).click()
  await menu.getByRole('button', { name: /^h/ }).click()
  await page.keyboard.type('!')
  await page.getByRole('button', { name: /^Logs/ }).first().click()
  await page.keyboard.type('!')
  await expect(field(page)).toHaveValue('just writing!!!')
  await command(page, ',')
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
  await page.waitForTimeout(100)
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
})

test('a new log entry and back to the same place', async ({ harbor }) => {
  const text = 'Along the coast.\n\n'.repeat(40) + '## The old pier\n\n' + 'Back by boat.\n\n'.repeat(40)
  harbor.write('Trips/Coast.md', text)
  const { page } = await harbor.signedIn('/note/Trips/Coast.md')
  const pier = page.locator('article h2')
  const top = await pier.evaluate(one => { one.scrollIntoView({ block: 'center' }); return one.getBoundingClientRect().top })
  harbor.cut()
  await command(page, 'j')
  await expect(field(page)).toBeFocused()
  await expect(field(page)).toHaveValue('')
  await page.keyboard.type('Ferry at noon')
  await expect(status(page)).toHaveText('Saved on device')
  await page.goBack()
  await expect.poll(() => pier.evaluate(one => one.getBoundingClientRect().top)).toBe(top)
  await page.keyboard.press('Control+e')
  await field(page).evaluate((one: HTMLTextAreaElement) => { one.selectionStart = one.selectionEnd = one.value.indexOf('pier') })
  await command(page, 'j')
  await expect(field(page)).toHaveValue('')
  await page.keyboard.press('Escape')
  await expect(field(page)).toBeFocused()
  await expect(field(page)).toHaveValue(/old pier/)
  await page.keyboard.type('wooden ')
  await expect(field(page)).toHaveValue(/old wooden pier/)
  await newNote(page)
  await command(page, 'j')
  await expect(page.locator('.path')).toHaveText('New entry')
  await page.goBack()
  await expect(page.locator('.path')).toHaveText('New note in Trips')
  await expect(field(page)).toBeFocused()
  harbor.wire = 'fine'
  await wake(page)
  await expect(page.locator('.sync')).toHaveText('Synced')
  const logs = harbor.files().filter(path => path.startsWith('Logs/'))
  expect(logs.map(path => harbor.read(path))).toEqual(['Ferry at noon\n'])
})

test('the browser finds words in the note only, and the search has a key of its own', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  await page.keyboard.type('the harbor')
  const list = page.locator('aside')
  await page.evaluate(() => addEventListener('keydown', event => { document.title = String(event.defaultPrevented) }))
  await page.keyboard.press('Control+f')
  await expect(page).toHaveTitle('false')
  await expect(list).toHaveAttribute('inert')
  await expect(page.locator('.paint [inert]').first()).toHaveText('the harbor')
  await page.evaluate(() => dispatchEvent(new Event('focus'))) // back from the bar of the browser
  await expect(list).not.toHaveAttribute('inert')
  if (!safari) { // A phone's browser menu starts Find without sending Ctrl+F.
    await page.setViewportSize(phone.viewport)
    await field(page).fill('the harbor\n- [ ] Check the pier')
    await field(page).blur()
    expect(await page.evaluate(() => {
      getSelection()!.removeAllRanges()
      const browser = window as typeof window & { find(words: string): boolean }
      return [browser.find('pier'), browser.find('pier')]
    })).toEqual([true, false])
    await expect(field(page)).toBeFocused()
  }
  await page.keyboard.press('Control+Shift+f')
  await expect(page.getByRole('searchbox')).toBeFocused()
})

test('on a Mac the keys have Command, and Ctrl still moves the caret', async ({ harbor }) => {
  const laptop = await harbor.device()
  await laptop.context.addInitScript(() => Object.defineProperty(navigator, 'platform', { value: 'MacIntel' }))
  const page = await laptop.signIn()
  const menu = page.getByRole('dialog', { name: 'Commands' })
  await page.keyboard.type('a word')
  await page.keyboard.press('Control+k')
  await page.keyboard.press('Control+e')
  await expect(field(page)).toBeVisible()
  await expect(menu).toHaveCount(0)
  await page.keyboard.press('Meta+k')
  await expect(menu.getByRole('button', { name: 'Search' })).toContainText('⌘⇧F')
  await page.keyboard.press('Meta+k')
  await page.keyboard.press('Meta+e')
  await expect(page.locator('article')).toHaveText('a word')
})

test('the preview, also without a connection', async ({ harbor }) => {
  harbor.write('Projects/Crew.md', '# Crew\n')
  harbor.write('Projects/Harbor.md', '---\ntags: [x]\n---\n# Harbor\n\n**New** pier <img src=x onerror=alert(1)>\nsecond line\n\n- [ ] **lenses**\n  - [x] relay\n\n```\n- [ ] not a task\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\nSee [[Crew]], [[Nobody|no one]], [bad](javascript:alert(1)) and ![map](https://pics.example/a.png)\n\n> [!note]+ Hotel\n> Room 4\n')
  const { page } = await harbor.signedIn('/')
  await page.getByRole('button', { name: 'Latest first' }).click()
  await page.getByRole('button', { name: 'Settings' }).first().click()
  await expect(page.getByText('Ready offline.')).toBeVisible()
  await page.keyboard.press('Escape')
  harbor.wire = 'cut'
  await page.reload()
  await page.locator('.row', { hasText: 'Harbor' }).filter({ hasText: 'Projects' }).first().click()
  const read = page.locator('article')
  await expect(read.getByRole('heading', { name: 'Harbor' })).toBeVisible()
  await expect(field(page)).toBeHidden()
  await expect(read.locator('strong')).toHaveText(['New', 'lenses'])
  await expect(read.locator('img, script')).toHaveCount(0)
  await expect(read.locator('br')).toHaveCount(1)
  await expect(read.locator('td')).toHaveText(['1', '2'])
  await expect(read.locator('a')).toHaveText(['x', 'Crew', 'no one', '[map]'])
  // A mail gets the words without the look of this page, and no address of this server. Another note gets the tasks.
  const copied = (type: string) => read.evaluate((node, type) => {
    const clipboardData = new DataTransfer()
    node.dispatchEvent(new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true }))
    return clipboardData.getData(type)
  }, type)
  await read.evaluate(node => { // as the mouse does, from the first letter on
    getSelection()!.setBaseAndExtent(node.querySelector('li strong')!.firstChild!, 0, node.querySelector('li li')!.lastChild!, 6)
  })
  expect(await copied('text/plain')).toBe('- [ ] lenses\n- [x] relay')
  await read.getByRole('checkbox').first().press('ControlOrMeta+a')
  expect(await copied('text/plain')).toMatch(/^tags: \[x\]\n+Harbor\n[^]*\n- \[ \] lenses\n- \[x\] relay\n[^]*Hotel\n+Room 4/)
  expect(await copied('text/html')).toMatch(/<h1>Harbor<\/h1>[^]*<li>☐ <strong>lenses<\/strong><ul>\s*<li>☑ relay<\/li>[^]*<pre><code>[^]*<table border="1">[^]*<p>See Crew, no one, /)
  await page.evaluate(() => { navigator.clipboard.writeText = async text => { document.title = text } })
  await read.locator('pre', { has: page.locator('code') }).hover()
  await read.getByRole('button', { name: 'Copy' }).click()
  await expect(page).toHaveTitle('- [ ] not a task')

  await read.getByRole('checkbox').first().click()
  await expect(read.getByRole('checkbox').first()).toBeChecked()
  await page.keyboard.press('Enter')
  await expect(field(page)).toBeFocused()
  await expect(field(page)).toHaveValue(/- \[x\] \*\*lenses\*\*\n  - \[x\] relay\n\n```\n- \[ \] not/)

  await page.keyboard.press('Control+e')
  await read.getByRole('link', { name: 'no one' }).click()
  await expect(page.getByText('There is no note called Nobody.')).toBeVisible()
  await read.getByRole('link', { name: 'Crew' }).click()
  await expect(read.getByRole('heading', { name: 'Crew' })).toBeVisible()
  await newNote(page) // a new note is for writing
  await page.keyboard.type('hello')
  await expect(field(page)).toHaveValue('hello')
  await page.keyboard.press('Control+e')
  await expect(read).toHaveText('hello')
  for (let left = 2; left >= 0; left--) {
    await command(page, 'd')
    await expect(page.locator('.row')).toHaveCount(left)
    if (left) await expect(page.locator('.row[aria-current]')).toHaveCount(1) // the next one is open
  }
  await expect(field(page)).toBeVisible() // with no note left, the page is for writing
})

test('typing below the properties of a long note still continues a task', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  const text = '---\nstatus: ready\n---\n' + 'A long watch.\n'.repeat(32) + '67 miles to km\n~~~\n' + '- [ ] example\n'.repeat(16) + '~~~\n- [ ] Check'
  await field(page).fill(text)
  await page.keyboard.press('Control+End')
  await expect(page.locator('.md-box')).toHaveCount(1)
  await page.keyboard.type(' the')
  const result = await page.locator('.hint').elementHandle()
  await page.keyboard.type(' sail\nPack')
  await expect(field(page)).toHaveValue(text + ' the sail\n- [ ] Pack')
  await expect(page.locator('.md-box')).toHaveCount(2)
  await expect(page.locator('.md-front')).toHaveCount(1)
  await expect(page.locator('.md-codeblock')).toHaveCount(16)
  expect(await result!.isVisible()).toBe(true) // the same result, even across Enter
})

test('the painted copy lies exactly behind the text', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  const texts = SAMPLE.map(([, , text]) => text)
  texts.push('# ' + 'wide heading words '.repeat(30) + '\n\n**' + 'bold words that wrap '.repeat(20) + '**\n' + 'x'.repeat(400) + '\n\ttab\n\n\n')
  texts.push('日本語のテキスト **太字の日本語** and 🙂 **🙂 bold** _नमस्ते_\n'.repeat(20))
  // 30 letters fit exactly at 320px, or 335px with a scrollbar. Rounding each span can add a line.
  texts.push('- [x] Next see _the blue sky_, yellow **sun** and sky again')
  for (const width of [320, 335, 360, 520, 1000]) {
    await page.setViewportSize({ width, height: 700 })
    for (const text of texts) {
      const [copy, own] = await page.evaluate(async text => {
        const field = document.querySelector('textarea')!
        field.value = text
        field.dispatchEvent(new InputEvent('input', { bubbles: true }))
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        const paint = document.querySelector<HTMLElement>('.paint')!
        // Take the height the copy asks for, not the one the page gives it.
        paint.style.alignSelf = 'start'
        const copy = paint.offsetHeight
        paint.style.alignSelf = ''
        field.style.height = '0'
        const own = field.scrollHeight
        field.style.height = ''
        return [copy, own]
      }, text)
      expect(Math.abs(copy - own), `${width}: ${text.slice(0, 40)}`).toBeLessThanOrEqual(1)
    }
  }
})

test('composing Japanese, and the words an Android keyboard composes', async ({ harbor }) => {
  test.skip(safari, 'only Chrome can compose for a test')
  const { laptop, page } = await harbor.signedIn()
  const devtools = await laptop.context.newCDPSession(page)
  const compose = (text: string) => devtools.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
  await field(page).focus()
  await compose('にほ')
  await expect(page.locator('.editor')).toHaveClass(/native/)
  await devtools.send('Input.insertText', { text: '日本' })
  await expect(page.locator('.editor')).not.toHaveClass(/native/)
  await compose(' harb')
  await expect(page.locator('.editor')).not.toHaveClass(/native/)
  await expect(page.locator('.paint')).toHaveText('日本 harb')
  await devtools.send('Input.insertText', { text: ' harbor' })
  await expect(field(page)).toHaveValue('日本 harbor')
  await expect(status(page)).toHaveText('Synced')
  const [path] = harbor.files(), pilot = harbor.agent('pilot')
  expect(harbor.read(path)).toBe('日本 harbor\n')

  // An agent writes in the middle of a word. That is not shown before the end of it, or the first half would stay behind.
  await command(page, 'v')
  await expect(page.locator('.toast')).toHaveText('Choose the words first.') // no button, so what the agent did takes its place
  await compose('にほ')
  await harbor.use(pilot, 'edit', { path, edits: [{ find: '日本', replace: 'Above\n\n日本' }] })
  await expect.poll(() => harbor.read(path)).toBe('Above\n\n日本 harborにほ\n')
  await compose('にほん')
  await devtools.send('Input.insertText', { text: '日本' })
  await expect(field(page)).toHaveValue('Above\n\n日本 harbor日本')
  await expect(page.locator('.toast')).toContainText('pilot wrote in this note too.')
  // A keyboard that composes every word does not say when the last one is done.
  await compose(' pier')
  await harbor.use(pilot, 'edit', { path, append: 'Below' })
  await expect(field(page)).toHaveValue('Above\n\n日本 harbor日本 pier\n\nBelow')
  await expect.poll(() => harbor.read(path)).toBe('Above\n\n日本 harbor日本 pier\n\nBelow\n')
  // It cannot be stopped, so what the app makes of it comes after it. Undo takes back both.
  await devtools.send('Input.insertText', { text: ' pier\n[]' })
  await compose(' ')
  await expect(field(page)).toHaveValue(/ pier\n- \[ \] \n\nBelow$/)
  await page.keyboard.press('Control+z')
  await expect(field(page)).toHaveValue(/ pier\n\[\]\n\nBelow$/)
  // Over chosen words it is another step.
  await page.keyboard.type(' Japan')
  await page.keyboard.press('Control+Shift+ArrowLeft')
  await compose('に')
  await page.evaluate(() => { const { now } = Date; Date.now = () => now() + 5000 }) // to choose the word takes a while
  await devtools.send('Input.insertText', { text: '日本' })
  await expect(field(page)).toHaveValue(/\] 日本\n\nBelow$/)
  await page.keyboard.press('Control+z')
  await expect(field(page)).toHaveValue(/\] Japan\n\nBelow$/)
})

for (const both of [false, true]) test(`a phone: changes on ${both ? 'both sides' : 'one side'} of a word during a slow composition and Undo`, async ({ harbor }) => {
  test.skip(safari, 'only Chrome can compose for a test')
  const path = 'Logs/Trip.md', before = 'Morning\n\nSay hello to Ravi\n\nPier'
  const edits = [{ find: 'Morning', replace: 'This afternoon' }]
  if (both) edits.push({ find: 'Pier', replace: 'Boat' })
  const other = edits.reduce((v, e) => v.replace(e.find, e.replace), before), after = other.replace('hello', 'नमस्ते')
  harbor.write(path, before + '\n')
  const { device, page } = await harbor.onPhone(), devtools = await device.context.newCDPSession(page)
  await page.clock.install()
  await field(page).tap()
  await field(page).evaluate((one: HTMLTextAreaElement) => {
    const start = one.value.indexOf('hello')
    one.setSelectionRange(start, start + 'hello'.length)
  })
  const text = both ? 'नम' : 'nam'
  await devtools.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
  await harbor.use(harbor.agent('pilot'), 'edit', { path, edits })
  await expect.poll(() => harbor.read(path)).toBe(other.replace('hello', text) + '\n')
  await page.clock.fastForward(31_000) // the ordinary wait for the keyboard is over
  await expect(field(page)).toHaveValue((both ? before : other).replace('hello', text))
  await devtools.send('Input.insertText', { text: 'नमस्ते' })
  await expect(field(page)).toHaveValue(after)
  await expect.poll(() => harbor.read(path)).toBe(after + '\n')
  await page.keyboard.press('Control+z')
  await expect(field(page)).toHaveValue(other)
  expect(await field(page).evaluate((one: HTMLTextAreaElement) => one.value.slice(one.selectionStart, one.selectionEnd))).toBe('hello')
  await expect.poll(() => harbor.read(path)).toBe(other + '\n')
  await page.keyboard.press('Control+Shift+z')
  await expect(field(page)).toHaveValue(after)
  await page.keyboard.type('!')
  await expect(field(page)).toHaveValue(after.replace('नमस्ते', 'नमस्ते!'))
})

test('a phone: task boxes, Undo and New note during a composition', async ({ harbor }) => {
  test.skip(safari, 'only Chrome can compose for a test')
  harbor.write('Logs/Trip.md', '- [ ] Visit \n')
  const { device, page } = await harbor.onPhone()
  const devtools = await device.context.newCDPSession(page)
  const compose = () => devtools.send('Input.imeSetComposition', { text: 'にほ', selectionStart: 2, selectionEnd: 2 })
  const box = page.locator('.md-box'), tools = page.getByRole('toolbar')
  await field(page).tap()
  await compose()
  await expect(field(page)).toHaveValue('- [ ] Visit にほ')
  await tools.getByRole('button', { name: 'Undo' }).tap()
  await expect(field(page)).toHaveValue('- [ ] Visit ')
  await expect(box).toBeVisible()

  await compose()
  await tools.getByRole('button', { name: 'New note' }).tap()
  await expect(field(page)).toHaveValue('')
  await page.getByRole('button', { name: 'Hide or show the list' }).tap()
  await page.locator('.row', { hasText: 'Visit' }).tap()
  await expect(box).toBeVisible()
  await box.tap()
  await expect(field(page)).toHaveValue('- [x] Visit にほ')

  // A box just before the word must survive the choice of its last letters, also after Redo.
  for (const taps of [['Task'], ['Task', 'Undo', 'Redo']]) {
    await tools.getByRole('button', { name: 'New note' }).tap()
    await compose()
    for (const name of taps) await tools.getByRole('button', { name }).tap()
    await devtools.send('Input.insertText', { text: '日本' })
    await expect(field(page)).toHaveValue('- [ ] 日本')
  }

  // Both lines start with the same letters. Finish the word that moved.
  await tools.getByRole('button', { name: 'New note' }).tap()
  await field(page).fill('にほんの港\n')
  await compose()
  for (const name of ['Move line up', 'Undo', 'Redo']) await tools.getByRole('button', { name, exact: true }).tap()
  await expect(field(page)).toHaveValue('にほ\nにほんの港')
  await devtools.send('Input.insertText', { text: '日本' })
  await expect(field(page)).toHaveValue('日本\nにほんの港')
  await expect(status(page)).toHaveText('Synced')
  expect(harbor.files().map(path => harbor.read(path))).toContain('日本\nにほんの港\n')
})

test('copy a quote with a link while reading or writing', async ({ harbor }) => {
  harbor.write('Plan.md', '# Plan\n\nAll gates.\n\n![[Watch#South#Check]]\n\n## Plan\n\nBy dusk.\n')
  harbor.write('Watch.md', '# North\n## Check\nClose\n# South\n## Check\nOpen **both** gates.\nWait here.\n## Check\nAsk Sam.\n')
  const { page } = await harbor.signedIn('/note/Watch.md')
  if (!safari) await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.keyboard.press('Control+k')
  await expect(page.getByRole('dialog')).not.toContainText('Copy a quote')
  await page.keyboard.press('Escape')
  await page.locator('article p').nth(1).evaluate(node => getSelection()!.selectAllChildren(node))
  await command(page, '>')
  await expect(page.locator('.toast')).toContainText('Copied [[Watch#South#Check]]')
  await newNote(page)
  await page.keyboard.press('Control+v')
  await expect(field(page)).toHaveValue('> Open **both** gates.\n> Wait here.\n\nFrom [[Watch#South#Check]]')
  await expect(status(page)).toHaveText('Synced')
  await page.keyboard.press('Control+e')
  await expect(page.locator('article blockquote strong')).toHaveText('both')
  await page.locator('article a[data-note]').click()
  await expect(page.locator('article h2').nth(1)).toBeFocused()
  await page.keyboard.press('Control+e')
  await expect(field(page)).toBeVisible()
  await page.keyboard.press('Control+End')
  await page.keyboard.press('Shift+Home')
  await command(page, '>')
  await expect(page.locator('.toast')).toHaveText('Copied [[Watch]]') // a link to the third Check would lead to the second
  const { page: small } = await harbor.onPhone('/note/Plan.md')
  if (!safari) await small.context().grantPermissions(['clipboard-write'])
  for (const [where, link] of [['.embed p', '[[Watch#South#Check]]'], ['article > h2', '[[Plan#Plan#Plan]]'], ['article > h1 + p', '[[Plan]]'], ['article > h2 + p', '[[Plan#Plan#Plan]]']]) { // what is below the title comes from the note
    await small.locator(where).evaluate(node => getSelection()!.selectAllChildren(node))
    await small.getByRole('button', { name: 'Commands' }).tap()
    await small.getByRole('button', { name: 'Copy a quote with a link' }).tap()
    await expect(small.locator('.toast')).toHaveText('Copied ' + link)
  }
})

test('a phone copies a link from a log or its row, also without headings, and gives the text to another app', async ({ harbor }) => {
  harbor.write('Logs/2026-12-28-004953.md', 'Shopping\n\nBread\n')
  harbor.write('Logs/Plan.md', 'Harbor\n')
  harbor.write('Logs/Pier#2.md', 'West\n')
  const { page } = await harbor.onPhone()
  await page.evaluate(() => {
    navigator.clipboard.writeText = async text => { document.title = text }
    Object.defineProperty(navigator, 'share', { value: async ({ title, text }: ShareData) => { document.title = `${title}: ${text}` } })
  })
  const copy = page.getByRole('button', { name: 'Copy a link to this note' })
  await page.getByRole('button', { name: /the list/ }).tap()
  await page.locator('.row', { hasText: 'Shopping' }).tap()
  await page.getByRole('button', { name: 'Commands' }).tap()
  await copy.tap()
  await expect(page).toHaveTitle('[[Logs/2026-12-28-004953|Shopping]]')
  await page.getByRole('button', { name: 'Commands' }).tap()
  await page.getByRole('button', { name: 'Share the text' }).tap()
  await expect(page).toHaveTitle('Shopping: Shopping Bread')
  await page.getByRole('button', { name: /the list/ }).tap()
  await page.getByRole('searchbox').fill('Harbor')
  await expect(page.locator('.row')).toHaveCount(1)
  await page.getByRole('button', { name: 'Commands' }).tap()
  await expect(page.getByRole('dialog')).not.toContainText(/Move to trash|Rename or move|Copy a link|Share the text|Edit|Preview/)
  await page.keyboard.press('d') // the command must not trash the note behind the list either
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('searchbox').clear()
  await page.getByRole('button', { name: 'Actions for Plan' }).tap()
  await copy.tap()
  await expect(page).toHaveTitle('[[Logs/Plan]]')
  await expect(page.locator('.row[aria-current]')).toContainText('Shopping')
  await page.getByRole('button', { name: 'Actions for Pier#2' }).tap()
  await copy.tap()
  await expect(page.locator('.toast')).toContainText('Use a Markdown link')
})

test('a phone: list, page and Back', async ({ harbor }) => {
  writeSample(harbor.notes)
  const { page } = await harbor.onPhone()
  await expect(field(page)).toHaveValue(/^Harbor launch/)
  const boxes = page.locator('.md-box'), box = (await boxes.nth(1).boundingBox())!
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height - 3)
  await expect(boxes).toHaveText(['[x]', '[x]', '[ ]'])
  await boxes.first().tap({ position: { x: 12, y: 3 } }) // near the blank line above
  await expect(boxes).toHaveText(['[ ]', '[x]', '[ ]'])
  await expect(field(page)).not.toBeFocused()
  await page.getByRole('button', { name: 'Hide or show the list' }).tap()
  await expect(page.locator('main > header')).toBeHidden()
  await page.locator('.row', { hasText: 'Paint for the hull' }).tap()
  await expect(field(page)).toHaveValue(/^Paint/)
  await expect(page.locator('aside')).toBeHidden()
  await page.getByRole('button', { name: 'Hide or show the list' }).tap()
  await page.goBack()
  await expect(field(page)).toBeVisible()
  await page.getByRole('button', { name: 'Commands' }).tap()
  await page.getByRole('button', { name: 'Show the notes' }).tap()
  await expect(page.getByPlaceholder('Search all notes')).toBeVisible()

  await page.goto('/')
  await page.getByRole('button', { name: 'Projects', exact: true }).tap()
  await page.getByRole('button', { name: /^Crew/ }).tap()
  await expect(page.locator('article h1')).toHaveText('Crew')
  expect(page.url()).toContain('/note/Projects/Crew.md')
  await page.goto('/') // it opens as it was left, in the note or at the list
  await expect(page.locator('article')).toBeVisible()
  await page.goBack()
  await expect(page.locator('aside')).toBeVisible()
  await page.goto('/')
  await expect(page.locator('.row[aria-current]')).toBeVisible()
  const log = async () => {
    await page.getByRole('button', { name: 'Commands' }).tap()
    await page.getByRole('button', { name: 'New log entry' }).tap()
    await expect(field(page)).toBeFocused()
    await expect(field(page)).toHaveValue('')
    await page.goBack()
  }
  await page.getByRole('searchbox').fill('Crew')
  await log()
  await expect(page.getByRole('searchbox')).toHaveValue('Crew')
  await page.locator('.row', { hasText: 'Crew' }).first().tap()
  await log()
  await expect(page.locator('article h1')).toHaveText('Crew')
  await page.goBack()
  await page.getByRole('searchbox').clear()
  await page.getByRole('button', { name: 'Latest first' }).tap()
  await expect(page.locator('.row')).toHaveCount(11)
  // Nothing is wider than the screen, and everything can be hit with a thumb.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(393)
  for (const button of await page.locator('button:visible').all()) {
    const box = (await button.boundingBox())!
    expect(Math.min(box.height, box.width + 8), await button.textContent() ?? '').toBeGreaterThanOrEqual(39)
  }
  await page.locator('.row').first().tap()
  await page.setViewportSize({ width: 760, height: 393 }) // the phone is turned
  const search = page.getByPlaceholder('Search all notes')
  await search.tap()
  await page.setViewportSize({ width: 393, height: 760 })
  await expect(page.locator('.app')).toHaveAttribute('data-show', 'list')
  await expect(search).toBeVisible()
  await expect(search).toBeFocused()
})

test('a phone: the result above the keyboard, and the buttons keep the focus', async ({ harbor }) => {
  const { page } = await harbor.onPhone()
  await page.getByRole('button', { name: 'New note' }).last().tap()
  await expect(field(page)).toBeFocused()
  const tap = async (name: string, text: string) => {
    await page.getByRole('button', { name, exact: true }).tap()
    await expect(field(page)).toHaveValue(text)
  }
  for (const [name, text] of [['List item', '- '], ['Indent', '  - '], ['Outdent', '- '], ['Heading', '# '], ['Heading', '## '], ['Heading', '### '], ['Heading', ''], ['Heading', '# '], ['Task', '- [ ] '],
    ['List item', ''], ['Italic', '**'], ['Undo', ''], ['Redo', '**'], ['Undo', ''], ['Code', '``'], ['Undo', '']]) await tap(name, text)
  await page.keyboard.type('> one\n\ntwo') // the second Enter ends the quote
  await tap('Move line up', 'two\n> one')
  await tap('Move line down', '> one\ntwo')
  await page.keyboard.press('Control+a')
  await tap('Heading', '> # one\n# two')
  await tap('Code', '```\n> # one\n# two\n```')
  await tap('Code', '> # one\n# two')
  await page.keyboard.press('End')
  await page.keyboard.press('Shift+Home')
  await tap('Link to a note', '> # one\n[[# two]]')
  await field(page).fill('1. one\n# two')
  await page.keyboard.press('Control+a')
  for (const [name, text] of [['Heading', '# 1. one\n# two'], ['List item', '- 1. one\n- two'], ['Task', '- [ ] 1. one\n- [ ] two'], ['Task', '- [x] 1. one\n- [x] two'], ['List item', '1. one\ntwo']]) await tap(name, text)
  for (const text of ['```\none\n```\ntwo\n```\nthree\n```', '```one`\ntwo\n```']) {
    await field(page).fill(text)
    await page.keyboard.press('Control+a')
    await tap('Code', '````\n' + text + '\n````')
    await tap('Code', text)
  }
  await field(page).fill('````\n```sh\none\n```\n````')
  for (const key of ['ArrowUp', 'Shift+ArrowUp', 'Shift+ArrowUp', 'Shift+Home']) await page.keyboard.press(key)
  await tap('Code', '````\n```sh\none\n```\n````') // all of it is inside
  await field(page).fill('# \n  three')
  await page.keyboard.press('ArrowUp')
  await tap('Task', '- [ ] \n  three')
  await field(page).fill('')
  await page.keyboard.type('67 miles to km')
  await page.getByRole('button', { name: 'Insert 107.83 km' }).tap()
  await expect(field(page)).toHaveValue('67 miles to km = 107.83 km')
  await expect(field(page)).toBeFocused()
  await page.getByRole('button', { name: 'Undo' }).tap()
  await expect(field(page)).toHaveValue('67 miles to km')
  await page.getByRole('button', { name: 'Task' }).tap()
  await expect(field(page)).toHaveValue('- [ ] 67 miles to km')
  await expect(field(page)).toBeFocused()
  await command(page, 'v')
  await page.locator('.toast').hover() // or it goes after 8 seconds
  await page.keyboard.type('\n'.repeat(40) + 'pier')
  await expect(page.locator('.toast')).toHaveText('Choose the words first.') // above the buttons, and not over the words
  expect((await middle(page, 'pier')).y).toBeLessThan((await page.locator('.toast').boundingBox())!.y)
})

test('a phone: names of notes, with a keyboard that composes', async ({ harbor }) => {
  writeSample(harbor.notes)
  const { device, page } = await harbor.onPhone()
  const note = page.getByLabel('Note', { exact: true })
  const names = page.getByRole('option')
  await page.getByRole('button', { name: 'New note' }).last().tap()
  await page.setViewportSize({ width: 393, height: 420 }) // the keyboard opens
  await page.keyboard.type('one\ntwo\nthree\nfour\n[[')
  await expect(names).toHaveCount(7)
  // Seen as a whole between the header and the buttons, and large enough for a thumb.
  const list = (await page.getByRole('listbox').boundingBox())!
  expect(list.y).toBeGreaterThan((await page.locator('main > header').boundingBox())!.y)
  expect(list.y + list.height).toBeLessThanOrEqual((await page.locator('.tools').boundingBox())!.y)
  expect(list.x + list.width).toBeLessThanOrEqual(393)
  expect((await names.first().boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await page.keyboard.press('ArrowUp')
  await page.setViewportSize({ width: 393, height: 200 }) // the keyboard pushes the line up
  await expect(page.getByRole('listbox')).toBeInViewport({ ratio: 1 })
  await expect(names.last()).toBeInViewport({ ratio: 0.98 })
  if (!safari) { // only Chrome can compose for a test
    const devtools = await device.context.newCDPSession(page)
    const same = await page.getByRole('listbox').elementHandle()
    for (const text of ['c', 'cr', 'cre']) {
      await devtools.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
      await expect(names.first()).toHaveText('Crew')
    }
    expect(await same!.isVisible()).toBe(true) // it was there all the time
    await expect(names).toHaveCount(1)
  } else await page.keyboard.type('cre')
  await names.first().tap()
  await expect(note).toHaveValue('one\ntwo\nthree\nfour\n[[Crew]]')
  await expect(note).toBeFocused()
  await page.keyboard.type('!')
  await page.getByRole('button', { name: 'Undo' }).tap()
  await page.getByRole('button', { name: 'Undo' }).tap()
  await expect(note).toHaveValue(/four\n\[\[(cre)?$/)
})

test('a phone on its side fits a link suggestion and the line being typed', async ({ harbor }) => {
  harbor.write('Pier.md', 'Dock\n')
  harbor.write('Old pier.md', 'Dock\n')
  const { page } = await harbor.onPhone()
  await page.evaluate(() => { document.documentElement.style.fontSize = '32px' })
  await page.setViewportSize({ width: 568, height: 320 })
  await page.getByRole('button', { name: 'New note' }).last().tap()
  await page.keyboard.type('See [[pier')
  const chosen = page.getByRole('option', { selected: true })
  await expect(chosen).toHaveText('Pier')
  await page.setViewportSize({ width: 568, height: 220 }) // the keyboard opens
  await expect(page.getByRole('listbox')).toBeInViewport({ ratio: 1 })
  await expect(chosen).toBeInViewport({ ratio: 1 })
  expect((await chosen.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await expect(page.locator('.paint > div').first()).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('ArrowDown')
  await expect(chosen).toHaveText('Old pier')
  await expect(chosen).toBeInViewport({ ratio: 1 })
  await chosen.tap()
  await page.keyboard.type('!')
  await expect(field(page)).toHaveValue('See [[Old pier]]!')
})

test('ticking a task with a finger or a mouse', async ({ harbor }) => {
  const above = '2 + 2 =\n' + 'Sail south. ⛵\n'.repeat(60) + '67 miles to km\n'
  harbor.write('Logs/2026-12-01-080000.md', above + '- [ ] one\n- [x] two\n')
  const [handheld, laptop] = await Promise.all([harbor.device('phone', phone), harbor.device('laptop')])
  const [page, other] = await Promise.all([handheld.signIn(), laptop.signIn()])
  await page.locator('.md-box').first().tap()
  await expect(field(page)).toHaveValue(above + '- [x] one\n- [x] two')
  await expect(field(page)).not.toBeFocused() // no keyboard
  await expect(status(page)).toHaveText('Synced')
  await other.evaluate(() => dispatchEvent(new Event('focus')))
  await expect(field(other)).toHaveValue(above + '- [x] one\n- [x] two')
  await other.locator('.md-box').nth(1).click()
  await other.keyboard.type('!') // the caret did not move
  await expect(field(other)).toHaveValue(above + '- [x] one\n- [ ] two!')
})

test('a checklist can look the same again after a tap', async ({ harbor }) => {
  const text = '- [ ] Call the crew\n'
  for (const name of ['Monday.md', 'Tuesday.md']) harbor.write(name, text)
  const { page } = await harbor.onPhone('/note/Monday.md')
  const box = page.locator('article input')
  await box.tap()
  await expect.poll(() => harbor.read('Monday.md')).toBe('- [x] Call the crew\n')
  await page.getByRole('button', { name: /show the list/i }).tap()
  const touch = { pointerType: 'touch', pointerId: 2, detail: 1, bubbles: true, cancelable: true }
  const queued = await page.evaluateHandle(init => new PointerEvent('click', init), touch)
  await page.locator('.row[title="Tuesday.md"]').tap()
  await expect(page.locator('main > header .path')).toHaveText('Tuesday.md')
  // A second tap started on the list but Chrome delivered it to the new page.
  expect(await box.evaluate((box, tap) => { box.focus(); return box.dispatchEvent(tap) }, queued)).toBe(false)
  await expect(page.locator('article')).toBeFocused()
  await expect(box).not.toBeChecked()
  await box.tap()
  await expect.poll(() => harbor.read('Tuesday.md')).toBe('- [x] Call the crew\n')
  await box.dispatchEvent('pointerdown', touch)
  harbor.write('Tuesday.md', text) // opened again on another device
  await wake(page)
  await expect(field(page)).toHaveValue(text.trimEnd())
  // This time only the press preceded the change.
  expect(await box.evaluate((box, init) => box.dispatchEvent(new PointerEvent('click', init)), touch)).toBe(false)
  await expect(box).not.toBeChecked()
})

test('unfolding in the middle of a sentence', async ({ harbor }) => {
  const device = await harbor.device('fold', { ...phone, viewport: { width: 344, height: 800 } })
  const page = await device.signIn()
  await field(page).tap()
  await page.keyboard.type('Half a sen')
  await field(page).evaluate(node => { (node as HTMLElement & { same: boolean }).same = true })
  await page.setViewportSize({ width: 768, height: 840 })
  await expect(page.locator('aside')).toBeVisible()
  await page.keyboard.type('tence')
  await page.setViewportSize({ width: 344, height: 800 })
  await page.keyboard.type(' and the rest')
  await expect(field(page)).toHaveValue('Half a sentence and the rest')
  expect(await field(page).evaluate(node => (node as HTMLElement & { same: boolean }).same)).toBe(true)
  await expect(page.locator('aside')).toBeHidden()

  // Unfold at the list, then write in the note beside it and fold again.
  await page.getByRole('button', { name: 'Hide or show the list' }).tap()
  await page.setViewportSize({ width: 755, height: 850 })
  await field(page).tap()
  await page.setViewportSize({ width: 412, height: 915 })
  await expect(page.locator('aside')).toBeHidden()
  await expect(field(page)).toBeFocused()

  // Unfold just after choosing a word. The lines above it now take much less room.
  const lines = 'We were back at the harbor before the tide.\n'.repeat(50)
  await field(page).fill(lines + '## Home port\n' + lines)
  const heading = page.locator('.paint .md-heading')
  await heading.evaluate(node => { node.scrollIntoView({ block: 'center' }); return new Promise(requestAnimationFrame) })
  await field(page).evaluate((node: HTMLTextAreaElement) => {
    const at = node.value.indexOf('Home')
    node.setSelectionRange(at, at + 4, 'backward')
  })
  await page.setViewportSize({ width: 768, height: 840 })
  await expect(heading).toBeInViewport()
  await page.getByRole('button', { name: 'Bold' }).tap()
  await expect(heading).toHaveText('## **Home** port')
  await page.setViewportSize({ width: 344, height: 800 })
  await expect(heading).toBeInViewport()
  await expect(field(page)).toBeFocused()

  // Scroll away before the browser has even reported the new caret.
  await page.keyboard.press('ArrowRight')
  await heading.evaluate(node => { node.closest('.scroll')!.scrollTop = 0; return new Promise(requestAnimationFrame) })
  await page.setViewportSize({ width: 768, height: 840 })
  await expect(heading).not.toBeInViewport()
})

test('the same words stay in sight between writing and reading', async ({ harbor }) => {
  harbor.write('Long.md', '# Long\n\n' + Array.from({ length: 300 }, (_, i) => `## Year ${1700 + i}\n\nThe **harbor** in ${1700 + i} was [[Crew|busy]]. ${'It rained for days. '.repeat(i % 7)}\n`).join('\n'))
  copyFileSync('public/icons/icon-192.png', join(harbor.notes, 'map.png'))
  harbor.write('Map.md', '# Map\n\n' + 'Near.\n\n'.repeat(30) + '![[map.png]]\n\n| Pier |\n| --- |\n| Blue |\n\n' + 'Far away.\n\n'.repeat(80))
  const { page } = await harbor.signedIn()
  await page.setViewportSize({ width: 740, height: 700 })
  await page.goto('/note/Long.md')
  const heading = page.locator('article').getByRole('heading', { name: 'Year 1850' })
  const line = page.locator('.paint').getByText('Year 1850')
  const top = (what: typeof line) => what.evaluate(node => node.getBoundingClientRect().top)
  await expect(heading).toBeAttached()
  await heading.evaluate(node => { node.scrollIntoView({ block: 'center' }); return new Promise(requestAnimationFrame) })
  await page.setViewportSize({ width: 392, height: 700 })
  await expect(heading).toBeInViewport()
  await page.reload()
  await expect(heading).toBeInViewport()
  await page.goto('about:blank')
  await page.setViewportSize({ width: 1000, height: 700 })
  await page.goto('/')
  await expect(heading).toBeInViewport()
  await page.keyboard.press('Control+e')
  await expect(field(page)).toBeFocused()
  await expect(line).toBeInViewport()
  await page.keyboard.press('Control+e')
  await heading.evaluate(node => node.scrollIntoView({ block: 'center' }))
  for (const click of [false, true]) {
    if (click) await page.getByRole('button', { name: 'Edit', exact: true }).click()
    else await page.keyboard.press('Control+e')
    await expect(field(page)).toBeFocused()
    await expect(line).toBeInViewport()
    const height = await top(line)
    await page.keyboard.press('Control+e')
    await expect(heading).toBeInViewport()
    expect(Math.abs(await top(heading) - height)).toBeLessThan(40)
  }

  // Who only looked has the caret where it was.
  await page.keyboard.press('Control+e')
  await field(page).evaluate((node: HTMLTextAreaElement) => node.setSelectionRange(node.value.indexOf('Year 1853') + 9, node.value.indexOf('Year 1853') + 9))
  await page.keyboard.press('Control+e')
  await expect(heading).toBeInViewport()
  await page.keyboard.press('Control+e')
  await expect(field(page)).toBeFocused()
  await page.keyboard.type('!')
  await expect(field(page)).toHaveValue(/\n## Year 1853!\n/)

  // Each note keeps its place while another one is read.
  const typed = page.locator('article').getByRole('heading', { name: 'Year 1853!' })
  await page.keyboard.press('Control+e')
  await expect(typed).toBeInViewport()
  await page.locator('.row', { hasText: 'Map' }).click()
  const picture = page.locator('article img')
  await picture.evaluate(async (node: HTMLImageElement) => { node.scrollIntoView(); await node.decode(); node.scrollIntoView() }) // Safari loads it only near the screen
  await page.locator('.row', { hasText: 'Long' }).click()
  await expect(typed).toBeInViewport()
  await page.locator('.row', { hasText: 'Map' }).click()
  await expect(picture).toBeInViewport()
  // A picture has no place in the text, so the first words after it count.
  await page.keyboard.press('Control+e')
  await page.keyboard.type('Here')
  await expect(field(page)).toHaveValue(/^[^]*Here[^]*Blue/)
  // Who looks for something else goes there, and not to where the note was left.
  await page.locator('.row', { hasText: 'Long' }).click()
  await expect(typed).toBeInViewport()
  await page.goto('/log')
  await page.getByRole('button', { name: /^Notes/ }).click()
  await page.getByRole('searchbox').fill('year 1990')
  await page.keyboard.press('Enter')
  const found = page.locator('article').getByRole('heading', { name: 'Year 1990' })
  await expect(found).toBeInViewport()
  await page.evaluate(() => document.fonts.ready.then(() => {})) // the old place would come with the letters
  await expect(found).toBeInViewport()

  // A browser can scroll a newly painted block into the old one's place.
  const { page: small } = await harbor.onPhone('/note/Long.md')
  await small.getByRole('button', { name: /show the list/i }).tap()
  await small.getByRole('searchbox').fill('"year 1850"')
  await small.locator('.row').first().tap()
  for (let i = 0; i < 3; i++) {
    await small.getByRole('button', { name: 'Edit', exact: true }).tap()
    await small.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await expect(small.locator('.paint .md-heading', { hasText: 'Year 1850' })).toBeInViewport()
    await small.getByRole('button', { name: 'Preview', exact: true }).tap()
  }
})

/** A tab behind another one gets no frames until it comes back. */
const holdFrames = (page: Page) => page.evaluateHandle(() => {
  const { requestAnimationFrame } = window, all: FrameRequestCallback[] = []
  window.requestAnimationFrame = one => all.push(one)
  return () => { Object.assign(window, { requestAnimationFrame }); for (const one of all) one(0) }
})

test('the words stay where they are while an agent writes above them', async ({ harbor }) => {
  harbor.write('Long.md', '# Long\n\n## Lost\n\n- [ ] Rope 20\n' + Array.from({ length: 40 }, (_, i) => `\n## Day ${i}\n\n${'It rained, and the harbor was busy. '.repeat(9)}\n\n- [ ] Rope ${i}\n- [ ] Rope ${i}\n`).join(''))
  const laptop = await harbor.device(), pilot = harbor.agent('pilot')
  const page = await laptop.signIn('/note/Long.md')
  await page.evaluate(() => { const now = performance.now(); performance.now = () => now }) // a second between two letters would begin another step for Undo
  const above = (word: string) => harbor.use(pilot, 'edit', { path: 'Long.md', edits: [{ find: '# Long\n', replace: '# Long\n' + `\n${word}\n`.repeat(3) }], append: `${word}\n` })
  const top = (what: Locator) => what.evaluate(node => node.getBoundingClientRect().top)
  const heading = page.locator('article').getByRole('heading', { name: 'Day 20' })
  await heading.evaluate(node => node.scrollIntoView({ block: 'center' }))
  const ropes = page.getByRole('checkbox', { name: 'Rope 20' }), task = ropes.nth(1)
  await task.focus()
  let was = await top(heading)
  await above('Fog')
  await expect(page.locator('article')).toContainText('Fog')
  expect(Math.abs(await top(heading) - was)).toBeLessThan(2)
  await expect(task).toBeFocused()
  await page.keyboard.press('Control+\\')
  await expect(page.locator('aside')).toBeHidden()
  await expect(task).toBeFocused()
  await harbor.use(pilot, 'edit', { path: 'Long.md', edits: [{ find: '\n## Lost\n\n- [ ] Rope 20\n', replace: '' }], append: '\n## Lost\n\n- [ ] Rope 20\n' })
  await expect(ropes.first()).toBeFocused() // still the one of that day
  await harbor.use(pilot, 'edit', { path: 'Long.md', edits: [{ find: '- [ ] Rope 20\n- [ ] Rope 20\n', replace: '- [ ] Rope 20\n- [ ] Rope 20 m\n' }] })
  await expect(page.locator('article')).toBeFocused() // nobody knows which of the two that looked the same has other words now
  await harbor.use(pilot, 'edit', { path: 'Long.md', edits: [{ find: '- [ ] Rope 20 m\n', replace: '  red\n- [ ] Rope 20\n  blue\n' }] })
  await expect(ropes).toHaveCount(3)
  await ropes.first().focus()
  await harbor.use(pilot, 'edit', { path: 'Long.md', edits: [{ find: '  red\n- [ ] Rope 20\n  blue\n', replace: '  blue\n- [ ] Rope 20\n  red\n' }] })
  await expect(page.locator('article')).toBeFocused() // and the other one has taken its place
  // The line at the top of the screen goes somewhere else, but the page does not go with it.
  await harbor.use(pilot, 'edit', { path: 'Long.md', edits: [{ find: '## Day 10\n', replace: '## Thunderstorm\n' }] })
  await page.locator('article').getByRole('heading', { name: 'Thunderstorm' }).evaluate(node => node.scrollIntoView())
  await harbor.use(pilot, 'edit', { path: 'Long.md', edits: [{ find: '\n## Thunderstorm\n', replace: '' }], append: '\n## Thunderstorm\n' })
  await expect(page.locator('article h2').last()).toHaveText('Thunderstorm')
  const next = page.locator('article').getByRole('heading', { name: 'Day 11' })
  await expect(next).toBeInViewport()
  // Another window takes half of the room, and every line breaks somewhere else.
  const resize = async (what: Locator) => {
    await page.waitForTimeout(300) // nothing moves
    was = await top(what)
    for (const width of [560, 1000, 740]) {
      await page.setViewportSize({ width, height: 700 })
      await expect.poll(async () => Math.abs(await top(what) - was)).toBeLessThan(3)
    }
    await page.keyboard.press('Control+\\')
    await expect.poll(async () => Math.abs(await top(what) - was)).toBeLessThan(3)
    await page.getByRole('button', { name: /the list/ }).click()
    await expect.poll(async () => Math.abs(await top(what) - was)).toBeLessThan(3)
  }
  await heading.evaluate(node => { node.scrollIntoView(); return new Promise(requestAnimationFrame) })
  await page.setViewportSize({ width: 1000, height: 600 }) // right after that, and it does not lead back
  await resize(heading)
  await expect(heading).toBeInViewport()

  await page.keyboard.press('Control+e')
  // In the middle, and at the start, where nobody scrolled yet.
  for (const [day, ...words] of [['Day 20', 'Rain', 'Snow'], ['Day 0', 'Hail', 'Sun']]) {
    const line = page.locator('.paint').getByText(day)
    await field(page).evaluate((node: HTMLTextAreaElement, day) => {
      const at = node.value.indexOf(day + '\n') + day.length
      node.setSelectionRange(at, at)
    }, day)
    await line.evaluate((node, start) => { if (start) node.closest('.scroll')!.scrollTop = 0; else node.scrollIntoView({ block: 'center' }) }, day === 'Day 0')
    was = await top(line)
    // The agent writes twice while the tab is behind another one, where no frames come.
    const frames = await holdFrames(page)
    for (const word of words) {
      await above(word)
      await expect(field(page)).toHaveValue(new RegExp(word))
    }
    await frames.evaluate(come => come())
    expect(Math.abs(await top(line) - was)).toBeLessThan(2)
    await page.keyboard.type('!?')
    await page.keyboard.press('Control+z')
    await expect(field(page)).toHaveValue(new RegExp(`\n## ${day}\n`)) // both
    await page.keyboard.type(' ahoy')
    await expect(field(page)).toHaveValue(new RegExp(`\n## ${day} ahoy\n`))
    await expect(status(page)).toHaveText('Synced') // or the next change of the agent would be asked about
  }
  // If an agent moves the line that they write in, the page goes along with it.
  const line = page.locator('.paint').getByText('Day 0 ahoy')
  was = await top(line)
  await harbor.use(pilot, 'edit', { path: 'Long.md', edits: [{ find: '## Day 0 ahoy\n', replace: '' }, { find: '## Day 30\n', replace: '## Day 0 ahoy\n\n## Day 30\n' }] })
  await expect(field(page)).toHaveValue(/Day 29[^]*Day 0 ahoy/)
  await expect.poll(async () => Math.abs(await top(line) - was)).toBeLessThan(2)
  await resize(line)
  // Undo takes back what was typed here, and leaves what the agent wrote before and after it.
  for (const day of ['Day 0', 'Day 20']) {
    await page.keyboard.press('Control+z')
    await expect(field(page)).toHaveValue(new RegExp(`^# Long\n\nSun\n[^]*\nHail\n[^]*\nSnow\n[^]*\n## ${day}\n`))
  }
})

test('the list of headings and the editor let go of the last page', async ({ harbor }) => {
  test.skip(safari, 'only Chrome can collect garbage for a test')
  harbor.write('Pier.md', '# Pier\n\n## Lights\n\n' + '- [ ] Replace the lamp\n'.repeat(200))
  const { laptop, page } = await harbor.signedIn('/note/Pier.md')
  const devtools = await laptop.context.newCDPSession(page)
  await page.locator('article h2').waitFor()
  const preview = await page.evaluateHandle(() => new WeakRef(document.querySelector('article')!))
  await command(page, 'h')
  await page.getByRole('option', { name: 'Lights' }).waitFor()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+e')
  await field(page).waitFor()
  await expect.poll(async () => {
    await devtools.send('HeapProfiler.collectGarbage')
    return preview.evaluate(ref => !ref.deref())
  }).toBe(true)
  await preview.dispose()

  const block = await page.evaluateHandle(() => new WeakRef(document.querySelector('.paint > div')!))
  await newNote(page)
  await expect.poll(async () => {
    await devtools.send('HeapProfiler.collectGarbage')
    return block.evaluate(ref => !ref.deref())
  }).toBe(true)
  await block.dispose()
})

test('going to a heading, while reading, while writing and with a finger', async ({ harbor }) => {
  const part = (name: string) => `## ${name}\n\n${'It rained for days.\n\n'.repeat(30)}`
  harbor.write('Long.md', `  # Long\n\n${part('Lights')}#### lights!\n\n#### Lights\n\n\`\`\`\n# no heading\n\`\`\`\n\n![[Other]]\n\n${part('1. The **old** pier')}### Ropes\n\n[[#Crew]]\n\n${part('Crew')}`)
  harbor.write('Other.md', '# Other\n\nSee [[Long]]\n\n- [ ] Splice\n')
  harbor.write('Logs/2026-12-01-080000.md', `Fog\n\n${part('Later')}`)
  harbor.write('Logs/2026-12-02-080000.md', 'See [[2026-12-01-080000#Later]]\n')
  const HEADINGS = ['Long', 'Lights', 'lights!', 'Lights', '1. The old pier', 'Ropes', 'Crew']
  const { page } = await harbor.signedIn('/note/Long.md')
  const option = page.getByRole('option'), chosen = page.getByRole('option', { selected: true })
  /** How far below the bar at the top it is. The last pixel is not the same in every browser. */
  const below = (what: Locator) => what.evaluate(node => node.getBoundingClientRect().top - document.querySelector('main > header')!.getBoundingClientRect().bottom)
  await expect(page.locator('article h2').first()).toBeVisible()
  await command(page, 'h')
  await expect(option).toHaveText(HEADINGS)
  await expect(chosen).toHaveText('Long')
  await page.keyboard.press('ArrowUp')
  await page.setViewportSize({ width: 960, height: 320 })
  await expect(chosen).toBeInViewport({ ratio: 1 })
  await page.setViewportSize({ width: 1000, height: 700 })
  await page.keyboard.type('pier old')
  await expect(option).toHaveText(['1. The old pier'])
  await page.keyboard.press('Enter')
  await expect.poll(() => below(page.locator('article h2').nth(1))).toBeCloseTo(16, -1)
  await expect(page.locator('article h2').nth(1)).toBeFocused() // Tab goes on from there
  await page.evaluate(() => { navigator.clipboard.writeText = async text => { document.title = text } })
  await command(page, 'k')
  await expect(page).toHaveTitle('[[Long]]')
  await command(page, 'h')
  await page.keyboard.press('Control+c')
  await expect(page).toHaveTitle('[[Long#1. The old pier]]')
  await expect(page.locator('.toast')).toContainText('Copied [[Long#1. The old pier]]')
  await command(page, 'h')
  await page.keyboard.type('lights')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Control+c')
  await expect(page).toHaveTitle('[[Long#Lights#lights!]]')
  await command(page, 'h')
  await page.keyboard.type('lights')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Control+c')
  await expect(page.locator('.toast')).toContainText('Another heading before this one has the same name')

  await page.keyboard.press('Control+e')
  await command(page, 'h')
  await expect(option).toHaveText(HEADINGS)
  await expect(chosen).toHaveText('1. The old pier') // where the owner is
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect.poll(() => below(page.locator('.md-heading').last())).toBeCloseTo(16, -1)
  await page.keyboard.type('!')
  await expect(field(page)).toHaveValue(/\n## Crew!\n/)
  await expect(status(page)).toHaveText('Synced')
  await command(page, 'h')
  await page.keyboard.type('long')
  await harbor.use(harbor.agent('pilot'), 'edit', { path: 'Long.md', append: '  # Late' })
  await expect(field(page)).toHaveValue(/# Late$/)
  await page.keyboard.press('Shift+Enter') // what is below it goes along, but not what came meanwhile
  expect(await field(page).evaluate((node: HTMLTextAreaElement) => node.value.slice(node.selectionStart, node.selectionEnd))).toMatch(/^  # Long\n[^]*\n### Ropes\n[^]*\n## Crew!\n\n(?:It rained for days\.\n\n)+$/)
  await newNote(page)
  await command(page, 'h')
  await expect(page.locator('.toast')).toHaveText('This note has no headings.')
  await page.goto('/log') // a log opens for writing, but not at a heading
  await page.locator('.row', { hasText: 'See' }).click()
  await page.keyboard.press('Control+e')
  await page.locator('article a').click()
  await expect(page.locator('article h2').first()).toBeFocused()
  await page.setViewportSize({ width: 560, height: 800 })
  await page.keyboard.press('Control+\\') // the list is in front of the page now
  await command(page, 'h')
  await page.keyboard.press('Enter')
  await expect(page.locator('article h2').first()).toBeInViewport()
  await page.goBack()
  await expect(page.locator('article')).toContainText('Fog')
  await page.keyboard.press('Control+\\')
  const thereAndBack = async (task: string) => {
    await command(page, 'x')
    await page.getByRole('dialog').getByRole('button', { name: task }).click()
    await expect(page.locator('aside')).toBeHidden()
    await page.goBack()
  }
  for (const name of [/^Logs/, /^Notes/]) {
    await page.getByRole('button', { name }).click()
    await thereAndBack('Splice')
    await expect(page.getByRole('button', { name, pressed: true })).toBeVisible()
    await expect(page.locator('.row[aria-current]')).toBeFocused() // the log that was open is behind the list again
  }
  await page.keyboard.press('?') // nobody reads what is behind the list
  await page.locator('.row', { hasText: 'Long' }).click()
  await page.keyboard.press('Control+e')
  await page.keyboard.press('Control+\\')
  await thereAndBack('Splice')
  await expect(page.locator('.row[aria-current]')).toBeFocused() // the task had the keys, and it is gone
  await page.keyboard.press('Enter')
  await page.keyboard.press('Control+End')
  await page.keyboard.type('\n- [ ] Ashore')
  for (const task of ['Splice', 'Ashore']) await thereAndBack(task)
  await page.keyboard.press('Backspace') // the keys go on where the caret was
  await expect(field(page)).toHaveValue(/Ashor$/)
  await newNote(page)
  await thereAndBack('Splice')
  await page.keyboard.type('Ahoy')
  await expect(field(page)).toHaveValue('Ahoy')
  await expect(status(page)).toHaveText('Synced') // the list of headings comes back if the note changes meanwhile

  const { page: small } = await harbor.onPhone('/note/Long.md')
  await expect(small.locator('article h1').first()).toBeVisible()
  await small.getByRole('button', { name: 'Commands' }).tap()
  await small.getByRole('button', { name: 'Go to a heading' }).tap()
  await expect(small.getByRole('combobox')).not.toBeFocused() // the keyboard would cover the list
  await small.getByRole('option', { name: 'Ropes' }).tap()
  await expect(small.locator('article h3')).toBeInViewport()
  await small.locator('article a', { hasText: 'Crew' }).tap()
  await expect(small.locator('article h3')).not.toBeInViewport()
  await small.goBack() // to where the jump began, and not to the list
  await expect(small.locator('article h3')).toBeInViewport()
  await expect(small.locator('article')).toBeFocused()
  await small.goBack()
  await expect(small.locator('article h1').first()).toBeInViewport()
  await small.getByRole('button', { name: 'Edit', exact: true }).tap()
  await small.locator('.md-heading', { hasText: 'Crew' }).evaluate(node => node.scrollIntoView())
  await small.getByRole('button', { name: 'Commands' }).tap()
  await small.getByRole('button', { name: 'Go to a heading' }).tap()
  await small.setViewportSize({ width: 760, height: 393 }) // turn the phone while choosing
  await expect(small.getByRole('option', { name: 'Crew', selected: true })).toBeInViewport({ ratio: 1 })
  await small.getByRole('combobox').tap()
  await small.setViewportSize({ width: 393, height: 380 }) // the keyboard opens for the search
  await small.getByRole('option', { name: 'Ropes' }).tap()
  await expect(field(small)).toBeFocused()
  await small.setViewportSize({ width: 393, height: 420 }) // and changes height for the note
  await small.evaluate(() => new Promise(requestAnimationFrame))
  await expect.poll(() => below(small.locator('.md-heading', { hasText: 'Ropes' }))).toBeCloseTo(16, -1)
  await small.keyboard.press('Enter')
  await small.keyboard.type('Coil')
  await expect(field(small)).toHaveValue(/\n### Ropes\nCoil\n/)
  await expect(status(small)).toHaveText('Synced')
  await small.setViewportSize(phone.viewport)
  await small.getByRole('button', { name: 'Commands' }).tap()
  await small.getByRole('button', { name: 'Open tasks' }).tap()
  const find = small.getByRole('dialog').getByRole('searchbox')
  await expect(find).not.toBeFocused()
  await find.tap()
  await find.fill('splice')
  await small.getByRole('dialog').getByRole('button', { name: /Splice/ }).tap()
  await expect(small.locator('article').getByRole('checkbox', { name: 'Splice' })).toBeInViewport()
})

test('the caret stays above the keyboard in a long note', async ({ harbor }) => {
  const path = 'Logs/2026-12-01-080000.md'
  harbor.write(path, Array.from({ length: 300 }, (_, i) => `${i ? '' : '- [ ] '}line ${i}`).join('\n') + '\n')
  const { page } = await harbor.onPhone()
  const inSight = (words = '') => page.evaluate(words => {
    const range = document.createRange()
    range.selectNodeContents(document.querySelector('.paint > :last-child')!)
    const all = document.createTreeWalker(document.querySelector('.paint')!, NodeFilter.SHOW_TEXT)
    for (let one; words && (one = all.nextNode());) if (one.textContent!.includes(words)) range.setStart(one, one.textContent!.indexOf(words)), range.setEnd(one, range.startOffset + words.length)
    const lines = range.getClientRects()
    const last = lines[lines.length - 1]
    return last.bottom < document.querySelector('.tools')!.getBoundingClientRect().top + 2 && last.top >= 0
  }, words)
  await expect.poll(() => inSight('line 299')).toBe(true) // the log can sync before it scrolls to the end
  const { x, y } = await middle(page, 'line 299')
  await page.touchscreen.tap(x, y)
  await expect(field(page)).toBeFocused()
  // A change came in while the phone was away. The keyboard opens before the first frame back.
  const frames = await holdFrames(page)
  harbor.write(path, harbor.read(path)!.replace('line 150', 'line 150 changed'))
  await wake(page)
  await expect(field(page)).toHaveValue(/line 150 changed/)
  for (const height of [600, 450, 330]) await page.setViewportSize({ width: 393, height }) // the keyboard opens
  await expect.poll(() => inSight('line 299')).toBe(true) // before the first letter
  await frames.evaluate(come => come())
  expect(await inSight('line 299')).toBe(true)
  await page.keyboard.press('Control+End')
  await page.keyboard.type('\nlast words\n- one')
  await expect.poll(inSight).toBe(true)
  await page.keyboard.press('Enter') // the app begins the next item, and the browser does not follow that
  await expect(field(page)).toHaveValue(/- one\n- $/)
  await expect.poll(inSight).toBe(true)
  await page.setViewportSize({ width: 393, height: 320 })
  await expect.poll(inSight).toBe(true)
  // A box that is ticked somewhere else does not lead back to it.
  const box = page.locator('.md-box')
  await box.scrollIntoViewIfNeeded()
  await box.tap()
  await expect(box).toHaveText('[x]')
  await expect(box).toBeInViewport()
  await page.getByRole('button', { name: 'Undo' }).tap()
  await expect(box).toHaveText('[ ]')
  await expect(box).toBeInViewport()
  // Lines that change places stay in sight.
  await page.keyboard.press('Control+Home')
  for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowDown')
  for (let i = 0; i < 40; i++) await page.keyboard.press('Alt+Shift+ArrowDown')
  await expect(field(page)).toHaveValue(/^line 3\n[^]*line 42\n- \[ \] line 0\nline 1\nline 2\nline 43\n/)
  await expect.poll(() => inSight('line 2\n')).toBe(true)
  for (let i = 0; i < 40; i++) await page.keyboard.press('Alt+Shift+ArrowUp')
  await expect(box).toBeInViewport()
})

test('nothing comes from another server, and the page allows nothing else', async ({ harbor }) => {
  writeSample(harbor.notes)
  const laptop = await harbor.device()
  const asked: string[] = []
  const refused: string[] = []
  laptop.context.on('request', request => asked.push(request.url()))
  laptop.page.on('console', message => { if (/Content Security Policy|Refused to/.test(message.text())) refused.push(message.text()) })
  const page = await laptop.signIn('/')
  await page.getByRole('button', { name: 'Settings' }).first().click()
  await page.getByRole('radio', { name: 'Dawn' }).check()
  await page.keyboard.press('Escape')
  await page.locator('.row', { hasText: 'Reading list' }).click()
  expect(asked.filter(url => !url.startsWith(harbor.url))).toEqual([])
  expect(refused).toEqual([])
})

test('names of files after [[, but not in Quick Log', async ({ harbor }) => {
  harbor.write('Pier.md', 'x\n')
  harbor.write('Old pier.md', 'x\n')
  harbor.write('assets/pier at dawn.png', 'x')
  harbor.write('assets/old/pier plan.pdf', 'x')
  const { go } = hold(harbor, '/api/files')
  const { laptop, page } = await harbor.signedIn()
  await laptop.readyOffline()
  const names = page.getByRole('option')
  await newNote(page)
  await page.keyboard.type('![[pier')
  await expect(names).toHaveText(['Pier', 'Old pier'])
  await page.keyboard.press('ArrowDown')
  go() // the files arrive while the list is there, and what was chosen stays
  await expect(names).toHaveText([/^pier (at dawn.png|plan.pdf)assets/, /^pier (at dawn.png|plan.pdf)assets/, 'Pier', 'Old pier'])
  await expect(page.getByRole('option', { selected: true })).toHaveText('Old pier')
  await page.keyboard.type(' at')
  await expect(names).toHaveText(['pier at dawn.pngassets'])
  await page.keyboard.press('Enter')
  await page.keyboard.type('\n[[pier')
  await expect(names.first()).toHaveText('Pier')
  await expect(names).toHaveCount(4)
  harbor.wire = 'cut' // they stay on this device
  await page.keyboard.type(' plan')
  await page.keyboard.press('Tab')
  await expect(field(page)).toHaveValue('![[pier at dawn.png]]\n[[pier plan.pdf]]')
  await page.reload()
  await expect(field(page)).toBeFocused()
  await page.keyboard.type('\n![[pier at')
  await expect(names).toHaveText(['pier at dawn.pngassets'])
  await page.keyboard.press('Escape')
  harbor.wire = 'fine'

  await laptop.smallWindows()
  await page.goto('/log?small')
  await page.locator('main').waitFor()
  let asked = 0
  harbor.before = path => { if (path === '/api/files') asked++ }
  await newNote(page)
  await page.keyboard.type('![[pier')
  const notes = ['Pier', 'Old pier', /^!\[\[pier at dawn/] // the log from before has it in its first line
  await expect(names).toHaveText(notes)
  await page.waitForTimeout(300)
  await expect(names).toHaveText(notes)
  expect(asked).toBe(0)
})

test('names after [[ that was typed before all notes were read', async ({ harbor }) => {
  harbor.write('Pier.md', 'x\n')
  const { page } = await harbor.signedIn()
  await page.keyboard.type('At the pier')
  await expect(status(page)).toHaveText('Synced')
  await holdNotes(page)
  await page.reload()
  await expect(field(page)).toHaveValue('At the pier')
  await field(page).press('Control+End')
  await page.keyboard.type(' [[pier')
  await expect(page.getByRole('option')).toHaveCount(0)
  await readAll(page)
  await expect(page.getByRole('option')).toHaveText(['Pier'])
  await page.keyboard.press('Enter')
  await expect(field(page)).toHaveValue('At the pier [[Pier]]')
})

test('Esc sends the note and closes the small window, and no other', async ({ harbor }) => {
  const laptop = await harbor.device()
  await laptop.smallWindows()
  harbor.write('Pier 2.md', 'x\n')
  const page = await laptop.signIn()
  await page.keyboard.press('Escape')
  // A page may close a window without a history: an app's own, or one that a page opened.
  const [small] = await Promise.all([page.waitForEvent('popup'), page.evaluate(() => void open('/log?small'))])
  await field(small).waitFor()
  await small.keyboard.press('Control+k')
  await small.keyboard.press('Escape') // only the menu
  await expect(small.getByRole('dialog')).toHaveCount(0)
  await small.keyboard.type('[[2')
  await expect(small.getByRole('option')).toHaveCount(1)
  await small.keyboard.press('Escape') // only the list
  await expect(small.getByRole('option')).toHaveCount(0)
  await small.keyboard.press('Control+a')
  await small.keyboard.type('buy milk')
  await Promise.all([small.waitForEvent('close'), small.keyboard.press('Escape').catch(() => {})]) // it may be gone before the key is
  await expect.poll(() => harbor.files().map(harbor.read, harbor)).toEqual(['buy milk\n', 'x\n'])
  await expect(page.locator('.row')).toContainText('buy milk')
})

test('from Quick Log to a full window with the same page', async ({ harbor }) => {
  harbor.write('Logs/2026-12-01-080000.md', 'an old entry\n')
  harbor.write('Pier.md', 'the pier\n')
  const laptop = await harbor.device()
  await laptop.smallWindows()
  const page = await laptop.signIn()
  const [small] = await Promise.all([page.waitForEvent('popup'), page.evaluate(() => void open('/log?small'))])
  const enlarge = async (small: Page, key: string) => {
    const [full] = await Promise.all([laptop.context.waitForEvent('page'), small.waitForEvent('close'), small.keyboard.down(key).catch(() => {})]) // it may be gone before the key is
    await full.locator('.app').waitFor()
    return full
  }
  await field(small).waitFor()
  await small.keyboard.press('Control+n')
  await small.keyboard.type('buy milk')
  await small.keyboard.down('Control')
  const full = await enlarge(small, 'o') // before a pause would have saved it
  await expect(field(full)).toHaveValue('buy milk')
  await expect(field(full)).toBeFocused()
  await full.keyboard.type(' and bread')
  await expect.poll(() => harbor.files().map(harbor.read, harbor)).toContain('buy milk and bread\n')
  await expect(full.getByRole('button', { name: 'Settings' }).first()).toBeVisible()
  await full.keyboard.press('Control+k')
  await expect(full.getByRole('dialog').getByRole('button', { name: 'Open in a full window' })).toHaveCount(0) // it is one

  // An older log stays the open one, a note is open to be read there, and nothing at all is a blank page.
  for (const [open, path] of [[async (small: Page) => { await small.locator('.row', { hasText: 'an old entry' }).click() }, 'Logs/2026-12-01-080000.md'],
    [async (small: Page) => { await small.getByRole('button', { name: /^Notes/ }).click(); await small.locator('.row', { hasText: 'Pier' }).click() }, 'Pier.md'],
    [async (small: Page) => { await small.keyboard.press('Control+n') }, 'New entry']] as const) {
    const [again] = await Promise.all([page.waitForEvent('popup'), page.evaluate(() => void window.open('/log?small'))])
    await field(again).waitFor()
    await open(again)
    await again.keyboard.press('Control+k')
    const other = await enlarge(again, 'w')
    await expect(other.locator('main > header .path')).toHaveText(path)
  }
})

test('from Quick Log to a full window with the same log, also if another window shows another one', async ({ harbor }) => {
  harbor.write('Logs/2026-12-01-080000.md', 'the harbor')
  harbor.write('Logs/2026-12-01-090000.md', 'something else')
  const laptop = await harbor.device()
  await laptop.smallWindows()
  const page = await laptop.signIn()
  // Clicking a log that was already selected would leave the other window's choice as the last one.
  await page.locator('.row', { hasText: 'the harbor' }).click()
  const [small] = await Promise.all([page.waitForEvent('popup'), page.evaluate(() => void window.open('/log?small'))])
  await small.locator('.row', { hasText: 'the harbor' }).click()
  await expect(field(small)).toHaveValue('the harbor')
  await page.bringToFront()
  await page.locator('.row', { hasText: 'something else' }).click()
  await expect(field(page)).toHaveValue('something else')
  expect(await page.evaluate(() => localStorage.getItem('logbook.open') === history.state?.id)).toBe(true)
  await small.bringToFront()
  const [full] = await Promise.all([laptop.context.waitForEvent('page'), small.keyboard.down('Control').then(() => small.keyboard.down('o')).catch(() => {})]) // it may be gone before the key is
  await expect(field(full)).toHaveValue('the harbor')
  await expect(field(full)).toBeFocused()
  await expect(full).toHaveURL(/\/log$/)
})

test('a link to a note that is not there yet can make it', async ({ harbor }) => {
  harbor.write('Projects/Harbor.md', 'Ask [[Crew]] about [[Tiles and colours#Blue]], [[Garden/Bees]] and [[a:b]].\n')
  harbor.write('Projects/Crew.md', 'They know.\n')
  harbor.write('Garden/Plan.md', 'Dig.\n')
  const { page } = await harbor.signedIn()
  const link = (name: string) => page.locator('article').getByRole('link', { name })
  const make = page.locator('.toast').getByRole('button', { name: 'Make it' })
  await page.goto('/note/Projects/Harbor.md')
  await expect(page.locator('article a.unmade')).toHaveText(['Tiles and colours > Blue', 'Garden/Bees', 'a:b'])
  await link('Tiles and colours').click()
  await expect(page.locator('.toast')).toContainText('There is no note called Tiles and colours.')
  await make.click()
  await expect(page.locator('main > header .path')).toHaveText('Projects/Tiles and colours.md')
  await expect(field(page)).toBeFocused()
  await page.keyboard.type('Blue.')
  await expect(status(page)).toHaveText('Synced')
  expect(harbor.read('Projects/Tiles and colours.md')).toBe('# Tiles and colours\n\nBlue.\n')

  // Back leads to the link, which looks like any other now.
  await page.goBack()
  await expect(page.locator('article a.unmade')).toHaveText(['Garden/Bees', 'a:b'])
  await link('Bees').click()
  await make.click()
  await expect(page.locator('main > header .path')).toHaveText('Garden/Bees.md')

  // Another program can be faster.
  harbor.write('Projects/Harbor.md', 'Line\n\n'.repeat(200) + 'Ask [[Sam]].\n\n' + 'Line\n\n'.repeat(200))
  await page.goto('/note/Projects/Harbor.md')
  await expect(link('Sam')).toHaveClass('unmade')
  await link('Sam').click()
  await page.locator('.toast').hover() // or it goes after 8 seconds
  harbor.write('Projects/Sam.md', 'I was here first.\n')
  await wake(page)
  await expect(link('Sam')).not.toHaveClass('unmade')
  await make.click()
  await expect(page.locator('article > p')).toHaveText(['I was here first.'])
  expect(harbor.read('Projects/Sam.md')).toBe('I was here first.\n')

  // Back leads to the link, and not to where the note was before that.
  await page.goBack()
  await expect(page.locator('main > header .path')).toHaveText('Projects/Harbor.md')
  await page.locator('article').evaluate(node => { node.scrollTop = node.scrollHeight })
  await page.keyboard.press('Control+e')
  await expect(field(page)).toBeFocused()
  await page.keyboard.press('Control+e')
  await expect(page.locator('article')).toBeVisible()
  rmSync(join(harbor.notes, 'Projects/Sam.md'))
  await wake(page)
  await expect(link('Sam')).toHaveClass('unmade')
  await link('Sam').click()
  const there = await page.locator('article').evaluate(node => node.scrollTop)
  await make.click()
  await expect(field(page)).toBeFocused()
  await page.goBack()
  await expect(link('Sam')).toBeInViewport()
  await expect.poll(() => page.locator('article').evaluate(node => node.scrollTop)).toBe(there)
})

test('chosen words in a log become a note, and a link takes their place', async ({ harbor }) => {
  const LOG = 'Logs/2026-12-01-080000.md'
  harbor.write(LOG, 'Fog until ten.\n\n## Fuel pump #2\n\nIt leaks. Order a seal.\n\nHome by six.\n')
  harbor.write('Old/Home by six.md', 'Years ago.\n')
  const { page } = await harbor.signedIn('/log')
  await expect(field(page)).toHaveValue(/^Fog/)
  await command(page, 'v')
  await expect(page.locator('.toast')).toHaveText('Choose the words first.')
  await field(page).evaluate((node: HTMLTextAreaElement) => node.setSelectionRange(node.value.indexOf('##'), node.value.indexOf('Home')))
  await command(page, 'v')
  await expect(field(page)).toHaveValue('Fog until ten.\n\n[[Fuel pump 2]]\n\nHome by six.')
  await page.locator('.toast').hover() // or it goes after 8 seconds
  await expect(status(page)).toHaveText('Synced')
  await expect.poll(() => harbor.files().map(path => harbor.read(path))).toEqual(['## Fuel pump #2\n\nIt leaks. Order a seal.\n', 'Fog until ten.\n\n[[Fuel pump 2]]\n\nHome by six.\n', 'Years ago.\n'])
  await page.keyboard.press('Control+z')
  await expect(field(page)).toHaveValue(/Order a seal/)
  await page.keyboard.press('Control+Shift+z')
  await page.getByRole('button', { name: 'Open it' }).click()
  await expect(page.locator('article h2').first()).toHaveText('Fuel pump #2')
  await page.goBack()
  await expect(field(page)).toHaveValue(/ten\.\n\n\[\[Fuel pump 2\]\]\n\nHome/)

  // A note in another folder has the name, and keeps the links to it. Then somebody else takes the next one while there
  // is no connection, and links to it. Both links still lead where they led.
  harbor.cut()
  await field(page).evaluate((node: HTMLTextAreaElement) => node.setSelectionRange(node.value.indexOf('Home'), node.value.length))
  await command(page, 'v')
  await expect(field(page)).toHaveValue(/\n\[\[Home by six-2\]\]$/)
  await page.getByRole('button', { name: 'Open it' }).click()
  await page.keyboard.press('Control+e')
  await field(page).press('Control+End')
  await page.keyboard.type('Rest.')
  await expect(status(page)).toHaveText('Saved on device')
  await command(page, 'u')
  await expect(page.locator('.toast')).toContainText('Pinned to the top')
  harbor.write('Home by six-2.md', 'Another home.\n')
  harbor.write(LOG, 'See [[Home by six-2]].\n' + harbor.read(LOG))
  harbor.wire = 'fine'
  await expect.poll(() => harbor.read(LOG)).toMatch(/^See \[\[Home by six-2\]\]\.\n[^]*\n\[\[Home by six-2-2\]\]\n$/)
  expect(harbor.read('Home by six-2-2.md')).toBe('Home by six.Rest.\n')
  await expect.poll(() => harbor.read('Pinned.md')).toContain('[[Home by six-2-2]]')
})

test('a copy of a note, to go on from', async ({ harbor }) => {
  harbor.write('Trips/Packing.md', '# Packing\n\n- [ ] Rope\n')
  harbor.write('Old/Packing-2.md', 'See [[Packing-2]]\n') // it keeps the links to it
  const { page } = await harbor.signedIn('/note/Trips/Packing.md')
  await command(page, 'c')
  await page.getByRole('button', { name: 'Cancel' }).click() // and there is none
  await command(page, 'c')
  await expect(page.getByLabel('Folder and name')).toHaveValue('Trips/Packing-3')
  await page.keyboard.type('Island') // over the name, and the folder stays
  await page.keyboard.press('Enter')
  await expect(page.locator('main > header .path')).toHaveText('Trips/Island.md')
  await expect.poll(() => harbor.files().map(path => [path, harbor.read(path)])).toEqual([['Old/Packing-2.md', 'See [[Packing-2]]\n'], ...['Trips/Island.md', 'Trips/Packing.md'].map(path => [path, '# Packing\n\n- [ ] Rope\n'])])
})

/** Where the middle of these words is while the note is edited. The field lies over a painted copy, and only that can tell. */
const middle = (page: Page, words: string) => page.locator('.paint').evaluate((paint, words) => {
  const walk = document.createTreeWalker(paint, NodeFilter.SHOW_TEXT)
  while (!walk.nextNode()!.nodeValue!.includes(words)) { /* on */ }
  const range = document.createRange()
  range.setStart(walk.currentNode, walk.currentNode.nodeValue!.indexOf(words))
  range.setEnd(walk.currentNode, range.startOffset + words.length)
  const box = range.getBoundingClientRect()
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}, words)

test('Back from a link keeps the passage in the editor', async ({ harbor }) => {
  const lines = 'At the harbor after sunset.\n'.repeat(180)
  harbor.write('Route.md', lines + 'Meet [[Crew]] at [Pier](Pier.md)\n' + lines)
  harbor.write('Crew.md', 'On the boat.\n')
  harbor.write('Pier.md', 'Ashore.\n')
  const { promise: held, resolve: go } = Promise.withResolvers<void>()
  harbor.before = path => { if (/assets\/preview-.*\.js/.test(path)) return held }
  const { page } = await harbor.signedIn('/note/Route.md')
  await expect(page.locator('article')).toBeVisible()
  await page.keyboard.press('Control+e')
  const link = page.locator('.paint .md-link').first()
  await link.evaluate(node => node.scrollIntoView({ block: 'center' }))
  await expect(link).toBeInViewport()
  // Before the preview arrives, only the last link counts, also for Back.
  await page.keyboard.down('Control')
  for (const name of ['Pier', 'Crew']) {
    const { x, y } = await middle(page, name)
    await page.mouse.click(x, y)
  }
  await page.keyboard.up('Control')
  go()
  await expect(page.locator('article > p')).toHaveText('On the boat.')
  await page.goBack()
  await expect(field(page)).toBeFocused()
  await expect(link).toBeInViewport()
})

test('links open with Ctrl and a click', async ({ harbor }) => {
  harbor.write('Logs/2026-12-01-080000.md', 'Ask **[[Crew#Night watch|the crew]]** at 2 + 2 = \nor [the pier](../Pier.md), see https://a.example/pier_(old).\n`[[Crew]]` [[Nobody]] ![[plan.txt]]\n[our news](news) and [weather](https://a.example/weather)\n[](nowhere) [[Crew]]\n')
  harbor.write('Crew.md', '# Crew\n' + '\nSam\n'.repeat(80) + '\n## Night watch\n\nInes, with [[Pier]]\n' + '\nBo\n'.repeat(80))
  harbor.write('Pier.md', 'the pier\n')
  harbor.write('plan.txt', 'x')
  const laptop = await harbor.device()
  await laptop.context.route('https://a.example/**', route => route.fulfill({ body: 'a website' }))
  const page = await laptop.signIn()
  const path = page.locator('main > header .path')
  const read = page.locator('article')
  const press = async (words: string, options: { ctrl: boolean } = { ctrl: true }) => {
    const { x, y } = await middle(page, words)
    if (options.ctrl) await page.keyboard.down('Control')
    await page.mouse.click(x, y)
    if (options.ctrl) await page.keyboard.up('Control')
  }
  const back = async () => { await page.goto('/log'); await page.locator('.row').first().click(); await expect(field(page)).toBeVisible() }

  // A click alone, and one on what is no link, only move the caret.
  await press('the crew', { ctrl: false })
  await press('Ask')
  await press('[[Crew]]')
  await press('our news') // it leads nowhere, and the link after it is another one
  await press('nowhere')
  await page.waitForTimeout(200)
  expect(laptop.context.pages()).toHaveLength(1)
  await expect(field(page)).toBeFocused()

  await press('the crew')
  await expect(path).toHaveText('Crew.md')
  await expect(read.getByRole('heading', { name: 'Night watch' })).toBeInViewport()
  await back()
  await press('the pier')
  await expect(path).toHaveText('Pier.md')
  await expect(read.locator('> p')).toHaveText(['the pier'])
  await back()
  await press('Nobody')
  await expect(page.getByText('There is no note called Nobody.')).toBeVisible()
  const [site] = await Promise.all([laptop.context.waitForEvent('page'), press('a.example')])
  await expect(site).toHaveURL('https://a.example/pier_(old)')
  await site.close()
  const [file] = await Promise.all([page.waitForEvent('download'), press('plan.txt')])
  expect(file.suggestedFilename()).toBe('plan.txt')

  // In the preview a click is enough. With Ctrl or the middle button, the note gets a window of its own.
  await page.goto('/note/Pier.md')
  await expect(read.locator('> p')).toHaveText(['the pier'])
  await page.goto('/note/Crew.md')
  for (const how of [{ modifiers: ['Control' as const] }, { button: 'middle' as const }]) {
    const [other] = await Promise.all([laptop.context.waitForEvent('page'), read.getByRole('link', { name: 'Pier' }).click(how)])
    await expect(other.locator('main > header .path')).toHaveText('Pier.md')
    await expect(path).toHaveText('Crew.md')
    await other.close()
  }
})

test('a link to a place in a note leads there in a window of its own too', async ({ harbor }) => {
  harbor.write('Home.md', 'See [[Crew#South#Night watch: 100%]] or [[Crew#West#Night watch|the west]]\n')
  harbor.write('Crew.md', '# North\n## Night watch: 100%\n' + '\nSam\n'.repeat(80) + '\n# South\n## Pier\n### Night watch: 100%\n\nInes\n' + '\nBo\n'.repeat(80))
  const { laptop, page } = await harbor.signedIn('/note/Home.md')
  const [other] = await Promise.all([laptop.context.waitForEvent('page'), page.locator('article').getByRole('link').first().click({ modifiers: ['Control'] })])
  await expect(other.getByRole('heading', { name: 'Night watch' }).last()).toBeInViewport()
  expect(new URL(other.url()).hash).toBe('') // a reload does not go there again
  await page.getByRole('link', { name: 'the west' }).click()
  await expect(page.locator('.toast')).toHaveText('There is no heading called West > Night watch in this note.')
})

test('the settings have a section for each thing, and Esc goes one step back', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  const tab = (name: string) => page.getByRole('tab', { name })
  await page.keyboard.press('Control+,')
  await expect(tab('General')).toBeFocused()
  await expect(page.getByRole('button', { name: 'Sign out…' })).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('tabpanel', { name: 'Capture' })).toContainText('Quick Log')
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('tabpanel', { name: 'Files' })).toContainText('There are no files yet.')
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowUp')
  await expect(page.getByRole('tabpanel', { name: 'Passkeys' })).toContainText('There is no passkey yet.')
  await tab('Agents').click()
  await page.getByRole('button', { name: 'Add an agent…' }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Add an agent…' })).toBeVisible()
  await page.keyboard.press('Escape')
  // At once, the keys are for the note again, and a command can open one section.
  await command(page, 'r')
  await expect(page.getByRole('tabpanel', { name: 'Trash' })).toContainText('The trash is empty.')
  await page.keyboard.press('Escape')
  await page.keyboard.type('on in the note')
  await expect(field(page)).toHaveValue('on in the note')
})

test('Esc waits for the key of a new agent, and closing the settings leaves none behind', async ({ harbor }) => {
  const { page } = await harbor.signedIn()
  await page.keyboard.press('Control+,')
  await page.getByRole('tab', { name: 'Agents' }).click()
  await page.getByRole('button', { name: 'Add an agent…' }).click()
  await page.getByLabel('Name', { exact: true }).fill('pilot')
  await page.getByRole('radio', { name: 'All notes' }).check()
  await page.getByLabel('Your access key').fill(harbor.key)
  const { go } = hold(harbor, '/api/agents')
  await page.keyboard.press('Enter')
  for (let i = 0; i < 4; i++) await page.keyboard.press('Escape') // it is shown only once
  await expect(page.getByRole('heading', { name: 'Add an agent' })).toBeVisible()
  await page.getByRole('button', { name: 'Close' }).click()
  await expect(page.locator('dialog')).toHaveCount(0)
  const answer = page.waitForResponse(one => one.url().endsWith('/api/agents') && one.request().method() === 'POST')
  go()
  const { key } = await (await answer).json()
  await page.keyboard.type('on in the note')
  await expect(field(page)).toHaveValue('on in the note')
  expect(await page.content()).not.toContain(key)
  await page.keyboard.press('Control+,')
  await expect(page.getByRole('tab', { name: 'General' })).toBeFocused()
})

test('Quick Log writes only logs, and the notes can be read in it', async ({ harbor }) => {
  harbor.write('Projects/Harbor.md', '# Harbor\n\n- [ ] Paint the pier\n')
  harbor.write('Projects/Blank.md', '')
  harbor.write('Logs/2026-12-01-080000.md', 'an entry\n')
  const laptop = await harbor.device()
  await laptop.smallWindows()
  const page = await laptop.signIn('/log?small')
  const row = (name: string) => page.locator('.row').filter({ hasText: name })
  const toast = page.locator('.toast')
  const read = page.locator('article')
  const logs = () => harbor.files().filter(path => path.startsWith('Logs/')).map(harbor.read, harbor).sort()
  await page.getByRole('button', { name: /^Notes/ }).click()
  await row('Projects').click()
  await row('Harbor').click()

  // Nothing that edits a note does it here.
  for (const attempt of [
    () => page.keyboard.press('Control+e'), () => page.keyboard.press('Enter'), () => read.getByText('Paint').dblclick(),
    () => page.getByRole('button', { name: 'Edit', exact: true }).click(), () => read.getByRole('checkbox').click(),
  ]) {
    await attempt()
    await expect(toast).toContainText('You can only edit logs here.')
    await expect(field(page)).toBeHidden()
    await expect(read.getByRole('checkbox')).not.toBeChecked()
  }
  await page.keyboard.press('F2')
  await row('Harbor').press('F2')
  await row('Harbor').click({ button: 'right' })
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('[draggable=true]')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Actions for|^New folder/ })).toHaveCount(0)
  // This is all there is. What is new stays out until it is added here on purpose.
  await expect(page.locator('.app button:enabled:visible:not(.row)')).toHaveText(['', /^Logs/, /^Notes/, '', '', '', ''])
  expect(await page.locator('.app button[aria-label]:visible:not(.row)').evaluateAll(all => all.map(one => one.ariaLabel))).toEqual(['New note', 'Latest first', 'Hide or show the list', 'Edit', 'Commands'])
  await page.keyboard.press('Control+k')
  await expect(page.getByRole('dialog').getByRole('button')).toHaveText([/New log entry/, /Search/, /Find by tag/, /Edit/, /Show the logs/, /Latest first/, /Hide or show the list/, /Open in a full window/])
  await page.keyboard.press('Escape')
  for (const key of ['Control+,', 'Control+Shift+s', 'Delete']) await page.keyboard.press(key)
  await row('Harbor').press('Delete')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await row('Blank').click() // an entry without text would go to the trash when it is left

  // A new one is a log, also after a look at a folder.
  await page.keyboard.press('Control+n')
  await page.clock.install()
  await page.keyboard.type('from a note')
  await page.clock.fastForward(AUTOSAVE)
  await expect.poll(logs).toEqual(['an entry\n', 'from a note\n'])
  await page.keyboard.press('Control+n')
  await page.getByRole('button', { name: /^Notes/ }).click()
  await row('Projects').click()
  await row('Projects').click()
  await expect(page.locator('.path')).toHaveText('New entry')
  await field(page).fill('from a folder')
  await page.clock.fastForward(AUTOSAVE)
  await expect.poll(logs).toEqual(['an entry\n', 'from a folder\n', 'from a note\n'])
  // So is a file that is added while a note is open. A reload changes nothing.
  await row('Harbor').click()
  await page.reload()
  await expect(read).toContainText('Paint the pier')
  await page.locator('input[type=file]').setInputFiles({ name: 'pier.txt', mimeType: 'text/plain', buffer: Buffer.from('x') })
  await expect.poll(() => logs().filter(text => text!.includes('pier'))).toHaveLength(1)
  expect(harbor.read('Projects/Harbor.md')).toBe('# Harbor\n\n- [ ] Paint the pier\n')
  expect(harbor.files().filter(path => /^Projects|^trash/.test(path))).toEqual(['Projects/Blank.md', 'Projects/Harbor.md'])

  // The way to a window that can edit it.
  await page.getByRole('button', { name: /^Notes/ }).click()
  await row('Harbor').click()
  await page.keyboard.press('Control+e')
  const [full] = await Promise.all([laptop.context.waitForEvent('page'), toast.getByRole('button', { name: 'Open in a full window' }).click()])
  await full.locator('article').waitFor()
  await full.keyboard.press('Control+e')
  await full.keyboard.press('Control+End')
  await full.keyboard.type('and the lamp')
  await expect.poll(() => harbor.read('Projects/Harbor.md')).toContain('and the lamp')
})

test('Quick Log leads to the notes that a note is linked from', async ({ harbor }) => {
  harbor.write('Crew.md', 'They row.\n')
  harbor.write('Plan.md', 'Ask [[Crew]] first.\n')
  harbor.write('Logs/2026-12-01-080000.md', 'Met [[Crew]]\n')
  const laptop = await harbor.device()
  await laptop.smallWindows()
  const page = await laptop.signIn('/log?small')
  const links = page.getByRole('region', { name: 'Linked from' }).getByRole('link')
  const path = page.locator('main > header .path')
  await page.getByRole('button', { name: /^Notes/ }).click()
  await page.locator('.row', { hasText: 'Crew' }).last().click()
  await expect(links).toHaveCount(2)
  await links.filter({ hasText: 'Plan' }).click()
  await expect(path).toHaveText('Plan.md')
  await page.goBack()
  await links.filter({ hasText: 'Met' }).click()
  await expect(path).toHaveText('Logs/2026-12-01-080000.md')
  await expect(page.locator('.toast')).toHaveCount(0)
})

test('Quick Log changes no folder and no note, also below Logs and while a file is added', async ({ harbor }) => {
  harbor.write('Logs/Old/one.md', 'old\n')
  harbor.write('Pier.md', 'the pier\n')
  const laptop = await harbor.device()
  await laptop.smallWindows()
  const page = await laptop.signIn('/log?small')
  const read = await holdFile(page)
  await page.getByRole('button', { name: /^Notes/ }).click()
  const row = (name: string) => page.locator('.row').filter({ hasText: name })
  await row('Logs').click()
  await row('Old').click({ button: 'right' })
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Actions for/ })).toHaveCount(0)
  await row('Pier').click()
  await page.locator('input[type=file]').setInputFiles({ name: 'lamp.txt', mimeType: 'text/plain', buffer: Buffer.from('x') })
  await expect(field(page)).toBeVisible()
  await page.getByRole('button', { name: /^Notes/ }).click()
  await row('Pier').click()
  await expect(page.locator('main > header .path')).toHaveText('Pier.md')
  await read()
  await expect.poll(() => harbor.files().filter(path => /^Logs\/2/.test(path)).map(harbor.read, harbor)).toEqual([expect.stringContaining('lamp')])
  expect(harbor.read('Pier.md')).toBe('the pier\n')
})

test('a log that is moved while it is open in Quick Log can only be read there', async ({ harbor }) => {
  harbor.write('Logs/2026-12-01-080000.md', 'an entry\n')
  harbor.write('Logs/2026-12-02-080000.md', 'another\n')
  const laptop = await harbor.device()
  await laptop.smallWindows()
  const page = await laptop.signIn('/log?small')
  const row = (name: string) => page.locator('.row').filter({ hasText: name })
  const move = async (from: string, to: string) => {
    mkdirSync(join(harbor.notes, 'Work'), { recursive: true })
    renameSync(join(harbor.notes, from), join(harbor.notes, to))
    await wake(page)
    await expect(page.locator('.path')).toHaveText(to)
  }
  await row('an entry').click()
  await field(page).focus()
  await move('Logs/2026-12-01-080000.md', 'Work/plan.md')
  await expect(field(page)).toBeHidden()
  await page.keyboard.type('more')

  await row('another').click()
  const read = await holdFile(page)
  await page.locator('input[type=file]').setInputFiles({ name: 'lamp.txt', mimeType: 'text/plain', buffer: Buffer.from('x') })
  await move('Logs/2026-12-02-080000.md', 'Work/other.md')
  await page.keyboard.press('Control+n')
  await read()
  await expect.poll(() => harbor.files().filter(path => path.startsWith('Logs/')).map(harbor.read, harbor)).toEqual([expect.stringContaining('lamp')])
  expect(harbor.read('Work/plan.md')).toBe('an entry\n')
  expect(harbor.read('Work/other.md')).toBe('another\n')
})

test('notes open to be read, and logs to be written', async ({ harbor }) => {
  harbor.write('Logs/2026-12-01-080000.md', 'an entry\n')
  harbor.write('Pier.md', '# Pier\n\n![[Boats]]\n\n![Boats](Trip(2)/Boats-1.png)\n\n[[Boats-2.png]]\n\n[Photo](Trip(2)/Boats-3.png "Boats") [Photo]( <Trip 2/Boats 4.png> )\n\nThe [old pier](https://example.com/pier) and the **pier** at dawn\nBoats are near.\n\n1. 1 lamp per boat\n' + '\nMore words.\n'.repeat(80) + '\nThe last pier has a lamp.\n')
  harbor.write('Boats.md', 'Two boats\n')
  const { page } = await harbor.signedIn()
  const read = page.locator('article')
  await expect(field(page)).toBeFocused()
  await page.locator('.row', { hasText: 'an entry' }).click()
  await page.keyboard.type('? Do we') // no command, and the first letter is there too
  await expect(field(page)).toHaveValue('an entry? Do we')
  await page.locator('.row', { hasText: 'an entry' }).click()
  await page.getByRole('button', { name: /^Notes/ }).click()
  await page.keyboard.type(' all') // the row does not take the space
  await expect(field(page)).toHaveValue('an entry? Do we all')
  await page.locator('.row', { hasText: 'Pier' }).click()
  await expect(read.locator('h1')).toHaveText('Pier')
  await expect(field(page)).toBeHidden()

  // Its words are found in the text, whatever markup there is around them.
  const caret = () => field(page).evaluate((one: HTMLTextAreaElement) => one.value.slice(0, one.selectionStart).split('\n').pop() + '|' + one.value.slice(one.selectionStart).split('\n')[0])
  await read.locator('strong').dblclick({ position: { x: 1, y: 8 } })
  await expect(field(page)).toBeFocused()
  expect(await caret()).toBe('The [old pier](https://example.com/pier) and the **|pier** at dawn')
  await page.keyboard.press('Escape')
  const near = read.locator('p', { hasText: 'Boats are near' })
  await near.dblclick({ position: { x: 1, y: (await near.boundingBox())!.height - 8 } })
  expect(await caret()).toBe('|Boats are near.')
  await page.keyboard.press('Escape')
  await read.locator('li').dblclick({ position: { x: 1, y: 8 } })
  expect(await caret()).toBe('1. |1 lamp per boat')
  await page.keyboard.press('Escape')
  const last = read.getByText('The last pier')
  await last.scrollIntoViewIfNeeded()
  const { x, y, height } = (await last.boundingBox())!
  await page.mouse.dblclick(x + 2, y + height / 2)
  expect(await caret()).toBe('|The last pier has a lamp.')
  expect(Math.abs((await middle(page, 'The last pier')).y - y - height / 2)).toBeLessThan(8) // it did not move on the screen
  await page.keyboard.type('Now: ')
  await expect(status(page)).toHaveText('Synced')

  // Along the list every note is there to be read. Enter goes into it, and then edits it.
  await page.locator('.row', { hasText: 'Pier' }).click()
  await page.keyboard.press('ArrowUp')
  await expect(read.locator('p').first()).toHaveText('Two boats')
  await page.keyboard.type('Rain? Do') // it takes no words, and none of them is a command
  await page.keyboard.press('Enter')
  await expect(read).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.type('Hull: ')
  await expect(field(page)).toHaveValue('Hull: Two boats')
  await page.keyboard.press('Control+e')
  await page.keyboard.press('Enter')
  await expect(field(page)).toBeFocused()
  await expect(field(page)).toHaveValue('Hull: Two boats')
  await page.getByRole('button', { name: /^Logs/ }).first().click()
  await page.locator('.row', { hasText: 'an entry' }).click()
  await page.keyboard.press('Delete') // the row still has the keys
  await page.getByRole('button', { name: 'Undo' }).click()
  await page.locator('.row', { hasText: 'an entry' }).click()
  await page.keyboard.type(' need coats?')
  await expect(field(page)).toHaveValue('an entry? Do we all need coats?')
  const coats = await middle(page, 'coats'), need = await middle(page, 'need'), search = page.getByRole('searchbox'), { x: left, y: top } = (await search.boundingBox())!
  const drag = async (x: number, y: number) => {
    await page.mouse.dblclick(coats.x, coats.y)
    await page.mouse.down()
    await page.mouse.move(x, y, { steps: 4 })
    await page.mouse.up()
  }
  await drag(need.x, need.y)
  await expect(field(page)).toHaveValue(/^an entry\? Do we all n\w*coats\w* ?\?$/)
  await page.keyboard.press('Control+z')
  await expect(field(page)).toHaveValue('an entry? Do we all need coats?') // and not only half of it
  await drag(left + 40, top + 10)
  await expect(search).toHaveValue('coats')
  await expect(field(page)).toHaveValue('an entry? Do we all need coats?') // the browser alone would take them out
  await page.setViewportSize({ width: 560, height: 800 })
  await expect(page.locator('.app')).toHaveAttribute('data-show', 'list')
  await expect(search).toBeFocused() // the next letter still belongs in the search
  await page.keyboard.press('Control+\\')
  await expect(field(page)).toBeFocused()
  await page.keyboard.press('Control+\\')
  await page.keyboard.type('Boots? Do') // the list was in front of it
  await expect(field(page)).toHaveValue(/Boots\? Do/)
})

test('open tasks wait for a search or a refresh after an agent writes', async ({ harbor }) => {
  harbor.write('Print.md', '# Plans for the summer trip to the east coast\n\n- [ ] Check the proof\n')
  harbor.write('Home.md', '- [ ] Call Sam\n')
  const { page } = await harbor.signedIn()
  const pilot = harbor.agent('pilot')
  await page.setViewportSize({ width: 412, height: 780 })
  await command(page, 'x')
  const list = page.getByRole('dialog'), find = list.getByRole('searchbox')
  const refresh = list.getByRole('button', { name: /Refresh/ })
  const sam = list.getByRole('checkbox', { name: 'Call Sam' })
  await page.clock.install()
  await sam.check()
  await list.locator('.toast').hover() // or it goes after 8 seconds
  await page.clock.fastForward(AUTOSAVE)
  await expect(page.locator('.sync')).toHaveText('Synced')
  await expect(refresh).toHaveCount(0)
  const proof = list.getByRole('checkbox', { name: 'Check the proof' }), before = await proof.boundingBox()
  await harbor.use(pilot, 'edit', { path: 'Print.md', append: '- [ ] Call the printer\n' })
  await wake(page) // it would hear of it late, as its clock went back when the test installed its own
  await expect(refresh).toBeVisible()
  await expect(proof).toBeDisabled()
  expect((await proof.boundingBox())!.y).toBe(before!.y)
  await expect(list.getByText('Call the printer')).toHaveCount(0)
  await find.fill('printer')
  await expect(list.getByText('Call the printer')).toBeVisible()
  await expect(refresh).toHaveCount(0)
  await find.press('Escape')
  await expect(sam).toBeChecked()
  await page.keyboard.press('Control+z')
  await expect(sam).not.toBeChecked()
  await page.clock.fastForward(AUTOSAVE)
  await expect(page.locator('.sync')).toHaveText('Synced')
  const empty = list.locator('#task-list').getByRole('status')
  await expect(empty).toBeEmpty()
  await find.fill('paper')
  await expect(empty).toHaveText('No matching tasks.')
  await harbor.use(pilot, 'write', { path: 'Orders.md', text: '- [ ] Buy paper\n' })
  await expect(refresh).toBeVisible()
  await find.press('Shift+Tab')
  await page.keyboard.press('Shift+Tab')
  await expect(refresh).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(find).toBeFocused()
  const paper = list.getByRole('checkbox')
  await expect(paper).toHaveAccessibleName('Buy paper')
  await expect(empty).toBeEmpty()

  // A new note with the same words may only look like a move. Neither a tick nor Undo belongs there.
  await paper.check()
  await list.locator('.toast').hover()
  const bought = '- [x] Buy paper\n'
  await page.clock.fastForward(AUTOSAVE)
  await expect.poll(() => harbor.read('Orders.md')).toBe(bought)
  await expect(page.locator('.sync')).toHaveText('Synced')
  renameSync(join(harbor.notes, 'Orders.md'), join(harbor.notes, 'Supplies.md'))
  await wake(page)
  await expect(refresh).toBeVisible()
  await expect(paper).toBeDisabled()
  await page.keyboard.press('Control+z')
  await expect(list.locator('.toast')).toHaveText('This note changed.')
  expect(harbor.read('Supplies.md')).toBe(bought)
})

test('open tasks keep the last box under a finger when Undo appears', async ({ harbor }) => {
  const tasks = '- [ ] Pack the bags\n'.repeat(99) + '- [ ] ' + 'Water '.repeat(320) + '\n- [ ] Feed the cat\n- [ ] Lock the door\n'
  harbor.write('Trip.md', tasks)
  const { page } = await harbor.onPhone('/note/Trip.md')
  await page.getByRole('button', { name: 'Commands' }).tap()
  await page.getByRole('button', { name: 'Open tasks' }).tap()
  const dialog = page.getByRole('dialog', { name: 'Open tasks' })
  const last = dialog.getByRole('checkbox', { name: 'Lock the door' })
  const find = dialog.getByRole('searchbox'), picked = dialog.locator('.picked')
  await find.tap()
  // The hundredth task is too tall to bring the end of the page into view.
  for (let i = 0; i < 101; i++) await page.keyboard.press('ArrowDown')
  await expect(picked).toHaveText('Lock the door')
  await page.keyboard.press('ArrowDown') // back to the first before scrolling by hand
  await last.scrollIntoViewIfNeeded()
  const { x, y, width, height } = (await last.boundingBox())!
  const tap = () => page.touchscreen.tap(x + width / 2, y + height / 2)
  await page.clock.install()
  await tap()
  await expect(last).toBeChecked()
  await expect(dialog.getByRole('button', { name: 'Undo' })).toBeVisible()
  await page.clock.fastForward(AUTOSAVE)
  await expect.poll(() => harbor.read('Trip.md')).toContain('[x] Lock the door')
  await tap()
  await expect(last).toBeInViewport()
  await expect(last).not.toBeChecked()
  await page.clock.fastForward(AUTOSAVE)
  await expect.poll(() => harbor.read('Trip.md')).toBe(tasks)

  await find.tap()
  await expect(last).toBeInViewport() // The keyboard alone leaves the list where it is.

  // The arrow keys choose the last task. Larger text leaves less room for it.
  await find.fill('the') // still more than a page, without the tall task
  await find.press('ArrowUp')
  await expect(picked).toHaveText('Lock the door')
  await page.evaluate(() => { document.documentElement.style.fontSize = '20px' })
  await expect(last).toBeInViewport({ ratio: 1 })

  // Once scrolled away, it stays away when the landscape keyboard comes up.
  await dialog.locator('#task-list').evaluate(list => { list.scrollTop -= 100 })
  await expect(last).not.toBeInViewport()
  await page.setViewportSize({ width: 760, height: 220 })
  await expect(last).not.toBeInViewport()
  await find.fill('Lock')
  await expect(last).toBeInViewport({ ratio: 1 })
  await last.tap()
  await expect(last).toBeChecked()
  await dialog.getByRole('button', { name: 'Undo' }).tap()
  await expect(last).not.toBeChecked()
  await dialog.getByRole('button', { name: 'Close' }).tap()
  await expect(dialog).toHaveCount(0)
})

test('open tasks, tick, undo and go to the line by keyboard alone', async ({ harbor }) => {
  const path = 'Home.md', text = '- [ ] Call Sam\r\n' + 'Paint the porch.\r\n'.repeat(80) + '\r\n- [ ] Order the lamps\r\n'
  harbor.write('Wide.md', '|a'.repeat(400) + '|\n' + '|-'.repeat(400) + '|\n' + '|\n'.repeat(300) + '\n- [ ] Far away\n') // too much for a page
  const boxes = '# Tickets\n\n## Mainland\n- [ ] Confirm deposit\n' + '- [ ] Pack\n'.repeat(148) + '\n## Island\n- [ ] Confirm deposit\n'
  harbor.write('Boxes.md', boxes)
  for (const [i, name] of ['Wide.md', 'Boxes.md'].entries()) utimesSync(join(harbor.notes, name), i, i)
  harbor.write(path, text)
  harbor.write('Logs/Morning.md', 'Take the dog out.\n')
  const { page } = await harbor.signedIn()
  const dialog = page.getByRole('dialog', { name: 'Open tasks' })
  const task = dialog.getByRole('checkbox', { name: 'Call Sam' })
  const find = dialog.getByRole('searchbox')
  const open = async () => { await command(page, 'x'); await expect(find).toBeFocused() }
  await open()
  await page.keyboard.press('Tab')
  await expect(task).toBeFocused()
  await page.clock.install()
  await page.keyboard.press('Space')
  await dialog.locator('.toast').hover() // or it goes after 8 seconds
  await page.clock.fastForward(AUTOSAVE)
  await expect.poll(() => harbor.read(path)).toBe(text.replace('[ ]', '[x]'))
  await expect(task).toBeChecked()
  await page.keyboard.press('Control+z')
  await page.clock.fastForward(AUTOSAVE)
  await expect.poll(() => harbor.read(path)).toBe(text)
  await expect(task).not.toBeChecked()
  for (const [tabs, name] of [[3, 'Order the lamps'], [2, 'Call Sam']] as const) { // far down, and up to the first line again
    for (let i = 0; i < tabs; i++) await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await expect(dialog).toBeHidden()
    const box = page.locator('article').getByRole('checkbox', { name })
    await expect(box).toBeInViewport()
    await expect(box).toBeFocused()
    await page.keyboard.press('Control+e')
    await expect(field(page)).toBeFocused()
    expect(await field(page).evaluate((one: HTMLTextAreaElement) => one.value.slice(0, one.selectionStart).split('\n').pop())).toBe('- [ ] ' + name)
    await open()
  }
  const all = dialog.getByRole('checkbox')
  for (const count of [102, 152]) { // of a long note only the first ones, until somebody goes there
    await expect(all).toHaveCount(count)
    await all.last().scrollIntoViewIfNeeded()
  }
  await dialog.getByRole('button', { name: 'Far away' }).click()
  await expect(field(page)).toBeFocused()
  expect(await field(page).evaluate((node: HTMLTextAreaElement) => node.value.slice(node.selectionStart))).toBe('- [ ] Far away')

  await open()
  await page.keyboard.type('BOX "confirm deposit"')
  await expect(all).toHaveCount(2)
  await expect(dialog.getByRole('button', { name: 'Confirm deposit Island' })).toBeVisible()
  await page.keyboard.type(' island')
  await all.check()
  await page.clock.fastForward(AUTOSAVE)
  await expect.poll(() => harbor.read('Boxes.md')).toBe(boxes.replace('Island\n- [ ]', 'Island\n- [x]'))
  await page.keyboard.press('Escape')
  await expect(find).toHaveValue('')
  await page.keyboard.type('deposit')
  await expect(all.last()).toBeChecked()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(page.locator('article input').last()).toBeFocused()
  await open()
  await find.fill('deposit')
  await expect(all).toHaveCount(1)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
})
