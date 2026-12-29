<!-- A plain text field with a painted copy of its text behind it. The field does
     the typing, the keyboard and the selection, and its own letters are
     transparent. The copy has the same letters in the same places, in color.
     Based on the notes editor in Starbay Pilot. MIT License. -->
<script lang="ts">
  import { tick, untrack } from 'svelte'
  import { clipping } from './lib/clip.ts'
  import { caretIn, chosenIn, ends, merged, placeIn } from './lib/diff.ts'
  import { reveal, unnamed, type Hit } from './lib/hits.ts'
  import { held, pressed } from './lib/keys.ts'
  import { after, blocks, continueList, insertLinks, isListLine, linkAt, paint, shiftLines, toggleBullet, toggleMarker, toggleTask, typedBox, type Block, type Change } from './lib/markdown.ts'
  import { textOf } from './lib/model.ts'
  import { putName, ROWS, typedName, type Name } from './lib/names.ts'
  import { markdown } from './lib/paste.ts'
  import type { Store } from './lib/store.ts'
  import { frontMatter, isBlank, wordAt, type Sight } from './lib/text.ts'
  import { commitEdit, lineAnswer } from './vendor/calc.js'

  interface Props {
    /** The open note. Null is the blank page. */
    id: string | null
    text: string
    atEnd: boolean
    hidden: boolean
    /** It says which note has this text now. */
    oninput: (text: string) => string | null
    onfiles: (files: File[]) => void
    /** A link was pressed. The rest of its line comes along. */
    onlink: (text: string, after: string) => void
    /** After this many milliseconds, changes that leave the word alone can come in. */
    oncompose: (wait: number, interrupts?: (text: string) => boolean) => void
    /** Undo has nothing more, or somebody else changed the same lines since. */
    onstuck: (foreign: boolean) => void
    /** The names that fit what was typed after [[, or after ![[ to show it. */
    suggest: (typed: string, shown: boolean) => Name[]
    /** When this changes, there may be more names. */
    known: unknown
    /** What the line with the caret works out to. */
    answer?: string | null
  }
  let { id, text, atEnd, hidden, oninput, onfiles, onlink, oncompose, onstuck, suggest, known, answer = $bindable(null) }: Props = $props()

  let field: HTMLTextAreaElement
  let scroller: HTMLDivElement
  let paper: HTMLDivElement
  let value = $state.raw('')
  let native = $state(false)
  let painted: Block[] = []
  let shown: string | null | undefined // the note the field has now
  type Choice = [start: number, end: number, way: HTMLTextAreaElement['selectionDirection']]
  const choice = (): Choice => [field.selectionStart, field.selectionEnd, field.selectionDirection]
  // Shift+Arrow should still move the same end of the selection after Undo.
  function moved(next: string, old: string, [start, end, way]: Choice): Choice {
    return [...chosenIn(next, old, start, end), way]
  }
  /** One change that was made here: the text before and after it, and what was chosen. The browser's own Undo would lose words
   *  where a script or somebody else wrote too. */
  interface Step { was: string; from: Choice; is: string; to: Choice }
  let done: Step[] = [], undone = $state<Step[]>([])
  let word: Step | undefined // the word the keyboard is still choosing
  export const redoes = () => undone.length > 0
  let kind = '', since = 0 // how the last of them was typed, and when
  let stood: Choice = [0, 0, 'none'] // what was chosen before the next one
  let quiet = false // what comes now is not typed
  const here = (text: string) => ({ text, chosen: choice(), top: down })
  const places = new Map<string, ReturnType<typeof here>>()
  function remember() { if (shown) places.set(shown, here(value)) }

  /** Keep the old words for chosenIn only while the note can be opened again. */
  export function updatePlaces(ids: string[], store: Store) {
    for (const id of ids) {
      const place = places.get(id)
      if (!place && id !== shown) continue
      const note = store.note(id)
      if (!note) {
        places.delete(id)
        if (shown === id) shown = undefined // do not save it on the way out
      } else if (place) {
        const next = textOf(note)
        if (next === place.text) place.text = next // after a move, share the copy the store read back
      }
    }
  }

  let names = $state.raw<Name[]>([])
  let picked = $state(0)
  let begin = -1, caret = -1 // what was typed after [[ for these names
  let closed = -1 // where that began for the list that Esc closed

  /** Chrome styles every line of a long note again when the field comes back, and each time it takes longer. So the
   *  field stays while its note is read. For another note it goes, as each one that is opened would cost the same. */
  let away = $state(false)
  $effect(() => {
    if (hidden) return
    away = false
    scroller.scrollTop = Math.min(down, scroller.scrollHeight)
  })
  /** How far down the field was while it was last seen. Chrome forgets it when the field is hidden. */
  let down = 0
  let atCaret = false

  const parts = $derived.by(() => {
    // Keep the properties in their own block. A change in the body must
    // never start the properties again halfway down a long note.
    const top = frontMatter(value), body = value.slice(top)
    if (top && (!body || frontMatter(body))) return painted = blocks(value) // a second pair of rules is ordinary text
    const old = top ? painted.slice(1) : painted, next = blocks(body, old)

    // Halve just the changed block. After a few letters in one place
    // the browser has only a few lines left to paint and lay out.
    if (next.length === old.length) {
      const i = next.findIndex((part, i) => part !== old[i])
      const part = next[i], lines = part?.text.split('\n')
      if (lines?.length > 17) { // 16 lines and a closing newline
        const first = lines.splice(0, lines.length >> 1)
        const inside = first.reduce((was, line) => after(line, was), part.inside)
        next.splice(i, 1, { text: first.join('\n') + '\n', inside: part.inside }, { text: lines.join('\n'), inside })
      }
    }
    if (top) {
      const text = value.slice(0, top), first = painted[0]
      next.unshift(first?.inside === 'top' && first.text === text ? first : { text, inside: 'top' })
    }
    return painted = next
  })
  const long = $derived(parts.length >= 5)

  // Puts text into the field that did not come from it: another note, or a
  // change to this one from another device.
  $effect(() => {
    const [nextId, nextText, end] = [id, text, atEnd]
    untrack(() => put(nextId, nextText, end))
  })

  function put(nextId: string | null, next: string, end: boolean) {
    const other = nextId !== shown
    if (other && hidden) away = true
    if (field.value === next && !other) { value = next; return }
    if (other) { remember(); endComposition() }
    settle?.() // no frame came since the last change, as in a tab behind another one
    const old = field.value, seen = other || hidden ? null : sight(document.activeElement === field)
    const place = other ? places.get(nextId!) : here(old)
    if (other && place) places.delete(nextId!)
    set(next, other)
    value = next
    if (other) [done, undone] = [[], []]
    shown = nextId
    names = []
    if (place) field.setSelectionRange(...moved(next, place.text, place.chosen))
    else field.setSelectionRange(end ? next.length : 0, end ? next.length : 0)
    down = place?.top ?? (end && nextId ? Infinity : 0) // what somebody shared begins with its title
    settle = () => {
      settle = null
      scroller.scrollTop = Math.min(down, scroller.scrollHeight)
      const at = !seen ? 0 : seen.word ? placeIn(next, old, seen.at) : field.selectionEnd
      if (seen && next.startsWith(seen.word, at)) down = scroller.scrollTop += height(at) - seen.y // and the words stay on the screen
    }
    // Back can show the field before the next frame. WebKit then
    // reports the old scroll position as if the owner chose it.
    if (other && place && !hidden) void tick().then(() => settle?.())
    else requestAnimationFrame(() => settle?.())
    look()
  }
  /** The rest of the last change, for when the new text is painted. */
  let settle: (() => void) | null = null

  export function sheet() { return paper }

  /** What is in the field is this note from now on, with its caret and all that Undo knows. */
  export function become(id: string) {
    if (id !== shown) remember() // Keep both leaves the other note in the list
    shown = id
  }

  /** A tap or an arrow in the search must not bring up the keyboard. */
  export function match(hit?: Hit) {
    field.setSelectionRange(hit?.at ?? 0, hit?.at ?? 0)
    reveal(scroller, hit?.range)
    down = scroller.scrollTop
  }

  /** Also with the caret at this place of the text, and that at this height of the screen. */
  export function focus(at?: number, y?: number) {
    field.focus({ preventScroll: true })
    if (at === undefined) return
    field.setSelectionRange(at, at)
    if (y !== undefined) scroller.scrollTop += height(at) - y
  }

  /** Each heading keeps its own indent when the section is cut. */
  export function selectSection(part: Element, next?: Element) {
    const start = (one: Element) => value.lastIndexOf('\n', placeOf(one)) + 1
    focus()
    field.setSelectionRange(start(part), next ? start(next) : value.length)
  }

  /** Where the middle of the line with this place is on the screen. */
  function height(place: number): number {
    const range = document.createRange()
    // The letters around it, because the caret alone may have no height.
    range.setStart(...spot(Math.max(0, place - 1)))
    range.setEnd(...spot(Math.min(place + 1, field.value.length)))
    const lines = range.getClientRects(), last = lines[lines.length - 1]
    return last ? last.top + last.height / 2 : 0
  }

  /** Words to show at the same height, in the preview or after a change: those at the caret, or if that is out of
   *  sight, at the top of the screen. Null: the start of the note is there, and nobody writes, or not further down.
   *  While somebody writes, it is the caret and no word. */
  export function sight(writing = false, lower = 0): Sight & { at: number } | null {
    const { top, bottom: end } = scroller.getBoundingClientRect(), bottom = end + lower, caret = height(field.selectionEnd), start = scroller.scrollTop < 1
    let from = 0, to = field.value.length
    if (caret < bottom && caret > (start && !writing ? (top + bottom) / 2 : top)) {
      if (writing) return { word: '', times: 0, at: field.selectionEnd, y: caret }
      from = to = Math.max(0, field.selectionEnd - 100)
    } else if (start) return null
    while (from < to) {
      const middle = (from + to) >> 1
      if (height(middle) < top) from = middle + 1
      else to = middle
    }
    const found = wordAt(unnamed(field.value), from)
    return found && { ...found, y: height(found.at) }
  }

  /** Changes the text, and Undo takes it back. The caret is in sight then, or with follow what is chosen. A box can be far away
   *  from the caret, and to tick it opens no keyboard on a phone. */
  function apply(change: Change | null, follow = change?.select[0] === change?.select[1], takeFocus = true) {
    if (!change) return
    if (takeFocus) focus()
    const old = field.value, from = choice()
    setAt(old.slice(0, change.from) + change.insert + old.slice(change.to), change.select[0])
    field.setSelectionRange(...change.select, from[2])
    changed(from)
    if (follow) keepUp()
  }

  /** Chrome can take seconds to set a long text again, so a few lines go in as if they were typed. */
  function smallChange(old: string, next: string, before?: number) {
    const [from, end] = ends(old, next, before)
    const insert = next.slice(from, next.length - end)
    if (insert.split('\n', 50).length < 50) return { from, to: old.length - end, insert }
  }

  // Moving a line moves the word that the keyboard is still composing.
  // Change what follows it first so that neither edit replaces the word.
  function setAt(next: string, caret: number) {
    if (composing?.length) {
      const { from, length } = composing
      const at = from + caret - field.selectionStart, old = field.value
      if (at >= 0 && at !== from && next.slice(at, at + length) === old.slice(from, from + length)) {
        set(old.slice(0, from + length) + next.slice(at + length))
        // The neighboring line may start with the same letters. Stop the
        // common prefix before the word so the keyboard keeps the right one.
        return set(next, false, Math.min(from, at))
      }
    }
    set(next)
  }

  function set(next: string, other = false, before?: number) {
    const old = field.value
    if (next === old) return
    // Opening another note this way would keep its lines in Chrome's Undo history.
    if (!other && document.activeElement === field) {
      const change = smallChange(old, next, before)
      if (change) {
        const { from, to, insert } = change
        // Chrome includes a box put just before the word in the keyboard's next replacement.
        // A line break, removed at once, keeps them separate.
        const prefix = from === to && from === composing?.from
        if (composing) {
          if (to <= composing.from) composing.from += next.length - old.length
          else if (from < composing.from + composing.length) endComposition()
        }
        quiet = true
        field.setSelectionRange(from, to)
        const written = document.execCommand(insert ? 'insertText' : 'delete', false, prefix ? insert + '\n' : insert)
        if (prefix && written) document.execCommand('delete')
        quiet = false
        if (field.value === next) return
      }
    }
    endComposition()
    // For each line break Chrome goes through the styles of all before it, also of texts that are gone. With another variable it begins anew.
    field.style.setProperty('--set', String(performance.now()))
    field.value = next
  }

  /** A step for Undo. What is typed without a rest is one, and so are words that go to another place. */
  function changed(from: Choice, event?: InputEvent) {
    const is = field.value, to = choice(), last = done.at(-1), now = performance.now()
    if (is === value) return event ? undefined : look() // a command can move just the selection
    if (undone.length) undone = []
    let how = event?.inputType ?? ''
    const part = how.includes('Composition')
    if (part) how = 'insertText'
    const continuing = part && last && last === word
    // A change above or below the word belongs on both sides of its Undo step.
    // If they cannot be told apart, keep the two steps separate.
    if (continuing && last.is !== value) {
      const was = merged(last.is, last.was, value)
      if (was !== null) {
        last.from = moved(was, last.was, last.from)
        last.was = was
        last.is = value
      }
    }
    const more = !how ? pending : how === kind ? /^(insertText|deleteContent)/.test(how) && now - since < 1000 && last?.to[1] === from[1] : kind === 'deleteByDrag' && how === 'insertFromDrop'
    if ((more || continuing) && last?.is === value) Object.assign(last, { is, to })
    else done.push({ was: value, from, is, to })
    kind = how
    since = now
    while (done.length * is.length > 20_000_000) done.shift()
    word = part && composing ? done.at(-1) : undefined
    typed(is, event && to)
  }

  /** Takes back what was changed here last, also if somebody else has changed other lines since. Again: does it once more. */
  export function undo(again = false) {
    focus()
    const [from, to] = again ? [undone, done] : [done, undone], step = from.at(-1)
    if (!step) return again ? undefined : onstuck(false)
    const [gone, come, chosen] = again ? [step.was, step.is, step.to] : [step.is, step.was, step.from]
    const next = value === gone ? come : merged(gone, come, value)
    if (next === null) return onstuck(true)
    to.push(from.pop()!)
    kind = ''
    const caret = field.selectionEnd
    const selection = moved(next, come, chosen)
    setAt(next, selection[0])
    field.setSelectionRange(...selection)
    typed()
    if (field.selectionEnd !== caret) keepUp() // not for a box that was ticked elsewhere
  }
  /** The browser keeps the caret in sight only for what is typed. An empty line can measure a line too high.
   *  With [[ on the line, that room can go to the names instead. */
  const keepUp = () => void tick().then(() => {
    atCaret = true
    const { top, bottom } = scroller.getBoundingClientRect()
    scroller.scrollTop += Math.max(0, height(field.selectionEnd) + (names.length ? 16 : 42) - bottom)
    scroller.scrollTop += Math.min(0, height(field.selectionStart) - 16 - top)
    if (names.length) names = names.slice() // the list finds its place once the caret is in sight
  })

  /** For when the window gets another size: what is in sight stays at its height, and the caret in sight. The window can be
   *  this much lower already. */
  export function keep(lower = 0, wrapped = false) {
    settle?.() // a pending change would scroll the caret back under the keyboard
    // A phone can fold before we remember the new caret. By now its line may be off the screen.
    const writing = document.activeElement === field, follow = wrapped && writing && atCaret
    const seen = hidden || follow ? null : sight(writing, lower)
    return () => {
      if (hidden || !scroller.clientHeight) return // the list is in front
      if (seen) scroller.scrollTop += height(seen.word ? seen.at : field.selectionEnd) - seen.y
      if (follow || seen && !seen.word) keepUp()
      else if (names.length) names = names.slice()
    }
  }

  export const at = () => [field.value, field.selectionStart, field.selectionEnd] as const
  export function copied() {
    const [text, from, to] = at()
    if (from < to && document.activeElement === field) return { text: text.slice(from, to), start: spot(from)[0] }
  }
  /** The selection and the whole lines it touches. */
  function whole(v: string, s: number, e = s) {
    const end = v.indexOf('\n', e > s && v[e - 1] === '\n' ? e - 1 : e)
    return { v, s, e, from: s && v.lastIndexOf('\n', s - 1) + 1, to: end < 0 ? v.length : end }
  }
  /** These lines change places with the one above or below. */
  export function moveLines(by: number) {
    const { v, s, e, from, to } = whole(...at())
    if (by < 0 ? !from : to === v.length) return
    const start = by < 0 ? whole(v, from - 1).from : from, middle = by < 0 ? from : to + 1
    const end = by < 0 ? to : whole(v, middle).to, moved = by < 0 ? start - middle : end + 1 - middle
    apply({ from: start, to: end, insert: v.slice(middle, end) + '\n' + v.slice(start, middle - 1), select: [s + moved, e + moved] }, true)
  }
  /** Does this with every chosen line. Of several, those that are none become one first, and then all change together. */
  function each(change: typeof toggleTask) {
    const { v, s, from, to } = whole(...at()), lines = v.slice(from, to).split('\n')
    /** It takes the place of the mark that made a line a heading. */
    const instead = (text: string, caret: number): Change => {
      const one = change(text, caret), mark = one.insert.startsWith('- ') && /^#{1,6}[ \t]+/.exec(text.slice(one.to))
      if (!mark) return one
      const end = Math.max(one.from + one.insert.length, one.select[0] - mark[0].length)
      return { ...one, to: one.to + mark[0].length, select: [end, end] }
    }
    if (lines.length === 1) return apply(instead(v, s))
    const all = lines.map(line => isBlank(line) ? undefined : instead(line, 0)), makes = (one?: Change) => one && one.insert.length > 1
    const make = all.some(makes), tick = !make && all.some(one => one?.insert === 'x')
    const insert = lines.map((line, i) => {
      const one = all[i]
      return !one || make && !makes(one) ? line : line.slice(0, one.from) + (tick ? 'x' : one.insert) + line.slice(one.to)
    }).join('\n')
    apply({ from, to, insert, select: [from, from + insert.length] })
  }
  /** Makes this line a task, or ticks it. */
  export const task = () => each(toggleTask)
  /** Makes this line an item of a list, or an ordinary one again. */
  export const bullet = () => each(toggleBullet)
  /** Makes these lines a heading. Each press makes it a smaller one, and after the third it is none again. A number stays. */
  export function heading() {
    const { v, s, from, to } = whole(...at()), lines = v.slice(from, to).split('\n')
    const marks = lines.map(line => /^((?:\s*>)*)\s*(?:[-*+]\s+(?:\[[ xX]\](?:\s+|$))?)?(?:(#{1,6})(?:\s+|$))?/.exec(line)!)
    const level = (marks[Math.max(0, lines.findIndex(line => !isBlank(line)))][2]?.length ?? 0) + 1, sign = level > 3 ? '' : '#'.repeat(level) + ' '
    const insert = lines.map((line, i) => isBlank(line) && lines.length > 1 ? line : (marks[i][1] && marks[i][1] + ' ') + sign + line.slice(marks[i][0].length)).join('\n')
    const end = from + insert.length, caret = end - Math.min(to - s, lines[0].length - marks[0][0].length)
    apply({ from, to, insert, select: lines.length > 1 ? [from, end] : [caret, caret] })
  }
  export const indent = (less: boolean) => apply(shiftLines(...at(), less))
  /** Around what is chosen in each line, but not around the marks that make the line a task, a heading or a quote. */
  export const mark = (marker: string, { v, s, e, from, to } = whole(...at())) => {
    const lines = v.slice(from, to).split('\n')
    let next = from
    const all = lines.flatMap(line => {
      const start = Math.max(s, next + /^(?:\s|>|#{1,6}\s|(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\](?:\s|$))?)*/.exec(line)![0].length), end = Math.max(start, Math.min(e, next + line.length))
      next += line.length + 1
      return s < e && isBlank(v.slice(start, end)) ? [] : toggleMarker(v, start, end, marker)
    })
    if (all.length < 2) return apply(all[0] ?? null, true)
    const adds = (one: Change) => one.insert.length > one.to - one.from, some = all.some(adds), start = all[0].from
    let insert = '', end = start
    for (const one of all) {
      insert += v.slice(end, one.from) + (adds(one) === some ? one.insert : v.slice(one.from, one.to)) // it goes away once all have it
      end = one.to
    }
    apply({ from: start, to: end, insert, select: [start, start + insert.length] }, true)
  }
  /** Code in a line, or a block of whole lines. */
  export function code() {
    const chosen = whole(...at()), { v, from, to } = chosen, lines = v.slice(from, to)
    if (!lines.includes('\n')) return mark('`', chosen)
    if (inCode(from)) return // more marks would end the block around it
    const [, own, inside = ''] = /^(`{3,})[^`\n]*\n([^]*\n)?\1$/.exec(lines) ?? []
    let fence = '```'
    while (lines.includes(fence)) fence += '`' // there can be a block inside
    const insert = own && !inside.includes(own) ? inside.slice(0, -1) : `${fence}\n${lines}\n${fence}`
    apply({ from, to, insert, select: [from, from + insert.length] })
  }
  /** Begins a link to a note. What is chosen are its first letters. */
  export function linkNote() {
    const [v, s, e] = at(), words = v.slice(s, e), from = /[[\]|\n]/.test(words) ? e : s
    apply({ from, to: e, insert: `[[${v.slice(from, e)}]]`, select: [e + 2, e + 2] })
    offerNames()
  }
  /** Put a late file where it was added, clear of what is selected now. */
  export function link(links: string[], follow: boolean, [old, from, to] = at()) {
    const [v, s, e] = at(), where = old === v ? to : caretIn(v, old, to, true)
    const change = insertLinks(v, s < where && where < e ? e : where, links)
    if (old !== v || from !== s || to !== e) {
      const by = change.from <= s ? change.insert.length : 0
      change.select = [s + by, e + by]
    }
    apply(change, follow, false)
  }
  /** The chosen words leave, and what this makes of them takes their place. False if there are none. */
  export function swap(make: (text: string) => string): boolean {
    const [v, s, e] = at(), text = v.slice(s, e).trim()
    if (!text) return false
    const from = v.indexOf(text, s), insert = make(text), end = from + insert.length
    apply({ from, to: from + text.length, insert, select: [end, end] })
    return true
  }

  /** Writes the result of this line into it. False if there is none. */
  export function insertAnswer(position = field.selectionStart): boolean {
    const edit = commitEdit(field.value, position)
    if (!edit) return false
    const end = edit.start + edit.text.length
    apply({ from: edit.start, to: edit.end, insert: edit.text, select: [end, end] })
    return true
  }

  function typed(v = field.value, offer?: Choice) {
    value = v
    shown = oninput(v) // the first words on a blank page make it a note
    look(v, offer)
    if (offer && names.length) keepUp() // a link may have wrapped onto the next line
  }

  /** Whether this place is in a block of code, where everything stays as it is typed. */
  function inCode(at: number) {
    for (const part of parts) {
      if (at > part.text.length) { at -= part.text.length; continue }
      let inside = part.inside
      for (const line of part.text.slice(0, at).split('\n').slice(0, -1)) inside = after(line, inside)
      return !!inside
    }
    return false
  }

  /** Works out the line that has the caret. */
  function look(v = field.value, offer?: Choice): boolean {
    const s = offer?.[0] ?? field.selectionStart
    if (offer || (names.length && !offered())) offerNames([v, s, offer?.[1] ?? field.selectionEnd])
    const { from, to } = whole(v, s), line = v.slice(from, to)
    const found = line.length < 2000 ? lineAnswer(line) : null
    answer = found && !inCode(s) && line.slice(found.head.length).trimEnd() !== found.tail ? found.answer : null
    return answer !== null
  }

  function selected() {
    look()
    // A selection change can arrive after a scroll away. Check once when the caret comes back.
    if (atCaret || hidden || document.activeElement !== field) return
    const { top, bottom } = scroller.getBoundingClientRect(), y = height(field.selectionEnd)
    atCaret = y > top && y < bottom
  }

  /** Whether the list is there and still belongs to the caret. */
  const offered = () => names.length > 0 && field.selectionStart === caret && field.selectionEnd === caret

  function offerNames([v, s, e] = at()) {
    const name = s === e ? typedName(v, s) : null
    begin = name === null ? -1 : s - name.length
    caret = s
    if (begin !== closed) closed = -1
    names = name === null || begin === closed ? [] : suggest(name, v[begin - 3] === '!')
    picked = 0
  }

  $effect(() => {
    void known
    untrack(() => {
      if (begin < 0 || field.selectionStart !== caret || document.activeElement !== field) return
      const chosen = picked ? names[picked]?.link : null // the first one is only an offer
      offerNames()
      picked = Math.max(0, names.findIndex(name => name.link === chosen))
    })
  })

  function choose(name: Name) {
    if (offered()) apply(putName(field.value, begin, caret, name))
  }

  /** Puts the list of names below what was typed, or above it where there is more room. */
  function place(list: HTMLElement) {
    $effect(() => {
      if (!names.length) return
      const range = document.createRange()
      range.setStart(...spot(begin - 2))
      range.setEnd(...spot(caret))
      const lines = range.getClientRects(), line = lines[lines.length - 1] // where the caret is if the name wraps
      if (!line) return
      const page = paper.getBoundingClientRect(), view = scroller.getBoundingClientRect()
      // The keyboard of an iPhone lies over the page.
      const { offsetTop, height } = window.visualViewport!
      const above = line.top - Math.max(view.top, offsetTop), below = Math.min(view.bottom, offsetTop + height) - line.bottom
      // If neither side fits a name, put it below so scrolling it into view lifts the line too.
      const row = list.firstElementChild!.clientHeight
      const one = Math.max(0, Math.min(row + 2, above + below - 4)) // both borders, leaving the line in sight
      const under = above < one + 4 || below >= Math.min(above, ROWS * row)
      const lift = Math.max(0, Math.ceil((under ? one + 4 : 0) - below))
      const room = (under ? below : above - lift) - 8
      list.style.paddingBlock = room < one ? '0' : ''
      list.style.maxHeight = `${Math.max(one, room)}px`
      list.style.left = `${Math.max(8, Math.min(line.left - page.left, page.width - list.offsetWidth - 8))}px`
      list.style.top = `${(under ? line.bottom + 4 : line.top - 4 - list.offsetHeight) - page.top}px`
      if (lift) scroller.scrollTop += lift
    })
    $effect(() => {
      const item = names.length && list.children[picked] as HTMLElement
      if (!item) return
      const extra = item.offsetHeight - list.clientHeight
      if (extra > 0) list.scrollTop = item.offsetTop + extra / 2 // center the text without scrolling the note
      else item.scrollIntoView({ block: 'nearest' })
    })
  }

  /** The place in the painted copy for one in the text. */
  function spot(place: number): [Node, number] {
    let i = 0
    while (place > painted[i].text.length) place -= painted[i++].text.length
    // Results are not part of the text.
    const walk = document.createTreeWalker(paper.children[i], NodeFilter.SHOW_TEXT, node => node.parentElement!.closest('.hint') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)
    let node = walk.nextNode() ?? paper // an empty note has no letters
    while (place > (node as Text).length) { place -= (node as Text).length; node = walk.nextNode()! }
    return [node, place]
  }

  // Phones do not always say which key was pressed, but they do say what is
  // coming. Where that cannot be stopped, the change is made after it.
  let pending: Change | null = null
  function before(event: InputEvent) {
    if (quiet) return
    if (event.inputType.startsWith('history')) { // from the menu of the browser, or in Chrome from wherever the keys are
      event.preventDefault()
      if (document.activeElement === field) undo(event.inputType === 'historyRedo')
      return
    }
    stood = choice()
    const [s, e] = stood
    if (s !== e && !event.isComposing) kind = '' // over chosen words, it is another step
    const enter = /^insert(?:LineBreak|Paragraph)$/.test(event.inputType), space = event.data === ' '
    if (s !== e || !(enter || space) || inCode(s)) return
    const v = field.value
    const change = enter && offered() ? putName(v, begin, s, names[picked]) : space ? typedBox(v, s) : continueList(v, s)
    if (!change) return
    // After the last item comes an empty line, or the next words would still belong to it.
    if (enter && !change.insert && change.from && isListLine(v, s) && isListLine(v, change.from - 1)) {
      if (!/^\n(?:\n|$)/.test(v.slice(s, s + 2))) change.insert = '\n'
      change.select = [change.from + 1, change.from + 1]
    }
    if (event.cancelable && !event.isComposing) {
      event.preventDefault()
      return apply(change)
    }
    pending = change
    kind = '' // with this, it is one step
  }

  function input(event: Event) {
    if (quiet) return
    atCaret = true
    changed(stood, event as InputEvent)
    if (!pending) return
    const change = pending
    // The line break or the space is there already, just after where the caret was.
    if (change.from === change.to && change.insert.startsWith('\n')) apply({ from: field.selectionStart, to: field.selectionStart, insert: change.insert.slice(1), select: [change.select[0], change.select[0]] })
    else apply({ ...change, to: change.to + 1 })
    pending = null
  }

  function keys(event: KeyboardEvent) {
    if (event.isComposing) return
    const key = pressed(event)
    if (/^mod\+(?:(?:shift\+)?z|y)$/.test(key)) {
      event.preventDefault()
      return undo(key !== 'mod+z')
    }
    if (event.ctrlKey || event.metaKey) return
    const by = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (by && event.altKey && event.shiftKey) {
      event.preventDefault()
      return moveLines(by)
    }
    if (event.altKey) return
    if (offered() && !event.shiftKey && (by || event.key === 'Tab' || event.key === 'Escape')) {
      event.preventDefault()
      if (by) picked = (picked + by + names.length) % names.length
      else if (event.key === 'Tab') choose(names[picked])
      else { closed = begin; names = [] }
      return
    }
    if (event.key !== 'Tab') return
    const [v, s, e] = at()
    if (inCode(s)) return
    // At the end of a line it takes the result that is shown there, like any suggestion.
    if (!event.shiftKey && s === e && /^[ \t]*(\n|$)/.test(v.slice(s)) && look() && insertAnswer()) return event.preventDefault()
    // Outside a list, Tab leaves the field, as it does everywhere.
    if (!isListLine(v, s) && !v.slice(s, e).includes('\n')) return
    event.preventDefault()
    apply(shiftLines(v, s, e, event.shiftKey))
  }

  /** A web address that is pasted over words gives them a link, but not in code or in another link. */
  function linked(url: string): boolean {
    const [v, s, e] = at(), words = v.slice(s, e)
    if (!/^https?:\/\/[^\s<>]+$/i.test(url) || !words.trim() || /[\n`]|:\/\/|www\.|\]\(|\[\[/i.test(words)) return false
    const from = s + words.search(/\S/), to = s + words.trimEnd().length
    if ([from + 1, to].some(at => spot(at)[0].parentElement!.closest('.md-code, .md-codeblock, .md-front, .md-link, .md-url'))) return false
    const insert = clipping({ title: words, url })
    apply({ from, to, insert, select: [from + insert.length, from + insert.length] })
    return true
  }

  /** A picture was pasted, or an address. What comes from a website keeps its form. Other text goes in as ever, also if a picture of it came along. */
  function paste(event: ClipboardEvent) {
    const from = event.clipboardData, text = from?.getData('text/plain').trim(), files = [...from?.files ?? []]
    if (text ? !linked(text) : !files.length) {
      const [, s, e] = at(), insert = !inCode(s) && (from?.getData('text/markdown') || text && markdown(new DOMParser().parseFromString(from!.getData('text/html'), 'text/html').body))
      if (!insert) return
      apply({ from: s, to: e, insert, select: [s + insert.length, s + insert.length] })
    }
    event.preventDefault()
    if (!text && files.length) onfiles(files)
  }

  // Letters that are being composed in Chinese, Japanese or Korean are shown by
  // the field itself, with the marks the keyboard puts on them. An Android
  // keyboard composes every word, and those stay in color. It does not say
  // when the last one is done.
  let composing: { from: number; length: number } | undefined
  function startComposition() {
    word = undefined
    if (field.selectionStart !== field.selectionEnd) kind = ''
  }

  function compose({ data }: CompositionEvent) {
    composing = { from: field.selectionStart, length: data.length }
    native = /[^\u0000-\u024f]/.test(data)
    oncompose(native ? 30_000 : 3000, interrupts)
  }

  // Even if the words in between stay the same, replacing them drops the
  // keyboard's composition. Its next letters would go after the first ones.
  function interrupts(next: string) {
    const { v, from, to } = whole(...at()), change = smallChange(v, next)
    return !change || change.from < to && change.to > from
  }

  // Chrome can drop the word on Undo or New note without firing compositionend.
  function endComposition() {
    if (!composing) return
    word = undefined
    composing = undefined
    native = false
    since = performance.now()
    oncompose(0)
  }

  /** Where a part of the painted copy begins in the text. */
  export function placeOf(part: Element): number {
    // Only the block with the target needs a copy. The lengths of the earlier ones are known.
    let i = 0, before = 0
    while (!paper.children[i].contains(part)) before += painted[i++].text.length
    const range = document.createRange()
    range.selectNodeContents(paper.children[i])
    range.setEndBefore(part)
    // Results before this one are not part of the text.
    const copy = range.cloneContents()
    copy.querySelectorAll('.hint').forEach(one => one.remove())
    return before + copy.textContent!.length
  }

  /** With Ctrl, a click on a link follows it. The field lies over the painted copy, which knows what is a link. */
  function follow(event: MouseEvent) {
    if (!held(event)) return
    const { clientX: x, clientY: y } = event
    const part = [...paper.querySelectorAll('.md-link, .md-url')].find(one =>
      [...one.getClientRects()].some(({ left, right, top, bottom }) => x >= left && x < right && y >= top - 2 && y < bottom + 2)) // also between two lines
    const link = part && linkAt(field.value, placeOf(part))
    if (link) onlink(...link)
  }

  /** Two things in the painted copy can be pressed: a result, which then goes
   *  into the text, and the box of a task. */
  function press(event: MouseEvent) {
    const part = (event.target as HTMLElement).closest('.hint, .md-box')
    if (!part) return
    const place = placeOf(part)
    if (part.matches('.hint')) return insertAnswer(place)
    apply({ ...toggleTask(field.value, place), select: [field.selectionStart, field.selectionEnd] }, false, false)
  }

  // Near the screen the colors must stay behind the selection, with
  // only the boxes and answers in front. Containment stacks them together.
  let ahead: IntersectionObserver
  function nearby(rows: IntersectionObserverEntry[]) {
    for (const row of rows) row.target.toggleAttribute('data-near', row.isIntersecting)
  }
  function show(node: HTMLElement) {
    ahead ??= new IntersectionObserver(nearby, { root: node.closest('.scroll'), rootMargin: '1800px 0px' })
    ahead.observe(node)
    return () => ahead.unobserve(node)
  }

  /** Find from the browser menu sends no key. Let the browser search the
   *  field just once. Leave the boxes and results available for a press. */
  function copy(part: Block) {
    const html = paint(part.text, part.inside)
    if (!html.includes('class="md-box"') && !html.includes('<button ')) return { html, inert: true }
    // paint puts both kinds of control at the top level.
    const controls = /(<span class="md-box">|<button [^>]*>)([^<]*)(<\/(?:span|button)>)/g
    const split = html.replace(controls, '</span>$1<span inert>$2</span>$3<span inert>')
    return { html: '<span inert>' + split + '</span>', inert: false }
  }

  /** Hides the hints that have no room beside their line. */
  function fit(node: HTMLElement) {
    const hints = node.querySelectorAll('.hint')
    if (!hints.length) return
    const check = () => {
      const right = node.getBoundingClientRect().right
      for (const hint of hints) hint.classList.toggle('tight', hint.getBoundingClientRect().right > right)
    }
    const watch = new ResizeObserver(check)
    watch.observe(node)
    return () => watch.disconnect()
  }
</script>

<div class={['scroll', { away }]} {hidden} bind:this={scroller} onscroll={() => { if (!hidden) down = scroller.scrollTop; atCaret = false }}>
  <div class={['editor', { native }]}>
    <!-- A focusable parent keeps WebKit taps on the boxes. Giving every box a tab index slows down long lists in Chrome. -->
    <div class="paint" tabindex="-1" bind:this={paper} aria-hidden="true" onmousedown={event => event.preventDefault()} onclick={press}>
      {#each parts as part (part)}
        {const drawing = $derived(copy(part))}
        {const defer = $derived(long && drawing.html.includes('<'))}
        <div data-lines={defer ? part.text : undefined} {@attach defer ? show : undefined}>
          <div inert={drawing.inert} {@attach fit}>{@html drawing.html}</div>
        </div>
      {/each}
    </div>
    <textarea bind:this={field} aria-label="Note" placeholder="Write, or try 67 miles to km" spellcheck="true" autocapitalize="sentences"
      onbeforeinput={before} oninput={input} onkeydown={keys} onpaste={paste} onclick={follow} onselectionchange={selected} onblur={() => { names = []; if (document.activeElement !== field) endComposition() }}
      aria-haspopup={names.length ? 'listbox' : undefined} aria-autocomplete={names.length ? 'list' : undefined}
      aria-controls={names.length ? 'names' : undefined} aria-activedescendant={names.length ? 'name-' + names[picked].id : undefined}
      oncompositionstart={startComposition} oncompositionupdate={compose} oncompositionend={endComposition}></textarea>
    <output class="hidden">{answer}</output><!-- for those who cannot see it beside the line -->
    {#if names.length}
      <!-- The field keeps the focus, or the keyboard of a phone would close. -->
      <div class="names options" id="names" role="listbox" tabindex="-1" aria-label="Notes and files" onmousedown={event => event.preventDefault()} {@attach place}>
        {#each names as name, i (name.id)}
          <button id={'name-' + name.id} role="option" tabindex="-1" aria-selected={i === picked} onclick={() => choose(name)}><span>{name.title}</span>{#if name.more}<small>{name.more}</small>{/if}</button>
        {/each}
      </div>
    {/if}
  </div>
</div>

<style>
  .scroll { flex: 1; min-height: 0; overflow: hidden auto; overscroll-behavior: contain; scrollbar-gutter: stable; }
  @supports (content-visibility: hidden) { .scroll[hidden]:not(.away) { display: block; content-visibility: hidden; position: absolute; inset: 0; z-index: -1; pointer-events: none; } }
  .editor { position: relative; min-height: 100%; display: grid; }
  textarea, .paint {
    grid-area: 1 / 1; min-width: 0; margin: 0; border: 0;
    padding: 1.25rem var(--side) 40vh;
    /* Phones zoom in on a field with smaller text than 16px. */
    font: 400 max(1rem, 16px)/1.65 var(--mono); letter-spacing: 0; white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 4;
    font-variant-ligatures: none; font-feature-settings: "liga" 0, "calt" 0; font-synthesis: style;
  }
  /* Chrome rounds the width of each colored run. If a line just fits in the
     field, leave a fraction of a letter for those roundings in both copies. */
  @supports (width: round(down, 1ch, 1px)) {
    textarea, .paint {
      --columns: round(down, 100% - 2 * var(--side) + 0.1ch, 1ch);
      padding-right: min(var(--side), 100% - var(--side) - var(--columns) - 0.1ch);
    }
  }
  .paint { pointer-events: none; overflow-anchor: none; }
  /* In a long note plain text reserves the lines. The browser can lay out
     their colors and buttons as they come into view. */
  @media screen {
    @supports (content-visibility: auto) {
      .paint [data-lines]:not(:last-child) { position: relative; }
      .paint [data-lines]:not(:last-child)::before { content: attr(data-lines); visibility: hidden; }
      .paint [data-lines]:not(:last-child) > div { position: absolute; inset: 0; }
      .paint [data-lines]:not(:last-child, :global([data-near])) > div { content-visibility: auto; }
    }
  }
  .paint > :last-child > div::after { content: " "; } /* room for the caret after a last line break */
  textarea { position: absolute; inset: 0; width: 100%; height: 100%; resize: none; overflow: hidden; outline: 0;
    color: transparent; background: none; caret-color: var(--accent); }
  .native textarea { color: var(--text); }
  .native .paint { visibility: hidden; }

  .paint :global(.md-heading), .paint :global(.md-bold) { color: var(--heading); font-weight: 600; }
  .paint :global(.md-wide) { font-weight: 400; }
  .paint :global(.md-heading) { scroll-margin-top: 16px; }
  .paint :global(.md-mark), .paint :global(.md-url), .paint :global(.md-rule) { color: var(--secondary); font-weight: 400; }
  .paint :global(.md-italic) { font-style: italic; }
  .paint :global(.md-code), .paint :global(.md-codeblock) { color: var(--green); }
  .paint :global(.md-bullet), .paint :global(.md-box) { color: var(--accent); }
  .paint :global(.md-box) { position: relative; z-index: 1; pointer-events: auto; cursor: pointer; }
  .paint :global(.md-tag) { color: var(--sea); }
  .paint :global(.md-link) { color: var(--sea); text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 0.2em; }
  .paint :global(.md-strike), .paint :global(.md-done) { color: var(--secondary); text-decoration: line-through; }
  .paint :global(.md-front), .paint :global(.md-answer) { color: var(--sea); }
  .paint :global(.hint) { position: absolute; z-index: 1; margin-inline-start: 2ch; padding: 0 0.5ch; pointer-events: auto; white-space: nowrap;
    font: inherit; color: var(--sea); background: color-mix(in srgb, var(--sea) 12%, transparent); }
  @media (hover: hover) { .paint :global(.hint:hover) { color: var(--heading); } }
  .paint :global(.hint.tight) { visibility: hidden; }

  .names { position: absolute; z-index: 2; width: min(26rem, 100% - 1rem); border: 1px solid transparent;
    background: linear-gradient(var(--raised) 0 0) padding-box, var(--dawn) border-box var(--raised); box-shadow: 0 0.5rem 1.5rem rgb(0 0 0 / 0.2); }
  .names button { height: auto; min-height: min(var(--control), 44px); }
  .names small { flex: none; max-width: 45%; margin-inline-start: auto; font-size: 0.75rem; color: var(--secondary); } /* the name gives way first */

  @container (width < 40em) { textarea, .paint { padding-top: 0.75rem; } }
  /* The copy has the colors, and its lines can go on on the next page. */
  @media print {
    .scroll { overflow: visible; }
    .scroll[hidden], textarea, .paint :global(.hint) { display: none; }
    .paint { padding: 0; }
  }
  @media (pointer: coarse) {
    .paint :global(.md-box)::after { content: ""; position: absolute; inset: 50% -0.5rem auto; height: 1lh; translate: 0 -50%; } /* not into the box below */
  }
  @media (forced-colors: active) {
    .paint { visibility: hidden; }
    textarea { color: CanvasText; caret-color: auto; }
  }
</style>
