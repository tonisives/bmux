import { Annotation, EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { getCM, vim, Vim } from '@replit/codemirror-vim'
import { boxesFor, buildPage, closestAcross, copyLines, createClips, overlap, parentOf, runAt, typingField } from './page-model'
import type { Box, PageLine, PageModel } from './page-model'
import { pageKey } from './page-keys'
import { vimCopyHighlightDuration } from '../shared/vim-input'
import css from './page.css?inline'

type Options = { edit: (field: HTMLElement, key: string) => void; editing: () => boolean; authorize: () => void; changed: (on: boolean) => void }
type Block = 'nearest' | 'start' | 'center' | 'end'
let rebuilt = Annotation.define<boolean>()
let clickable = 'a[href],button,summary,label,[role="button"],[role="link"],[role="tab"],[role="menuitem"],[onclick]'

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
  let matches = false, screenKey = false, copied: { from: number; to: number }[] = [], copyTimer: ReturnType<typeof setTimeout> | undefined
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
  let goTo = (line: number) => send([...String(line + 1), 'G'])

  let cursorBox = (line: PageLine, ch: number): Box | undefined => {
    let run = runAt(line, ch), box = boxesFor(line, ch, ch + 1)[0]
    if (box || !run) return box
    let before = boxesFor(line, 0, Math.max(1, ch)).at(-1)
    return before && { ...before, top: before.top, bottom: before.bottom, left: before.right, right: before.right + 6 }
  }
  let viewportBox = (line: PageLine): Box => ({ left: line.box.left - scrollX, right: line.box.right - scrollX, top: line.box.top - scrollY, bottom: line.box.bottom - scrollY })
  let shown = (line: PageLine, box: Box, clip = createClips(true)) => {
    let area = overlap(box, clip(line.runs[0].element))
    if (area.right <= area.left || area.bottom - area.top < (box.bottom - box.top) / 2) return false
    if (box.bottom <= 0 || box.top >= innerHeight || box.right <= 0 || box.left >= innerWidth) return false
    let run = line.runs[0], x = Math.max(1, Math.min(innerWidth - 1, box.left + 2)), y = Math.max(1, Math.min(innerHeight - 1, (box.top + box.bottom) / 2))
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
      let box = boxesFor(line, 0, 1)[0]
      if (box && shown(line, box, clip)) result.push({ index, line, box })
    }
    return result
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
    for (let { index, line, box } of visible()) {
      let start = view.state.doc.line(index + 1).from
      for (let range of ranges) {
        let from = Math.max(0, range.from - start), to = Math.min(line.text.length, range.to - start)
        if (from < to) span(range.name, line, from, to)
      }
      if (pattern) for (let match of line.text.matchAll(pattern)) if (match[0]) span('match', line, match.index, match.index + match[0].length)
      if (index === current.line) continue
      let number = document.createElement('div')
      number.className = 'number'; number.textContent = String(Math.abs(index - current.line))
      number.style.cssText = `left:${Math.max(number.textContent.length * 6 + 1, edge(line, box) - 4)}px;top:${(box.top + box.bottom) / 2}px;color:${color(line.block)}`
      nodes.append(number)
    }
    let line = model.lines[current.line], cursor = line && cursorBox(line, current.ch), run = line && runAt(line, current.ch)
    if (cursor && run) add(run.field ? 'cursor field' : 'cursor', cursor, color(run.element))
    host.dataset.mode = vimState.visualMode ? 'VISUAL' : 'NORMAL'
    host.dataset.line = String(current.line); host.dataset.column = String(current.ch)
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
      if (!now || now.top > innerHeight / 2 || shown(line, now)) break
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
    let next = page(cursor.run?.node ?? cursor.run?.field)
    cost = performance.now() - started
    // A route change can leave the page empty for a moment; keep the last text until it fills.
    if (!next.lines.length) return
    let previous = model
    model = next
    watch()
    if (next.text !== previous.text) {
      let starts: number[] = [], length = 0
      for (let line of next.lines) { starts.push(length); length += line.text.length + 1 }
      let locate = ({ line, ch, run, box }: ReturnType<typeof anchorOf>) => {
        let found = run && next.find(run.node ?? run.field!, run.offsets?.[Math.max(0, Math.min(run.offsets.length - 1, ch - run.ch))] ?? 0)
        let index = found?.line ?? (box ? nearest(next.lines, box) : Math.min(line, next.lines.length - 1))
        // A visual selection ends after its last character, which can be the run's edge.
        let column = found ? found.ch + (run?.offsets && ch - run.ch >= run.offsets.length ? 1 : 0) : 0
        return starts[index] + Math.min(next.lines[index].text.length, column)
      }
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next.text }, selection: { anchor: locate(anchor), head: locate(cursor) }, annotations: rebuilt.of(true) })
    }
    schedule()
  }
  // Busy pages change constantly; keep indexing to a small share of the time.
  let scheduleRebuild = () => { if (on) rebuildTimer ??= setTimeout(rebuild, Math.max(200, cost * 8)) }
  let nearest = (lines: PageLine[], box: Box) => {
    let best = 0, distance = Infinity
    for (let [index, line] of lines.entries()) {
      let away = Math.abs(line.box.top - box.top) + Math.abs(line.box.left - box.left) / 4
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
      let current = head(), box = model.lines[current.line] && cursorBox(model.lines[current.line], current.ch)
      if (!typing() && !state().visualMode && !pending() && (!box || box.bottom < 0 || box.top > innerHeight)) {
        let lines = visible()
        if (lines.length) place((!box || box.bottom < 0 ? lines[0] : lines.at(-1)!).index, 0)
      }
      schedule()
    }, 120)
  }
  let place = (line: number, ch: number) => view.dispatch({ selection: { anchor: offsetOf(line, ch) } })
  let pending = () => { let input = state().inputState; return screenKey || !!input.operator || input.keyBuffer.length > 0 || input.prefixRepeat.length > 0 || input.registerName !== undefined }

  // Lines sharing a block are a paragraph; pages have no blank lines to separate them.
  let paragraph = (index: number) => {
    let from = index, to = index, block = model.lines[index].block
    while (from && model.lines[from - 1].block === block) from--
    while (to < model.lines.length - 1 && model.lines[to + 1].block === block) to++
    return { from, to }
  }
  let screen = (key: string) => {
    let current = head()
    if (key === '{' || key === '}') {
      let { from, to } = paragraph(current.line)
      goTo(key === '}' ? Math.min(model.lines.length - 1, to + 1) : from < current.line ? from : from ? paragraph(from - 1).from : 0)
      send(['0'])
      return
    }
    let lines = visible().sort((a, b) => a.box.top - b.box.top)
    let target = key === 'H' ? lines[0] : key === 'L' ? lines.at(-1) : lines[Math.floor(lines.length / 2)]
    if (target) goTo(target.index)
  }
  let scroll = (key: string) => {
    let distance = innerHeight * ('fb'.includes(key) ? .9 : .5), down = 'df'.includes(key), current = head().line, from = model.lines[current].box.top
    let index = current
    while (down ? index < model.lines.length - 1 && model.lines[index].box.top < from + distance : index > 0 && model.lines[index].box.top > from - distance) index += down ? 1 : -1
    if (index !== current) send([...String(Math.abs(index - current)), down ? 'j' : 'k'])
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
      event.preventDefault(); event.stopImmediatePropagation()
      ;(deepActive() as HTMLElement | null)?.blur?.()
      return
    }
    if (prompt() && root.activeElement === prompt()) { if (event.key === 'Escape') matches = false; return }
    let waiting = pending(), action = pageKey(event, { visual: state().visualMode, pending: waiting })
    if (action === 'pass') return
    event.preventDefault(); event.stopImmediatePropagation()
    if (action === 'block' || event.isComposing) return
    options.authorize()
    clearCopy()
    let block: Block = 'nearest'
    if (screenKey) {
      screenKey = false
      let target = ({ z: 'center', t: 'start', b: 'end' } as Record<string, Block>)[event.key]
      if (!target) return
      block = target
    } else if (action === 'field') {
      let { line, ch } = head(), field = runAt(model.lines[line], ch).field ?? model.lines[line].runs.find(run => run.field)?.field
      if (field) options.edit(field, event.key)
      return
    } else if (action === 'open') {
      let { line, ch } = head(), run = runAt(model.lines[line], ch)
      if (run.field) options.edit(run.field, 'i')
      else {
        // Cards often stretch an empty link over their text instead of wrapping it.
        let box = cursorBox(model.lines[line], ch), over = box && deepestAt((box.left + box.right) / 2, (box.top + box.bottom) / 2)[0]
        ;((closestAcross(run.element, clickable) ?? closestAcross(over, clickable)) as HTMLElement | undefined)?.click()
      }
      return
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
      Vim.handleKey(cm, key, 'user')
    }
    if (!on) return
    if (model.truncated && [0, model.lines.length - 1].includes(head().line)) rebuild()
    reveal(block); schedule()
  }
  let release = (event: KeyboardEvent) => {
    if (on && event.isTrusted && !typing() && !prompt() && pageKey(event, { visual: false, pending: true }) !== 'pass') event.stopImmediatePropagation()
  }
  let clicked = (event: MouseEvent) => {
    if (!event.isTrusted || typing()) return
    let caret = document.caretPositionFromPoint(event.clientX, event.clientY, { shadowRoots: model.roots })
    let found = caret && model.find(caret.offsetNode, caret.offset)
    if (found) { if (state().visualMode) send(['<Esc>']); place(found.line, found.ch) }
  }
  // Native fields keep the keyboard until they lose focus.
  let focused = () => setTimeout(() => {
    if (!on) return
    if (typing()) host.remove()
    else if (!host.isConnected) rebuild()
  })
  let clearCopy = () => { clearTimeout(copyTimer); copied = [] }

  let listeners: [string, (event: never) => void][] = [['keydown', handle], ['keyup', release], ['click', clicked], ['scroll', scrolled], ['resize', scheduleRebuild], ['focusin', focused], ['focusout', focused]]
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
    Object.assign(cm, {
      findPosV: (start: { line: number; ch: number }, amount: number) => ({ line: Math.max(0, Math.min(model.lines.length - 1, start.line + amount)), ch: start.ch }),
      charCoords: () => ({ left: 0, top: 0, bottom: 0 }),
    })
    on = true; matches = false; screenKey = false
    options.changed(true)
    let selection = getSelection(), chosen = selection?.focusNode ? model.find(selection.focusNode, selection.focusOffset) : undefined
    let lines = visible(), start = chosen && lines.some(({ index }) => index === chosen.line) ? chosen : undefined
    let main = lines.find(({ line }) => closestAcross(line.runs[0].element, 'main,article,[role="main"]')) ?? lines[0]
    place(start?.line ?? main?.index ?? 0, start?.ch ?? 0)
    for (let [type, listener] of listeners) window.addEventListener(type, listener as EventListener, true)
    watch(); reveal(); draw()
  }
  let exit = () => {
    if (!on) return
    on = false
    for (let [type, listener] of listeners) window.removeEventListener(type, listener as EventListener, true)
    observer.disconnect(); clearCopy()
    clearTimeout(settleTimer); clearTimeout(rebuildTimer); rebuildTimer = undefined
    cancelAnimationFrame(frame); frame = 0
    options.changed(false)
    view.destroy(); layer.replaceChildren(); host.remove()
  }
  for (let type of ['keydown', 'keyup', 'keypress']) root.addEventListener(type, event => { event.stopPropagation(); schedule() })
  root.addEventListener('focusout', () => queueMicrotask(() => { if (on) { reveal(); schedule() } }))

  return {
    get on() { return on },
    toggle: () => { if (on) exit(); else enter() },
    exit,
    // Called when a field's editor closes: return to the page with the cursor on that field.
    resume: (field: HTMLElement) => {
      if (!on) return
      options.changed(true); field.blur(); rebuild()
      let found = model.find(field, 0)
      if (found) place(found.line, found.ch)
      schedule()
    },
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
