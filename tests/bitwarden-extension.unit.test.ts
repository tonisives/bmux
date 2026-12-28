import { describe, expect, it, vi } from 'vitest'
import vm from 'node:vm'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { patchBitwardenBrowserRequests, bitwardenOpenLoginMenu, bitwardenOrderLogins, patchBitwardenGoogleAccount, bitwardenPasskeyPreflight, bitwardenPublishSuggestions, bitwardenRefreshVault, bitwardenTargetingRules, installBitwardenExtension, patchBitwardenConditionalAutofill, patchBitwardenFieldIcon, patchBitwardenInlineNewItem, patchBitwardenLockedInline, patchBitwardenLoginMenu, patchBitwardenPasskeys, patchBitwardenSignedOutPasskeys, patchBitwardenSuggestions, prepareBitwardenPackage } from '../src/main/bitwarden-extension'

let source = 'before;const d=chrome.runtime.getURL("popup/index.html"),h=(yield YO.tabsQuery({url:`${d}*`})).find(e=>{var t;return null===(t=e.url)||void 0===t?void 0:t.includes(`singleActionPopout=${o}`)});try{yield chrome.runtime.sendMessage({command:"reloadAddEditCipherData",data:{cipherId:i,cipherType:r}}),yield YO.updateWindowProperties(h.windowId,{focused:!0})}catch(e){yield aN.openPopout(l,{singleActionKey:o,senderWindowId:s})};after'

describe('Bitwarden inline New item compatibility', () => {
  it('opens a new popout before messaging an editor that does not exist', () => {
    let patched = patchBitwardenInlineNewItem(source)
    expect(patched).toContain('if(!h){yield aN.openPopout(l,{singleActionKey:o,senderWindowId:s});/* bmux-inline-new-item-existing-popout-check */return}try{yield chrome.runtime.sendMessage')
    expect(patchBitwardenInlineNewItem(patched)).toBe(patched)
  })

  it('fails installation when the pinned Bitwarden bundle no longer matches', () => {
    expect(() => patchBitwardenInlineNewItem('changed upstream bundle')).toThrow('compatibility target was not found')
  })
})

let passkeySource = 'try{return yield i(n,t,e)}finally{null!=t.id&&(yield YO.focusTab(t.id)),null!=t.windowId&&(yield YO.focusWindow(t.windowId))}'
let browserSource = 'const browserCredentials = { create: navigator.credentials.create.bind(navigator.credentials), get: navigator.credentials.get.bind(navigator.credentials), };'
let conditionalSource = 'const response = yield Promise.race([bitwardenResponse(internalAbortControllers[0]),browserResponse(internalAbortControllers[1]),]);'
let signedOutSource = 'if(e===ad.LoggedOut)return;const t=yield this.isPasskeySettingEnabled();(yield this.getAuthStatus())!==ad.LoggedOut&&void 0!==e&&void 0!==t&&(this.fido2ActiveRequestManager.removeAllActiveRequests());if((yield this.authService.getAuthStatus())===ad.LoggedOut)return!1;const r=yield ze(this.domainSettingsService.blockedInteractionsUris$);const a=yield ze(this.configService.serverConfig$);return!(t===a.environment.vault)'
let fieldIconSource = 'af=new Ji(Pr,"inlineMenuVisibility",{deserializer:e=>null!=e?e:0});this.inlineMenuVisibility$=this.inlineMenuVisibilityState.state$.pipe(Y(e=>null!=e?e:0))'
let passkeyFixture = (status = 1, choice?: string) => ({
  choose: vi.fn(async () => choice),
  request: {} as { mediation?: string }, tab: { id: 8, windowId: 0 }, unlockedStatus: 2,
  authStatus: vi.fn(async () => status), resolveTab: vi.fn(async () => ({ id: 8, windowId: 4 })), openUnlock: vi.fn(async () => undefined),
})

describe('Bitwarden passkey startup', () => {
  it('opens a locked vault in the requesting page window and releases the website request', async () => {
    let fixture = passkeyFixture()
    await expect(bitwardenPasskeyPreflight(fixture)).rejects.toMatchObject({ name: 'NotAllowedError', message: 'Unlock Bitwarden and try passkey sign-in again.' })
    expect(fixture.openUnlock).toHaveBeenCalledWith({ id: 8, windowId: 4 })
  })

  it.each([['locked', 1], ['signed out', 0]])('opens Bitwarden when it is %s and the user chooses it', async (_name, status) => {
    let fixture = passkeyFixture(status, 'bitwarden')
    await expect(bitwardenPasskeyPreflight({ ...fixture, request: { origin: 'https://example.com' } })).rejects.toMatchObject({ name: 'NotAllowedError' })
    expect(fixture.choose).toHaveBeenCalledExactlyOnceWith(8, { origin: 'https://example.com', create: false, signedOut: status === 0, securityKey: true })
    expect(fixture.openUnlock).toHaveBeenCalledOnce()
  })

  it.each([['locked', 1], ['signed out', 0]])('sends the request to the browser when Bitwarden is %s and the user chooses a security key', async (_name, status) => {
    let fixture = passkeyFixture(status, 'security-key')
    await expect(bitwardenPasskeyPreflight(fixture)).rejects.toMatchObject({ fallbackRequested: true })
    expect(fixture.openUnlock).not.toHaveBeenCalled()
  })

  it('rejects the request when the user cancels the choice', async () => {
    let fixture = passkeyFixture(1, 'cancel')
    await expect(bitwardenPasskeyPreflight(fixture)).rejects.toMatchObject({ name: 'NotAllowedError', message: 'The passkey request was cancelled.' })
    expect(fixture.openUnlock).not.toHaveBeenCalled()
  })

  it('leaves a signed-out request to the browser when no one can answer', async () => {
    let fixture = passkeyFixture(0)
    await expect(bitwardenPasskeyPreflight(fixture)).rejects.toMatchObject({ fallbackRequested: true })
    expect(fixture.openUnlock).not.toHaveBeenCalled()
  })

  it('does not ask while the vault is unlocked or for background autofill', async () => {
    let unlocked = passkeyFixture(2), background = passkeyFixture(0)
    background.request.mediation = 'conditional'
    await bitwardenPasskeyPreflight(unlocked)
    await expect(bitwardenPasskeyPreflight(background)).rejects.toMatchObject({ name: 'NotAllowedError' })
    expect(unlocked.choose).not.toHaveBeenCalled()
    expect(background.choose).not.toHaveBeenCalled()
  })

  it('keeps background conditional autofill from opening the unlock window', async () => {
    let fixture = passkeyFixture()
    fixture.request.mediation = 'conditional'
    await expect(bitwardenPasskeyPreflight(fixture)).rejects.toMatchObject({ name: 'NotAllowedError' })
    expect(fixture.openUnlock).not.toHaveBeenCalled()
  })

  it.each([0, 1])('sends security-key-only sign-in to the browser without asking in status %i', async status => {
    let fixture = passkeyFixture(status)
    let request = { allowedCredentials: [{ transports: ['usb', 'nfc'] }, { transports: ['hybrid'] }] }
    await expect(bitwardenPasskeyPreflight({ ...fixture, request })).rejects.toMatchObject({ fallbackRequested: true })
    expect(fixture.choose).not.toHaveBeenCalled()
    expect(fixture.openUnlock).not.toHaveBeenCalled()
  })

  it.each([
    ['an internal key', [{ transports: ['usb'] }, { transports: ['internal'] }]],
    ['a key without transports', [{ transports: ['usb'] }, {}]],
  ])('still opens the unlock window when the request allows %s', async (_name, allowedCredentials) => {
    let fixture = passkeyFixture()
    await expect(bitwardenPasskeyPreflight({ ...fixture, request: { allowedCredentials } })).rejects.toMatchObject({ name: 'NotAllowedError' })
    expect(fixture.openUnlock).toHaveBeenCalledOnce()
  })

  it('keeps unlocked passkey signing available and corrects the native sender window', async () => {
    let fixture = passkeyFixture(2)
    await expect(bitwardenPasskeyPreflight(fixture)).resolves.toEqual({ id: 8, windowId: 4 })
    expect(fixture.openUnlock).not.toHaveBeenCalled()
  })

  it.each(['authStatus', 'resolveTab', 'openUnlock'] as const)('rejects a stalled %s without waiting for the website timeout', async operation => {
    vi.useFakeTimers()
    try {
      let fixture = passkeyFixture()
      fixture[operation].mockImplementation(() => new Promise<never>(() => undefined))
      let assertion = expect(bitwardenPasskeyPreflight(fixture)).rejects.toMatchObject({ name: 'NotAllowedError' })
      await vi.advanceTimersByTimeAsync(5000)
      await assertion
      expect(vi.getTimerCount()).toBe(0)
    } finally { vi.useRealTimers() }
  })

  it('reports a failed unlock window and never invokes passkey signing while locked', async () => {
    let fixture = passkeyFixture()
    fixture.openUnlock.mockRejectedValue(new Error('native window failed'))
    await expect(bitwardenPasskeyPreflight(fixture)).rejects.toMatchObject({ name: 'NotAllowedError', message: 'Bitwarden could not open its unlock window. Open the extension and try again.' })
  })

  it('preserves the error name across Bitwarden\'s enumerable worker reply', async () => {
    let response = await bitwardenPasskeyPreflight(passkeyFixture()).catch(error => Object.assign({}, error, { message: error.message }))
    expect(response).toEqual({ name: 'NotAllowedError', message: 'Unlock Bitwarden and try passkey sign-in again.' })
  })

  it('upgrades an existing managed package and leaves an unpacked package unchanged', async () => {
    let directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bmux-passkey-package-'))
    try {
      let managed = path.join(directory, 'extension-packages', 'bitwarden-2026.6.1')
      let unpacked = path.join(directory, 'unpacked')
      for (let location of [managed, unpacked]) {
        await fs.mkdir(location, { recursive: true })
        await fs.writeFile(path.join(location, 'manifest.json'), JSON.stringify({ name: '__MSG_extName__', version: '2026.6.1' }))
        await fs.writeFile(path.join(location, 'background.js'), `/* bmux-recovering-suggestion-updates */ /* bmux-pane-login-suggestions-v2 */${source};${passkeySource};${signedOutSource};case"getUrlAutofillTargetingRules":return yield this.main.domainSettingsService.getTargetingRulesForUrl(null!==(i=t.url)&&void 0!==i?i:null===(r=t.tab)||void 0===r?void 0:r.url)`)
        await fs.appendFile(path.join(location, 'background.js'), `;${fieldIconSource}`)
        await fs.mkdir(path.join(location, 'popup'))
        await fs.writeFile(path.join(location, 'popup', 'main.js'), `/* bmux-reconnecting-memory-port-v2 */ /* bmux-editable-passkey-items */${fieldIconSource}`)
        await fs.appendFile(path.join(location, 'background.js'), ';this.backgroundSyncService.register(()=>this.fullSync());function*(e=!1){const t=yield this.syncService.getLastSync();let i=21600001;null!=t&&(i=(new Date).getTime()-t.getTime()),(e||i>=216e5)&&(yield this.syncService.fullSync(e))} /* bmux-confirm-passkey-save */')
        await fs.mkdir(path.join(location, 'content'))
        await fs.writeFile(path.join(location, 'content', 'fido2-page-script.js'), `${browserSource}${conditionalSource}`)
        for (let suffix of ['', '-menu', '-notifications']) {
          await fs.writeFile(path.join(location, 'content', `bootstrap-autofill-overlay${suffix}.js`), 'focusedFieldStyles: { paddingRight, paddingLeft },')
        }
        let worker = await prepareBitwardenPackage(directory, location)
        if (location === managed) expect(worker).toMatch(/^[0-9a-f]{64}$/)
        else expect(worker).toBeUndefined()
      }
      let upgraded = await fs.readFile(path.join(managed, 'background.js'), 'utf8')
      expect(upgraded).toContain('bmux-passkey-unlock-preflight')
      expect(upgraded).toContain('bmux-signed-out-passkey-hook')
      expect(upgraded).toContain('bmux-vault-refresh')
      expect(upgraded).toContain('bmux-field-icon-default')
      expect(await fs.readFile(path.join(managed, 'popup', 'main.js'), 'utf8')).toContain('bmux-field-icon-default')
      expect(await fs.readFile(path.join(managed, 'popup', 'main.js'), 'utf8')).toContain('bmuxRefreshVault')
      expect(await fs.readFile(path.join(managed, 'content', 'fido2-page-script.js'), 'utf8')).toContain('bmux-conditional-passkeys-no-native-probe')
      expect(await fs.readFile(path.join(managed, 'content', 'fido2-page-script.js'), 'utf8')).toContain('bmux-latest-browser-request')
      await prepareBitwardenPackage(directory, managed)
      expect(await fs.readFile(path.join(managed, 'background.js'), 'utf8')).toBe(upgraded)
      expect(await fs.readFile(path.join(unpacked, 'background.js'), 'utf8')).not.toContain('bmux-vault-refresh')
      expect(await fs.readFile(path.join(unpacked, 'background.js'), 'utf8')).not.toContain('bmux-passkey-unlock-preflight')
      expect(await fs.readFile(path.join(unpacked, 'content', 'fido2-page-script.js'), 'utf8')).toBe(`${browserSource}${conditionalSource}`)
    } finally { await fs.rm(directory, { recursive: true, force: true }) }
  })

  it('runs the injected worker code without module globals and keeps the unlock window focused', async () => {
    let patched = patchBitwardenPasskeys(passkeySource)
    expect(patchBitwardenPasskeys(patched)).toBe(patched)
    let fixture = passkeyFixture()
    let sign = vi.fn(), focusTab = vi.fn(), focusWindow = vi.fn(), dismissIntro = vi.fn(async () => undefined)
    let worker = vm.runInNewContext(`(function* (n,t,e,i) { ${patched} })`, {
      DOMException, setTimeout, clearTimeout,
      ad: { Unlocked: 2 }, chrome: { tabs: { get: fixture.resolveTab }, storage: { local: { set: dismissIntro } } },
      aN: { openPopout: fixture.openUnlock }, oN: 'auth_unlockExtension', YO: { focusTab, focusWindow },
    })
    let background = { authService: { getAuthStatus: fixture.authStatus } }
    let run = async () => {
      let iterate = worker.call(background, {}, fixture.tab, {}, sign)
      let step = iterate.next()
      while (!step.done) {
        let value
        try { value = await step.value }
        catch (error) { step = iterate.throw(error); continue }
        step = iterate.next(value)
      }
      return step.value
    }
    await Promise.all([expect(run()).rejects.toMatchObject({ name: 'NotAllowedError' }), expect(run()).rejects.toMatchObject({ name: 'NotAllowedError' })])
    expect(sign).not.toHaveBeenCalled()
    expect(focusTab).not.toHaveBeenCalled()
    expect(focusWindow).not.toHaveBeenCalled()
    expect(fixture.openUnlock).toHaveBeenCalledWith('popup/index.html#/login', { singleActionKey: 'auth_unlockExtension', senderWindowId: 4 })
    expect(fixture.openUnlock).toHaveBeenCalledOnce()
    expect(dismissIntro).toHaveBeenCalledExactlyOnceWith({ global_vaultBrowserIntroCarousel_introCarouselDismissed: true })
    expect(dismissIntro.mock.invocationCallOrder[0]).toBeLessThan(fixture.openUnlock.mock.invocationCallOrder[0])
    let originalUnlock = 'openUnlock:tab=>aN.openPopout("popup/index.html#/login",{singleActionKey:oN,senderWindowId:tab.windowId})'
    let earlier = patched.replace(/openUnlock:tab=>\{if\(!this\.bmuxPasskeyUnlock\).*?return this\.bmuxPasskeyUnlock\}/, originalUnlock)
    expect(earlier).not.toBe(patched)
    expect(patchBitwardenPasskeys(earlier)).toBe(patched)
    let older = patched.replace(/t=yield \(.*?\}\)\(\{request:n,/s, 't=yield (async ({ tab }) => tab)({request:n,')
    expect(older).not.toBe(patched)
    expect(patchBitwardenPasskeys(older)).toBe(patched)
  })

  it.each([
    ['a security-key-only request', { allowedCredentials: [{ id: 'key', transports: ['usb'] }] }, 0],
    ['the security key choice', { allowedCredentials: [{ id: 'key' }] }, 1],
  ])('returns a browser fallback from the injected worker for %s', async (_name, request, asked) => {
    let fixture = passkeyFixture(0, 'security-key')
    let sign = vi.fn()
    let worker = vm.runInNewContext(`(function* (n,t,e,i) { ${patchBitwardenPasskeys(passkeySource)} })`, {
      DOMException, setTimeout, clearTimeout,
      ad: { Unlocked: 2 }, chrome: { tabs: { get: fixture.resolveTab }, bmux: { choosePasskey: fixture.choose } },
      aN: { openPopout: fixture.openUnlock }, oN: 'auth_unlockExtension', YO: { focusTab: vi.fn(), focusWindow: vi.fn() },
    })
    let iterate = worker.call({ authService: { getAuthStatus: fixture.authStatus } }, request, fixture.tab, {}, sign)
    let step = iterate.next(), result: unknown
    try {
      while (!step.done) {
        let value
        try { value = await step.value }
        catch (error) { step = iterate.throw(error); continue }
        step = iterate.next(value)
      }
    } catch (error) { result = Object.assign({}, error) }
    expect(result).toEqual({ fallbackRequested: true })
    expect(fixture.choose).toHaveBeenCalledTimes(asked)
    expect(sign).not.toHaveBeenCalled()
    expect(fixture.openUnlock).not.toHaveBeenCalled()
  })

  it.each([[0, 'https://example.com', true], [0, 'https://vault.bitwarden.com', false], [2, 'https://vault.example', false], [2, 'https://example.com', true]])('keeps the page hook in status %i for %s: %s', async (status, origin, enabled) => {
    let feature = `(function* (e, t) { ${signedOutSource.slice(signedOutSource.indexOf('if((yield'))}&&(yield ze(this.vaultSettingsService.enablePasskeys$)) })`
    let patched = patchBitwardenSignedOutPasskeys(signedOutSource)
    expect(patchBitwardenSignedOutPasskeys(patched)).toBe(patched)
    expect(patched).toContain('const t=yield this.isPasskeySettingEnabled();void 0!==e&&void 0!==t&&(this.fido2ActiveRequestManager')
    let hook = vm.runInNewContext(feature.replace(signedOutSource.slice(signedOutSource.indexOf('if((yield')), () => patched.slice(patched.indexOf('const bmuxSignedOut'), patched.indexOf('\n/*'))), { ad: { LoggedOut: 0 }, ze: async (value: unknown) => value })
    let iterate = hook.call({ authService: { getAuthStatus: async () => status }, domainSettingsService: {}, configService: { serverConfig$: { environment: { vault: 'https://vault.example' } } }, vaultSettingsService: { enablePasskeys$: true } }, new URL(origin).hostname, origin)
    let step = iterate.next()
    while (!step.done) step = iterate.next(await step.value)
    expect(step.value).toBe(enabled)
  })

  it('rejects a signed-out check that no longer matches', () => {
    expect(() => patchBitwardenSignedOutPasskeys('changed bundle')).toThrow('signed-out passkey compatibility target was not found')
  })

  it('rejects an unknown pinned bundle instead of silently missing the patch', () => {
    expect(() => patchBitwardenPasskeys('changed bundle')).toThrow('passkey compatibility target was not found')
  })
})

describe('Bitwarden field icon', () => {
  // The worker and popup name the stream helper and the "off" value differently.
  it.each([
    ['worker', fieldIconSource],
    ['popup', fieldIconSource.replaceAll('e?e:0', 'e?e:Wa').replace('Y(e=>', '(0,l.T)(e=>')],
  ])('is on in the %s until the user turns it off', (_name, original) => {
    let patched = patchBitwardenFieldIcon(original)
    let read = patched.match(/e=>null!=e\?e:[\w$]+/g)!.map(code => vm.runInNewContext(code) as (value: unknown) => unknown)
    expect(read).toHaveLength(2)
    for (let value of read) expect([null, undefined, 0, 1, 2].map(value)).toEqual([2, 2, 0, 1, 2])
    expect(patchBitwardenFieldIcon(patched)).toBe(patched)
  })

  it('rejects a changed bundle', () => {
    expect(() => patchBitwardenFieldIcon('changed bundle')).toThrow('field icon compatibility target was not found')
  })
})

describe('automatic Bitwarden vault refresh', () => {
  it('pulls external changes through a single revision check for an unlocked vault', async () => {
    let getAuthStatus = vi.fn(async () => 2)
    let getLastSync = vi.fn(async () => new Date(Date.now() - 60_000))
    let fullSync = vi.fn(async () => true)
    let background = { authService: { getAuthStatus }, syncService: { getLastSync, fullSync, syncInProgress: false } }
    let refresh = (minAge: number) => bitwardenRefreshVault.call(background, 2, false, minAge)
    await refresh(300_000)
    expect(fullSync).not.toHaveBeenCalled()
    await Promise.all([refresh(30_000), refresh(30_000)])
    expect(fullSync).toHaveBeenCalledExactlyOnceWith(false)
    getAuthStatus.mockResolvedValueOnce(1)
    await refresh(30_000)
    background.syncService.syncInProgress = true
    await refresh(30_000)
    expect(fullSync).toHaveBeenCalledOnce()
  })
})

describe('browser passkey requests kept by Bitwarden', () => {
  let load = () => {
    class CredentialsContainer { get(options: unknown) { return ['first', options] } create(options: unknown) { return ['first', options] } }
    let credentials = new CredentialsContainer()
    let kept = vm.runInNewContext(`(() => { ${patchBitwardenBrowserRequests(browserSource)}\nreturn browserCredentials })()`, { navigator: { credentials }, CredentialsContainer })
    return { CredentialsContainer, credentials, kept }
  }

  it('uses the version it kept until the browser gets a later one', () => {
    let { CredentialsContainer, credentials, kept } = load()
    // Bitwarden replaces the page's own methods after keeping them.
    Object.assign(credentials, { get: () => 'bitwarden', create: () => 'bitwarden' })
    expect(kept.get('a')).toEqual(['first', 'a'])
    CredentialsContainer.prototype.get = function (options: unknown) { return ['later', options, this === credentials] }
    expect(kept.get('b')).toEqual(['later', 'b', true])
    expect(kept.create('c')).toEqual(['first', 'c'])
  })

  it('requires the pinned page script and patches it once', () => {
    let patched = patchBitwardenBrowserRequests(browserSource)
    expect(patchBitwardenBrowserRequests(patched)).toBe(patched)
    expect(() => patchBitwardenBrowserRequests('changed upstream script')).toThrow('browser request compatibility target was not found')
  })
})

describe('conditional passkey autofill', () => {
  it.each([null, { id: 'vault-passkey' }])('keeps automatic requests in Bitwarden: %j', async result => {
    let bitwardenResponse = vi.fn(async () => result), browserResponse = vi.fn(async () => 'native-touch')
    let patched = patchBitwardenConditionalAutofill(`if (conditional) { ${conditionalSource} return response } return yield browserResponse()`)
    let get = vm.runInNewContext(`(function* (conditional) { ${patched} })`, { bitwardenResponse, browserResponse, internalAbortControllers: [1, 2] })
    let run = async (conditional: boolean) => {
      let iterator = get(conditional), step = iterator.next()
      while (!step.done) step = iterator.next(await step.value)
      return step.value
    }
    expect(await run(true)).toEqual(result)
    expect(bitwardenResponse).toHaveBeenCalledOnce()
    expect(browserResponse).not.toHaveBeenCalled()
    expect(await run(false)).toBe('native-touch')
    expect(browserResponse).toHaveBeenCalledOnce()
    expect(patchBitwardenConditionalAutofill(patched)).toBe(patched)
  })

  it('requires the pinned conditional branch', () => {
    expect(() => patchBitwardenConditionalAutofill('changed upstream script')).toThrow('conditional autofill compatibility target was not found')
  })
})


describe('Bitwarden 2026.10.0 preview compatibility', () => {
  let release = '2026.10.0'
  let inline = source.replaceAll('YO.', 'PU.').replaceAll('aN.', '$U.').replace('const d=', 'const u=').replace('${d}', '${u}')
  let passkey = passkeySource.replaceAll('YO.', 'PU.')

  it('patches the official preview symbols and keeps both operations idempotent', () => {
    let patched = patchBitwardenInlineNewItem(inline, release)
    expect(patched).toContain('if(!h){yield $U.openPopout')
    expect(patchBitwardenInlineNewItem(patched, release)).toBe(patched)
    let startup = patchBitwardenPasskeys(passkey, release)
    expect(startup).toContain('unlockedStatus:Hu.Unlocked')
    expect(startup).toContain('await PU.focusTab')
    expect(startup).toContain('singleActionKey:KU')
    expect(startup).toContain('$U.openPopout')
    expect(patchBitwardenPasskeys(startup, release)).toBe(startup)
  })

  it('rejects unrecognised versions and mismatched preview bundles', () => {
    expect(() => patchBitwardenPasskeys(passkey, 'unknown')).toThrow('Unsupported Bitwarden release')
    expect(() => patchBitwardenInlineNewItem(source, release)).toThrow('compatibility target was not found')
  })
})


it('leaves the existing package intact when a preview download has the wrong checksum', async () => {
  let directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bmux-bitwarden-preview-'))
  let target = path.join(directory, 'extension-packages', 'bitwarden-preview')
  let fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('invalid archive'))
  try {
    await fs.mkdir(target, { recursive: true })
    await fs.writeFile(path.join(target, 'manifest.json'), JSON.stringify({ version: '2026.6.1' }))
    await fs.writeFile(path.join(target, 'background.js'), 'existing package')
    await expect(installBitwardenExtension(directory, target, '2026.10.0')).rejects.toThrow('checksum did not match')
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('browser-v2026.10.0/dist-chrome-2026.10.0.zip'), expect.anything())
    expect(await fs.readFile(path.join(target, 'background.js'), 'utf8')).toBe('existing package')
    expect(await fs.readdir(path.dirname(target))).toEqual(['bitwarden-preview'])
    await expect(installBitwardenExtension(directory, target, 'toString')).rejects.toThrow('Unsupported Bitwarden release')
    expect(fetch).toHaveBeenCalledOnce()
  } finally {
    fetch.mockRestore()
    await fs.rm(directory, { recursive: true, force: true })
  }
})

it('executes the preview passkey preflight with the preview worker symbols', async () => {
  let fixture = passkeyFixture()
  let patched = patchBitwardenPasskeys(passkeySource.replaceAll('YO.', 'PU.'), '2026.10.0')
  let sign = vi.fn()
  let worker = vm.runInNewContext(`(function* (n,t,e,i) { ${patched} })`, {
    setTimeout, clearTimeout, Hu: { Unlocked: 2 },
    chrome: { tabs: { get: fixture.resolveTab }, storage: { local: { set: async () => undefined } } },
    $U: { openPopout: fixture.openUnlock }, KU: 'auth_unlockExtension', PU: {},
  })
  let iterate = worker.call({ authService: { getAuthStatus: fixture.authStatus } }, {}, fixture.tab, {}, sign)
  let run = async () => {
    let step = iterate.next()
    while (!step.done) {
      try { step = iterate.next(await step.value) }
      catch (error) { step = iterate.throw(error) }
    }
    return step.value
  }
  await expect(run()).rejects.toMatchObject({ name: 'NotAllowedError' })
  expect(sign).not.toHaveBeenCalled()
  expect(fixture.openUnlock).toHaveBeenCalledWith('popup/index.html#/login', { singleActionKey: 'auth_unlockExtension', senderWindowId: 4 })
})

for (let release of ['2026.6.1', '2026.10.0']) describe(`Bitwarden ${release} locked inline targeting`, () => {
  let original = release === '2026.10.0' ? 'case"getUrlAutofillTargetingRules":{const e=yield this.resolveSenderFrameUrl(t);return yield this.main.domainSettingsService.getTargetingRulesForUrl(e)}' : 'case"getUrlAutofillTargetingRules":return yield this.main.domainSettingsService.getTargetingRulesForUrl(null!==(i=t.url)&&void 0!==i?i:null===(r=t.tab)||void 0===r?void 0:r.url)'
  let patched = patchBitwardenLockedInline(original, release)
  it.each([0, 1, 2])('handles auth status %s without waiting for locked feature flags', async status => {
    let lookup = vi.fn(async () => [{ selector: '#username' }])
    let handle = vm.runInNewContext(`(function* (command,t) { switch(command) { ${patched} } })`, { ad: { Unlocked: 2 }, Hu: { Unlocked: 2 }, setTimeout, clearTimeout })
    let iterator = handle.call({ resolveSenderFrameUrl: async (sender: { url: string }) => sender.url, main: { authService: { getAuthStatus: async () => status }, domainSettingsService: { getTargetingRulesForUrl: lookup } } }, 'getUrlAutofillTargetingRules', { url: 'https://example.test/login' })
    let step = iterator.next()
    while (!step.done) step = iterator.next(await step.value)
    if (status === 2) {
      expect(step.value).toEqual([{ selector: '#username' }])
      expect(lookup).toHaveBeenCalledWith('https://example.test/login')
    } else {
      expect(step.value).toBeNull()
      expect(lookup).not.toHaveBeenCalled()
    }
  })
  it('is idempotent and rejects changed upstream code', () => {
    expect(patchBitwardenLockedInline(patched, release)).toBe(patched)
    expect(() => patchBitwardenLockedInline('changed bundle', release)).toThrow('locked inline compatibility target was not found')
  })
})

describe('bounded Bitwarden field targeting', () => {
  it.each(['authStatus', 'lookup'] as const)('falls back to field heuristics when %s stalls while unlocked', async operation => {
    vi.useFakeTimers()
    try {
      let fixture = { authStatus: vi.fn(async () => 2), unlockedStatus: 2, lookup: vi.fn(async (): Promise<unknown> => []) }
      fixture[operation].mockImplementation(() => new Promise<never>(() => undefined))
      let pending = bitwardenTargetingRules(fixture)
      await vi.advanceTimersByTimeAsync(1500)
      await expect(pending).resolves.toBeNull()
      expect(vi.getTimerCount()).toBe(0)
    } finally { vi.useRealTimers() }
  })

  it.each([{ rules: [] }, { rules: [{ selector: '#account' }] }])('preserves an immediate rule response: %j', async ({ rules }) => {
    await expect(bitwardenTargetingRules({ authStatus: async () => 2, unlockedStatus: 2, lookup: async () => rules })).resolves.toEqual(rules)
  })

  it('falls back after a rule lookup error', async () => {
    await expect(bitwardenTargetingRules({ authStatus: async () => 2, unlockedStatus: 2, lookup: async () => { throw new Error('feature flags unavailable') } })).resolves.toBeNull()
  })

  it.each(['2026.6.1', '2026.10.0'])('upgrades the earlier locked-only patch for %s', release => {
    let unlocked = release === '2026.6.1' ? 'ad.Unlocked' : 'Hu.Unlocked'
    let branch = release === '2026.6.1' ? 'return yield this.main.domainSettingsService.getTargetingRulesForUrl(null!==(i=t.url)&&void 0!==i?i:null===(r=t.tab)||void 0===r?void 0:r.url)' : '{const e=yield this.resolveSenderFrameUrl(t);return yield this.main.domainSettingsService.getTargetingRulesForUrl(e)}'
    let earlier = `case"getUrlAutofillTargetingRules":if((yield this.main.authService.getAuthStatus())!==${unlocked})return null;/* bmux-locked-inline-targeting-rules */${branch}`
    let patched = patchBitwardenLockedInline(earlier, release)
    expect(patched).toContain('bmux-bounded-inline-targeting-rules')
    expect(patched).not.toContain('bmux-locked-inline-targeting-rules')
    expect(patchBitwardenLockedInline(patched, release)).toBe(patched)
  })
})

for (let release of ['2026.6.1', '2026.10.0']) it(`patches suggestion recovery for ${release} and rejects changed bundles`, async () => {
  let source = await fs.readFile(path.resolve('tests/fixtures/bitwarden-suggestions-source.txt'), 'utf8')
  if (release === '2026.10.0') source = source.replaceAll('qN(', 'CR(').replaceAll('YO.', 'PU.')
  let patched = patchBitwardenSuggestions(source, release)
  expect(patched).toContain('bmux-recovering-suggestion-updates')
  expect(patched).toContain('.catch(error=>{this.logService.error(error)})')
  expect(patchBitwardenSuggestions(patched, release)).toBe(patched)
  expect(() => patchBitwardenSuggestions(source.replace('const s=yield this.getCipherViews(r,e);', ''), release)).toThrow('suggestion compatibility target was not found')
})

it.each(['data', 'field', 'port'])('discards a suggestion publication invalidated during %s', async stage => {
  let release: () => void = () => undefined
  let held = new Promise<void>(resolve => { release = resolve })
  let started: () => void = () => undefined
  let waiting = new Promise<void>(resolve => { started = resolve })
  let pause = async () => { started(); await held }
  let overlay = {
    bmuxSuggestionRevision: 1, inlineMenuListPort: {},
    showPasskeysLabelsWithinInlineMenu: false, currentInlineMenuCiphersCount: 1,
    async getInlineMenuCipherData() {
      if (stage === 'data') await pause()
      this.showPasskeysLabelsWithinInlineMenu = true
      this.currentInlineMenuCiphersCount = 9
      return ['obsolete']
    },
    async checkFocusedFieldHasValue() { if (stage !== 'data') await pause(); return false },
    shouldShowInlineMenuAccountCreation: () => false, postMessageToPort: vi.fn(),
  }
  // Exercise exactly the self-contained function embedded in background.js.
  let publish = vm.runInNewContext(`(${bitwardenPublishSuggestions.toString()})`)
  let task = publish.call(overlay, { id: 1 })
  await waiting
  if (stage === 'port') overlay.inlineMenuListPort = {}
  else overlay.bmuxSuggestionRevision++
  release()
  await task
  expect(overlay.postMessageToPort).not.toHaveBeenCalled()
  expect(overlay.currentInlineMenuCiphersCount).toBe(1)
  expect(overlay.showPasskeysLabelsWithinInlineMenu).toBe(false)
})

it('uses the account on the top-level Google password step only', () => {
  let source = patchBitwardenGoogleAccount('focusedFieldStyles: { paddingRight, paddingLeft },')
  expect(patchBitwardenGoogleAccount(source)).toBe(source)
  let read = (origin: string, type: string, nested = false, visible = true) => {
    let window = {} as { top: unknown }
    window.top = nested ? {} : window
    let document = { querySelector: (selector: string) => selector.startsWith('[data-profile-identifier]') ? visible ? { textContent: ' Selected@example.com ' } : null : { value: 'fallback@example.com' } }
    return vm.runInNewContext(`({${source}}).bmuxGoogleAccount`, { paddingRight: 0, paddingLeft: 0, window, document, location: { origin }, formFieldElement: { type } })
  }
  let google = 'https://accounts.google.com'
  expect(read(google, 'password')).toBe('Selected@example.com')
  expect(read(google, 'password', false, false)).toBe('fallback@example.com')
  expect(read(google, 'password', true)).toBeUndefined()
  expect(read(google, 'email')).toBeUndefined()
  expect(read(google + '.example.org', 'password')).toBeUndefined()
})

it('keeps the original ids and order within each group of Google matches', () => {
  let order = vm.runInNewContext(`(${bitwardenOrderLogins.toString()})`)
  let items = ['one', 'user', 'two', 'USER'].map((username, i) => [String(i), { login: { username: username + '@example.com' } }])
  expect(order([...items], ' USER@example.com ')).toEqual([items[1], items[3], items[0], items[2]])
  expect(order([...items], 'unknown@example.com')).toEqual(items)
  expect(order([...items])).toEqual(items)
})

it('opens the list while a slow lookup continues, then fills it in', async () => {
  vi.useFakeTimers()
  try {
    let open = vm.runInNewContext(`(${bitwardenOpenLoginMenu.toString()})`, { setTimeout, clearTimeout })
    let port = { sender: { tab: { id: 8 } } }, finish = () => {}
    let menu = {
      inlineMenuListPort: port, bmuxSuggestionRevision: 4, senderTabHasFocusedField: () => true,
      handleOverlayCiphersUpdate: () => new Promise<void>(resolve => { finish = resolve }), updateInlineMenuListCiphers: vi.fn(async () => {}),
    }
    let opened = open.call(menu, port)
    await vi.advanceTimersByTimeAsync(1500)
    expect(await opened).toBe(true)
    expect(menu.updateInlineMenuListCiphers).not.toHaveBeenCalled()
    finish()
    await vi.advanceTimersByTimeAsync(0)
    expect(menu.updateInlineMenuListCiphers).toHaveBeenCalledExactlyOnceWith(port.sender.tab, 5)
  } finally { vi.useRealTimers() }
})

it('replaces the unlimited wait in packages patched before', () => {
  let call = ').call(this,e)))return;const a=this.shouldShowInlineMenuAccountCreation(),'
  let earlier = `before;this.focusedFieldMatchesFillType(pg.Login)&&!(yield (async function(port){await forever}${call}after\n/* bmux-pane-login-suggestions */`
  let upgraded = patchBitwardenLoginMenu(earlier)
  expect(upgraded).toBe(`before;this.focusedFieldMatchesFillType(pg.Login)&&!(yield (${bitwardenOpenLoginMenu.toString()}${call}after\n/* bmux-pane-login-suggestions-v2 */`)
  expect(patchBitwardenLoginMenu(upgraded)).toBe(upgraded)
})

it('drops an opening list if another pane takes over during lookup', async () => {
  let open = vm.runInNewContext(`(${bitwardenOpenLoginMenu.toString()})`, { setTimeout, clearTimeout })
  let port = { sender: {} }
  let menu = {
    inlineMenuListPort: port, inlineMenuCiphers: new Map([['old', {}]]), senderTabHasFocusedField: () => true,
    handleOverlayCiphersUpdate: async () => { menu.inlineMenuListPort = { sender: {} } },
  }
  expect(await open.call(menu, port)).toBe(false)
  expect(menu.inlineMenuCiphers.size).toBe(0)
})
