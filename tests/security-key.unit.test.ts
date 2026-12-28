import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { createSecurityKeyPrompt, observeSecurityKey } from '../src/main/security-key'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

let promptFixture = () => {
  let executeJavaScript = vi.fn(async (_script: string) => undefined)
  let frame = Object.assign(new EventEmitter(), { isDestroyed: () => false, executeJavaScript })
  let contents = Object.assign(new EventEmitter(), { mainFrame: { framesInSubtree: [frame] }, getURL: () => 'https://signin.example.com/login' }) as unknown as WebContents
  let respond!: (response: number) => void
  let cancel = vi.fn(() => respond(0))
  let show = vi.fn(() => ({ result: new Promise<number>(resolve => { respond = resolve }), cancel }))
  let source = createSecurityKeyPrompt(show)(contents)
  let marker = /bmux-security-key:[\w-]+/.exec(source)![0]
  let report = (value: object) => contents.emit('console-message', { message: marker + JSON.stringify(value) } as never)
  return { contents, executeJavaScript, show, cancel, report, respond: (response: number) => respond(response) }
}

it.each([[false, 'Sign in to signin.example.com'], [true, 'Add it to signin.example.com']])('shows the prompt until the key answers (create: %s)', async (create, detail) => {
  let { show, cancel, report, executeJavaScript } = promptFixture()
  report({ id: '1', create })
  await vi.advanceTimersByTimeAsync(150)
  expect(show).toHaveBeenCalledWith(expect.anything(), { message: 'Touch your security key', detail, buttons: ['Cancel'] })
  report({ id: '1' })
  await vi.advanceTimersByTimeAsync(0)
  expect(cancel).toHaveBeenCalledOnce()
  expect(executeJavaScript).not.toHaveBeenCalled()
})

it('does not flash for a request that fails immediately', async () => {
  let { show, report } = promptFixture()
  report({ id: '1', create: false }); report({ id: '1' })
  await vi.advanceTimersByTimeAsync(1000)
  expect(show).not.toHaveBeenCalled()
})

it('stops the page request when cancelled, and only closes when the page is left', async () => {
  let { contents, cancel, report, respond, executeJavaScript } = promptFixture()
  report({ id: '1', create: false })
  await vi.advanceTimersByTimeAsync(150)
  respond(0)
  await vi.advanceTimersByTimeAsync(0)
  expect(executeJavaScript).toHaveBeenCalledOnce()
  expect(executeJavaScript.mock.calls[0][0]).toContain('detail: "1"')
  report({ id: '2', create: false })
  await vi.advanceTimersByTimeAsync(150)
  contents.emit('did-navigate')
  await vi.advanceTimersByTimeAsync(0)
  expect(cancel).toHaveBeenCalledOnce()
  expect(executeJavaScript).toHaveBeenCalledOnce()
})

it('reports only native requests that wait for a key', async () => {
  let native = vi.fn((options?: CredentialRequestOptions) => new Promise<null>((_resolve, reject) => { options?.signal?.addEventListener('abort', () => reject(options.signal!.reason)) }))
  class Container { get(options?: CredentialRequestOptions) { return native(options) } create(options?: CredentialRequestOptions) { return native(options) } }
  let page = new EventTarget()
  vi.stubGlobal('window', page); vi.stubGlobal('CredentialsContainer', Container)
  let debug = vi.spyOn(console, 'debug').mockImplementation(() => undefined)
  observeSecurityKey('marker'); observeSecurityKey('marker')
  let credentials = new Container(), publicKey = { challenge: new Uint8Array([1]) }
  void credentials.get({ publicKey, mediation: 'conditional' }); void credentials.get({})
  expect(debug).not.toHaveBeenCalled()
  let request = credentials.get({ publicKey })
  expect(debug).toHaveBeenCalledOnce()
  let { id, create } = JSON.parse(String(debug.mock.calls[0][0]).slice('marker'.length))
  expect(create).toBe(false)
  expect(native.mock.lastCall![0]!.publicKey).toBe(publicKey)
  page.dispatchEvent(new CustomEvent('marker', { cancelable: true, detail: id }))
  await expect(request).rejects.toMatchObject({ name: 'NotAllowedError' })
  expect(debug).toHaveBeenLastCalledWith(`marker${JSON.stringify({ id })}`)
  let page2 = new AbortController(), own = credentials.create({ publicKey, signal: page2.signal })
  page2.abort(new Error('page stopped'))
  await expect(own).rejects.toThrow('page stopped')
})
