/**
 * Writing in a log, as in Logbook. This follows web/src/Editor.svelte, without its lists of
 * names, its files and its other notes. MIT License.
 *
 * It is a plain text field with a painted copy of its text behind it. The field does the typing,
 * the selection and the undo, and its own letters are transparent.
 */
import { pressed } from '../../../web/src/lib/keys';
import { continueList, isListLine, paint, shiftLines, toggleMarker, toggleTask, typedBox, type Change } from '../../../web/src/lib/markdown';
import { commitEdit, lineAnswer } from '../../../web/src/vendor/calc.js';

export function editor(field: HTMLTextAreaElement, copy: HTMLElement, onanswer: (answer: string | null) => void) {
  const at = () => [field.value, field.selectionStart, field.selectionEnd] as const;

  /** Paints the text, and hides the answers that have no room beside their line. */
  function draw() {
    copy.innerHTML = paint(field.value);
    fit();
    look();
  }
  function fit() {
    const { right } = copy.getBoundingClientRect();
    for (const hint of copy.querySelectorAll<HTMLElement>('.hint')) hint.classList.toggle('tight', hint.getBoundingClientRect().right > right);
  }

  /** Works out the line that has the caret. */
  function look() {
    const [value, start] = at();
    const line = value.slice(value.lastIndexOf('\n', start - 1) + 1).split('\n', 1)[0];
    const found = line.length < 2000 ? lineAnswer(line) : null;
    const answer = found && line.slice(found.head.length).trimEnd() !== found.tail ? found.answer : null;
    onanswer(answer);
    return answer !== null;
  }

  /** Changes the text as if it was typed, so that Undo takes it back. */
  function apply(change: Change | null) {
    if (!change) return;
    field.focus({ preventScroll: true });
    const old = field.value, way = field.selectionDirection;
    const expected = old.slice(0, change.from) + change.insert + old.slice(change.to);
    if (expected !== old) {
      field.setSelectionRange(change.from, change.to);
      const done = change.insert ? document.execCommand('insertText', false, change.insert) : document.execCommand('delete');
      if (!done || field.value !== expected) field.value = expected;
    }
    field.setSelectionRange(...change.select, way);
    draw();
  }

  /** The same for something that was pressed while nobody was writing. It leaves the keyboard of a phone closed. */
  function put(change: Change) {
    if (document.activeElement === field) return apply(change);
    const way = field.selectionDirection;
    field.setRangeText(change.insert, change.from, change.to);
    field.setSelectionRange(...change.select, way);
    draw();
  }

  /** Writes the answer of a line into it. False if there is none. */
  function insertAnswer(position = field.selectionStart) {
    const edit = commitEdit(field.value, position);
    if (!edit) return false;
    const end = edit.start + edit.text.length;
    put({ from: edit.start, to: edit.end, insert: edit.text, select: [end, end] });
    return true;
  }

  /** Adds a line at the end. */
  function add(line: string) {
    const from = field.value.length;
    const insert = (field.value && !field.value.endsWith('\n') ? '\n' : '') + line;
    put({ from, to: from, insert, select: [from + insert.length, from + insert.length] });
  }

  // Phones do not always say which key was pressed, but they do say what is coming. Where that
  // cannot be stopped, the change is made after it.
  let pending: Change | null = null;
  field.addEventListener('beforeinput', event => {
    const [value, start, end] = at();
    const enter = /^insert(?:LineBreak|Paragraph)$/.test(event.inputType);
    const change = start !== end ? null : event.data === ' ' ? typedBox(value, start) : enter ? continueList(value, start) : null;
    if (!change) return;
    if (event.cancelable && !event.isComposing) {
      event.preventDefault();
      apply(change);
    } else pending = change;
  });
  field.addEventListener('input', () => {
    draw();
    if (!pending) return;
    const change = pending;
    pending = null;
    // The line break or the space is there already, just after where the caret was.
    if (change.insert.startsWith('\n')) apply({ from: field.selectionStart, to: field.selectionStart, insert: change.insert.slice(1), select: [change.select[0], change.select[0]] });
    else apply({ ...change, to: change.to + 1 });
  });

  field.addEventListener('keydown', event => {
    if (event.isComposing) return;
    const [value, start, end] = at(), key = pressed(event);
    let change: Change | null = null;
    if (key === 'mod+enter') change = toggleTask(value, start);
    else if (key === 'mod+b') change = toggleMarker(value, start, end, '**');
    else if (key === 'mod+i') change = toggleMarker(value, start, end, '*');
    else if (key === 'escape') {
      // Then Tab goes on to the next thing on the page. Focus first, because the browser would
      // otherwise count from the last place that was clicked, which can be an answer in the copy.
      field.blur();
      field.focus({ preventScroll: true });
      return field.blur();
    }
    else if (key === 'tab' && start === end && /^[ \t]*(\n|$)/.test(value.slice(start)) && look() && insertAnswer()) return event.preventDefault();
    // Outside a list, Tab leaves the field, as it does everywhere.
    else if ((key === 'tab' || key === 'shift+tab') && (isListLine(value, start) || value.slice(start, end).includes('\n'))) change = shiftLines(value, start, end, event.shiftKey);
    if (!change) return;
    event.preventDefault();
    apply(change);
  });

  // Two things in the painted copy can be pressed: an answer, and the box of a task.
  copy.addEventListener('mousedown', event => event.preventDefault());
  copy.addEventListener('click', event => {
    const part = (event.target as HTMLElement).closest('.hint, .md-box');
    if (!part) return;
    const range = document.createRange();
    range.selectNodeContents(copy);
    range.setEndBefore(part);
    const before = range.cloneContents();
    before.querySelectorAll('.hint').forEach(one => one.remove()); // answers are not part of the text
    const place = before.textContent!.length;
    if (part.matches('.hint')) insertAnswer(place);
    else put({ ...toggleTask(field.value, place), select: [field.selectionStart, field.selectionEnd] });
  });

  // Letters that are being composed in Chinese, Japanese or Korean are shown by the field itself.
  const native = (on: boolean) => field.parentElement!.classList.toggle('native', on);
  field.addEventListener('compositionupdate', event => native(/[^\u0000-\u024f]/.test(event.data)));
  field.addEventListener('compositionend', () => native(false));
  document.addEventListener('selectionchange', () => { if (document.activeElement === field) look(); });
  new ResizeObserver(fit).observe(copy);
  draw();

  return { add, insertAnswer };
}
