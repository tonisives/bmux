import { plainField, readField, textField } from './field'
import { mirrorOf, mirrored, shiftOf } from './field-mirror'
import { findSections } from './page-sections'

export type Box = { left: number; right: number; top: number; bottom: number }
// One rendered stretch of a text node, a form field, or a control without text such as an icon button.
// Offsets map each character to its source. A `blank` run is an empty line of a field.
export type Run = { ch: number; text: string; element: Element; node?: Text; offsets?: number[]; field?: HTMLElement; control?: boolean; blank?: boolean }
// `wrap` is the text a soft line break replaced; it is undefined where a line really ends.
// A `sticky` line can stay in place while the text around it scrolls.
export type PageLine = { runs: Run[]; text: string; box: Box; block: Element; section: number; fixed: boolean; sticky?: boolean; wrap?: string }
// A run of lines the cursor moves through on its own, such as a sidebar.
export type Section = { from: number; to: number; fixed: boolean }
export type PageModel = { root: Element; lines: PageLine[]; sections: Section[]; text: string; truncated: boolean; roots: ShadowRoot[]; find: (node: Node, offset: number) => { line: number; ch: number } | undefined }
// `layer` scrolls or sticks apart from the text around it. `across` is the width its scrollable ancestors show.
export type Fragment = { text: string; box: Box; block: Element; element: Element; node?: Text; offsets?: number[]; field?: HTMLElement; control?: boolean; blank?: boolean; space: boolean; hard: boolean; section?: number; layer?: Element; fixed?: Element; sticky?: boolean; across?: Box; rtl?: boolean }

let nodeLimit = 12000
let skipped = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'SELECT', 'IFRAME', 'OBJECT', 'VIDEO', 'AUDIO', 'CANVAS', 'IMG', 'METER', 'PROGRESS'])
// Stands for a control without text, so the cursor has one place to stop.
export let controlText = '\ufffc'
let pressable = new Set(['button', 'checkbox', 'image', 'radio', 'reset', 'submit'])
let pressRoles = new Set(['button', 'checkbox', 'link', 'menuitem', 'radio', 'switch', 'tab'])
let isControl = (element: HTMLElement) => {
  if (element instanceof HTMLInputElement) return pressable.has(element.type) && !element.disabled
  if (element instanceof HTMLButtonElement) return !element.disabled
  if (element instanceof HTMLAnchorElement && element.href || element.tagName === 'SUMMARY') return true
  return pressRoles.has(element.getAttribute('role') ?? '') && element.ariaDisabled !== 'true'
}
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

// Fields the user can type into. Passwords and codes keep the page's own input.
export let typingField = (element: Element): HTMLElement | undefined => {
  if (element instanceof HTMLInputElement) return typing.has(element.type) && !element.disabled && !element.readOnly ? element : undefined
  return textField(element)
}
let fieldText = (field: HTMLElement) => {
  let value = textField(field) ? readField(field) : ''
  let label = ['placeholder', 'aria-placeholder', 'data-placeholder', 'aria-label'].map(name => field.getAttribute(name)).find(Boolean) || 'Text field'
  return (value.trim() || label).slice(0, 2000).replace(/\s+/g, ' ').trim() || 'Text field'
}

export let parentOf = (element: Element): Element | null => element.assignedSlot ?? element.parentElement ?? (element.getRootNode() as ShadowRoot).host ?? null

let everywhere: Box = { left: -Infinity, right: Infinity, top: -Infinity, bottom: Infinity }
let nowhere: Box = { left: 0, right: 0, top: 0, bottom: 0 }
// Clips that hide an element while screen readers still find it.
let concealed = (style: CSSStyleDeclaration) => /^(circle|ellipse)\(0|^inset\((50|100)%/.test(style.clipPath) || /^(absolute|fixed)$/.test(style.position) && /^rect\((\S+), \1, \1, \1\)$/.test(style.clip)
export let overlap = (a: Box, b: Box): Box => ({ left: Math.max(a.left, b.left), right: Math.min(a.right, b.right), top: Math.max(a.top, b.top), bottom: Math.min(a.bottom, b.bottom) })
// The area ancestors leave visible. Scrollable ancestors only count when asked: their text can be reached.
// Buttons and icons are at most this large. Larger controls are whole cards or pictures.
let large = (box: Box) => box.right - box.left > 400 || box.bottom - box.top > 64
let pictureIn = (element: Element) => element instanceof HTMLAnchorElement && !element.textContent.trim() ? element.querySelector('img,video') : null
// A link can span its whole column around a smaller picture, or crop a larger one.
let controlBox = (element: Element): Box => {
  let box = element.getBoundingClientRect(), picture = large(box) && pictureIn(element)?.getBoundingClientRect(), part = picture && overlap(picture, box)
  return part && part.right > part.left && part.bottom > part.top ? part : box
}

export let createClips = (scrollable: boolean) => {
  let known = new Map<Element, Box>()
  let clip = (element: Element | null): Box => {
    if (!element || element === document.body || element === document.documentElement) return everywhere
    let result = known.get(element)
    if (!result) {
      let style = getComputedStyle(element)
      result = concealed(style) ? nowhere : style.position === 'fixed' ? everywhere : clip(parentOf(element))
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

type Row = { parts: Fragment[]; mixed: boolean; next?: Row; wrap?: string }
// A button drawn inside a field, such as clear or search, belongs to the field's row.
let nested = (a: Fragment, b: Fragment) => !!(a.field && b.control || a.control && b.field)
let gapBetween = (a: Box, b: Box) => Math.max(a.left - b.right, b.left - a.right)
// Joins text on one visual row into a single line, so every row has one number.
export let joinLines = (fragments: Fragment[]): PageLine[] => {
  let lines: PageLine[] = [], rows: Row[] = [], places = new Map<number, Row[]>(), last: { row: Row; part: Fragment } | undefined
  let finish = () => {
    // Order rows from top to bottom within each layer; a layer keeps its place in the page.
    let layers = new Map<Element | undefined, Row[]>()
    for (let row of rows) { let { layer } = row.parts[0], list = layers.get(layer); if (list) list.push(row); else layers.set(layer, [row]) }
    for (let layer of layers.values()) layer.sort((a, b) => a.parts[0].box.top - b.parts[0].box.top)
    let ordered = rows.map(row => layers.get(row.parts[0].layer)!.shift()!)
    for (let [index, row] of ordered.entries()) {
      let { block, rtl, fixed, sticky, section = 0 } = row.parts[0], line: PageLine = { runs: [], text: '', box: row.parts[0].box, block, section, fixed: !!fixed, sticky }, before: Fragment | undefined
      if (row.mixed) row.parts.sort((a, b) => rtl ? b.box.right - a.box.right : a.box.left - b.box.left)
      for (let part of row.parts) {
        if (before && (part.space || part.control || before.control || gapBetween(before.box, part.box) > (before.box.bottom - before.box.top) / 8)) line.text += ' '
        line.runs.push({ ch: line.text.length, text: part.text, element: part.element, node: part.node, offsets: part.offsets, field: part.field, control: part.control, blank: part.blank })
        line.text += part.text; line.box = union(line.box, part.box); before = part
      }
      if (row.next && row.next === ordered[index + 1]) line.wrap = row.wrap
      lines.push(line)
    }
    rows = []; places.clear(); last = undefined
  }
  let keys = ({ box }: Fragment) => Array.from({ length: Math.min(60, Math.floor(box.bottom / 16) - Math.floor(box.top / 16) + 1) }, (_, index) => Math.floor(box.top / 16) + index)
  let fits = (row: Row, fragment: Fragment) => {
    if (row.parts[0].layer !== fragment.layer) return false
    let near = row.parts.reduce((a, b) => gapBetween(b.box, fragment.box) < gapBetween(a.box, fragment.box) ? b : a)
    return (gapBetween(near.box, fragment.box) > -2 || nested(near, fragment)) && sameRow(near.box, fragment.box)
  }
  for (let fragment of fragments) {
    if (last && last.part.section !== fragment.section) finish()
    let previous = last?.row, row = previous && fits(previous, fragment) ? previous : keys(fragment).flatMap(key => places.get(key) ?? []).find(row => fits(row, fragment))
    if (row) {
      if (row !== previous || fragment.box.left < last!.part.box.left) row.mixed = true
      row.parts.push(fragment); row.next = undefined
    } else {
      row = { parts: [fragment], mixed: false }
      if (previous && !fragment.hard && last!.part.block === fragment.block) { previous.next = row; previous.wrap = fragment.space ? ' ' : '' }
      rows.push(row)
    }
    for (let key of keys(fragment)) { let list = places.get(key); if (!list) places.set(key, [row]); else if (!list.includes(row)) list.push(row) }
    last = { row, part: fragment }
  }
  finish()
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
  return text.replace(/^(\ufffc ?)+|( ?\ufffc)+/gm, '')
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

// The lines of text that keeps its own line breaks. Unlike the page, a field has empty lines to stop on.
let fieldParts = (value: string, whole: boolean): (Characters & { space: boolean; blank?: boolean })[] => {
  let start = 0, lines = (whole ? value.slice(0, -1) : value).split('\n')
  return lines.map((line, index) => {
    let { text, offsets } = renderedText(line, 'preserve').parts[0], from = start
    start += line.length + 1
    return text ? { text, offsets: offsets.map(offset => offset + from), space: false } : { text, offsets: [from], space: false, blank: whole || index > 0 && index < lines.length - 1 }
  })
}
// Line numbers that code editors draw beside their text.
export let gutters = '.cm-gutters,.CodeMirror-gutters,.CodeMirror-gutter-wrapper,.ace_gutter,.monaco-editor .margin'
let opensLine = (element: Element) => { let before = element.previousSibling; return !before || before instanceof HTMLBRElement || before instanceof Element && getComputedStyle(before).display === 'block' }

// Drops controls that lie over text, such as a link stretched across its card. The text leads there already.
let withoutCovers = (fragments: Fragment[]) => {
  let taken = new Map<number, Fragment[]>(), keys = ({ box }: Fragment) => Array.from({ length: Math.min(60, Math.floor(box.bottom / 32) - Math.floor(box.top / 32) + 1) }, (_, index) => Math.floor(box.top / 32) + index)
  let take = (fragment: Fragment) => { for (let key of keys(fragment)) { let list = taken.get(key); if (list) list.push(fragment); else taken.set(key, [fragment]) } }
  if (!fragments.some(fragment => fragment.control)) return fragments
  for (let fragment of fragments) if (!fragment.control && !fragment.field) take(fragment)
  let covers = (control: Fragment, other: Fragment) => {
    let { left, right, top, bottom } = overlap(control.box, other.box), size = (box: Box) => (box.right - box.left) * (box.bottom - box.top)
    return control.layer === other.layer && right > left && bottom > top && (right - left) * (bottom - top) > Math.min(size(control.box), size(other.box)) / 4
  }
  return fragments.filter(fragment => {
    if (!fragment.control) return true
    if (keys(fragment).some(key => taken.get(key)?.some(other => covers(fragment, other)))) return false
    take(fragment); return true
  })
}

// A bar is often built from several fixed boxes laid over one strip. It still reads as one row.
let joinBars = (fragments: Fragment[]) => {
  let boxes = new Map([...new Set(fragments.map(fragment => fragment.fixed))].filter(fixed => !!fixed).map(fixed => [fixed, fixed.getBoundingClientRect()]))
  let strips = [...boxes].filter(([, box]) => box.width && box.height && Math.min(box.width, box.height) <= 120)
  let inside = (a: Box, b: Box) => a.left >= b.left - 2 && a.right <= b.right + 2 && a.top >= b.top - 2 && a.bottom <= b.bottom + 2
  let bars = new Map<Element, Element>()
  for (let [part, box] of strips) {
    let around = strips.filter(([other, area]) => other !== part && inside(box, area)).sort(([, a], [, b]) => b.width * b.height - a.width * a.height)[0]
    if (around && bars.get(around[0]) !== part) bars.set(part, around[0])
  }
  if (!bars.size) return
  let sections = new Map<Element, number>()
  for (let fragment of fragments) {
    if (!fragment.fixed) continue
    let bar = bars.get(fragment.fixed) ?? fragment.fixed
    if (bar === fragment.fixed && ![...bars.values()].includes(bar)) continue
    if (!sections.has(bar)) sections.set(bar, fragment.section!)
    fragment.section = sections.get(bar); fragment.layer = bar
  }
}

export let buildPage = (root: Element, keep?: Node): PageModel => {
  type Item = { node?: Text; field?: HTMLElement; control?: boolean; icon?: boolean; blank?: boolean; element: Element; broken: boolean }
  let items: Item[] = [], roots: ShadowRoot[] = [], broken = false
  let icon = (element: Element) => { items.push({ control: true, icon: true, element, broken: false }) }
  let visit = (node: Node, parent: Element, inside?: HTMLElement) => {
    if (node.nodeType === Node.TEXT_NODE) {
      if (!node.nodeValue) return
      items.push({ node: node as Text, element: parent, field: inside, broken }); broken = false
      return
    }
    if (!(node instanceof Element) || skipped.has(node.tagName.toUpperCase())) {
      if (node instanceof HTMLImageElement) icon(node)
      return
    }
    if (node instanceof SVGSVGElement) { icon(node); if (!node.querySelector('text')) return }
    if (node.tagName === 'BR') { if (inside && opensLine(node)) items.push({ blank: true, element: node, field: inside, broken }); broken = true; return }
    if (node instanceof HTMLElement) {
      if (node.dataset.bmuxVim || node.dataset.bmuxVimPage || node.role === 'tooltip') return
      if (node.matches(gutters)) return
      if (!inside && (plainField(node) || node.isContentEditable)) {
        let field = typingField(node), text = field && textField(field)
        // The text of a field is part of the page. Empty fields and passwords are one stop.
        if (text && !plainField(text) && readField(text).trim()) inside = text
        else {
          if (field) { items.push({ field, node: text && mirrorOf(text), element: node, broken }); broken = false }
          else if (isControl(node)) { items.push({ control: true, element: node, broken }); broken = false }
          // Read-only editors are page text; read-only inputs hold copies of it.
          if (field || !node.isContentEditable) return
        }
      }
      // Collapsed sections and screen-reader labels keep measurable text inside a clipped box.
      if ((node.offsetWidth <= 1 || node.offsetHeight <= 1) && node.offsetParent) {
        let style = getComputedStyle(node)
        if (style.overflow !== 'visible' && style.display !== 'inline') return
      }
      if (isControl(node)) { items.push({ control: true, element: node, broken }); broken = false }
    }
    if (node.shadowRoot) roots.push(node.shadowRoot)
    let children: Iterable<Node> = node.shadowRoot?.childNodes ?? (node instanceof HTMLSlotElement && node.assignedNodes().length ? node.assignedNodes() : node.childNodes)
    for (let child of children) visit(child, node, inside)
  }
  visit(root, root)
  let truncated = items.length > nodeLimit
  if (truncated) {
    let center = Math.max(0, items.findIndex(item => (item.node ?? item.element) === keep))
    let start = Math.max(0, Math.min(items.length - nodeLimit, center - nodeLimit / 2))
    items = items.slice(start, start + nodeLimit)
  }

  type Style = { visible: boolean; mode: string; block: Element; rtl: boolean; layer?: Element; fixed?: Element; sticky?: boolean }
  let styles = new Map<Element, Style>()
  let blockOf = (element: Element): Element => {
    let current: Element | null = element
    while (current && current !== root && /^(inline|contents|ruby)/.test(getComputedStyle(current).display) && getComputedStyle(current).display !== 'inline-block') current = parentOf(current)
    return current ?? root
  }
  type Layer = { layer?: Element; fixed?: Element; sticky?: boolean }
  let layers = new Map<Element, Layer>()
  let layerOf = (element: Element | null): Layer => {
    if (!element || element === root) return {}
    let known = layers.get(element)
    if (!known) {
      let { position, overflowY } = getComputedStyle(element)
      if (position === 'fixed') known = { layer: element, fixed: element }
      else {
        known = layerOf(parentOf(element))
        if (position === 'sticky' || /auto|scroll/.test(overflowY) && element.scrollHeight > element.clientHeight + 1) known = { ...known, layer: element, sticky: position === 'sticky' || known.sticky }
      }
      layers.set(element, known)
    }
    return known
  }
  let styleOf = (element: Element) => {
    let known = styles.get(element)
    if (!known) {
      let style = getComputedStyle(element)
      known = { visible: element.checkVisibility({ opacityProperty: true, visibilityProperty: true }), mode: style.getPropertyValue('white-space-collapse') || 'collapse', block: element, rtl: style.direction === 'rtl' }
      if (known.visible) Object.assign(known, { block: blockOf(element) }, layerOf(element))
      styles.set(element, known)
    }
    return known
  }

  let range = document.createRange(), fragments: Fragment[] = [], space = false, hard = false
  let measure = (node: Text, from: number, to: number) => {
    range.setStart(node, from); range.setEnd(node, to)
    let { x, y } = shiftOf(node)
    return [...range.getClientRects()].filter(rect => rect.width > 0 && rect.height > 0).map(rect => ({ left: rect.left + x, right: rect.right + x, top: rect.top + y, bottom: rect.bottom + y }))
  }
  let clip = createClips(false), panes = createClips(true)
  let holds = (outer: Element, inner: Element) => { for (let current: Element | null = inner; current && current !== root; current = parentOf(current)) if (current === outer) return true; return false }
  let push = (fragment: Omit<Fragment, 'space' | 'hard'>) => {
    // Collapsed text is laid out but can never be seen, so the cursor must skip it.
    let box = overlap(fragment.box, clip(fragment.element))
    if (box.right - box.left < 2 || box.bottom - box.top < (fragment.box.bottom - fragment.box.top) / 2) return
    let { layer, fixed, sticky, rtl } = styleOf(fragment.element), last = fragments.at(-1)
    // A control with text of its own needs no stand-in.
    for (; last?.control && holds(last.element, fragment.element); last = fragments.at(-1)) { fragments.pop(); space ||= last.space; hard ||= last.hard }
    fragments.push({ ...fragment, box, space, hard, layer, fixed, sticky, rtl, across: panes(fragment.element) }); space = false; hard = false
  }
  let icons: { element: Element; box: Box; block: Element; at: number }[] = []
  let addresses: Set<string> | undefined, worded = () => addresses ??= new Set([...root.querySelectorAll<HTMLAnchorElement>('a[href]')].filter(link => link.textContent.trim()).map(link => link.href))
  for (let item of items) {
    if (item.broken) { hard = true; space = false }
    let style = styleOf(item.element)
    if (!style.visible) continue
    if (item.blank) {
      let box = blankBox({ element: item.element })
      if (box) push({ text: '', box, block: style.block, element: item.element, field: item.field, blank: true })
      continue
    }
    if (item.field === item.element) {
      let box = item.field.getBoundingClientRect()
      if (box.width <= 8 || box.height <= 8) continue
      if (!item.node) { push({ text: fieldText(item.field), box, block: style.block, element: item.field, field: item.field }); continue }
    }
    if (item.control) {
      let box = controlBox(item.element), parent = parentOf(item.element)
      let width = box.right - box.left, height = box.bottom - box.top
      if (width <= 8 || height <= 8) continue
      // The text of a card leads to it. A picture is a stop when it links somewhere no text does.
      if (large(item.element.getBoundingClientRect()) && (item.icon || !pictureIn(item.element) || width > 1000 || height > 1000 || worded().has((item.element as HTMLAnchorElement).href))) continue
      let block = parent ? blockOf(parent) : style.block
      if (item.icon) icons.push({ element: item.element, box, block, at: fragments.length })
      else push({ text: controlText, box, block, element: item.element, control: true })
      continue
    }
    let node = item.node!, { field } = item, own = !!mirrored(node)
    let { parts, trailing } = own || field && /preserve$|break-spaces/.test(style.mode) ? { parts: fieldParts(node.data, own), trailing: false } : renderedText(node.data, style.mode)
    for (let [index, part] of parts.entries()) {
      if (index) { hard = true; space = false }
      if (part.space) space = true
      let { text, offsets } = part, box = 'blank' in part && part.blank ? blankBox({ element: item.element, node, offsets }) : undefined
      if (box) { push({ text, offsets, node, element: item.element, field, blank: true, block: style.block, box }); continue }
      if (!text.trim() && !(field && text)) { if (text) space = true; continue }
      let boxes = measure(node, offsets[0], offsets.at(-1)! + 1)
      if (!boxes.length) continue
      if (boxes.every(box => sameRow(box, boxes[0]))) {
        push({ text, offsets, node, element: item.element, field, block: style.block, box: boxes.reduce<Box>(union, boxes[0]) })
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
          push({ text: content, offsets: ends, node, element: item.element, field, block: style.block, box: row.reduce<Box>(union, first.box) })
        }
        if (raw.length > content.length) space = true
        start = low + 1
      }
    }
    if (trailing) space = true
  }

  // An icon gets its own stop where it stands apart from its button's text, like a gear at the end of a heading.
  for (let { element, box, block, at } of icons.toReversed()) {
    let button = parentOf(element)
    while (button && button !== root && !(button instanceof HTMLElement && isControl(button))) button = parentOf(button)
    if (!button || button === root) continue
    let texts = fragments.slice(Math.max(0, at - 2), at + 3).filter(fragment => fragment.node && holds(button, fragment.element) && sameRow(fragment.box, box))
    if (!texts.length || texts.some(text => gapBetween(text.box, box) < 24)) continue
    let { layer, fixed, sticky, rtl, across } = texts[0]
    fragments.splice(at, 0, { text: controlText, box, block, element, control: true, space: false, hard: false, layer, fixed, sticky, rtl, across })
  }
  fragments = withoutCovers(fragments)
  for (let [index, section] of findSections(fragments, root).entries()) fragments[index].section = section
  joinBars(fragments)
  fragments.sort((a, b) => a.section! - b.section!)
  let lines = joinLines(fragments), sections: Section[] = [], places = new Map<Node, { line: number; run: Run }[]>(), group: number | undefined
  for (let [index, line] of lines.entries()) {
    let section = sections.at(-1)
    if (section && line.section === group) section.to = index
    else { group = line.section; sections.push({ from: index, to: index, fixed: line.fixed }) }
    line.section = sections.length - 1
    // Boxes use document coordinates so page scrolling does not invalidate them.
    line.box = { left: line.box.left + scrollX, right: line.box.right + scrollX, top: line.box.top + scrollY, bottom: line.box.bottom + scrollY }
    for (let run of line.runs) {
      let key = run.node ?? run.element, list = places.get(key)
      if (list) list.push({ line: index, run }); else places.set(key, [{ line: index, run }])
    }
  }
  return {
    root, lines, sections, truncated, roots, text: lines.map(line => line.text).join('\n'),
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

let cells = 'td,th,[role="cell"],[role="gridcell"],[role="columnheader"],[role="rowheader"]'
// The character of a line that starts closest to `x` in the window. In a table it is in the column there, unless that has no text.
export let columnAt = (line: PageLine, x: number) => {
  if (x === Infinity) return Math.max(0, line.text.length - 1)
  let away = ({ left, right }: Box) => Math.max(left - x, x + 1 - right, 0)
  let runs = line.runs.flatMap(run => { let boxes = boxesFor(line, run.ch, run.ch + Math.max(1, run.text.length)); return boxes.length ? [{ run, distance: away(boxes.reduce(union)) }] : [] })
  let column = runs.filter(({ run }) => { let cell = closestAcross(run.element, cells); return cell && away(cell.getBoundingClientRect()) < .5 })
  let run = (column.length ? column : runs).reduce<typeof runs[number] | undefined>((a, b) => a && a.distance <= b.distance ? a : b, undefined)?.run
  if (!run?.node || run.blank) return run?.ch ?? 0
  let last = run.text.length - 1, low = 0, high = last
  let start = (at: number) => { for (; at <= last; at++) { let box = boxesFor(line, run.ch + at, run.ch + at + 1)[0]; if (box) return box.left } }
  let distance = (at: number) => Math.abs((start(at) ?? Infinity) - x), backwards = (start(last) ?? x) < (start(0) ?? x)
  while (low < high) {
    let middle = Math.ceil((low + high) / 2), left = start(middle)
    if (left !== undefined && (backwards ? left >= x : left <= x)) low = middle
    else high = middle - 1
  }
  return run.ch + (low < last && distance(low + 1) < distance(low) ? low + 1 : low)
}

let boxRange: Range | undefined
// Where the cursor stands on an empty line of a field.
let blankBox = ({ element, node, offsets }: Pick<Run, 'element' | 'node' | 'offsets'>): Box | undefined => {
  let range = boxRange ??= document.createRange()
  if (node) { if (!node.isConnected || offsets![0] >= node.length) return; range.setStart(node, offsets![0]); range.setEnd(node, offsets![0] + 1) }
  let rect = (node ? range : element).getClientRects()[0], { x, y } = shiftOf(node ?? element)
  return rect && { left: rect.left + x, right: rect.left + x + 8, top: rect.top + y, bottom: rect.bottom + y }
}
// Viewport boxes for a span of characters, measured from the live document.
export let boxesFor = (line: PageLine, from: number, to: number): Box[] => {
  let range = boxRange ??= document.createRange(), boxes: Box[] = []
  for (let run of line.runs) {
    if (run.blank) { let box = from <= run.ch && to > run.ch ? blankBox(run) : undefined; if (box) boxes.push(box); continue }
    let start = Math.max(0, from - run.ch), end = Math.min(run.text.length, to - run.ch)
    if (start >= end) continue
    if (!run.node) { boxes.push(controlBox(run.element)); continue }
    let node = run.node, offsets = run.offsets!
    if (!node.isConnected || offsets[end - 1] >= node.length) continue
    range.setStart(node, offsets[start]); range.setEnd(node, offsets[end - 1] + 1)
    let { x, y } = shiftOf(node)
    for (let rect of range.getClientRects()) if (rect.width > 0) boxes.push({ left: rect.left + x, right: rect.right + x, top: rect.top + y, bottom: rect.bottom + y })
  }
  return boxes
}
