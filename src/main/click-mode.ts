import type { WebContents } from 'electron'
import type { FrameContext } from './frame-cosmetics'
import { generateHints, linkChoices, usableHintCharacters } from '../shared/click-mode'
import type { ClickAction, ClickModeSettings, DoubleTapInput } from '../shared/click-mode'

type ScanResult = { index: number; x: number; y: number; width: number; height: number; role: string; title: string; url: string | null; point?: { x: number; y: number } }
type Candidate = ScanResult & { frame: FrameContext; hint: string }
type ActiveMode = { clientId: string; tabId: string; contents: WebContents; contexts: FrameContext[]; candidates: Candidate[]; input: string; action: ClickAction; wrongSecondKey: boolean; settings: ClickModeSettings; version: number; link: boolean; chosen?: boolean }
type Options = {
  frames: (tabId: string, expression: string) => Promise<FrameContext[]>
  valid: (clientId: string, tabId: string, contents: WebContents) => boolean
  openLink: (clientId: string, tabId: string, url: string, action: Extract<ClickAction, 'float' | 'split-left' | 'split-right'>) => Promise<void>
  error: (error: unknown) => void
  changed: () => void
}

let linkAction = (action: ClickAction): action is Extract<ClickAction, 'float' | 'split-left' | 'split-right'> => action === 'float' || action === 'split-left' || action === 'split-right'

let installClickMode = (token: string, choices?: { key: string; action: string; label: string }[]) => {
  type Hint = { index: number; hint: string; x: number; y: number; width: number; height: number }
  type Style = { fontSize: number; opacity: number; backgroundColor: string; textColor: string }
  let scope = globalThis as typeof globalThis & { __bmuxClickMode?: { token: string; elements: Element[]; host: HTMLElement; shadow: ShadowRoot; render: (hints: Hint[], input: string, action: string, style: Style, shake: boolean) => void; remove: () => void } }
  scope.__bmuxClickMode?.remove()
  let selector = 'a[href],button,input:not([type="hidden"]),textarea,select,label,summary,details,[role="button"],[role="link"],[role="tab"],[role="checkbox"],[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"],[role="radio"],[role="textbox"],[role="combobox"],[role="option"],[role="switch"],[onclick],[tabindex]:not([tabindex="-1"]),[contenteditable]:not([contenteditable="false"])'
  // Vim motions name the one link under their cursor.
  let named = choices ? document.querySelector<HTMLElement>('[data-bmux-vim-page]')?.dataset.link : undefined
  let roots: (Document | ShadowRoot)[] = choices ? [] : [document]
  for (let cursor = 0; cursor < roots.length; cursor++) for (let element of roots[cursor].querySelectorAll('*')) if (element.shadowRoot) roots.push(element.shadowRoot)
  let seen = new Set<Element>(), positions = new Set<string>(), elements: Element[] = [], results: ScanResult[] = named ? [{ ...JSON.parse(named), index: 0, role: 'link' }] : []
  for (let root of roots) for (let element of root.querySelectorAll(selector)) {
    if (results.length >= 500 || seen.has(element)) continue
    seen.add(element)
    if (!(element instanceof HTMLElement || element instanceof SVGElement) || (element instanceof HTMLButtonElement || element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement) && element.disabled || element.getAttribute('aria-disabled') === 'true' || element.hasAttribute('hidden')) continue
    let style = getComputedStyle(element)
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0 || style.pointerEvents === 'none') continue
    // Inline links can span disjoint boxes (Google puts the site icon above the
    // headline). Never aim a click at the empty space in their bounding union.
    let heading = element.matches('a[href],[role="link"]') ? element.querySelector('h1,h2,h3,h4,h5,h6,[role="heading"]') : null
    let boxes = [...(heading?.getClientRects() ?? []), ...element.getClientRects()]
    if (style.display === 'contents') for (let child of element.querySelectorAll('*')) boxes.push(...child.getClientRects())
    let bounds = boxes.find(box => box.right > Math.max(0, box.left) && box.bottom > Math.max(0, box.top) && box.left < innerWidth && box.top < innerHeight)
    if (!bounds) continue
    let left = Math.max(0, bounds.left), top = Math.max(0, bounds.top), right = Math.min(innerWidth, bounds.right), bottom = Math.min(innerHeight, bounds.bottom)
    if (right <= left || bottom <= top) continue
    let position = `${Math.round(left)},${Math.round(top)}`
    if (positions.has(position)) continue
    positions.add(position)
    let title = element.getAttribute('aria-label') || element.getAttribute('title') || (element as HTMLInputElement).value || (element as HTMLInputElement).placeholder || element.textContent || ''
    elements.push(element)
    let rawUrl = element.tagName.toLowerCase() === 'a' ? element.getAttribute('href') : null, url: string | null = null
    if (rawUrl) try { let parsed = new URL(rawUrl, document.baseURI); if (['http:', 'https:', 'file:'].includes(parsed.protocol)) url = parsed.href } catch { /* Ignore malformed links. */ }
    results.push({ index: elements.length - 1, x: left, y: top, width: right - left, height: bottom - top, role: element.getAttribute('role') || element.tagName.toLowerCase(), title: title.trim().replace(/\s+/g, ' ').slice(0, 80), url })
  }
  let host = document.createElement('div')
  host.dataset.bmuxClickMode = token
  host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;overflow:hidden;display:block;'
  let shadow = host.attachShadow({ mode: 'closed' })
  let remove = () => host.remove()
  let render = (hints: Hint[], input: string, action: string, settings: Style, shake: boolean) => {
    shadow.replaceChildren()
    let style = document.createElement('style')
    style.textContent = '@keyframes bmux-click-shake{0%,100%{transform:translateX(0)}25%{transform:translateX(4px)}50%{transform:translateX(-4px)}75%{transform:translateX(3px)}}'
    shadow.append(style)
    for (let item of hints) {
      if (input && !item.hint.startsWith(input)) continue
      if (!item.hint) {
        let outline = document.createElement('span')
        outline.style.cssText = `all:initial;position:fixed;box-sizing:border-box;left:${item.x - 3}px;top:${item.y - 3}px;width:${item.width + 6}px;height:${item.height + 6}px;border:2px solid ${settings.backgroundColor};border-radius:3px;`
        let menu = document.createElement('div')
        menu.style.cssText = `all:initial;position:fixed;visibility:hidden;box-sizing:border-box;padding:4px;background:#1b1f24;border:1px solid #3b4653;border-radius:6px;box-shadow:0 4px 16px rgba(0,0,0,.5);font:${settings.fontSize}px/1.7 system-ui,sans-serif;white-space:nowrap;`
        for (let choice of choices ?? []) {
          let row = document.createElement('div'), key = document.createElement('span'), chosen = choice.action === action
          row.style.cssText = `all:initial;display:block;font:inherit;padding:0 10px 0 6px;border-radius:3px;color:${chosen ? settings.textColor : '#d7dde5'};background:${chosen ? settings.backgroundColor : 'transparent'};`
          key.style.cssText = `all:initial;display:inline-block;width:20px;font:700 ${settings.fontSize}px/1.7 ui-monospace,SFMono-Regular,Menlo,monospace;color:${chosen ? settings.textColor : settings.backgroundColor};`
          key.textContent = choice.key; row.append(key, choice.label); menu.append(row)
        }
        shadow.append(outline, menu); host.dataset.action = action
        // Below the link, or above it at the bottom of the window.
        let { width, height } = menu.getBoundingClientRect(), below = item.y + item.height + 7
        menu.style.left = `${Math.max(4, Math.min(innerWidth - width - 4, item.x - 3))}px`
        menu.style.top = `${below + height <= innerHeight - 4 ? below : Math.max(4, item.y - height - 7)}px`
        menu.style.visibility = 'visible'; continue
      }
      let label = document.createElement('span'), matched = item.hint.slice(0, input.length), remaining = item.hint.slice(input.length)
      label.style.cssText = `all:initial;position:fixed;left:${item.x + 2}px;top:${item.y + 2}px;background:${settings.backgroundColor};color:${settings.textColor};font:700 ${settings.fontSize}px/1.25 ui-monospace,SFMono-Regular,Menlo,monospace;padding:1px 4px;border:1px solid rgba(0,0,0,.2);border-radius:3px;box-shadow:0 1px 4px rgba(0,0,0,.4);opacity:${settings.opacity};letter-spacing:.5px;white-space:nowrap;${shake ? 'animation:bmux-click-shake .25s linear;' : ''}`
      if (matched) { let prefix = document.createElement('span'); prefix.textContent = matched; prefix.style.opacity = '.4'; label.append(prefix) }
      label.append(document.createTextNode(remaining)); shadow.append(label)
    }
  }
  document.documentElement.append(host)
  scope.__bmuxClickMode = { token, elements, host, shadow, render, remove }
  return results
}

let clickModeCall = (method: 'render' | 'remove', parameters: unknown[] = []) => `(() => { let mode = globalThis.__bmuxClickMode; if (!mode) return false; mode.${method}(...${JSON.stringify(parameters)}); return true })()`
let sleep = (milliseconds: number) => new Promise<void>(resolve => setTimeout(resolve, milliseconds))

export let createClickMode = (options: Options) => {
  let active: ActiveMode | undefined, version = 0
  let clear = (mode: ActiveMode) => Promise.allSettled(mode.contexts.map(context => context.evaluate(clickModeCall('remove'))))
  let cancel = () => { version++; let previous = active; active = undefined; if (previous) options.changed(); return previous ? clear(previous) : Promise.resolve([]) }
  let render = (mode: ActiveMode, shake = false) => {
    let visible = linkAction(mode.action) ? mode.candidates.filter(candidate => candidate.url) : mode.candidates
    for (let context of mode.contexts) {
      let style = { fontSize: mode.settings.fontSize, opacity: mode.settings.opacity, backgroundColor: mode.settings.backgroundColor, textColor: mode.settings.textColor }
      let hints = visible.filter(candidate => candidate.frame === context).map(({ index, hint, x, y, width, height }) => ({ index, hint, x, y, width, height }))
      void context.evaluate(clickModeCall('render', [hints, mode.input, mode.action, style, shake])).catch(() => undefined)
    }
  }
  let activate = async (clientId: string, tabId: string, contents: WebContents, settings: ClickModeSettings, link = false) => {
    cancel()
    if (!settings.enabled && !link || contents.isDestroyed()) return false
    let activation = version, token = `${Date.now()}-${activation}`
    active = { clientId, tabId, contents, contexts: [], candidates: [], input: '', action: link ? linkChoices[0].action : 'normal', wrongSecondKey: false, settings, version: activation, link }
    // Keys typed before the page answers already belong to the prompt.
    if (link) options.changed()
    try {
      let contexts = await options.frames(tabId, `(${installClickMode.toString()})(${JSON.stringify(token)}, ${JSON.stringify(link ? linkChoices : undefined)})`)
      if (!active || active.version !== activation || !options.valid(clientId, tabId, contents)) { for (let context of contexts) void context.evaluate(clickModeCall('remove')).catch(() => undefined); return false }
      let scanned = contexts.flatMap(frame => Array.isArray(frame.value) ? (frame.value as ScanResult[]).map(result => ({ ...result, frame })) : []).slice(0, link ? 1 : 500)
      let hints = link ? [''] : generateHints(scanned.length, usableHintCharacters(settings.hintCharacters))
      active.contexts = contexts
      active.candidates = scanned.map((candidate, index) => ({ ...candidate, hint: hints[index] }))
      if (!active.candidates.length) { cancel(); return false }
      if (active.chosen) { void sendClick(active, active.candidates[0]).catch(options.error); return true }
      options.changed()
      render(active)
      return true
    } catch (error) { if (active?.version === activation) cancel(); options.error(error); return false }
  }
  let sendClick = async (mode: ActiveMode, candidate: Candidate) => {
    let action = mode.action, contents = mode.contents, clientId = mode.clientId, tabId = mode.tabId
    await cancel(); await sleep(50)
    if (!options.valid(clientId, tabId, contents) || contents.isDestroyed()) return
    if (linkAction(action)) { if (candidate.url) await options.openLink(clientId, tabId, candidate.url, action); return }
    let point = await candidate.frame.point(candidate.point?.x ?? candidate.x + candidate.width / 2, candidate.point?.y ?? candidate.y + candidate.height / 2)
    let x = Math.round(point.x), y = Math.round(point.y), modifiers = action === 'command' ? 4 : 0
    contents.focus()
    await contents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, modifiers })
    let click = async (button: 'left' | 'right', clickCount: number) => {
      await contents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons: button === 'left' ? 1 : 2, clickCount, modifiers })
      await sleep(10)
      await contents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, clickCount, modifiers })
    }
    if (action === 'double') { await click('left', 1); await sleep(50); await click('left', 2) }
    else await click(action === 'right' ? 'right' : 'left', 1)
  }
  let handle = (clientId: string, input: DoubleTapInput) => {
    let mode = active
    if (!mode || mode.clientId !== clientId) return false
    if (input.type !== 'keyDown') return true
    if (input.key === 'Escape') { cancel(); return true }
    if (input.key === 'Backspace') { mode.input = mode.input.slice(0, -1); mode.wrongSecondKey = false; options.changed(); render(mode); return true }
    let key = input.key.toLowerCase()
    let actions: Record<string, ClickAction> = { r: 'right', c: 'command', d: 'double', n: 'normal', f: 'float', h: 'split-left', l: 'split-right' }
    let action = !input.alt && !input.control && !input.meta && (mode.link || !input.shift) ? actions[key] : undefined
    if (mode.link) {
      if (input.isAutoRepeat) return true
      // Shift is still down from the Shift+Enter that opened the menu.
      let step = ({ j: 1, arrowdown: 1, tab: input.shift ? -1 : 1, k: -1, arrowup: -1 } as Record<string, number>)[key]
      if (step && !input.alt && !input.control && !input.meta) {
        let { action } = mode, at = linkChoices.findIndex(choice => choice.action === action)
        mode.action = linkChoices[(at + step + linkChoices.length) % linkChoices.length].action
        options.changed(); render(mode); return true
      }
      if (key === 'enter') action = mode.action
      if (!action) { if (key.length === 1) cancel(); return true }
      mode.action = action; mode.chosen = true
      if (mode.candidates[0]) void sendClick(mode, mode.candidates[0]).catch(options.error)
      return true
    }
    if (action) { mode.action = action; mode.input = ''; mode.wrongSecondKey = false; options.changed(); render(mode); return true }
    if (input.alt || input.control || input.meta || input.shift || input.key.length !== 1 || !/[a-z\d]/i.test(input.key)) return true
    let next = mode.input + key.toUpperCase()
    let available = linkAction(mode.action) ? mode.candidates.filter(candidate => candidate.url) : mode.candidates
    let matches = available.filter(candidate => candidate.hint.startsWith(next))
    let exact = matches.find(candidate => candidate.hint === next)
    if (exact) { void sendClick(mode, exact).catch(options.error); return true }
    if (matches.length) { mode.input = next; mode.wrongSecondKey = false; options.changed(); render(mode); return true }
    if (mode.input.length === 1 && !mode.wrongSecondKey) { mode.wrongSecondKey = true; render(mode, true); return true }
    cancel(); return true
  }
  return { activate, cancel, handle, active: () => !!active, status: (clientId: string) => active?.clientId === clientId ? { paneId: active.tabId, input: active.input, action: active.action, link: active.link } : undefined, cancelTab: (tabId: string) => { if (active?.tabId === tabId) cancel() }, cancelClient: (clientId: string) => { if (active?.clientId === clientId) cancel() } }
}
