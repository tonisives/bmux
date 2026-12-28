import { randomUUID } from 'node:crypto'
import type { WebContents, WebFrameMain } from 'electron'
import type { MessageDialogOptions } from '../shared/types'

type Prompt = { result: Promise<number>; cancel: () => void }

// Runs in the page. Chromium does not say when a passkey request waits for a
// key, so report the native call. Extensions that replace it still end up here.
export let observeSecurityKey = (marker: string) => {
  if (typeof CredentialsContainer === 'undefined') return
  // An earlier copy in this document answers the event.
  if (!window.dispatchEvent(new CustomEvent(marker, { cancelable: true }))) return
  let report = console.debug.bind(console), pending = new Map<string, AbortController>()
  window.addEventListener(marker, event => {
    event.preventDefault()
    pending.get((event as CustomEvent<string>).detail)?.abort(new DOMException('The operation either timed out or was not allowed.', 'NotAllowedError'))
  })
  let methods = CredentialsContainer.prototype as unknown as Record<'get' | 'create', (options?: CredentialRequestOptions) => Promise<Credential | null>>
  let watch = (name: 'get' | 'create') => {
    methods[name] = new Proxy(methods[name], {
      apply: (native, container, args) => {
        let options = args[0]
        // Conditional requests only fill suggestions and wait without a prompt.
        if (!options?.publicKey || options.mediation === 'conditional') return Reflect.apply(native, container, args)
        let id = String(Math.random()), stop = new AbortController()
        let signal = options.signal ? AbortSignal.any([options.signal, stop.signal]) : stop.signal
        let request = Reflect.apply(native, container, [Object.create(options, { signal: { value: signal } })])
        let done = () => { pending.delete(id); report(marker + JSON.stringify({ id })) }
        pending.set(id, stop)
        report(marker + JSON.stringify({ id, create: name === 'create' }))
        request.then(done, done)
        return request
      },
    })
  }
  watch('get'); watch('create')
}

// `show` returns nothing when no one is viewing the page or another question is open.
// Returns the script to run in each new document.
export let createSecurityKeyPrompt = (show: (contents: WebContents, options: MessageDialogOptions) => Prompt | undefined) => (contents: WebContents) => {
  let marker = `bmux-security-key:${randomUUID()}`
  let source = `(${observeSecurityKey.toString()})(${JSON.stringify(marker)})`
  let pending = new Map<string, () => void>()
  let finish = (id: string) => { let close = pending.get(id); pending.delete(id); close?.() }
  let finishAll = () => { for (let id of [...pending.keys()]) finish(id) }
  let run = (script: string) => { for (let frame of contents.mainFrame.framesInSubtree) if (!frame.isDestroyed()) void frame.executeJavaScript(script).catch(() => undefined) }
  let ask = (id: string, create: boolean) => {
    let url = contents.getURL()
    let host = URL.canParse(url) ? new URL(url).host : 'this site'
    let prompt = show(contents, { message: 'Touch your security key', detail: create ? `Add it to ${host}` : `Sign in to ${host}`, buttons: ['Cancel'] })
    if (!prompt) return
    pending.set(id, prompt.cancel)
    void prompt.result.then(() => {
      if (pending.delete(id)) run(`window.dispatchEvent(new CustomEvent(${JSON.stringify(marker)}, { cancelable: true, detail: ${JSON.stringify(id)} }))`)
    })
  }
  contents.on('console-message', ({ message }) => {
    if (!message.startsWith(marker)) return
    let { id, create } = JSON.parse(message.slice(marker.length)) as { id: string; create?: boolean }
    if (create === undefined) { finish(id); return }
    // Requests that Chromium rejects immediately should not flash a prompt.
    let timer = setTimeout(() => ask(id, create), 150)
    pending.set(id, () => clearTimeout(timer))
  })
  // The script registered for new documents does not reach cross-site frames or
  // a popup that loaded before registration.
  let watch = (frame: WebFrameMain) => frame.on('dom-ready', () => { if (!frame.isDestroyed()) void frame.executeJavaScript(source).catch(() => undefined) })
  for (let frame of contents.mainFrame.framesInSubtree) watch(frame)
  contents.on('frame-created', (_event, { frame }) => { if (frame) watch(frame) })
  contents.on('did-navigate', finishAll)
  contents.on('render-process-gone', finishAll)
  contents.once('destroyed', finishAll)
  return source
}
