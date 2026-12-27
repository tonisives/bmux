import { expect, test, vi } from 'vitest'
import type { BaseWindow, Session, WebContents } from 'electron'
import { createExtensionCompatibility } from '../src/main/extension-compatibility'
vi.mock('../src/main/hanzisize-extension', () => ({ createHanzisizeCompatibility: () => vi.fn() }))

let fixture = vi.hoisted(() => ({ store: {
  tabs: new Set<unknown>(), windows: new Set<unknown>(), tabToWindow: new WeakMap(), windowToActiveTab: new WeakMap(),
  windowDetailsCache: new Map(), tabDetailsCache: new Map(),
  addWindow: vi.fn(), lastFocusedWindowId: undefined as number | undefined,
}, selectTab: vi.fn(), handle: vi.fn(), queryTabs: vi.fn(), createWindow: vi.fn(), getWindow: vi.fn() }))
vi.mock('electron-chrome-extensions', () => ({ ElectronChromeExtensions: class {
  ctx = { store: fixture.store, router: { apiHandler: () => fixture.handle, getHandler: (name: string) => ({ callback: name === 'tabs.query' ? fixture.queryTabs : name === 'windows.create' ? fixture.createWindow : name === 'windows.get' ? fixture.getWindow : vi.fn() }) } }
  selectTab = fixture.selectTab
} }))

test('extension tracking moves a surviving page away from a destroyed window', () => {
  let oldParent = { isDestroyed: () => true, get id() { throw new Error('Object has been destroyed') } } as unknown as BaseWindow
  let parent = { id: 2, isDestroyed: () => false } as BaseWindow
  let contents = { id: 3 } as WebContents
  fixture.store.tabToWindow.set(contents, oldParent)
  fixture.store.windowToActiveTab.set(oldParent, contents)
  let details = { active: true, windowId: 1, status: 'loading', url: 'https://example.com/' }
  fixture.store.tabDetailsCache.set(contents.id, details)
  let compatibility = createExtensionCompatibility({ extensions: { on: vi.fn() } } as unknown as Session, {})
  compatibility.track(contents, parent, true)
  expect(fixture.store.tabToWindow.get(contents)).toBe(parent)
  expect(fixture.store.windowToActiveTab.has(oldParent)).toBe(false)
  expect(fixture.store.addWindow).toHaveBeenCalledWith(parent)
  expect(fixture.selectTab).toHaveBeenCalledWith(contents)
  expect(fixture.store.lastFocusedWindowId).toBe(2)
  expect(fixture.store.tabDetailsCache.get(contents.id)).toEqual({ ...details, windowId: 2, status: 'loading' })
})

test('current-window queries exclude active pages parked in another native window', () => {
  fixture.handle.mockClear()
  fixture.store.lastFocusedWindowId = 2
  let parked = { id: 1, windowId: 1, active: true }
  let selected = { id: 2, windowId: 2, active: true }
  fixture.queryTabs.mockReturnValue([parked, selected])
  createExtensionCompatibility({ extensions: { on: vi.fn() } } as unknown as Session, {})
  let query = fixture.handle.mock.calls.find(([name]) => name === 'tabs.query')![1]
  expect(query({}, { active: true, currentWindow: true })).toEqual([selected])
  expect(query({}, { currentWindow: false })).toEqual([parked])
  expect(query({}, {})).toEqual([parked, selected])
})

test('moving the selected page while an extension popup is focused preserves active-tab queries', () => {
  let oldParent = { id: 4, isDestroyed: () => false } as BaseWindow
  let parent = { id: 5, isDestroyed: () => false } as BaseWindow
  let contents = { id: 6 } as WebContents
  let previous = { id: 7 } as WebContents
  fixture.store.tabToWindow.set(contents, oldParent)
  fixture.store.windowToActiveTab.set(oldParent, contents)
  fixture.store.windowToActiveTab.set(parent, previous)
  fixture.store.tabDetailsCache.set(previous.id, { active: true })
  fixture.store.lastFocusedWindowId = oldParent.id
  fixture.selectTab.mockClear()
  let compatibility = createExtensionCompatibility({ extensions: { on: vi.fn() } } as unknown as Session, {})
  compatibility.track(contents, parent)
  expect(fixture.store.windowToActiveTab.has(oldParent)).toBe(false)
  expect(fixture.store.windowToActiveTab.get(parent)).toBe(contents)
  expect(fixture.store.lastFocusedWindowId).toBe(parent.id)
  expect(fixture.store.tabDetailsCache.get(previous.id)).toEqual({ active: false })
  expect(fixture.selectTab).not.toHaveBeenCalled()
})

test('passkey prompts reach the requesting page only from the extension itself', async () => {
  fixture.handle.mockClear()
  let contents = { id: 9, isDestroyed: () => false }
  fixture.store.tabs.add(contents)
  let choosePasskey = vi.fn(async () => 'security-key' as const)
  createExtensionCompatibility({ extensions: { on: vi.fn() } } as unknown as Session, { choosePasskey })
  let choose = fixture.handle.mock.calls.find(([name]) => name === 'bmux.choosePasskey')![1]
  let event = (scriptURL: string) => ({ extension: { id: 'vault' }, sender: { scriptURL } })
  expect(await choose(event('chrome-extension://vault/background.js'), 9, { origin: 'https://example.com', signedOut: true, securityKey: true })).toBe('security-key')
  expect(choosePasskey).toHaveBeenCalledExactlyOnceWith(contents, { origin: 'https://example.com', create: false, signedOut: true, securityKey: true })
  expect(choose(event('chrome-extension://vault/background.js'), 10, {})).toBeUndefined()
  expect(() => choose(event('https://example.com/'), 9, {})).toThrow('trusted extension contexts')
})

test('extension windows open pages given relative to the extension', () => {
  fixture.handle.mockClear()
  createExtensionCompatibility({ extensions: { on: vi.fn() } } as unknown as Session, {})
  let create = fixture.handle.mock.calls.find(([name]) => name === 'windows.create')![1]
  let event = { extension: { id: 'wallet' } }
  let opened = (url?: string | string[]) => { fixture.createWindow.mockClear(); create(event, { url, width: 400 }); return fixture.createWindow.mock.calls[0] }
  expect(opened('notification.html#/approval')).toEqual([event, { url: 'chrome-extension://wallet/notification.html#/approval', width: 400 }])
  expect(opened(['./index.html'])).toEqual([event, { url: ['chrome-extension://wallet/index.html'], width: 400 }])
  expect(opened('https://example.com/')).toEqual([event, { url: 'https://example.com/', width: 400 }])
  expect(opened()).toEqual([event, { url: undefined, width: 400 }])
})

test('the last focused window falls back to one still open after an approval closes', () => {
  fixture.handle.mockClear()
  fixture.store.windows.clear()
  fixture.getWindow.mockImplementation((_event, id) => ({ id }))
  createExtensionCompatibility({ extensions: { on: vi.fn() } } as unknown as Session, {})
  let last = fixture.handle.mock.calls.find(([name]) => name === 'windows.getLastFocused')![1]
  let add = (id: number, visible: boolean) => { let window = { id, closed: false, isDestroyed: () => window.closed, isVisible: () => visible }; fixture.store.windows.add(window); return window }
  expect(last({})).toBeNull()
  let page = add(20, true)
  add(21, false)
  let approval = add(22, true)
  fixture.store.lastFocusedWindowId = 22
  expect(last({})).toEqual({ id: 22 })
  approval.closed = true
  expect(last({})).toEqual({ id: 20 })
  page.closed = true
  expect(last({})).toEqual({ id: 21 })
})
