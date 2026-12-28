import { randomUUID } from 'node:crypto'
import type { WebAuthnAccount, WebContents, WebFrameMain } from 'electron'
import type { MessageDialogOptions } from '../shared/types'

type Prompt = { result: Promise<number>; cancel: () => void }
type Page = { chooseAccount: (accounts: WebAuthnAccount[], select: (credentialId?: string) => void) => void }

// Runs in the page. Chromium does not say when a passkey request waits for a
// key, so report the native call. Extensions that replace it still end up here.
export let observeSecurityKey = (marker: string) => {
  if (typeof CredentialsContainer === 'undefined') return
  // An earlier copy in this document answers the event.
  if (!window.dispatchEvent(new CustomEvent(marker, { cancelable: true }))) return
  let report = console.debug.bind(console), pending = new Map<string, AbortController>()
  let done = (id: string) => { if (pending.delete(id)) report(marker + JSON.stringify({ id })) }
  window.addEventListener(marker, event => {
    event.preventDefault()
    pending.get((event as CustomEvent<string>).detail)?.abort(new DOMException('The operation either timed out or was not allowed.', 'NotAllowedError'))
  })
  // A frame can leave without settling its request.
  window.addEventListener('pagehide', () => { for (let id of [...pending.keys()]) done(id) })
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
        pending.set(id, stop)
        report(marker + JSON.stringify({ id, create: name === 'create' }))
        request.then(() => done(id), () => done(id))
        return request
      },
    })
  }
  watch('get'); watch('create')
}

// `show` returns nothing when no window can show the prompt or another question is open.
export let createSecurityKeyPrompts = (show: (contents: WebContents, options: MessageDialogOptions) => Prompt | undefined) => {
  let pages = new WeakMap<WebContents, Page>()
  // Returns the script to run in each new document.
  let attach = (contents: WebContents) => {
    let marker = `bmux-security-key:${randomUUID()}`
    let source = `(${observeSecurityKey.toString()})(${JSON.stringify(marker)})`
    // Closes the prompt of each waiting request.
    let pending = new Map<string, () => void>()
    let closeAll = () => { for (let close of [...pending.values()]) close() }
    // `answer` gets no response when the prompt closes without one.
    let open = (id: string, options: MessageDialogOptions, answer: (response?: number) => void, delay = 0) => {
      let hide: () => void
      let settle = (response?: number) => {
        if (pending.get(id) !== close) return
        pending.delete(id)
        if (response === undefined) hide()
        answer(response)
      }
      let close = () => settle()
      let attempt = () => {
        let prompt = show(contents, options)
        if (!prompt) { wait(500); return }
        hide = prompt.cancel
        void prompt.result.then(settle)
      }
      let wait = (time: number) => { let timer = setTimeout(attempt, time); hide = () => clearTimeout(timer) }
      pending.set(id, close)
      if (delay) wait(delay)
      else attempt()
    }
    let host = () => { let url = contents.getURL(); return URL.canParse(url) && new URL(url).host || 'this site' }
    let stop = (id: string) => {
      let script = `window.dispatchEvent(new CustomEvent(${JSON.stringify(marker)}, { cancelable: true, detail: ${JSON.stringify(id)} }))`
      for (let frame of contents.mainFrame.framesInSubtree) if (!frame.isDestroyed()) void frame.executeJavaScript(script).catch(() => undefined)
    }
    contents.on('console-message', ({ message }) => {
      if (!message.startsWith(marker)) return
      let { id, create } = JSON.parse(message.slice(marker.length)) as { id: string; create?: boolean }
      if (create === undefined) { pending.get(id)?.(); return }
      // Requests that Chromium rejects immediately should not flash a prompt.
      open(id, { message: 'Touch your security key', detail: create ? `Add it to ${host()}` : `Sign in to ${host()}`, buttons: ['Cancel'], defaultId: -1 }, response => { if (response !== undefined) stop(id) }, 150)
    })
    // The script registered for new documents does not reach cross-site frames or
    // a popup that loaded before registration.
    let watch = (frame: WebFrameMain) => frame.on('dom-ready', () => { if (!frame.isDestroyed()) void frame.executeJavaScript(source).catch(() => undefined) })
    for (let frame of contents.mainFrame.framesInSubtree) watch(frame)
    contents.on('frame-created', (_event, { frame }) => { if (frame) watch(frame) })
    contents.on('did-navigate', closeAll)
    contents.on('render-process-gone', closeAll)
    contents.once('destroyed', closeAll)
    pages.set(contents, {
      chooseAccount: (accounts, select) => {
        // The key has answered, so this replaces the touch prompt of its request.
        let id = [...pending.keys()].at(-1) ?? 'account'
        pending.get(id)?.()
        let names = accounts.map(({ name, displayName }, index) => name || displayName || `Account ${index + 1}`)
        open(id, { message: 'Choose an account', detail: `Sign in to ${host()}`, buttons: [...names, 'Cancel'], defaultId: -1, cancelId: names.length, stacked: true }, response => select(accounts[response ?? -1]?.credentialId))
      },
    })
    return source
  }
  let chooseAccount = (contents: WebContents | undefined, accounts: WebAuthnAccount[], select: (credentialId?: string) => void) => {
    let page = contents && pages.get(contents)
    if (page) page.chooseAccount(accounts, select)
    else select()
  }
  return { attach, chooseAccount }
}
