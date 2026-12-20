import { FindPrompt } from './FindPrompt'
import { PaneTools } from './PaneTools'
import { PaneTitle } from './PaneTitle'
import type { PaneToolControl } from './PaneTools'
import { VimMode } from './VimMode'
import { VimCursor } from './VimCursor'
import vimCss from './VimCursor.module.css'
import { useAddressVim } from './useAddressVim'
import { ConnectionIndicator, MediaAccessButtons } from './ConnectionIndicator'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ChangeEvent, FormEvent, MouseEvent, PointerEvent } from 'react'
import type { Bridge, FloatingPane as Placement, PublicState, ViewportSize } from '../shared/types'
import { clampFloat, floatingSplitEdge } from '../shared/floating'
import type { SplitEdge } from '../shared/floating'
import css from './FloatingPane.module.css'
import { CloseButton } from './CloseButton'
import { NavigationFailure } from './NavigationFailure'
import { captureAddressPointer, useAddressSelection } from './useAddressSelection'
import { RemotePaneControls } from './RemotePaneControls'
import { useViewportPan } from './useViewportPan'
import { useViewportCanvas } from './useViewportCanvas'
import { scaledViewportSize, viewportPanScroll } from '../shared/viewport-pan'

export let FloatingPane = () => {
  let [error, setError] = useState('')
  let state = useFloatingState(setError)
  let [address, setAddress] = useState('')
  let [find, setFind] = useState<'find' | 'vim-find' | null>(null)
  let [addressFocus, setAddressFocus] = useState(0)
  let input = useRef<HTMLInputElement>(null)
  let editing = useRef(false)
  let vim = useAddressVim(undefined, undefined, address ? 'NORMAL' : 'INSERT', state?.vimEditing !== false, input, () => { input.current?.blur(); void run('focus-page') })
  let selectAddress = useAddressSelection()
  let client = state?.model.clients.find(client => client.id === state.clientId)
  let windowState = state?.model.sessions.flatMap(session => session.windows).find(window => window.panes.some(pane => pane.id === paneId))
  let tab = windowState?.panes.find(pane => pane.id === paneId)
  let remote = state?.remoteViews?.[paneId]
  let placement = windowState?.floating?.find(item => item.paneId === paneId)
  let fixedSize = windowState?.lockedViewports?.[paneId] ?? state?.remoteSizes?.[paneId]
  let viewport = useFixedViewport(windowState?.lockedViewports?.[paneId] ? scaledViewportSize(fixedSize!, tab?.zoom || 1) : fixedSize)
  useViewportPan(viewport, paneId, !!fixedSize, state?.viewportPanModes?.includes(paneId), state?.clientId)
  let run = useCallback(async (method: string, args: Record<string, unknown> = {}) => {
    try { return await bridge.command({ method, args: { client: state?.clientId, pane: paneId, ...args } }) }
    catch (error) { setError(String(error)); return undefined }
  }, [state?.clientId])
  let { drag, splitEdge } = useFloatingDrag(placement, state, !!windowState?.layout, run)
  useEffect(() => bridge.controls(control => {
    if (control === 'blur-address') return input.current?.blur()
    setFind(control === 'find' || control === 'vim-find' ? control : null)
    if (control === 'address') setAddressFocus(version => version + 1)
  }), [])
  useLayoutEffect(() => {
    if (!addressFocus || !input.current) return
    editing.current = true
    vim.reset(input.current.value ? 'NORMAL' : 'INSERT')
    input.current.focus()
    if (vim.enabled) input.current.setSelectionRange(0, 0)
    else input.current.select()
  }, [addressFocus])
  useEffect(() => { if (!editing.current) setAddress(tab?.url === 'about:blank' ? '' : tab?.url ?? '') }, [tab?.url, tab?.id])
  useEffect(() => {
    if (!remote && tab?.url === 'about:blank' && state?.focusedClientId === state?.clientId && client?.paneId === paneId) input.current?.focus()
  }, [tab?.id])
  let focus = () => {
    editing.current = true
    vim.reset(input.current?.value ? 'NORMAL' : 'INSERT')
    if (client?.paneId !== paneId) void run('select-pane', { focus: false }).then(() => run('focus-ui'))
  }
  let blur = () => { editing.current = false }
  let change = (event: ChangeEvent<HTMLInputElement>) => { if ((event.nativeEvent as InputEvent).inputType?.startsWith('delete')) vim.reset('INSERT'); setAddress(event.target.value) }
  let submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!tab || !address.trim()) return
    setError(''); editing.current = false
    await run('select-pane', { focus: false })
    await run('navigate', { tab: tab.id, url: address.trim() })
    await run('focus-page')
  }
  let menu = (event: MouseEvent) => { event.preventDefault(); if (!remote) void run('pane.menu') }
  let close = () => { void run('pane.close') }
  let back = (event: MouseEvent<HTMLButtonElement>) => { if (tab) void run('back', { tab: tab.id, newWindow: event.metaKey }) }
  let forward = (event: MouseEvent<HTMLButtonElement>) => { if (tab) void run('forward', { tab: tab.id, newWindow: event.metaKey }) }
  let reload = () => { if (tab) void run('reload', { tab: tab.id }) }
  let siteInfo = () => { void run('site-info.open') }
  let showTool = (control: PaneToolControl) => { void run('pane.control', { control }) }
  let focusPage = () => { void run('select-pane') }
  let navigation = tab && state?.navigation[tab.id]
  useEffect(() => { if (client?.paneId !== paneId) setFind(null) }, [client?.paneId])
  let dismissFind = () => { setFind(null); void run('focus-page') }
  return <section className={css.frame} data-floating-pane={paneId} data-focused={client?.paneId === paneId}>
    {find && state ? <div className={css.findBar}><FindPrompt state={state} paneId={paneId} vim={find === 'vim-find'} dismiss={dismissFind} /></div> :
    <form className={css.address} onSubmit={submit} onContextMenu={menu}>
      <button className={css.knob} type="button" disabled={!!remote} onPointerDown={drag} data-drag-handle aria-label="Move floating pane" />
      <button type="button" onClick={back} aria-label="Back" disabled={remote ? !remote.controlling : !navigation || navigation.activeIndex <= 0}>←</button>
      <button type="button" onClick={forward} aria-label="Forward" disabled={remote ? !remote.controlling : !navigation || navigation.activeIndex >= navigation.entries.length - 1}>→</button>
      <button type="button" onClick={reload} aria-label="Reload" disabled={remote && !remote.controlling}>↻</button>
      <PaneTitle title={remote?.panes.find(pane => pane.id === remote.pane)?.title ?? tab?.title} drag={remote ? undefined : drag} />
      <div className={css.urlBar}>
        {tab && !remote && <ConnectionIndicator security={state?.security?.[tab.id]} url={state?.security?.[tab.id]?.url ?? tab.url} open={siteInfo} />}
        {tab && !remote && state && <MediaAccessButtons state={state} tabId={tab.id} open={control => { void run('pane.control', { control }) }} />}
        <div className={vimCss.field}><input ref={input} data-vim-mode={vim.mode} value={address} readOnly={!!remote && !remote.controlling} onChange={change} onFocus={focus} onBlur={blur} onKeyDown={vim.keys} onPointerDown={captureAddressPointer} onMouseDown={selectAddress} onMouseUp={vim.select} aria-label="Address" placeholder="Enter URL" spellCheck={false} /><VimCursor copied={vim.copied} input={input} mode={vim.mode} value={address} /></div>
        {vim.enabled && <VimMode mode={vim.mode} label="URL editing mode" />}
        <span className={css.paneId} title={`Pane ID: ${remote?.pane ?? paneId}`}>{remote?.pane ?? paneId}</span>
      </div>
      <div className={css.dragSpace} onPointerDown={drag} data-drag-space aria-hidden="true" />
      {!remote && state && <div className={css.tools}><PaneTools state={state} paneId={paneId} show={showTool} run={run} inlineProfilePicker={false} /></div>}
      <div className={css.dragAbove} onPointerDown={drag} data-drag-above aria-hidden="true" />
      {remote ? <RemotePaneControls remote={remote} paneId={paneId} focused={client?.paneId === paneId} run={run} onError={setError} /> : <CloseButton label="Close floating pane" onClick={close} />}
      {splitEdge && <SplitHint edge={splitEdge} />}
    </form>}
    <div className={css.content} onMouseDown={focusPage} onContextMenu={menu}>
      <div ref={viewport} className={`${css.viewport} ${fixedSize ? css.fixedViewport : ''}`} data-remote-viewport={fixedSize ? true : undefined} data-native-page={state?.nativePagePanes?.includes(paneId) || undefined}>
        <div className={fixedSize ? css.canvas : css.page}>
          {error || (tab && state?.crashes[tab.id]) ? <NavigationFailure error={error || state!.crashes[tab!.id]} hint={error ? undefined : state?.navigationProxyHints?.[tab!.id]} reload={reload} /> : tab && state?.snapshots[tab.id] ? <img src={state.snapshots[tab.id].image} alt="Page preview" /> : tab?.url === 'about:blank' && <span>Enter a URL above</span>}
        </div>
      </div>
    </div>
    {!remote && edges.map(edge => <div key={edge} className={css.edge} data-edge={edge} onPointerDown={drag} role="separator" aria-label={`Resize floating pane ${edge}`} />)}
  </section>
}

let SplitHint = ({ edge }: { edge: SplitEdge }) => <div className={css.splitHint} role="status">
  <span className={css.splitIcon} data-side={edge} aria-hidden="true" />
  Release to split {edge === 'top' ? 'above' : edge === 'bottom' ? 'below' : edge}
</div>

let bridge = (window as unknown as { bmux: Bridge }).bmux
let paneId = location.hash.slice('#float='.length)
let edges = ['n', 'e', 's', 'w', 'ne', 'nw', 'se', 'sw']

let useFloatingState = (setError: (message: string) => void) => {
  let [state, setState] = useState<PublicState | null>(null)
  useEffect(() => {
    let unsubscribe = bridge.subscribe(setState)
    void bridge.state().then(setState).catch(error => setError(String(error)))
    return unsubscribe
  }, [setError])
  return state
}

let useFixedViewport = (size: ViewportSize | undefined) => {
  let viewport = useRef<HTMLDivElement>(null)
  useViewportCanvas(viewport, size)
  useLayoutEffect(() => {
    let element = viewport.current
    if (!element || !size) { bridge.bounds([]); return }
    let publish = () => {
      let rect = element.getBoundingClientRect()
      bridge.bounds([{ paneId, x: rect.x, y: rect.y, width: element.clientWidth, height: element.clientHeight, scrollX: viewportPanScroll(element).x, scrollY: viewportPanScroll(element).y }])
    }
    let observer = new ResizeObserver(publish)
    observer.observe(element)
    element.addEventListener('scroll', publish)
    publish()
    return () => { observer.disconnect(); element.removeEventListener('scroll', publish) }
  }, [size?.width, size?.height])
  return viewport
}

let useFloatingDrag = (placement: Placement | undefined, state: PublicState | null, canSplit: boolean, run: (method: string, args?: Record<string, unknown>) => Promise<unknown>) => {
  let [splitEdge, setSplitEdge] = useState<SplitEdge>()
  let cleanup = useRef<(() => void) | null>(null)
  useEffect(() => () => cleanup.current?.(), [])
  useEffect(() => { if (!placement) cleanup.current?.() }, [placement])
  let drag = (event: PointerEvent<HTMLElement>) => {
    if (state?.remoteViews?.[paneId]) return
    let target = event.target as HTMLElement
    if (event.button !== 0 || !placement || !state || (target.closest('button,input') && !target.closest('[data-drag-handle]'))) return
    cleanup.current?.()
    event.preventDefault()
    let client = state.model.clients.find(client => client.id === state.clientId)!
    let element = event.currentTarget
    let edge = element.dataset.edge ?? ''
    let initial = clampFloat(placement, client.width, client.height - 28)
    let startX = event.screenX, startY = event.screenY
    let gripX = initial.x + event.clientX, gripY = initial.y + event.clientY
    let splitAt = (dx: number, dy: number) => !edge && canSplit ? floatingSplitEdge(gripX + dx, gripY + dy, client.width, client.height - 28, dx, dy) : undefined
    let preview: SplitEdge | undefined
    let rect = initial
    let frame = 0
    let pointer = event.pointerId
    let ended = false
    element.setPointerCapture(pointer)
    void run('select-pane', { pane: paneId, focus: false })
    let publish = (commit: boolean, splitEdge?: SplitEdge) => run('float.bounds', { ...rect, pane: paneId, commit, splitEdge })
    let move = (event: globalThis.PointerEvent) => {
      if (event.pointerId !== pointer) return
      let dx = event.screenX - startX, dy = event.screenY - startY
      preview = splitAt(dx, dy)
      setSplitEdge(preview)
      let right = initial.x + initial.width, bottom = initial.y + initial.height
      let x = edge ? edge.includes('w') ? Math.max(0, Math.min(right - Math.min(320, client.width), initial.x + dx)) : initial.x : initial.x + dx
      let y = edge ? edge.includes('n') ? Math.max(0, Math.min(bottom - Math.min(200, client.height - 28), initial.y + dy)) : initial.y : initial.y + dy
      let width = edge.includes('w') ? right - x : edge.includes('e') ? initial.width + dx : initial.width
      let height = edge.includes('n') ? bottom - y : edge.includes('s') ? initial.height + dy : initial.height
      rect = clampFloat({ ...initial, x, y, width, height }, client.width, client.height - 28)
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; void publish(false) })
    }
    let end = (event?: Event) => {
      if (ended || (event instanceof globalThis.PointerEvent && event.pointerId !== pointer)) return
      ended = true; cancelAnimationFrame(frame)
      element.removeEventListener('pointermove', move)
      element.removeEventListener('pointerup', end)
      element.removeEventListener('pointercancel', end)
      element.removeEventListener('lostpointercapture', end)
      window.removeEventListener('blur', end)
      if (element.hasPointerCapture(pointer)) element.releasePointerCapture(pointer)
      cleanup.current = null
      setSplitEdge(undefined)
      let drop = event instanceof globalThis.PointerEvent && event.type === 'pointerup' && splitAt(event.screenX - startX, event.screenY - startY) === preview
      void publish(true, drop ? preview : undefined)
    }
    cleanup.current = end
    element.addEventListener('pointermove', move)
    element.addEventListener('pointerup', end)
    element.addEventListener('pointercancel', end)
    element.addEventListener('lostpointercapture', end)
    window.addEventListener('blur', end)
  }
  return { drag, splitEdge }
}
