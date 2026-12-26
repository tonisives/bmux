export type TextField = HTMLInputElement | HTMLTextAreaElement | HTMLElement

export let textField = (element: Element | null): TextField | undefined => {
  if (!(element instanceof HTMLElement)) return
  // GitHub covers code with an aria-readonly textarea that holds the whole file.
  if (element.getAttribute('aria-readonly') === 'true') return
  if (element instanceof HTMLTextAreaElement) return !element.disabled && !element.readOnly ? element : undefined
  if (element instanceof HTMLInputElement) {
    // Codes and short structured values need the page's native typing behavior.
    if (element.maxLength >= 0 && element.maxLength <= 6 || element.autocomplete.split(/\s+/).includes('one-time-code') || ['numeric', 'decimal'].includes(element.inputMode)) return
    return ['text', 'search', 'url', 'tel', 'email'].includes(element.type) && !element.disabled && !element.readOnly ? element : undefined
  }
  if (!element.isContentEditable) return
  let field = element
  while (field.parentElement?.isContentEditable) field = field.parentElement
  return field.getAttribute('aria-readonly') !== 'true' && field.getAttribute('aria-disabled') !== 'true' ? field : undefined
}

// A stretch of a rich field's text: a text node, or the break that holds an empty line open.
type Piece = { at: number; node: Node }
let richText = (root: Node) => {
  let text = '', pieces: Piece[] = [], gaps: number[] = []
  let visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) { pieces.push({ at: text.length, node }); text += (node.nodeValue ?? '').replace(/\u00a0/g, ' '); return }
    if (!(node instanceof HTMLElement)) return
    if (node.tagName === 'BR') { pieces.push({ at: text.length, node }); text += '\n'; return }
    let children = [...node.childNodes]
    // Chromium adds a final BR as a caret placeholder on an empty last line.
    let last = children.at(-1) instanceof HTMLBRElement ? children.pop() : undefined
    let previousBlock = false, first = true
    for (let child of children) {
      // CodeMirror leaves these where it has not rendered lines outside the window.
      if (child instanceof HTMLElement && child.classList.contains('cm-gap')) { gaps.push(text.length); continue }
      let display = child instanceof HTMLElement ? getComputedStyle(child).display : ''
      if (display === 'none' || child instanceof HTMLElement && ['SCRIPT', 'STYLE'].includes(child.tagName)) continue
      let block = ['block', 'list-item', 'table-row', 'flex', 'grid', 'flow-root'].includes(display)
      if (!first && (block || previousBlock)) text += '\n'
      visit(child)
      previousBlock = block; first = false
    }
    if (last) pieces.push({ at: text.length, node: last })
  }
  visit(root)
  return { text, pieces, gaps }
}
let editableText = (node: Node) => richText(node).text

// Read logical lines and raw spacing, without innerText's paragraph margins and
// whitespace collapsing. Website styles should not change the plain-text draft.
export let readField = (field: TextField) => field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement ? field.value : editableText(field)

export type FieldSelection = { anchor: number; head: number }

export let plainField = (field: Element): field is HTMLInputElement | HTMLTextAreaElement => field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement
// Where an offset in a rich field's text sits in the page, and back.
export let richPoint = (field: TextField, offset: number) => {
  let piece = richText(field).pieces.findLast(({ at }) => at <= offset)
  if (!piece) return
  let { node, at } = piece
  return node.nodeType === Node.TEXT_NODE ? { node, offset: Math.min(offset - at, node.nodeValue!.length) } : { node, offset: 0 }
}
export let richOffset = (field: TextField, node: Node, offset: number) => {
  let { text, pieces } = richText(field), known = pieces.find(piece => piece.node === node)
  if (known) return known.at + (node.nodeType === Node.TEXT_NODE ? offset : 0)
  let child = node.childNodes[offset]
  let inside = child ? pieces.find(piece => child.contains(piece.node)) : undefined
  if (inside) return inside.at
  let before = pieces.findLast(piece => node.contains(piece.node) && (!child || !!(piece.node.compareDocumentPosition(child) & Node.DOCUMENT_POSITION_FOLLOWING)))
  return before ? before.at + (before.node.nodeType === Node.TEXT_NODE ? before.node.nodeValue!.length : 0) : text ? undefined : 0
}
let selectionIn = (field: Element) => (field.getRootNode() as ShadowRoot & { getSelection?: () => Selection | null }).getSelection?.() ?? window.getSelection()
// Where the native selection ends, or starts.
export let fieldCaret = (field: TextField, first = false) => {
  if (plainField(field)) return field.selectionStart ?? field.value.length
  let selection = selectionIn(field), offset = (node: Node | null | undefined, at: number) => node && field.contains(node) ? richOffset(field, node, at) : undefined
  let head = offset(selection?.focusNode, selection?.focusOffset ?? 0)
  return first && head !== undefined ? Math.min(head, offset(selection?.anchorNode, selection?.anchorOffset ?? 0) ?? head) : head
}
let onMac = () => /Mac/.test(navigator.platform)
let press = (field: TextField, init: KeyboardEventInit & { which: number }) => !field.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, composed: true, cancelable: true, keyCode: init.which, ...init }))
// `edge` goes on to that end of the text, past what is rendered.
let selectRich = (field: TextField, from: number, to: number, edge?: 'start' | 'end') => {
  let place = (offset: number) => {
    let point = richPoint(field, offset)
    if (!point) return { node: field as Node, offset: 0 }
    return point.node.nodeType === Node.TEXT_NODE ? point : { node: point.node.parentNode!, offset: [...point.node.parentNode!.childNodes].indexOf(point.node as ChildNode) }
  }
  let start = place(from), end = from === to ? start : place(to)
  if (edge === 'start') [start, end] = [end, start]
  selectionIn(field)?.setBaseAndExtent(start.node, start.offset, end.node, end.offset)
  if (!edge) return
  document.dispatchEvent(new Event('selectionchange'))
  let mac = onMac()
  press(field, edge === 'end' ? { key: 'End', code: 'End', which: 35, shiftKey: true, metaKey: mac, ctrlKey: !mac } : { key: 'Home', code: 'Home', which: 36, shiftKey: true, metaKey: mac, ctrlKey: !mac })
}
// Puts the native caret in a focused field.
export let setCaret = (field: TextField, offset: number) => { if (plainField(field)) selectField(field, { anchor: offset, head: offset }); else selectRich(field, offset, offset) }
export let difference = (before: string, after: string) => {
  let from = 0, to = before.length, end = after.length
  while (from < Math.min(to, end) && before[from] === after[from]) from++
  while (to > from && end > from && before[to - 1] === after[end - 1]) { to--; end-- }
  return { from, to, insert: after.slice(from, end) }
}
// What CodeMirror has not rendered: lines above and below, and offsets of line ends with more lines after them.
export let missing = (field: TextField) => {
  if (!field.classList.contains('cm-content')) return { above: false, below: false, inside: [] }
  let { text, gaps } = richText(field)
  return { above: field.firstElementChild?.classList.contains('cm-gap') === true, below: field.lastElementChild?.classList.contains('cm-gap') === true, inside: gaps.filter(gap => gap > 0 && gap < text.length) }
}
export let partlyRendered = (field: TextField) => { let { above, below, inside } = missing(field); return above || below || inside.length > 0 }
let lineStart = (text: string, at: number) => at > 0 ? text.lastIndexOf('\n', at - 1) + 1 : 0
// Whether a line next to the one around an offset is still to be rendered.
export let cutOff = (field: TextField, at: number) => {
  if (!field.classList.contains('cm-content')) return false
  let { text, gaps } = richText(field), start = lineStart(text, at), end = text.indexOf('\n', at)
  return gaps.some(gap => gap === start - 1 || gap === (end < 0 ? text.length : end) || !gap && !start)
}
// Where an offset of an earlier text is now. The lines a field renders can change with every edit and scroll.
export let relocate = (field: TextField, value: string, at: number, gaps: number[] = []) => {
  let now = readField(field)
  if (now === value) return at
  if (!field.classList.contains('cm-content')) return
  for (let reach of [200, 60, 20]) {
    let from = Math.max(0, at - reach, ...gaps.filter(gap => gap < at)), around = value.slice(from, Math.min(at + reach, ...gaps.filter(gap => gap >= at)))
    let found = around.trim() ? now.indexOf(around) : -1
    if (found >= 0) return found + at - from
  }
  // Sometimes only the line itself is still rendered.
  let start = lineStart(value, at), line = value.slice(start).split('\n')[0], found = line.trim() ? `\n${now}\n`.indexOf(`\n${line}\n`) : -1
  if (found >= 0) return found + at - start
}
// Text between two offsets, with the lines in between that are not rendered.
export let readRange = (field: TextField, from: number, to: number, edge?: 'start' | 'end') => {
  let text = readField(field).slice(from, to)
  if (plainField(field) || !edge && !missing(field).inside.some(gap => from <= gap && to > gap)) return text
  let data = new DataTransfer()
  field.focus({ preventScroll: true })
  selectRich(field, from, to, edge)
  document.dispatchEvent(new Event('selectionchange'))
  field.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, composed: true, cancelable: true, clipboardData: data }))
  field.blur()
  return data.getData('text/plain') || text
}
// Finds a position again after the lines around it were rendered anew.
export let trackSpot = (field: TextField, at: number) => {
  let text = readField(field), gaps = missing(field).inside, column = at - lineStart(text, at)
  return () => {
    let known = relocate(field, text, at, gaps), lines = [...field.children], gap = (line?: Element) => !line || line.classList.contains('cm-gap')
    if (known !== undefined) return known
    // A line that holds the selection stands alone between lines that are not rendered.
    let line = lines.find((line, index) => !gap(line) && gap(lines[index - 1]) && (gap(lines[index + 1]) || gap(lines[index + 2]))), start = line && richOffset(field, line, 0)
    return start === undefined ? undefined : start + column
  }
}
// CodeMirror keeps the line with its selection rendered, so a long Vim selection can start there.
export let holdLine = (field: TextField, at: number) => {
  let spot = trackSpot(field, at)
  field.focus({ preventScroll: true })
  selectRich(field, at, Math.min(readField(field).length, at + 1))
  document.dispatchEvent(new Event('selectionchange'))
  field.blur()
  return spot
}

export let selectField = (field: TextField, selection: FieldSelection) => {
  if (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement && ['text', 'search', 'url', 'tel'].includes(field.type)) {
    let anchor = Math.min(field.value.length, selection.anchor), head = Math.min(field.value.length, selection.head)
    field.setSelectionRange(Math.min(anchor, head), Math.max(anchor, head), anchor > head ? 'backward' : 'forward')
  } else if (field.classList.contains('public-DraftEditor-content') && document.activeElement === field) {
    let blocks = [...field.querySelectorAll<HTMLElement>('[data-block="true"]')]
    let point = (offset: number) => {
      for (let block of blocks) {
        let length = editableText(block).length
        if (offset > length && block !== blocks.at(-1)) { offset -= length + 1; continue }
        let walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT), last: Node | undefined
        while (walker.nextNode()) {
          let node = walker.currentNode, length = node.nodeValue!.length
          if (offset <= length) return { node, offset }
          offset -= length; last = node
        }
        return last ? { node: last, offset: last.nodeValue!.length } : { node: block, offset: 0 }
      }
    }
    let anchor = point(selection.anchor), head = point(selection.head)
    if (anchor && head) {
      window.getSelection()?.setBaseAndExtent(anchor.node, anchor.offset, head.node, head.offset)
      document.dispatchEvent(new Event('selectionchange'))
    }
  }
}

let selectRichContents = (field: HTMLElement) => {
  let selection = window.getSelection(), range = document.createRange()
  // Select within text blocks so replacement does not insert before them.
  let start: Node = field, end: Node = field
  while (start.firstChild) start = start.firstChild
  while (end.lastChild) end = end.lastChild
  if (start instanceof HTMLBRElement) range.setStartBefore(start)
  else range.setStart(start, 0)
  if (end instanceof HTMLBRElement) range.setEndAfter(end)
  else range.setEnd(end, end.nodeType === Node.TEXT_NODE ? end.nodeValue!.length : end.childNodes.length)
  selection?.removeAllRanges(); selection?.addRange(range)
}

export let renderField = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
// CodeMirror renders the lines a large change brings into view over the next frames.
let renderLines = async (field: TextField) => {
  let text = ''
  for (let same = 0, frames = 0; same < 2 && frames < 12; frames++) { await renderField(); let now = readField(field); same = now === text ? same + 1 : 0; text = now }
}

let pastes = (field: TextField) => ['public-DraftEditor-content', 'cm-content'].some(name => field.classList.contains(name)) || field.hasAttribute('data-lexical-editor')
// Replaces a stretch of a rich field's text through its own editing, so its model and undo follow.
export let replaceRich = (field: TextField, from: number, to: number, insert: string, edge?: 'start' | 'end'): boolean | Promise<boolean> => {
  let before = readField(field), value = before.slice(0, from) + insert + before.slice(to), partly = partlyRendered(field)
  let done = () => field.isConnected && (readField(field) === value || relocate(field, value, from + insert.length) !== undefined || partly && !value.slice(Math.max(0, from - 20), from + insert.length + 20).trim())
  let select = () => { if (!from && to === before.length && !partlyRendered(field)) selectRichContents(field); else selectRich(field, from, to, edge) }
  field.focus({ preventScroll: true })
  // Right after they get focus, editors ignore a caret with no text before it, but not a selection.
  if (pastes(field) && from === to && before && !/[^\n]/.test(before.slice(0, from))) { if (to < before.length) insert += before[to++]; else insert = before[--from] + insert }
  if (field.classList.contains('cm-content')) {
    select()
    let data = new DataTransfer(); data.setData('text/plain', insert)
    field.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, composed: true, cancelable: true, clipboardData: data }))
    return partly ? renderLines(field).then(done) : done()
  }
  if (pastes(field)) return (async () => {
    // Focus, selection, and paste each update the editor's controlled state.
    // Let each render finish before issuing the next event or blurring.
    await renderField()
    if (!field.isConnected) return false
    select()
    document.dispatchEvent(new Event('selectionchange'))
    await renderField()
    let handled: boolean
    if (insert) {
      let data = new DataTransfer(); data.setData('text/plain', insert)
      handled = !field.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, composed: true, cancelable: true, clipboardData: data }))
    } else handled = press(field, { key: 'Backspace', code: 'Backspace', which: 8 })
    await renderField()
    return handled && done()
  })()
  select()
  // insertText with embedded newlines can create paragraphs whose innerText
  // gains extra blank lines. Explicit line breaks preserve the plain draft.
  let lines = insert.split('\n')
  // An empty insert leaves a zero-height paragraph with no caret placeholder.
  // Native deletion leaves a proper empty editing line for the next live edit.
  if ((lines[0] || to > from) && !document.execCommand(lines[0] ? 'insertText' : 'delete', false, lines[0])) return false
  for (let line of lines.slice(1)) {
    if (!document.execCommand('insertLineBreak')) return false
    if (line && !document.execCommand('insertText', false, line)) return false
  }
  return done()
}
// The page's own undo, which also knows what was typed before Vim came in.
export let undoRich = async (field: TextField, redo: boolean) => {
  let mac = onMac()
  field.focus({ preventScroll: true })
  if (!press(field, { key: redo && mac ? 'Z' : redo ? 'y' : 'z', code: redo && !mac ? 'KeyY' : 'KeyZ', which: redo && !mac ? 89 : 90, metaKey: mac, ctrlKey: !mac, shiftKey: redo && mac })) document.execCommand(redo ? 'redo' : 'undo')
  await (field.classList.contains('cm-content') ? renderLines(field) : renderField())
}

export let writeField = (field: TextField, value: string, selection: FieldSelection) => {
  if (!field.isConnected || textField(field) !== field) return false
  if (field instanceof HTMLInputElement) {
    selection = { anchor: value.slice(0, selection.anchor).replace(/[\r\n]/g, '').length, head: value.slice(0, selection.head).replace(/[\r\n]/g, '').length }
    value = value.replace(/[\r\n]/g, '')
  }
  if (readField(field) !== value) {
    if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
      if (!field.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, composed: true, cancelable: true, inputType: 'insertReplacementText', data: value }))) return false
      // Bypass React's instance value tracker, then notify its real page handlers.
      let prototype = field instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype
      Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(field, value)
      field.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertReplacementText', data: value }))
      field.dispatchEvent(new Event('change', { bubbles: true }))
    } else {
      // Rich editors can consume a replacement beforeinput and mutate their
      // model while cancelling it. Select the full draft before native editing;
      // a separate preflight event would insert at the old caret and abort sync.
      // Native editing preserves the rich editor's model, input events, and undo.
      // Never replace its HTML: Draft.js/Lexical and other composers own that DOM.
      return replaceRich(field, 0, readField(field).length, value)
    }
  }
  if (!field.isConnected || readField(field) !== value) return false
  selectField(field, selection)
  return true
}
