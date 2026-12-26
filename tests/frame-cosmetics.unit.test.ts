import { test, expect, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import { createFrameCosmetics } from '../src/main/frame-cosmetics'

let fixture = (keyboard?: { source: string }, clipboard?: (text?: string) => Promise<string>, hover?: (point: { x: number; y: number }) => void) => {
  let events = Object.assign(new EventEmitter(), { isAttached: () => true, detach: vi.fn() }), enabled = true, sheets = new Map<string, string>(), sequence = 0
  let frame = { id: 'child', parentId: 'main', loaderId: 'first', url: 'https://frame.example.test/' }
  let contents = Object.assign(new EventEmitter(), { debugger: events, isDestroyed: vi.fn(() => false), getURL: () => 'https://page.example.test/' }) as unknown as WebContents
  let send = vi.fn(async (method: string, params: Record<string, any> = {}): Promise<any> => {
    if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main', loaderId: 'main', url: contents.getURL() }, childFrames: [{ frame: { ...frame } }] } }
    if (method === 'Target.getTargetInfo') return { targetInfo: { targetId: 'main' } }
    if (method === 'Target.getTargets') return { targetInfos: [{ targetId: 'unrelated', parentId: 'another-tab', url: 'https://unrelated.test/' }, { targetId: 'unowned', url: 'https://unowned.test/' }] }
    if (method === 'Page.createIsolatedWorld') return { executionContextId: 1 }
    if (method === 'Runtime.evaluate') return { result: { value: { url: frame.url, ids: [], classes: ['ad'] } } }
    if (method === 'CSS.createStyleSheet') { let styleSheetId = String(++sequence); sheets.set(styleSheetId, ''); return { styleSheetId } }
    if (method === 'CSS.setStyleSheetText') sheets.set(params.styleSheetId, params.text)
    return {}
  })
  let tools = createFrameCosmetics({ contents, clipboard, hover, get focusSource() { return keyboard?.source }, send, enabled: () => enabled, styles: url => `${url.includes('frame.') ? '.frame-ad' : '.parent-ad'}{display:none!important}` })
  return { contents, events, sheets, send, tools, frame, disable: () => { enabled = false } }
}

test('clears the existing sheet after same-document navigation and transient context failure', async () => {
  let fixtureState = fixture(), { tools, frame, send, sheets } = fixtureState
  try {
    await tools.refresh()
    expect([...sheets.values()]).toEqual(['.frame-ad{display:none!important}'])
    frame.url += '#next'
    let implementation = send.getMockImplementation()!
    send.mockImplementation(async (method, params) => { if (method === 'Runtime.evaluate') throw new Error('Context disappeared'); return implementation(method, params) })
    await tools.refresh()
    send.mockImplementation(implementation)
    await tools.refresh()
    fixtureState.disable(); await tools.refresh()
    expect([...sheets.values()]).toEqual([''])
    expect(send.mock.calls.some(([method]) => method === 'Target.attachToTarget' || method === 'Target.setAutoAttach')).toBe(false)
  } finally { tools.close() }
})

test('installs keyboard code once per frame context and reapplies live settings and navigation', async () => {
  let keyboard = { source: 'installEditor(true)' }, { tools, send, events, frame } = fixture(keyboard)
  let evaluations = () => send.mock.calls.filter(([method, params]) => method === 'Runtime.evaluate' && params?.expression === keyboard.source)
  try {
    await tools.refresh(); await tools.refresh()
    expect(evaluations()).toHaveLength(2)
    keyboard.source = 'installEditor(false)'
    await tools.refresh(); await tools.refresh()
    expect(evaluations()).toHaveLength(2)
    events.emit('message', {}, 'Page.frameNavigated', { frame })
    await tools.refresh()
    expect(evaluations()).toHaveLength(3)
    events.emit('detach')
    await tools.refresh()
    expect(evaluations()).toHaveLength(5)
  } finally { tools.close() }
})

test('drops old-document work when a frame navigates during token collection', async () => {
  let { tools, frame, send, sheets, events } = fixture()
  let resolve: (value: any) => void = () => undefined
  let started: () => void = () => undefined, collecting = new Promise<void>(done => { started = done })
  let implementation = send.getMockImplementation()!
  send.mockImplementation(async (method, params) => {
    if (method !== 'Runtime.evaluate') return implementation(method, params)
    started(); return new Promise(done => { resolve = done })
  })
  try {
    let refresh = tools.refresh(); await collecting
    let previous = frame.url
    frame.loaderId = 'second'; frame.url = 'https://other.example.test/'
    events.emit('message', {}, 'Page.frameNavigated', { frame: { ...frame } })
    resolve({ result: { value: { url: previous, ids: [], classes: ['ad'] } } })
    await refresh
    expect(sheets.size).toBe(0)
    send.mockImplementation(implementation); await tools.refresh()
    expect([...sheets.values()]).toEqual(['.parent-ad{display:none!important}'])
  } finally { tools.close() }
})

test('disposal abandons pending work and removes protocol listeners', async () => {
  let { tools, send, sheets, events } = fixture()
  let implementation = send.getMockImplementation()!
  send.mockImplementation(async (method, params) => {
    if (method === 'Runtime.evaluate') tools.close()
    return implementation(method, params)
  })
  await tools.refresh()
  expect(sheets.size).toBe(0)
  expect(events.listenerCount('message')).toBe(0)
  expect(events.listenerCount('detach')).toBe(0)
  let commands = send.mock.calls.length
  await tools.refresh()
  expect(send.mock.calls.length).toBe(commands)
})

test('disposal releases the debugger and its child sessions together', async () => {
  let { tools, send, events } = fixture()
  let implementation = send.getMockImplementation()!
  send.mockImplementation(async (method, params) => {
    if (method === 'Target.getTargets') return { targetInfos: [{ targetId: 'child', parentId: 'main', url: 'https://frame.example.test/' }] }
    if (method === 'Target.attachToTarget') return { sessionId: 'child-session' }
    return implementation(method, params)
  })
  await tools.refresh()
  tools.close()
  tools.close()
  expect(events.detach).toHaveBeenCalledOnce()
  expect(send.mock.calls.some(([method]) => method === 'Target.detachFromTarget')).toBe(false)
})

test('disposal skips protocol cleanup after web contents destruction', () => {
  let { contents, events, tools } = fixture()
  vi.mocked(contents.isDestroyed).mockReturnValue(true)
  tools.close()
  expect(events.detach).not.toHaveBeenCalled()
})


test('page motions hover a point of their own frame, or nothing', async () => {
  let hover = vi.fn(), { tools, events } = fixture({ source: 'editor' }, async () => '', hover)
  await tools.refresh()
  let request = (executionContextId: number, point?: unknown) => events.emit('message', {}, 'Runtime.bindingCalled', { name: 'bmuxVimClipboard', executionContextId, payload: JSON.stringify({ id: 1, operation: 'hover', point }) })
  request(999, { x: 5, y: 6 }); request(1, { x: 'left', y: 6 })
  request(1, { x: 20, y: 30 }); await vi.waitFor(() => expect(hover).toHaveBeenCalledWith({ x: 20, y: 30 }))
  request(1); await vi.waitFor(() => expect(hover).toHaveBeenLastCalledWith({ x: -1, y: -1 }))
  expect(hover).toHaveBeenCalledTimes(2)
  tools.close()
})

test('clipboard bindings accept only known isolated editor contexts and valid operations', async () => {
  let clipboard = vi.fn(async () => 'shared text'), { tools, events, send } = fixture({ source: 'editor' }, clipboard)
  await tools.refresh()
  expect(send).toHaveBeenCalledWith('Runtime.addBinding', { name: 'bmuxVimClipboard', executionContextName: 'bmux:keyboard-focus' }, undefined)
  let request = (executionContextId: number, payload: unknown) => events.emit('message', {}, 'Runtime.bindingCalled', { name: 'bmuxVimClipboard', executionContextId, payload: JSON.stringify(payload) })
  request(999, { id: 1, operation: 'read' })
  request(1, { id: 2, operation: 'write', text: 12 })
  request(1, { id: 3, operation: 'invalid' })
  expect(clipboard).not.toHaveBeenCalled()
  request(1, { id: 4, operation: 'write', text: 'selected text' })
  await vi.waitFor(() => expect(clipboard).toHaveBeenCalledWith('selected text'))
  request(1, { id: 5, operation: 'read' })
  await vi.waitFor(() => expect(send).toHaveBeenCalledWith('Runtime.evaluate', expect.objectContaining({ contextId: 1, expression: 'globalThis.bmuxVimClipboardResolve(5, "shared text")' }), undefined))
  tools.close()
  request(1, { id: 6, operation: 'read' })
  expect(clipboard).toHaveBeenCalledTimes(2)
})
