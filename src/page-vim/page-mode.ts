import { Annotation, EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { getCM, vim, Vim } from '@replit/codemirror-vim'
import { boxesFor, buildPage, closestAcross, copyLines, createClips, overlap, parentOf, runAt, typingField } from './page-model'
import type { Box, PageLine, PageModel } from './page-model'
import { pageKey, sectionKeys } from './page-keys'
import { bandsOf, neighbor } from './page-sections'
import type { Band, Direction, Region } from './page-sections'
import { vimCopyHighlightDuration } from '../shared/vim-input'
import css from './page.css?inline'

type Options = { edit: (field: HTMLElement, key: string) => void; editing: () => boolean; authorize: () => void; changed: (on: boolean) => void; reachable: (directions: Direction[]) => void; link: () => Promise<boolean> }
type Block = 'nearest' | 'start' | 'center' | 'end'
type Place = { node: Node; offset: number; text: string; line: number }
let rebuilt = Annotation.define<boolean>()

let deepActive = () => {
  let element = document.activeElement
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement
  return element
}
let deepestAt = (x: number, y: number) => {
  let stack = document.elementsFromPoint(x, y), top = stack[0]
  while (top?.shadowRoot) {
    let inner = top.shadowRoot.elementsFromPoint(x, y).filter(element => element.getRootNode() === top.shadowRoot)
    if (!inner.length || inner[0] === top) break
    stack = [...inner, ...stack]; top = inner[0]
  }
  return stack
}
let covers = (element: Element) => {
  if (['IMG', 'VIDEO', 'CANVAS', 'IFRAME'].includes(element.tagName)) return true
  let style = getComputedStyle(element)
  return style.backgroundImage !== 'none' || !/^(transparent|rgba\(.*, 0\))$/.test(style.backgroundColor)
}

let controls = 'a[href],button,input,select,textarea,summary,label,[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="checkbox"],[role="radio"],[role="switch"],[role="option"],[role="treeitem"],[onclick]'
let items = 'li,[role="listitem"]'
// The checkbox a list item is about, unless the text has its own action.
let checkboxFor = (element: Element) => {
  let item = closestAcross(element, items), control = closestAcross(element, controls)
  if (!item || control && item.contains(control)) return
  return [...item.querySelectorAll<HTMLInputElement>('input[type="checkbox"],input[type="radio"],[role="checkbox"],[role="switch"]')].find(box => box.closest(items) === item && !box.disabled && box.checkVisibility({ visibilityProperty: true }))
}
// Buttons that look like a field and open the real one, such as "Type / to search".
let fieldButton = (element: Element) => {
  let button = closestAcross(element, 'button,[role="button"],[role="combobox"],[role="searchbox"],[role="textbox"]') as HTMLButtonElement | undefined
  if (!button || button.type === 'submit' && button.form) return
  if (/^(combobox|searchbox|textbox)$/.test(button.role ?? '')) return button
  let text = button.textContent.trim(), name = button.ariaLabel || text
  return /^(open\b.*)?search\b|\bto search\b|^type\b/i.test(name) || /^(reply|write|ask|comment|message|search)\b.*(…|\.{3})$/i.test(text) ? button : undefined
}

// Vim's normal and visual modes over rendered page text. CodeMirror Vim runs on a
// hidden read-only copy; its cursor and selection are drawn over the live page.
export let createPageMode = (options: Options) => {
  let host = document.createElement('div')
  host.dataset.bmuxVimPage = 'true'
  host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483645;'
  let root = host.attachShadow({ mode: 'open' }), sheet = new CSSStyleSheet()
  sheet.replaceSync(css); root.adoptedStyleSheets = [sheet]
  let layer = document.createElement('div'), engine = document.createElement('div')
  layer.className = 'layer'; engine.className = 'engine'
  root.append(layer, engine)

  let on = false, model: PageModel, view: EditorView, cm: NonNullable<ReturnType<typeof getCM>>
  let matches = false, screenKey = false, everywhere = false, trail: Place[] = [], left = new Map<string, { place: Place; selection: [Node | null, number] }>()
  let home = 0, regions: Region[] = [], bands: Band[][] = [], origin = { x: 0, y: 0 }, open: Box = { left: 0, right: 0, top: 0, bottom: 0 }, pageBox: Box = { left: 0, right: 0, top: 0, bottom: 0 }, asked: Element | undefined, reachable = '', queued: string | undefined, opened: Element | null | undefined, queueTimer: ReturnType<typeof setTimeout> | undefined
  let copied: { from: number; to: number }[] = [], copyTimer: ReturnType<typeof setTimeout> | undefined
  let frame = 0, settleTimer: ReturnType<typeof setTimeout> | undefined, rebuildTimer: ReturnType<typeof setTimeout> | undefined, cost = 0
  let observer = new MutationObserver(records => { if (records.some(record => record.target !== host)) scheduleRebuild() })
  let state = () => Vim.maybeInitVimState_(cm)
  let prompt = () => root.querySelector<HTMLInputElement>('.cm-panels input')
  let typing = () => { let active = deepActive(); return options.editing() || !!active && !root.contains(active) && !!typingField(active) }
  let position = (offset: number) => { let line = view.state.doc.lineAt(offset); return { line: line.number - 1, ch: offset - line.from } }
  let offsetOf = (line: number, ch: number) => { let target = view.state.doc.line(Math.min(view.state.doc.lines, line + 1)); return target.from + Math.min(target.length, ch) }
  let head = () => {
    let vimState = state()
    if (vimState.visualMode) return { line: vimState.sel.head.line, ch: Math.min(vimState.sel.head.ch, Math.max(0, (model.lines[vimState.sel.head.line]?.text.length ?? 1) - 1)) }
    return position(view.state.selection.main.head)
  }
  let send = (keys: string[]) => { for (let key of keys) Vim.handleKey(cm, key, 'user') }
  let goTo = (line: number) => send([...String(line - bounds().from + 1), 'G'])
  // A section is the buffer for motions; searches and marks cover the page.
  // Vim moves its selection step by step, so the section is fixed before each key.
  let bounds = () => !everywhere && model.sections[home] || { from: 0, to: model.lines.length - 1 }
  let address = () => location.href.replace(/#.*/, '')
  let placeAt = ({ line, ch }: { line: number; ch: number }): Place | undefined => {
    let text = model.lines[line]?.text, run = text && runAt(model.lines[line], ch)
    return run ? { node: run.node ?? run.element, offset: run.offsets?.[Math.max(0, Math.min(run.offsets.length - 1, ch - run.ch))] ?? 0, text: text!, line } : undefined
  }
  let remember = () => { let place = placeAt(head()); if (place) trail = [place, ...trail].slice(0, 20) }
  let recall = (section: number) => { for (let place of trail) { let found = model.find(place.node, place.offset); if (found && model.lines[found.line].section === section) return found } }

  let cursorBox = (line: PageLine, ch: number): Box | undefined => {
    let run = runAt(line, ch), box = boxesFor(line, ch, ch + 1)[0]
    if (box || !run) return box
    let before = boxesFor(line, 0, Math.max(1, ch)).at(-1)
    return before && { ...before, top: before.top, bottom: before.bottom, left: before.right, right: before.right + 6 }
  }
  let viewportBox = (line: PageLine): Box => ({ left: line.box.left - scrollX, right: line.box.right - scrollX, top: line.box.top - scrollY, bottom: line.box.bottom - scrollY })
  let shown = (run: PageLine['runs'][number], box: Box, clip = createClips(true)) => {
    let area = overlap(box, clip(run.element))
    if (area.right <= area.left || area.bottom - area.top < (box.bottom - box.top) / 2) return false
    if (box.bottom <= 0 || box.top >= innerHeight || box.right <= 0 || box.left >= innerWidth) return false
    let x = Math.max(1, Math.min(innerWidth - 1, box.left + 2)), y = Math.max(1, Math.min(innerHeight - 1, (box.top + box.bottom) / 2))
    for (let element of deepestAt(x, y)) {
      if (element === run.element || element.contains(run.element) || run.element.contains(element)) return true
      if (covers(element)) return false
    }
    return false
  }
  // Keep numbers off diff markers and icons that sit before the text.
  let edge = (line: PageLine, box: Box) => {
    let { element } = line.runs[0], row = closestAcross(element, 'tr,[role="row"],[role="treeitem"]'), control = closestAcross(element, 'a,button,label,summary,[role="tab"]')
    let left = Math.min(row?.getBoundingClientRect().left ?? box.left, control?.getBoundingClientRect().left ?? box.left, box.left)
    return row || box.left - left < 60 ? left : box.left
  }
  let visible = () => {
    let result: { index: number; line: PageLine; box: Box }[] = [], clip = createClips(true)
    for (let [index, line] of model.lines.entries()) {
      let cached = viewportBox(line)
      if (cached.bottom < -200 || cached.top > innerHeight + 200) continue
      for (let run of line.runs.slice(0, 8)) {
        let box = boxesFor(line, run.ch, run.ch + 1)[0]
        if (box && shown(run, box, clip)) { result.push({ index, line, box }); break }
      }
    }
    return result
  }
  let measure = () => {
    let clip = createClips(true), within = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value))
    origin = { x: scrollX, y: scrollY }
    // The outermost elements that hold text of one section only.
    let owners = [new Map<Element, number>(), new Map<Element, number>()]
    let holder = (element: Element, fixed: boolean) => element === model.root || fixed && getComputedStyle(element).position === 'fixed' ? null : parentOf(element)
    for (let line of model.lines) for (let run of line.runs) {
      let owner = owners[Number(line.fixed)]
      for (let element: Element | null = run.element; element; element = holder(element, line.fixed)) {
        let known = owner.get(element)
        if (known === line.section || known === -1) break
        owner.set(element, known === undefined ? line.section : -1)
      }
    }
    regions = model.sections.map(({ from, to, fixed }, section) => {
      let holders = new Set<Element>(), seen = new Set<Element>()
      for (let line of model.lines.slice(from, to + 1)) for (let run of line.runs) {
        let element = run.element, parent = holder(element, fixed)
        while (!seen.has(element) && parent && owners[Number(fixed)].get(parent) === section) { seen.add(element); element = parent; parent = holder(element, fixed) }
        if (!seen.has(element) && owners[Number(fixed)].get(element) === section) holders.add(element)
      }
      let parts = [...holders].slice(0, 500).map(element => overlap(element.getBoundingClientRect(), clip(element))).filter(part => part.right - part.left > 1 && part.bottom - part.top > 1).map(part => ({ left: part.left + scrollX, right: part.right + scrollX, top: part.top + scrollY, bottom: part.bottom + scrollY }))
      let box: Box = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity }, rows: Region['rows'] = []
      for (let index = from; index <= to; index++) {
        let line = model.lines[index], limit = clip(line.runs[0].element)
        let left = within(line.box.left, limit.left + scrollX, limit.right + scrollX), right = within(line.box.right, limit.left + scrollX, limit.right + scrollX)
        let top = within(line.box.top, limit.top + scrollY, limit.bottom + scrollY), bottom = within(line.box.bottom, limit.top + scrollY, limit.bottom + scrollY)
        box = { left: Math.min(box.left, left), right: Math.max(box.right, right), top: Math.min(box.top, top), bottom: Math.max(box.bottom, bottom) }
        if (right > left && bottom > top) rows.push({ left, right, top, bottom, line: index })
      }
      return { box, rows, parts, fixed }
    })
    let { clientWidth, clientHeight, scrollHeight } = document.documentElement
    pageBox = { left: 0, right: clientWidth, top: 0, bottom: Math.max(clientHeight, scrollHeight) }
    bands = regions.map((_, index) => bandsOf(regions, index, pageBox))
    // The window without the bars fixed to its edges, where the rest of the page shows.
    open = { left: 0, right: document.documentElement.clientWidth, top: 0, bottom: innerHeight }
    for (let region of regions) if (region.fixed && !hidden(region)) for (let part of region.parts) {
      let left = part.left - scrollX, right = part.right - scrollX, top = part.top - scrollY, bottom = part.bottom - scrollY
      let wide = right - left > innerWidth * .6, tall = bottom - top > innerHeight * .6
      if (wide === tall) continue
      if (wide) { if (top < 8) open.top = Math.max(open.top, bottom); else if (bottom > innerHeight - 8) open.bottom = Math.min(open.bottom, top) }
      else if (left < 8) open.left = Math.max(open.left, right)
      else if (right > open.right - 8) open.right = Math.min(open.right, left)
    }
  }
  // Skip links and closed panels wait outside the window.
  let hidden = ({ box }: Region) => box.bottom - origin.y < 4 || box.top - origin.y > innerHeight - 4 || box.right - origin.x < 4 || box.left - origin.x > innerWidth - 4
  // Fixed sections stay in place while the page scrolls under them.
  let offsetOfSection = (section: number) => regions[section]?.fixed ? origin : { x: scrollX, y: scrollY }
  let toward = (direction: Direction, edge = false) => {
    let { line: index, ch } = head(), line = model.lines[index], box = line && (cursorBox(line, ch) ?? viewportBox(line))
    return box && neighbor(regions, line.section, direction, { x: box.left + scrollX, y: (box.top + box.bottom) / 2 + scrollY }, region => region.fixed && (edge || hidden(region)))
  }
  // Sections keep their own cursor, like panes. A first visit starts level with the last cursor.
  // Plain j and k flow into the next section, but not into bars that float over the page.
  let visit = (direction: Direction, edge = false) => {
    let target = toward(direction, edge)
    if (!target) return
    let { section } = target, from = model.lines[head().line].box, { from: first, to: last } = model.sections[section], found = edge || target.line !== undefined ? undefined : recall(section)
    remember()
    let seen = visible().filter(item => item.line.section === section), level = seen.length ? seen[nearest(seen.map(item => item.line), from, false)].index : nearest(model.lines.slice(first, last + 1), from, false) + first
    let line = target.line ?? found?.line ?? (direction === 'down' ? first : direction === 'up' ? last : level)
    place(line, found?.ch ?? 0)
  }

  let draw = () => {
    frame = 0
    if (!on || !host.isConnected) return
    let nodes = document.createDocumentFragment(), current = head(), vimState = state(), colors = new Map<Element, string>()
    let color = (element: Element) => { let known = colors.get(element); if (!known) { known = getComputedStyle(element).color; colors.set(element, known) } return known }
    let add = (name: string, box: Box, paint?: string) => {
      let node = document.createElement('div')
      node.className = name
      node.style.cssText = `left:${box.left}px;top:${box.top}px;width:${box.right - box.left}px;height:${box.bottom - box.top}px;${paint ? `background:${paint};border-color:${paint}` : ''}`
      nodes.append(node)
    }
    let span = (name: string, line: PageLine, from: number, to: number) => {
      let boxes = boxesFor(line, from, to)
      if (boxes.length) add(name, boxes.reduce((a, b) => ({ left: Math.min(a.left, b.left), right: Math.max(a.right, b.right), top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom) })))
    }
    let ranges = [...(vimState.visualMode ? view.state.selection.ranges.map(range => ({ name: 'selection', from: range.from, to: range.to })) : []), ...copied.map(range => ({ name: 'copy', ...range }))]
    let query = matches ? Vim.getVimGlobalState_().query as RegExp | undefined : undefined
    let pattern = query && new RegExp(query.source, query.ignoreCase ? 'gi' : 'g')
    let lines = visible(), section = model.lines[current.line]?.section, heights: number[] = []
    let shapes = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), whole = { left: 0, right: document.documentElement.clientWidth, top: 0, bottom: innerHeight }
    for (let index of [...bands.keys()].sort((a, b) => Number(a === section) - Number(b === section))) {
      let { x, y } = offsetOfSection(index), shape = document.createElementNS('http://www.w3.org/2000/svg', 'path')
      let { fixed } = regions[index], limit = fixed ? whole : open
      if (fixed && hidden(regions[index])) continue
      // Edges past the window stay out of view, so an open side means the section goes on.
      let low = limit.top ? limit.top + 1 : 1 - y, high = limit.bottom < innerHeight ? limit.bottom - 1 : pageBox.bottom - y - 1
      let sides = bands[index].map(band => ({ left: Math.max(limit.left + 1, band.left - x), right: Math.min(limit.right - 1, band.right - x), top: Math.max(low, band.top - y), bottom: Math.min(high, band.bottom - y) })).filter(side => side.bottom > side.top && side.right > side.left)
      if (!sides.some(side => side.bottom > 0 && side.top < innerHeight)) continue
      let points = [...sides.flatMap(side => [[side.right, side.top], [side.right, side.bottom]]), ...sides.toReversed().flatMap(side => [[side.left, side.bottom], [side.left, side.top]])]
      shape.setAttribute('class', index === section ? 'frame current' : 'frame')
      shape.setAttribute('d', `M${points.map(point => point.map(Math.round).join(' ')).join('L')}Z`)
      shapes.append(shape)
    }
    // A section alone in the window needs no border.
    if (shapes.childElementCount > 1) nodes.append(shapes)
    // One gutter for each stretch of the section, left of all its text.
    let gutters = new Map<number, number>(), numbered = lines.filter(({ line }) => line.section === section), offset = offsetOfSection(section)
    let textAt = (box: Box) => (bands[section].find(band => (box.top + box.bottom) / 2 <= band.bottom - offset.y) ?? bands[section].at(-1))?.text ?? 0
    for (let { line, box } of numbered) { let text = textAt(box); gutters.set(text, Math.min(gutters.get(text) ?? text - offset.x, edge(line, box))) }
    let number = (text: string, box: Box, name = 'number') => {
      let node = document.createElement('div')
      node.className = name; node.textContent = text
      node.style.cssText = `left:${Math.max(text.length * 6 + 3, gutters.get(textAt(box))! - 4)}px;top:${(box.top + box.bottom) / 2}px`
      nodes.append(node)
    }
    let here = numbered.find(({ index }) => index === current.line)
    if (here) { number(String(current.line - model.sections[section].from + 1), here.box, 'number current'); heights.push((here.box.top + here.box.bottom) / 2) }
    for (let { index, line, box } of lines) {
      let start = view.state.doc.line(index + 1).from
      for (let range of ranges) {
        let from = Math.max(0, range.from - start), to = Math.min(line.text.length, range.to - start)
        if (from < to) span(range.name, line, from, to)
      }
      if (pattern) for (let match of line.text.matchAll(pattern)) if (match[0]) span('match', line, match.index, match.index + match[0].length)
      if (index === current.line || line.section !== section) continue
      // Overlapping text, such as a tooltip over a heading, still gets one number.
      let middle = (box.top + box.bottom) / 2
      if (heights.some(height => Math.abs(height - middle) < 9)) continue
      heights.push(middle)
      number(String(Math.abs(index - current.line)), box)
    }
    let line = model.lines[current.line], cursor = line && cursorBox(line, current.ch), run = line && runAt(line, current.ch)
    if (cursor && run) add(run.node ? 'cursor' : 'cursor field', cursor, color(run.element))
    let directions = (['left', 'down', 'up', 'right'] as const).filter(direction => toward(direction) !== undefined)
    if (reachable !== directions.join()) { reachable = directions.join(); options.reachable(directions) }
    host.dataset.mode = vimState.visualMode ? 'VISUAL' : 'NORMAL'
    host.dataset.line = String(current.line); host.dataset.column = String(current.ch)
    host.dataset.section = String(section)
    layer.replaceChildren(nodes)
  }
  let schedule = () => { if (on && !frame) frame = requestAnimationFrame(draw) }

  let reveal = (block: Block = 'nearest') => {
    let { line: index, ch } = head(), line = model.lines[index]
    if (!line) return
    let shift = (start: number, end: number, low: number, high: number, margin: number, mode: Block) => {
      if (mode === 'start') return start - low - margin
      if (mode === 'end') return end - high + margin
      if (mode === 'center') return (start + end) / 2 - (low + high) / 2
      margin = Math.min(margin, (high - low) / 4)
      return start < low + margin ? start - low - margin : end > high - margin ? end - high + margin : 0
    }
    for (let element = parentOf(runAt(line, ch).element); element; element = parentOf(element)) {
      if (element === document.body || element === document.documentElement) continue
      let style = getComputedStyle(element), vertical = /auto|scroll/.test(style.overflowY) && element.scrollHeight > element.clientHeight, horizontal = /auto|scroll/.test(style.overflowX) && element.scrollWidth > element.clientWidth
      if (!vertical && !horizontal) continue
      let box = cursorBox(line, ch), bounds = element.getBoundingClientRect()
      if (box) element.scrollBy({ top: vertical ? shift(box.top, box.bottom, bounds.top, bounds.bottom, 30, block) : 0, left: horizontal ? shift(box.left, box.right, bounds.left, bounds.right, 30, 'nearest') : 0, behavior: 'instant' })
    }
    let box = cursorBox(line, ch)
    if (!box) return
    scrollBy({ top: shift(box.top, box.bottom, 0, innerHeight, Math.min(100, innerHeight * .15), block), left: shift(box.left, box.right, 0, innerWidth, 20, 'nearest'), behavior: 'instant' })
    // Step out from under sticky headers, whose height the page does not declare.
    for (let step = 0; step < 4; step++) {
      let now = cursorBox(line, ch)
      if (!now || now.top > innerHeight / 2 || shown(runAt(line, ch), now)) break
      scrollBy({ top: -60, behavior: 'instant' })
    }
  }

  let rebuild = () => {
    clearTimeout(rebuildTimer); rebuildTimer = undefined
    if (!on || typing()) return
    if (prompt()) { scheduleRebuild(); return }
    let started = performance.now(), selection = view.state.selection.main
    let anchorOf = (offset: number) => { let { line, ch } = position(offset), run = model.lines[line] && runAt(model.lines[line], ch); return { line, ch, run, box: model.lines[line]?.box } }
    let anchor = anchorOf(selection.anchor), cursor = anchorOf(selection.head)
    let next = page(cursor.run?.node ?? cursor.run?.element)
    cost = performance.now() - started
    // A route change can leave the page empty for a moment; keep the last text until it fills.
    if (!next.lines.length) return
    if (next.root !== model.root) { asked = undefined; if (next.root !== document.body) remember() }
    let previous = model, returned = next.root !== previous.root ? trail.map(place => next.find(place.node, place.offset)).find(Boolean) : undefined
    model = next
    measure(); watch()
    cost = performance.now() - started
    if (next.text !== previous.text) {
      let starts: number[] = [], length = 0
      for (let line of next.lines) { starts.push(length); length += line.text.length + 1 }
      let locate = ({ line, ch, run, box }: ReturnType<typeof anchorOf>) => {
        let found = run && next.find(run.node ?? run.element, run.offsets?.[Math.max(0, Math.min(run.offsets.length - 1, ch - run.ch))] ?? 0)
        // A closed dialog takes its text along; go back to where it was opened.
        if (!found && returned) return starts[returned.line] + returned.ch
        let index = found?.line ?? (box ? nearest(next.lines, box) : Math.min(line, next.lines.length - 1))
        // A visual selection ends after its last character, which can be the run's edge.
        let column = found ? found.ch + (run?.offsets && ch - run.ch >= run.offsets.length ? 1 : 0) : 0
        return starts[index] + Math.min(next.lines[index].text.length, column)
      }
      // Replace only what changed, so marks elsewhere on the page survive.
      let from = 0, to = previous.text.length, end = next.text.length
      while (from < Math.min(to, end) && previous.text[from] === next.text[from]) from++
      while (to > from && end > from && previous.text[to - 1] === next.text[end - 1]) { to--; end-- }
      view.dispatch({ changes: { from, to, insert: next.text.slice(from, end) }, selection: { anchor: locate(anchor), head: locate(cursor) }, annotations: rebuilt.of(true) })
    }
    schedule()
  }
  // Busy pages change constantly; keep indexing to a small share of the time.
  let scheduleRebuild = () => { if (on) rebuildTimer ??= setTimeout(rebuild, Math.max(200, cost * 8)) }
  let nearest = (lines: PageLine[], box: Box, sideways = true) => {
    let best = 0, distance = Infinity
    for (let [index, line] of lines.entries()) {
      let away = Math.abs(line.box.top - box.top) + (sideways ? Math.abs(line.box.left - box.left) / 4 : 0)
      if (away < distance) { best = index; distance = away }
    }
    return best
  }
  let page = (keep?: Node) => {
    let modal = [...document.querySelectorAll('dialog:modal,[aria-modal="true"]')].findLast(element => element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && element.getBoundingClientRect().height > 0)
    let parent = modal?.matches(':modal') ? modal : document.documentElement
    if (!typing() && host.parentElement !== parent) parent.append(host)
    return buildPage(modal ?? document.body, keep)
  }
  let watch = () => {
    observer.disconnect()
    for (let target of [document, ...model.roots]) observer.observe(target, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'open', 'placeholder'] })
  }
  let scrolled = () => {
    schedule()
    clearTimeout(settleTimer)
    settleTimer = setTimeout(() => {
      if (!on) return
      // Nested and sticky content moves separately from the document.
      for (let line of model.lines) {
        let box = boxesFor(line, 0, 1)[0]
        if (box) line.box = { left: box.left + scrollX, right: box.left + scrollX + line.box.right - line.box.left, top: box.top + scrollY, bottom: box.bottom + scrollY }
      }
      measure()
      let current = head(), box = model.lines[current.line] && cursorBox(model.lines[current.line], current.ch)
      if (!typing() && !state().visualMode && !pending() && (!box || box.bottom < 0 || box.top > innerHeight)) {
        let all = visible(), same = all.filter(({ line }) => line.section === model.lines[current.line]?.section), lines = same.length ? same : [startOf(all)!].filter(Boolean)
        if (lines.length) place((!box || box.bottom < 0 ? lines[0] : lines.at(-1)!).index, 0)
      }
      schedule()
    }, 120)
  }
  // Start in the section that shows the most text.
  let startOf = (lines: ReturnType<typeof visible>) => {
    let main = lines.filter(({ line }) => closestAcross(line.runs[0].element, 'main,article,[role="main"]')), found = main.length ? main : lines, sizes = new Map<number, number>()
    for (let { line } of found) sizes.set(line.section, (sizes.get(line.section) ?? 0) + line.text.length)
    let section = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0]
    return found.find(({ line }) => line.section === section)
  }
  let place = (line: number, ch: number) => view.dispatch({ selection: { anchor: offsetOf(line, ch) } })
  let pending = () => { let input = state().inputState; return screenKey || !!input.operator || input.keyBuffer.length > 0 || input.prefixRepeat.length > 0 || input.registerName !== undefined }

  // Lines sharing a block are a paragraph; pages have no blank lines to separate them.
  let paragraph = (index: number) => {
    let from = index, to = index, block = model.lines[index].block, limit = bounds()
    while (from > limit.from && model.lines[from - 1].block === block) from--
    while (to < limit.to && model.lines[to + 1].block === block) to++
    return { from, to }
  }
  let screen = (key: string) => {
    let current = head()
    if (key === '{' || key === '}') {
      let { from, to } = paragraph(current.line), limit = bounds()
      goTo(key === '}' ? Math.min(limit.to, to + 1) : from < current.line ? from : from > limit.from ? paragraph(from - 1).from : from)
      send(['0'])
      return
    }
    let limit = bounds(), lines = visible().filter(({ index }) => index >= limit.from && index <= limit.to)
    let target = key === 'H' ? lines[0] : key === 'L' ? lines.at(-1) : lines[Math.floor(lines.length / 2)]
    if (target) goTo(target.index)
  }
  let scroll = (key: string) => {
    let distance = innerHeight * ('fb'.includes(key) ? .9 : .5), down = 'df'.includes(key), current = head().line, from = model.lines[current].box.top, limit = bounds()
    let index = current
    while (down ? index < limit.to && model.lines[index].box.top < from + distance : index > limit.from && model.lines[index].box.top > from - distance) index += down ? 1 : -1
    if (index !== current) send([...String(Math.abs(index - current)), down ? 'j' : 'k'])
    else visit(down ? 'down' : 'up', true)
  }
  let paragraphObject = (key: string) => {
    let input = state().inputState, visual = state().visualMode
    if (input.operator && !input.keyBuffer.length && '{}HML'.includes(key)) {
      let { from, to } = paragraph(head().line), copies = input.operator === 'yank'
      send(['<Esc>'])
      if (copies && key === '}') { send(['v']); goTo(to); send(['$', 'y']) }
      if (copies && key === '{') { send(['v']); goTo(from); send(['0', 'y']) }
      return true
    }
    if (key !== 'p' || !/^[ia]$/.test(input.keyBuffer.join('')) || !(visual || input.operator === 'yank')) return false
    let { from, to } = paragraph(head().line)
    send(['<Esc>']); goTo(from)
    if (visual) { send(['V']); goTo(to) } else send(['y', ...String(to - from + 1), 'y'])
    return true
  }

  let handle = (event: KeyboardEvent) => {
    if (!on || !event.isTrusted) return
    if (typing()) {
      // Escape leaves a native field the way it leaves insert mode.
      if (event.key !== 'Escape' || options.editing() || event.isComposing) return
      let field = deepActive() as HTMLElement
      // Search boxes and dialogs usually close on Escape by themselves; drafts must not.
      if (field === opened || field instanceof HTMLInputElement) { opened = undefined; leave(event, field); return }
      event.preventDefault(); event.stopImmediatePropagation()
      field.blur()
      return
    }
    if (prompt() && root.activeElement === prompt()) { if (event.key === 'Escape') matches = false; return }
    let waiting = pending(), action = pageKey(event, { visual: state().visualMode, pending: waiting })
    if (action === 'pass') return
    delete host.dataset.link
    // The first Escape in a dialog is the page's, to close it.
    if (event.key === 'Escape' && !state().visualMode && !waiting && !matches && model.root !== document.body && asked !== model.root) { asked = model.root; return }
    event.preventDefault(); event.stopImmediatePropagation()
    // Keys typed while the page opens its field belong to that field.
    if (queued !== undefined && event.key.length === 1 && !event.ctrlKey) { queued += event.key; return }
    if (action === 'block' || event.isComposing) return
    options.authorize()
    // '' and `a jump across sections, as searches do.
    home = model.lines[head().line]?.section ?? 0
    let typed = state().inputState.keyBuffer.join('')
    everywhere = typed ? /^['`]/.test(typed) : '*#/?nN'.includes(event.key)
    clearCopy()
    let block: Block = 'nearest'
    if (screenKey) {
      screenKey = false
      let target = ({ z: 'center', t: 'start', b: 'end' } as Record<string, Block>)[event.key]
      if (!target) return
      block = target
    } else if (action === 'field') {
      let { line, ch } = head(), run = runAt(model.lines[line], ch), others = model.lines[line].runs
      let labelled = (closestAcross(run.element, 'label') as HTMLLabelElement | undefined)?.control
      let field = run.field ?? (labelled && typingField(labelled)), button = field ? undefined : fieldButton(run.element)
      if (!button) field ??= others.find(run => run.field)?.field
      if (field) { options.edit(field, event.key); return }
      button ??= others.map(run => fieldButton(run.element)).find(Boolean)
      if (!button) return
      remember(); queued = ''
      queueTimer = setTimeout(() => { queued = undefined }, 1500)
      button.click()
      return
    } else if (action === 'open') {
      let { line, ch } = head(), run = runAt(model.lines[line], ch)
      let checkbox = run.field ? undefined : checkboxFor(run.element)
      remember()
      if (run.field) options.edit(run.field, 'i')
      else if (checkbox) checkbox.click()
      else {
        // Click what a mouse would hit: tree items and stretched card links are not text ancestors.
        let box = cursorBox(model.lines[line], ch), point = box ? { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 } : undefined, over = point ? deepestAt(point.x, point.y)[0] : undefined
        let target = run.control ? closestAcross(run.element, controls) as HTMLElement : over instanceof HTMLElement ? over : run.element as HTMLElement, link = closestAcross(target, 'a[href]') ?? closestAcross(run.element, 'a[href]')
        if (box && point && link instanceof HTMLAnchorElement && /^(https?|file):$/.test(link.protocol)) {
          let { x, y } = point, around = [...link.getClientRects()].find(rect => rect.left <= x && rect.right >= x && rect.top <= y && rect.bottom >= y) ?? box
          host.dataset.link = JSON.stringify({ x: around.left, y: around.top, width: around.right - around.left, height: around.bottom - around.top, point, title: link.textContent.trim().slice(0, 80), url: link.href })
          void options.link().then(shown => { if (!shown && target.isConnected) target.click() })
        } else target.click?.()
      }
      return
    } else if (action === 'section') {
      if (!state().visualMode) visit(sectionKeys[event.key])
    } else if (action === 'screen' && event.key === 'z') { screenKey = true; return }
    else if (action === 'screen') screen(event.key)
    else if (action === 'scroll') scroll(event.key)
    else if (event.key === 'Escape' && !state().visualMode) {
      if (waiting) send(['<Esc>'])
      else if (matches) matches = false
      else { exit(); return }
      schedule(); return
    } else if (!paragraphObject(event.key)) {
      let key = Vim.vimKeyFromEvent(event, state())
      if (!key) return
      if ('*#/?nN'.includes(key) && !waiting) matches = true
      let vertical = !waiting && !state().visualMode ? ({ j: 'down', '<Down>': 'down', k: 'up', '<Up>': 'up' } as Record<string, Direction>)[key] : undefined
      let { from, to } = bounds(), edge = vertical && head().line === (vertical === 'down' ? to : from)
      if (edge && toward(vertical!, true) !== undefined) visit(vertical!, true)
      else {
        let before = head(), section = model.lines[before.line].section, place = placeAt(before)
        Vim.handleKey(cm, key, 'user')
        if (place && model.lines[head().line].section !== section) trail = [place, ...trail].slice(0, 20)
      }
    }
    if (!on) return
    if (model.truncated && [0, model.lines.length - 1].includes(head().line)) rebuild()
    reveal(block); schedule()
  }
  let released = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && asked === model.root) return
    if (on && event.isTrusted && !typing() && !prompt() && pageKey(event, { visual: false, pending: true }) !== 'pass') event.stopImmediatePropagation()
  }
  // Panels that take focus on a click would be outlined at the next key.
  let release = () => { let active = deepActive(); if (active instanceof HTMLElement && active !== document.body && !active.matches(controls) && !typing()) active.blur() }
  // A click on empty space goes to the closest line of the section around it.
  let nearby = (x: number, y: number) => {
    let inside = (section: number) => { let offset = offsetOfSection(section); return bands[section].some(band => band.left - offset.x <= x && band.right - offset.x >= x && band.top - offset.y <= y && band.bottom - offset.y >= y) }
    let section = [...bands.keys()].sort((a, b) => Number(regions[b].fixed) - Number(regions[a].fixed)).find(inside)
    let away = (value: number, from: number, to: number) => Math.max(from - value, value - to, 0), distance = ({ line }: { line: PageLine }) => { let box = viewportBox(line); return away(y, box.top, box.bottom) * 4 + away(x, box.left, box.right) }
    let lines = visible().filter(({ line }) => line.section === section)
    if (!lines.length) return
    let { index, line } = lines.reduce((a, b) => distance(b) < distance(a) ? b : a)
    let sideways = (run: PageLine['runs'][number]) => { let box = boxesFor(line, run.ch, run.ch + run.text.length)[0]; return box ? away(x, box.left, box.right) : Infinity }
    return { line: index, ch: line.runs.reduce((a, b) => sideways(b) < sideways(a) ? b : a).ch }
  }
  let clicked = (event: MouseEvent) => {
    if (!event.isTrusted || typing()) return
    release()
    let caret = document.caretPositionFromPoint(event.clientX, event.clientY, { shadowRoots: model.roots })
    let found = caret && model.find(caret.offsetNode, caret.offset), box = found && viewportBox(model.lines[found.line])
    if (!box || event.clientY < box.top - 4 || event.clientY > box.bottom + 4) found = nearby(event.clientX, event.clientY) ?? found
    if (found) { if (state().visualMode) send(['<Esc>']); place(found.line, found.ch) }
  }
  // Native fields keep the keyboard until they lose focus.
  let focused = () => setTimeout(() => {
    if (!on) return
    if (typing()) {
      // Ctrl+H/J/K/L belong to the field or to bmux panes while typing.
      host.remove(); reachable = ''; options.reachable([])
      if (queued !== undefined) opened = deepActive()
      if (queued) document.execCommand('insertText', false, queued)
      queued = undefined; clearTimeout(queueTimer)
    }
    else if (!host.isConnected) rebuild()
  })
  let clearCopy = () => { clearTimeout(copyTimer); copied = [] }

  let listeners: [string, (event: never) => void][] = [['keydown', handle], ['keyup', released], ['click', clicked], ['scroll', scrolled], ['resize', scheduleRebuild], ['focusin', focused], ['focusout', focused]]
  let enter = () => {
    if (on) return
    model = page()
    if (!model.lines.length) { host.remove(); return }
    view = new EditorView({
      parent: engine, root,
      state: EditorState.create({ doc: model.text, extensions: [
        vim(), EditorState.readOnly.of(true), EditorView.editable.of(false),
        EditorState.changeFilter.of(transaction => transaction.annotation(rebuilt) === true),
        EditorView.updateListener.of(update => { if (update.selectionSet || update.docChanged) schedule() }),
      ] }),
    })
    cm = getCM(view)!
    // Every page line is one editor line, so vertical motions need no editor layout.
    let option = cm.getOption.bind(cm)
    Object.assign(cm, {
      firstLine: () => bounds().from, lastLine: () => bounds().to,
      getOption: (name: string) => name === 'firstLineNumber' ? 1 - bounds().from : option(name),
      findPosV: (start: { line: number; ch: number }, amount: number) => ({ line: Math.max(bounds().from, Math.min(bounds().to, start.line + amount)), ch: start.ch }),
      charCoords: () => ({ left: 0, top: 0, bottom: 0 }),
    })
    on = true; matches = false; screenKey = false; everywhere = true; queued = undefined; reachable = ''
    measure()
    options.changed(true)
    let selection = getSelection(), chosen = selection?.focusNode ? model.find(selection.focusNode, selection.focusOffset) : undefined
    let lines = visible(), inView = (found?: { line: number; ch: number }) => found && lines.some(({ index }) => index === found.line) ? found : undefined
    // Resume where the mode was left, unless the page was clicked since.
    let previous = left.get(address()), same = previous && previous.selection[0] === (selection?.focusNode ?? null) && previous.selection[1] === (selection?.focusOffset ?? 0)
    let resumed = previous && inView(model.find(previous.place.node, previous.place.offset) ?? (model.lines[previous.place.line]?.text === previous.place.text ? { line: previous.place.line, ch: 0 } : undefined))
    let start = same ? resumed ?? inView(chosen) : inView(chosen) ?? resumed
    place(start?.line ?? startOf(lines)?.index ?? 0, start?.ch ?? 0)
    for (let [type, listener] of listeners) window.addEventListener(type, listener as EventListener, true)
    release(); watch(); reveal(); draw()
  }
  let exit = () => {
    if (!on) return
    let spot = placeAt(head()), selection = getSelection()
    if (spot) left.set(address(), { place: spot, selection: [selection?.focusNode ?? null, selection?.focusOffset ?? 0] })
    on = false; asked = undefined; delete host.dataset.link
    for (let [type, listener] of listeners) window.removeEventListener(type, listener as EventListener, true)
    observer.disconnect(); clearCopy()
    clearTimeout(settleTimer); clearTimeout(rebuildTimer); clearTimeout(queueTimer); rebuildTimer = undefined; trail = []
    cancelAnimationFrame(frame); frame = 0
    options.changed(false); options.reachable([])
    view.destroy(); layer.replaceChildren(); host.remove()
  }
  // Returns from a field to the page, with the cursor on that field.
  let resume = (field: HTMLElement, start: boolean) => {
    if (!on && !start) return
    field.blur()
    if (on) { options.changed(true); rebuild() } else enter()
    let found = on && model.find(field, 0)
    if (found) place(found.line, found.ch)
    schedule()
  }
  // Escape in a native field: the page may use it first, such as to close a list.
  let leave = (event: KeyboardEvent, field: HTMLElement) => setTimeout(() => {
    let active = deepActive()
    if (options.editing() || active === field && event.defaultPrevented || active !== field && active && typingField(active)) return
    resume(field, true)
  }, 150)
  for (let type of ['keydown', 'keyup', 'keypress']) root.addEventListener(type, event => { event.stopPropagation(); schedule() })
  root.addEventListener('focusout', () => queueMicrotask(() => { if (on) { reveal(); schedule() } }))

  return {
    get on() { return on },
    toggle: () => { if (on) exit(); else enter() },
    exit,
    resume,
    leave,
    copy: (linewise: boolean) => {
      let ranges = view.state.selection.ranges.map(({ from, to }) => ({ from, to }))
      let text = ranges.map(range => {
        let from = position(range.from), to = position(range.to)
        if (linewise) {
          if (to.line > from.line && !to.ch) to.line--
          from.ch = 0; to.ch = model.lines[to.line].text.length
        }
        return copyLines(model.lines, from, to)
      }).join('\n')
      return { text, confirm: () => {
        if (!on) return
        clearCopy(); copied = ranges; schedule()
        copyTimer = setTimeout(() => { copied = []; schedule() }, vimCopyHighlightDuration)
      } }
    },
  }
}
