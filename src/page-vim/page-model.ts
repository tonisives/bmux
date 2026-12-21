import { readField, textField } from './field'

export type Box = { left: number; right: number; top: number; bottom: number }
// One rendered stretch of a text node, or a form field. Offsets map each character to its source.
export type Run = { ch: number; text: string; element: Element; node?: Text; offsets?: number[]; field?: HTMLElement }
// `wrap` is the text a soft line break replaced; it is undefined where a line really ends.
export type PageLine = { runs: Run[]; text: string; box: Box; block: Element; wrap?: string }
export type PageModel = { lines: PageLine[]; text: string; truncated: boolean; roots: ShadowRoot[]; find: (node: Node, offset: number) => { line: number; ch: number } | undefined }
export type Fragment = { text: string; box: Box; block: Element; element: Element; node?: Text; offsets?: number[]; field?: HTMLElement; space: boolean; hard: boolean }

let nodeLimit = 12000
let skipped = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'SELECT', 'IFRAME', 'OBJECT', 'VIDEO', 'AUDIO', 'CANVAS', 'IMG', 'METER', 'PROGRESS'])
let typing = new Set(['text', 'search', 'url', 'tel', 'email', 'password', 'number'])

let sameRow = (a: Box, b: Box) => Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > Math.min(a.bottom - a.top, b.bottom - b.top) / 2
let union = (a: Box, b: Box): Box => ({ left: Math.min(a.left, b.left), right: Math.max(a.right, b.right), top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom) })
// Like Element.closest, but continues through open shadow roots.
export let closestAcross = (element: Element | undefined, selector: string) => {
  for (let current = element; current; current = (current.getRootNode() as ShadowRoot).host) {
    let found = current.closest(selector)
    if (found) return found
  }
}
let tableRow = (element: Element) => closestAcross(element, 'tr,[role="row"]')

// Fields the user can type into. Passwords and codes keep the page's own input.
export let typingField = (element: Element): HTMLElement | undefined => {
  if (element instanceof HTMLInputElement) return typing.has(element.type) && !element.disabled && !element.readOnly ? element : undefined
  return textField(element)
}
let fieldText = (field: HTMLElement) => {
  let value = textField(field) ? readField(field) : ''
  let label = field.getAttribute('placeholder') || field.getAttribute('aria-label') || 'Text field'
  return (value.trim() || label).slice(0, 2000).replace(/\s+/g, ' ').trim() || 'Text field'
}

export let parentOf = (element: Element): Element | null => element.assignedSlot ?? element.parentElement ?? (element.getRootNode() as ShadowRoot).host ?? null

let everywhere: Box = { left: -Infinity, right: Infinity, top: -Infinity, bottom: Infinity }
export let overlap = (a: Box, b: Box): Box => ({ left: Math.max(a.left, b.left), right: Math.min(a.right, b.right), top: Math.max(a.top, b.top), bottom: Math.min(a.bottom, b.bottom) })
// The area ancestors leave visible. Scrollable ancestors only count when asked: their text can be reached.
export let createClips = (scrollable: boolean) => {
  let known = new Map<Element, Box>()
  let clip = (element: Element | null): Box => {
    if (!element || element === document.body || element === document.documentElement) return everywhere
    let result = known.get(element)
    if (!result) {
      let style = getComputedStyle(element)
      result = style.position === 'fixed' ? everywhere : clip(parentOf(element))
      let cuts = (value: string) => value === 'hidden' || value === 'clip' || scrollable && value !== 'visible'
      let horizontal = cuts(style.overflowX), vertical = cuts(style.overflowY)
      if ((horizontal || vertical) && style.display !== 'inline' && style.display !== 'contents') {
        let box = element.getBoundingClientRect()
        result = overlap(result, { left: horizontal ? box.left : -Infinity, right: horizontal ? box.right : Infinity, top: vertical ? box.top : -Infinity, bottom: vertical ? box.bottom : Infinity })
      }
      known.set(element, result)
    }
    return result
  }
  return clip
}

// Joins fragments on one visual row, so table cells and inline markup read as a single line.
export let joinLines = (fragments: Fragment[]): PageLine[] => {
  let lines: PageLine[] = [], last: Fragment | undefined
  for (let fragment of fragments) {
    let line = lines.at(-1), gap = last ? fragment.box.left - last.box.right : 0, height = last ? last.box.bottom - last.box.top : 0
    let joined = line && last && !fragment.hard && sameRow(last.box, fragment.box) && gap > -2 && (gap < height * 8 || !!tableRow(last.element) && tableRow(last.element) === tableRow(fragment.element))
    if (!joined) {
      if (line && last && !fragment.hard && last.block === fragment.block) line.wrap = fragment.space ? ' ' : ''
      line = { runs: [], text: '', box: fragment.box, block: fragment.block }
      lines.push(line)
    } else if (fragment.space || gap > height / 4) line!.text += ' '
    line!.runs.push({ ch: line!.text.length, text: fragment.text, element: fragment.element, node: fragment.node, offsets: fragment.offsets, field: fragment.field })
    line!.text += fragment.text
    line!.box = union(line!.box, fragment.box)
    last = fragment
  }
  return lines
}

// Copies the text the author wrote: soft wraps disappear, real line ends stay.
export let copyLines = (lines: Pick<PageLine, 'text' | 'wrap'>[], from: { line: number; ch: number }, to: { line: number; ch: number }) => {
  let text = ''
  for (let index = from.line; index <= to.line && index < lines.length; index++) {
    let line = lines[index]
    text += line.text.slice(index === from.line ? from.ch : 0, index === to.line ? to.ch : undefined)
    if (index < to.line) text += line.wrap ?? '\n'
  }
  return text
}

type Characters = { text: string; offsets: number[] }
// Applies CSS whitespace rules, returning one part per authored line.
export let renderedText = (value: string, mode: string) => {
  let parts: (Characters & { space: boolean })[] = [{ text: '', offsets: [], space: false }]
  let preserve = mode === 'preserve' || mode === 'break-spaces', space = false
  for (let offset = 0; offset < value.length; offset++) {
    let character = value[offset], part = parts.at(-1)!
    if (character === '\n' && mode !== 'collapse') { parts.push({ text: '', offsets: [], space: false }); space = false; continue }
    if (/[\u200b\u00ad\ufeff\u2060\r]/.test(character)) continue
    if (!preserve && /[ \t\n\f]/.test(character)) { space = true; continue }
    if (space) {
      if (part.text) { part.text += ' '; part.offsets.push(offset - 1) } else part.space = true
      space = false
    }
    part.text += character === '\u00a0' || character === '\t' ? ' ' : character
    part.offsets.push(offset)
  }
  return { parts, trailing: space }
}

export let buildPage = (root: Element, keep?: Node): PageModel => {
  type Item = { node?: Text; field?: HTMLElement; element: Element; broken: boolean }
  let items: Item[] = [], roots: ShadowRoot[] = [], broken = false
  let visit = (node: Node, parent: Element) => {
    if (node.nodeType === Node.TEXT_NODE) {
      if (!node.nodeValue) return
      items.push({ node: node as Text, element: parent, broken }); broken = false
      return
    }
    if (!(node instanceof Element) || skipped.has(node.tagName.toUpperCase())) return
    if (node.tagName === 'BR') { broken = true; return }
    if (node instanceof HTMLElement) {
      if (node.dataset.bmuxVim || node.dataset.bmuxVimHints || node.dataset.bmuxVimPage) return
      if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement || node.isContentEditable) {
        let field = typingField(node)
        if (field) { items.push({ field, element: node, broken }); broken = false }
        // Read-only editors are page text; read-only inputs hold copies of it.
        if (field || !node.isContentEditable) return
      }
      // Collapsed sections and screen-reader labels keep measurable text inside a clipped box.
      if ((node.offsetWidth <= 1 || node.offsetHeight <= 1) && node.offsetParent) {
        let style = getComputedStyle(node)
        if (style.overflow !== 'visible' && style.display !== 'inline') return
      }
    }
    if (node.shadowRoot) roots.push(node.shadowRoot)
    let children: Iterable<Node> = node.shadowRoot?.childNodes ?? (node instanceof HTMLSlotElement && node.assignedNodes().length ? node.assignedNodes() : node.childNodes)
    for (let child of children) visit(child, node)
  }
  visit(root, root)
  let truncated = items.length > nodeLimit
  if (truncated) {
    let center = Math.max(0, items.findIndex(item => (item.node ?? item.field) === keep))
    let start = Math.max(0, Math.min(items.length - nodeLimit, center - nodeLimit / 2))
    items = items.slice(start, start + nodeLimit)
  }

  type Style = { visible: boolean; mode: string; block: Element }
  let styles = new Map<Element, Style>()
  let blockOf = (element: Element): Element => {
    let current: Element | null = element
    while (current && current !== root && /^(inline|contents|ruby)/.test(getComputedStyle(current).display) && getComputedStyle(current).display !== 'inline-block') current = parentOf(current)
    return current ?? root
  }
  let styleOf = (element: Element) => {
    let known = styles.get(element)
    if (!known) {
      known = { visible: element.checkVisibility({ opacityProperty: true, visibilityProperty: true }), mode: getComputedStyle(element).getPropertyValue('white-space-collapse') || 'collapse', block: element }
      if (known.visible) known.block = blockOf(element)
      styles.set(element, known)
    }
    return known
  }

  let range = document.createRange(), fragments: Fragment[] = [], space = false, hard = false
  let measure = (node: Text, from: number, to: number) => {
    range.setStart(node, from); range.setEnd(node, to)
    return [...range.getClientRects()].filter(rect => rect.width > 0 && rect.height > 0)
  }
  let clip = createClips(false)
  let push = (fragment: Omit<Fragment, 'space' | 'hard'>) => {
    // Collapsed text is laid out but can never be seen, so the cursor must skip it.
    let box = overlap(fragment.box, clip(fragment.element))
    if (box.right - box.left < 2 || box.bottom - box.top < (fragment.box.bottom - fragment.box.top) / 2) return
    fragments.push({ ...fragment, box, space, hard }); space = false; hard = false
  }
  for (let item of items) {
    if (item.broken) { hard = true; space = false }
    let style = styleOf(item.element)
    if (!style.visible) continue
    if (item.field) {
      let box = item.field.getBoundingClientRect()
      if (box.width > 8 && box.height > 8) push({ text: fieldText(item.field), box, block: style.block, element: item.field, field: item.field })
      continue
    }
    let node = item.node!, { parts, trailing } = renderedText(node.nodeValue!, style.mode)
    for (let [index, part] of parts.entries()) {
      if (index) { hard = true; space = false }
      if (part.space) space = true
      let { text, offsets } = part
      if (!text.trim()) { if (text) space = true; continue }
      let boxes = measure(node, offsets[0], offsets.at(-1)! + 1)
      if (!boxes.length) continue
      if (boxes.every(box => sameRow(box, boxes[0]))) {
        push({ text, offsets, node, element: item.element, block: style.block, box: boxes.reduce<Box>(union, boxes[0]) })
        continue
      }
      // A wrapped node: characters stay in row order, so search for each row's end.
      let boxAt = (position: number) => { for (; position < text.length; position++) { let box = measure(node, offsets[position], offsets[position] + 1)[0]; if (box) return { box, position } } }
      for (let start = 0; start < text.length;) {
        let first = boxAt(start)
        if (!first) break
        let low = first.position, high = text.length - 1
        while (low < high) {
          let middle = Math.ceil((low + high) / 2), found = boxAt(middle)
          if (!found || sameRow(found.box, first.box)) low = middle
          else high = middle - 1
        }
        let raw = text.slice(first.position, low + 1), content = raw.trimEnd()
        if (content) {
          if (/\s/.test(text.slice(start, first.position))) space = true
          let ends = offsets.slice(first.position, first.position + content.length), row = measure(node, ends[0], ends.at(-1)! + 1)
          push({ text: content, offsets: ends, node, element: item.element, block: style.block, box: row.reduce<Box>(union, first.box) })
        }
        if (raw.length > content.length) space = true
        start = low + 1
      }
    }
    if (trailing) space = true
  }

  let lines = joinLines(fragments), places = new Map<Node, { line: number; run: Run }[]>()
  for (let [index, line] of lines.entries()) {
    // Boxes use document coordinates so page scrolling does not invalidate them.
    line.box = { left: line.box.left + scrollX, right: line.box.right + scrollX, top: line.box.top + scrollY, bottom: line.box.bottom + scrollY }
    for (let run of line.runs) {
      let key = run.node ?? run.field!, list = places.get(key)
      if (list) list.push({ line: index, run }); else places.set(key, [{ line: index, run }])
    }
  }
  return {
    lines, truncated, roots, text: lines.map(line => line.text).join('\n'),
    find: (node, offset) => {
      let list = places.get(node)
      if (!list) return
      let place = list.findLast(({ run }) => !run.offsets || run.offsets[0] <= offset) ?? list[0]
      let index = place.run.offsets ? place.run.offsets.findLastIndex(value => value <= offset) : 0
      return { line: place.line, ch: place.run.ch + Math.max(0, index) }
    },
  }
}

export let runAt = (line: PageLine, ch: number) => line.runs.findLast(run => run.ch <= ch) ?? line.runs[0]

let boxRange: Range | undefined
// Viewport boxes for a span of characters, measured from the live document.
export let boxesFor = (line: PageLine, from: number, to: number): Box[] => {
  let range = boxRange ??= document.createRange(), boxes: Box[] = []
  for (let run of line.runs) {
    let start = Math.max(0, from - run.ch), end = Math.min(run.text.length, to - run.ch)
    if (start >= end) continue
    if (run.field) { boxes.push(run.field.getBoundingClientRect()); continue }
    let node = run.node!, offsets = run.offsets!
    if (!node.isConnected || offsets[end - 1] >= node.length) continue
    range.setStart(node, offsets[start]); range.setEnd(node, offsets[end - 1] + 1)
    for (let rect of range.getClientRects()) if (rect.width > 0) boxes.push(rect)
  }
  return boxes
}
