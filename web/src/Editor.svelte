<!-- A plain text field with a painted copy of its text behind it. The field does
     the typing, the keyboard, the selection and the undo, and its own letters are
     transparent. The copy has the same letters in the same places, in color.
     Based on the notes editor in Starbay Pilot. MIT License. -->
<script lang="ts">
  import { tick, untrack } from 'svelte'
  import { clipping } from './lib/clip.ts'
  import { placeIn } from './lib/diff.ts'
  import { reveal, texts, unnamed, type Hit } from './lib/hits.ts'
  import { held } from './lib/keys.ts'
  import { after, blocks, continueList, insertLinks, isListLine, linkAt, paint, shiftLines, toggleBullet, toggleMarker, toggleTask, typedBox, type Block, type Change } from './lib/markdown.ts'
  import { putName, ROWS, typedName, type Name } from './lib/names.ts'
  import { isBlank, wordAt, type Sight } from './lib/text.ts'
  import { commitEdit, lineAnswer } from './vendor/calc.js'

  interface Props {
    /** The open note. Null is the blank page. */
    id: string | null
    text: string
    atEnd: boolean
    hidden: boolean
    /** The browser looks for words, and should find them in the field only. */
    finding: boolean
    /** It says which note has this text now. */
    oninput: (text: string) => string | null
    onfiles: (files: File[]) => void
    /** A link was pressed. The rest of its line comes along. */
    onlink: (text: string, after: string) => void
    /** A keyboard composes a word. Nothing may change the text before it is done, or for this many milliseconds. */
    oncompose: (wait: number) => void
    /** The browser cannot undo what was typed before a change from elsewhere, and says nothing. */
    onstuck: (foreign: boolean) => void
    /** The names that fit what was typed after [[, or after ![[ to show it. */
    suggest: (typed: string, shown: boolean) => Name[]
    /** When this changes, there may be more names. */
    known: unknown
    /** What the line with the caret works out to. */
    answer?: string | null
  }
  let { id, text, atEnd, hidden, finding, oninput, onfiles, onlink, oncompose, onstuck, suggest, known, answer = $bindable(null) }: Props = $props()

  let field: HTMLTextAreaElement
  let scroller: HTMLDivElement
  let paper: HTMLDivElement
  let value = $state.raw('')
  let native = $state(false)
  let painted: (Block & { /** The one that had its element before. */ first?: Block })[] = []
  let shown: string | null | undefined // the note the field has now
  let foreign = false // it was changed from elsewhere since then
  let floor = '' // what it said then
  let passed = 0 // how often what was typed since then led back to that, up to now
  let stale = '' // how the events begin that would bring back words from before that, anywhere in the text
  let emptied = false // since then, Chrome's Redo loses words
  let back: string[] = [], forth: string[] = [] // so this is what the next Undo and Redo lead to, where it is known
  const places = new Map<string, { text: string; start: number; end: number; top: number }>()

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

  const parts = $derived.by(() => {
    const next: typeof painted = blocks(value, painted)
    if (next.length === painted.length) next.forEach((one, i) => { if (one !== painted[i]) one.first = painted[i].first ?? painted[i] })
    return painted = next
  })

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
    if (other && shown) places.set(shown, { text: value, start: field.selectionStart, end: field.selectionEnd, top: down })
    settle?.() // no frame came since the last change, as in a tab behind another one
    const old = field.value, seen = other || hidden ? null : sight(document.activeElement === field)
    let { selectionStart: from, selectionEnd: to } = field
    let top = down
    // Words stay chosen while they are the same, or the next letter would replace what somebody else has put there.
    // With more or fewer of them than before, nobody knows which ones were chosen.
    const stay = (old: string, start: number, end: number) => {
      const words = old.slice(start, end)
      to = placeIn(next, old, end)
      from = to - words.length
      if (words && (from < placeIn(next, old, start) || !next.endsWith(words, to) || next.split(words).length !== old.split(words).length)) from = to
    }
    field.value = value = next
    foreign = !other
    floor = next
    passed = 0
    emptied = false
    stale = 'history'
    if (other) {
      const place = nextId ? places.get(nextId) : undefined
      from = to = end ? next.length : 0
      if (place) stay(place.text, place.start, place.end)
      top = place?.top ?? (end ? Infinity : 0)
    } else stay(old, from, to)
    shown = nextId
    names = []
    field.setSelectionRange(from, to)
    down = top
    settle = () => {
      settle = null
      scroller.scrollTop = Math.min(down, scroller.scrollHeight)
      const at = seen ? placeIn(next, old, seen.at) : 0
      if (seen && next.startsWith(seen.word, at)) down = scroller.scrollTop += height(at) - seen.y // and the words stay on the screen
    }
    requestAnimationFrame(() => settle?.())
    look()
  }
  /** The rest of the last change, for when the new text is painted. */
  let settle: (() => void) | null = null

  export function sheet() { return paper }

  /** What is in the field is this note from now on, with its caret and all that Undo knows. */
  export function become(id: string) { shown = id }

  /** A tap or an arrow in the search must not bring up the keyboard. */
  export function match(hit?: Hit) {
    if (hit || document.activeElement === field) field.setSelectionRange(hit?.at ?? 0, hit?.at ?? 0)
    reveal(scroller, hit?.range)
    down = scroller.scrollTop
  }

  export function focus(at?: number) {
    field.focus({ preventScroll: true })
    if (at !== undefined) field.setSelectionRange(at, at)
  }

  /** Puts the caret at this place of the text, and the text at this height of the screen. */
  export function edit(place: number, y: number) {
    field.focus({ preventScroll: true })
    field.setSelectionRange(place, place)
    scroller.scrollTop += height(place) - y
  }

  /** Where the middle of the line with this place is on the screen. */
  function height(place: number): number {
    const range = document.createRange()
    // The letters around it, because the caret alone may have no height.
    range.setStart(...spot(Math.max(0, place - 1)))
    range.setEnd(...spot(Math.min(place + 1, field.value.length)))
    return range.getBoundingClientRect().bottom - 12
  }

  /** Words to show at the same height, in the preview or after a change: those at the caret, or if that is out of
   *  sight, at the top of the screen. Null: the start of the note is there, and nobody writes, or not further down. */
  export function sight(writing = false): Sight & { at: number } | null {
    const { top, bottom } = scroller.getBoundingClientRect(), caret = height(field.selectionEnd), start = !writing && scroller.scrollTop < 1
    let from = 0, to = field.value.length
    if (caret < bottom && caret > (start ? (top + bottom) / 2 : top)) from = to = Math.max(0, field.selectionEnd - 100)
    else if (start) return null
    while (from < to) {
      const middle = (from + to) >> 1
      if (height(middle) < top) from = middle + 1
      else to = middle
    }
    const found = wordAt(unnamed(field.value), from)
    return found && { ...found, y: height(found.at) }
  }

  /** The text after the last change and before it, and where the caret was then. */
  let undone: readonly [now: string, old: string, start: number, end: number] = ['', '', 0, 0]

  /** Changes the text as if it was typed, so that Undo takes it back. The caret is in sight then, or with follow what is chosen. */
  function apply(change: Change | null, follow = change?.select[0] === change?.select[1]) {
    if (!change) return
    field.focus({ preventScroll: true })
    const old = field.value
    const expected = old.slice(0, change.from) + change.insert + old.slice(change.to)
    undone = [expected, ...at()]
    if (expected !== old) {
      field.setSelectionRange(change.from, change.to)
      const done = change.insert ? document.execCommand('insertText', false, change.insert) : document.execCommand('delete')
      if (!done || field.value !== expected) {
        field.value = expected
        typed()
      }
    }
    field.setSelectionRange(...change.select)
    look()
    if (follow) keepUp()
  }
  /** The browser keeps the caret in sight only for what is typed. The line below it too, as an empty one is measured too high. */
  const keepUp = () => void tick().then(() => {
    const { top, bottom } = scroller.getBoundingClientRect()
    scroller.scrollTop += Math.max(0, height(field.selectionEnd) + 42 - bottom)
    scroller.scrollTop += Math.min(0, height(field.selectionStart) - 16 - top)
  })

  const at = () => [field.value, field.selectionStart, field.selectionEnd] as const
  /** Where the line with the caret begins and ends, or all lines that are chosen. */
  function whole(): [from: number, to: number] {
    const [v, s, e] = at()
    return [s && v.lastIndexOf('\n', s - 1) + 1, (v + '\n').indexOf('\n', e > s && v[e - 1] === '\n' ? e - 1 : e)]
  }
  /** These lines change places with the one above or below. */
  function moveLines(by: number) {
    const [v, s, e] = at(), [from, to] = whole()
    if (by < 0 ? !from : to === v.length) return
    const start = by < 0 ? v.slice(0, from - 1).lastIndexOf('\n') + 1 : from, middle = by < 0 ? from : to + 1
    const end = by < 0 ? to : (v + '\n').indexOf('\n', middle), moved = by < 0 ? start - middle : end + 1 - middle
    apply({ from: start, to: end, insert: v.slice(middle, end) + '\n' + v.slice(start, middle - 1), select: [s + moved, e + moved] }, true)
  }
  /** Makes this line a task, or ticks it. Of several, those that are none become tasks first, and then all are ticked together. */
  export function task() {
    const [v, s] = at(), [from, to] = whole()
    const lines = v.slice(from, to).split('\n')
    if (lines.length === 1) return apply(toggleTask(v, s))
    const changes = lines.map(line => line.trim() ? toggleTask(line, 0) : undefined)
    const make = changes.some(one => one && one.from === one.to), tick = changes.some(one => one?.insert === 'x') ? 'x' : ' '
    const insert = lines.map((line, i) => {
      const one = changes[i]
      return !one || make && one.from !== one.to ? line : line.slice(0, one.from) + (make ? one.insert : tick) + line.slice(one.to)
    }).join('\n')
    apply({ from, to, insert, select: [from, from + insert.length] })
  }
  export const bullet = () => { const [v, s] = at(); apply(toggleBullet(v, s)) }
  /** Around what is chosen in each line, but not around the marks that make the line a task, a heading or a quote. */
  export const mark = (marker: string) => {
    const [v, s, e] = at(), [from, to] = whole(), lines = v.slice(from, to).split('\n')
    let next = from
    const all = lines.flatMap(line => {
      const start = Math.max(s, next + /^(?:\s|>|#{1,6}\s|(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s)?)*/.exec(line)![0].length), end = Math.max(start, Math.min(e, next + line.length))
      next += line.length + 1
      return lines.length > 1 && isBlank(v.slice(start, end)) ? [] : toggleMarker(v, start, end, marker)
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
  export const link = (links: string[]) => { const [v, , e] = at(); apply(insertLinks(v, e, links)) }
  /** The chosen words leave, and what this makes of them takes their place. False if there are none. */
  export function swap(make: (text: string) => string): boolean {
    const [v, s, e] = at(), text = v.slice(s, e).trim()
    if (!text) return false
    const from = v.indexOf(text, s), insert = make(text), end = from + insert.length
    apply({ from, to: from + text.length, insert, select: [end, end] })
    return true
  }
  export function undo() {
    field.focus({ preventScroll: true })
    if (stale) return onstuck(foreign)
    const caret = field.selectionEnd
    document.execCommand('undo')
    if (field.selectionEnd !== caret) keepUp() // not for a box that was ticked elsewhere
  }

  /** Writes the result of this line into it. False if there is none. */
  export function insertAnswer(position = field.selectionStart): boolean {
    const edit = commitEdit(field.value, position)
    if (!edit) return false
    const end = edit.start + edit.text.length
    apply({ from: edit.start, to: edit.end, insert: edit.text, select: [end, end] })
    return true
  }

  function typed(offer = false) {
    value = field.value
    shown = oninput(value) // the first words on a blank page make it a note
    look(offer)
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
  function look(offer = false): boolean {
    if (offer || (names.length && !offered())) offerNames()
    const { value: v, selectionStart: s } = field
    const start = s === 0 ? 0 : v.lastIndexOf('\n', s - 1) + 1
    const end = v.indexOf('\n', s)
    const line = v.slice(start, end < 0 ? v.length : end)
    const found = line.length < 2000 ? lineAnswer(line) : null
    answer = found && !inCode(s) && line.slice(found.head.length).trimEnd() !== found.tail ? found.answer : null
    return answer !== null
  }

  /** Whether the list is there and still belongs to the caret. */
  const offered = () => names.length > 0 && field.selectionStart === caret && field.selectionEnd === caret

  function offerNames() {
    const [v, s, e] = at()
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
      const line = range.getBoundingClientRect(), page = paper.getBoundingClientRect(), view = scroller.getBoundingClientRect()
      // The keyboard of an iPhone lies over the page.
      const { offsetTop, height } = window.visualViewport!
      const above = line.top - Math.max(view.top, offsetTop), below = Math.min(view.bottom, offsetTop + height) - line.bottom
      const under = below >= Math.min(above, ROWS * list.firstElementChild!.clientHeight)
      list.style.maxHeight = `${(under ? below : above) - 8}px`
      list.style.left = `${Math.max(8, Math.min(line.left - page.left, page.width - list.offsetWidth - 8))}px`
      list.style.top = `${(under ? line.bottom + 4 : line.top - 4 - list.offsetHeight) - page.top}px`
    })
    $effect(() => { list.children[picked]?.scrollIntoView({ block: 'nearest' }) })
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
    if (stale && event.inputType.startsWith(stale)) {
      event.preventDefault()
      return onstuck(foreign)
    }
    const [v, s, e] = at()
    const enter = /^insert(?:LineBreak|Paragraph)$/.test(event.inputType)
    if ((enter || event.data === ' ') && inCode(s)) return
    const change = s !== e ? null : enter && offered() ? putName(v, begin, s, names[picked]) : event.data === ' ' ? typedBox(v, s) : enter ? continueList(v, s) : null
    if (!change) return
    // After the last item comes an empty line, or the next words would still belong to it.
    if (enter && !change.insert && change.from && isListLine(v, s) && isListLine(v, change.from - 1)) {
      if (!/^\n(?:\n|$)/.test(v.slice(s, s + 2))) change.insert = '\n'
      change.select = [change.from + 1, change.from + 1]
    }
    if (event.cancelable && !event.isComposing) {
      event.preventDefault()
      apply(change)
    } else pending = change
  }

  function input(event: Event) {
    const { inputType = '', isComposing } = event as InputEvent, history = inputType.startsWith('history'), undo = inputType === 'historyUndo'
    if (!history) { back = []; forth = [] }
    else if (emptied) {
      const [from, to] = undo ? [back, forth] : [forth, back], next = from.pop()
      to.push(value)
      if (next !== undefined && next !== field.value) field.value = next
    }
    emptied ||= !field.value
    if (undo) passed -= Number(passed > 0 && value === floor)
    else if (field.value === floor && !isComposing) {
      passed++
      field.setSelectionRange(field.selectionStart, field.selectionEnd) // the browser begins another step then, so Undo comes by here again
    }
    stale = undo && field.value === floor && !passed ? 'historyUndo' : ''
    // Undo would select what the change replaced, and the next letter would take its place.
    if (undo && value === undone[0] && field.value === undone[1]) field.setSelectionRange(undone[2], undone[3])
    // And Chrome leaves the caret behind the end of the text while something else has the keys, such as the list.
    else if (field.selectionEnd > field.value.length) field.setSelectionRange(field.value.length, field.value.length)
    typed(!history) // it does not open the list again
    if (!pending) return
    const change = pending
    pending = null
    // The line break or the space is there already, just after where the caret was.
    if (change.from === change.to && change.insert.startsWith('\n')) apply({ from: field.selectionStart, to: field.selectionStart, insert: change.insert.slice(1), select: [change.select[0], change.select[0]] })
    else apply({ ...change, to: change.to + 1 })
  }

  function keys(event: KeyboardEvent) {
    if (event.isComposing || event.ctrlKey || event.metaKey) return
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

  /** A picture was pasted, or an address. Other text goes in as ever, also if a picture of it came along. */
  function paste(event: ClipboardEvent) {
    const text = event.clipboardData?.getData('text/plain').trim(), files = [...event.clipboardData?.files ?? []]
    if (text ? !linked(text) : !files.length) return
    event.preventDefault()
    if (!text) onfiles(files)
  }

  // Letters that are being composed in Chinese, Japanese or Korean are shown by
  // the field itself, with the marks the keyboard puts on them. An Android
  // keyboard composes every word, and those stay in color. It does not say
  // when the last one is done.
  function composing({ type, data }: CompositionEvent) {
    const on = type === 'compositionupdate'
    native = on && /[^\u0000-\u024f]/.test(data)
    oncompose(!on ? 0 : native ? 30_000 : 3000)
  }

  /** Where a part of the painted copy begins in the text. */
  export function placeOf(part: Element): number {
    const range = document.createRange()
    range.selectNodeContents(paper)
    range.setEndBefore(part)
    // Results before this one are not part of the text.
    const copy = range.cloneContents()
    copy.querySelectorAll('.hint').forEach(one => one.remove())
    return copy.textContent!.length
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
    const tick = toggleTask(field.value, place)
    if (document.activeElement === field) return apply({ ...tick, select: [field.selectionStart, field.selectionEnd] }, false) // the caret can be far away
    // Ticking a task while reading does not open the keyboard of a phone.
    field.setRangeText(tick.insert, tick.from, tick.to)
    typed()
  }

  /** Paints a block. Where only letters are new, they go into the old ones: when anything leaves the page, Chrome begins
   *  another step for Undo, and one would take back a single letter. */
  const draw = (part: Block) => (node: HTMLElement) => {
    const next = document.createElement('div')
    next.innerHTML = paint(part.text, part.inside)
    node.querySelectorAll('.tight').forEach(hint => hint.classList.remove('tight')) // nobody has measured the new ones yet
    const old = texts(node), now = texts(next)
    if (old.length === now.length) old.forEach((one, i) => { if (one.data !== now[i].data) one.data = now[i].data })
    if (!node.isEqualNode(next)) node.replaceChildren(...next.childNodes)
    const check = () => { // hides the hints that have no room beside their line
      const right = node.getBoundingClientRect().right
      for (const hint of node.querySelectorAll('.hint')) hint.classList.toggle('tight', hint.getBoundingClientRect().right > right)
    }
    const watch = new ResizeObserver(check)
    watch.observe(node)
    return () => watch.disconnect()
  }
</script>

<div class={['scroll', { away }]} {hidden} bind:this={scroller} onscroll={() => { if (!hidden) down = scroller.scrollTop }}>
  <div class={['editor', { native }]}>
    <div class="paint" bind:this={paper} aria-hidden="true" inert={finding} onmousedown={event => event.preventDefault()} onclick={press}>
      {#each parts as part (part.first ?? part)}
        <div {@attach draw(part)}></div>
      {/each}
    </div>
    <textarea bind:this={field} aria-label="Note" placeholder="Write, or try 67 miles to km" spellcheck="true" autocapitalize="sentences"
      onbeforeinput={before} oninput={input} onkeydown={keys} onpaste={paste} onclick={follow} onselectionchange={() => look()} onblur={() => names = []}
      {...names.length ? { role: 'combobox', 'aria-expanded': true, 'aria-autocomplete': 'list', 'aria-controls': 'names', 'aria-activedescendant': 'name-' + names[picked].id } : {}}
      oncompositionupdate={composing} oncompositionend={composing}></textarea>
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
  .paint { pointer-events: none; }
  .paint > :global(:last-child::after) { content: " "; } /* room for the caret after a last line break */
  textarea { position: absolute; inset: 0; width: 100%; height: 100%; resize: none; overflow: hidden; outline: 0;
    color: transparent; background: none; caret-color: var(--accent); }
  textarea::selection { color: #fff1d8; background: #486356; }
  textarea::placeholder { color: var(--secondary); opacity: 1; }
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
  .paint :global(.md-front) { color: var(--sea); }
  .paint :global(.md-answer) { color: var(--sea); }
  .paint :global(.hint) { position: absolute; z-index: 1; margin-inline-start: 2ch; padding: 0 0.5ch; pointer-events: auto; white-space: nowrap;
    font: inherit; color: var(--sea); background: color-mix(in srgb, var(--sea) 12%, transparent); }
  @media (hover: hover) { .paint :global(.hint:hover) { background: color-mix(in srgb, var(--sea) 22%, transparent); } }
  .paint :global(.hint.tight) { visibility: hidden; }

  .names { position: absolute; z-index: 2; width: min(26rem, 100% - 1rem); border: 1px solid transparent;
    background: linear-gradient(var(--raised) 0 0) padding-box, var(--dawn) border-box var(--raised); box-shadow: 0 0.5rem 1.5rem rgb(0 0 0 / 0.2); }
  .names small { flex: 0 1 auto; margin-inline-start: auto; font-size: 0.75rem; color: var(--secondary); }

  @media (width < 40em) { textarea, .paint { padding-top: 0.75rem; } }
  /* The copy has the colors, and its lines can go on on the next page. */
  @media print {
    .scroll { overflow: visible; }
    .scroll[hidden], textarea, .paint :global(.hint) { display: none; }
    .paint { padding: 0; }
  }
  @media (pointer: coarse) {
    .paint :global(.md-box)::after { content: ""; position: absolute; inset: -0.5rem -0.75rem; }
  }
  @media (forced-colors: active) {
    .paint { visibility: hidden; }
    textarea { color: CanvasText; caret-color: auto; }
  }
</style>
