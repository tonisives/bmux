import { test, expect, _electron as electron } from '@playwright/test'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { closeTestApplication } from './electron-fixture'
import { installBitwardenExtension } from '../src/main/bitwarden-extension'

for (let release of ['2026.6.1', '2026.10.0']) test(`official Bitwarden ${release} keeps login ports working across profiles and idle time`, async () => {
  let directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bmux-extension-probe-'))
  let installed = process.env.BMUX_TEST_INSTALLED === '1'
  let application = await electron.launch({ ...(installed ? { executablePath: path.resolve(process.env.BMUX_OUTPUT_DIR || 'build', 'bmux.app/Contents/MacOS/bmux') } : {}), args: installed ? [] : [process.cwd()], env: { ...process.env, BMUX_DATA_DIR: directory, BMUX_CONFIG: path.join(directory, 'config.yaml'), BMUX_BACKGROUND: '0' } })
  if (process.env.BMUX_TEST_TRACE === '1') await application.evaluate(({ app, webContents }) => {
    let events: unknown[] = []
    let observe = (contents: Electron.WebContents) => {
      let id = contents.id
      let record = (event: string) => events.push({ id, event, url: contents.isDestroyed() ? '' : contents.getURL() })
      contents.on('did-start-loading', () => record('did-start-loading'))
      contents.on('dom-ready', () => record('dom-ready'))
      contents.on('did-finish-load', () => record('did-finish-load'))
      contents.on('did-stop-loading', () => record('did-stop-loading'))
      contents.on('destroyed', () => record('destroyed'))
    }
    for (let contents of webContents.getAllWebContents()) observe(contents)
    app.on('web-contents-created', (_event, contents) => observe(contents))
    ;(globalThis as any).bitwardenPopupEvents = events
  })
  try {
    await expect.poll(() => application.context().pages().some(page => page.url().endsWith('/renderer/index.html'))).toBe(true)
    let chrome = application.context().pages().find(page => page.url().endsWith('/renderer/index.html'))!
    let rpc = (method: string, args: Record<string, unknown>) => test.step(`${method} ${args.profile ?? ''}`, () => chrome.evaluate(({ method, args }) => (window as any).bmux.command({ method, args }), { method, args }), { timeout: method === 'extension.install-bitwarden' ? 60000 : 20000 })
    let installed = await test.step('Install the pinned official extension', async () => {
      if (release === '2026.6.1') return rpc('extension.install-bitwarden', { profile: 'profile_default' })
      let location = await installBitwardenExtension(directory, path.join(directory, 'extension-packages', `bitwarden-${release}`), release)
      return rpc('extension.load', { profile: 'profile_default', path: location })
    }) as { name: string; path: string; version: string }
    expect(installed.name).toBe('Bitwarden Password Manager')
    expect(installed.version).toBe(release)
    expect(await fs.readFile(path.join(installed.path, 'background.js'), 'utf8')).toContain('bmux-inline-new-item-existing-popout-check')
    expect(await fs.readFile(path.join(installed.path, 'background.js'), 'utf8')).toContain('bmux-passkey-unlock-preflight')
    expect(await fs.readFile(path.join(installed.path, 'content', 'fido2-page-script.js'), 'utf8')).toContain('bmux-conditional-passkeys-no-native-probe')
    expect(await fs.readFile(path.join(installed.path, 'background.js'), 'utf8')).toContain('bmux-bounded-inline-targeting-rules')
    expect(await fs.readFile(path.join(installed.path, 'popup', 'main.js'), 'utf8')).toContain('bmux-reconnecting-memory-port-v2')
    let other = await rpc('profile.create', { name: 'bot (Brave)' })
    for (let profile of ['profile_default', 'profile_bot', other.id]) {
      await test.step(`Verify login and ports in ${profile}`, async () => {
        if (profile !== 'profile_default') await rpc('extension.load', { profile, path: installed.path })
        await rpc('extension.open', { profile, id: 'Bitwarden' })
        await expect.poll(() => application.context().pages().some(page => page.url().startsWith('chrome-extension://'))).toBe(true)
        let popup = application.context().pages().find(page => page.url().startsWith('chrome-extension://'))!
        await expect(popup.getByRole('textbox', { name: /email/i })).toBeVisible({ timeout: 20000 })
        await expect(popup.getByText('An error has occurred', { exact: true })).toHaveCount(0)
        await test.step('Recover actual Bitwarden memory reads after its port closes', async () => {
          expect(await popup.evaluate(async () => {
            let view = window as any
            let provider = view.bitwardenContainerService.keyService.stateProvider.globalStateProvider.storageServiceProvider
            let storage = provider.largeObjectMemoryStorageService
            let key = 'bmux_fixture_vault_count'
            await storage.save(key, { count: 3 })
            let before = await storage.get(key)
            // Native disconnect does not notify the disconnecting endpoint.
            // Its next read throws the same error as the reported empty vault.
            storage._port.disconnect()
            let recovered = await Promise.all([storage.get(key), storage.has(key)])
            await storage.save(key, { count: 4 })
            let after = await storage.get(key)
            await storage.remove(key)
            return { before, recovered, after, removed: await storage.has(key) }
          })).toEqual({ before: { count: 3 }, recovered: [{ count: 3 }, true], after: { count: 4 }, removed: false })
        })
        // Resolving optional feature flags must not hold field collection until
        // an account is unlocked. Exercise the real worker and message bridge.
        expect(await popup.evaluate(async () => {
          let view = window as any
          return Promise.race([
            view.chrome.runtime.sendMessage({ command: 'getUrlAutofillTargetingRules' }).then((response: any) => response),
            new Promise(resolve => setTimeout(() => resolve({ error: 'targeting rules stalled' }), 3000)),
          ])
        })).toEqual({ result: null })
        expect(await popup.evaluate(() => (window as any).chrome.runtime.sendMessage({ command: 'bmuxRefreshVault' }))).toBe(true)
        await popup.screenshot({ path: test.info().outputPath(`bitwarden-${profile}-login.png`) })
        if (profile === other.id) {
          await popup.evaluate(() => {
            let view = window as any
            let port = view.chrome.runtime.connect({ name: 'browser-task-scheduler-port' })
            view.fixturePort = port
            port.onDisconnect.addListener(() => { view.fixtureDisconnected = view.chrome.runtime.lastError?.message ?? 'disconnected' })
          })
          // Cross Chromium's normal worker idle timeout before writing login state.
          await new Promise(resolve => setTimeout(resolve, 35000))
          expect(await popup.evaluate(() => (window as any).fixtureDisconnected)).toBeUndefined()
          await popup.evaluate(() => (window as any).fixturePort.postMessage({ action: 'noop' }))
        }
        await popup.route('https://**/*', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify(route.request().url().includes('prelogin') ? { kdf: 0, kdfIterations: 600000 } : {}) }))
        await popup.getByRole('textbox', { name: /email/i }).fill('fixture@example.test')
        let rememberEmail = popup.getByRole('checkbox', { name: 'Remember email' })
        await rememberEmail.press('Space')
        await expect(rememberEmail).toBeChecked()
        await popup.getByRole('button', { name: 'Continue', exact: true }).click()
        await expect(popup.getByRole('textbox', { name: /master password/i })).toBeVisible({ timeout: 20000 })
        await expect(popup.getByText('Attempting to use a disconnected port object', { exact: true })).toHaveCount(0)
        await test.step(`Close popup in ${profile}`, async () => {
          // Dispose the native window after the inspector call returns, then
          // wait for both native disposal and Playwright's target-close event.
          let window = await application.browserWindow(popup)
          try {
            await window.evaluate(window => { setImmediate(() => window.destroy()) })
            await expect.poll(() => window.evaluate(window => window.isDestroyed())).toBe(true)
            await expect.poll(() => popup.isClosed()).toBe(true)
          } finally { await window.dispose() }
        }, { timeout: 10000 })
      })
    }
  } finally {
    if (process.env.BMUX_TEST_TRACE === '1') console.log('BITWARDEN_POPUP_STATE', await test.step('Read popup navigation state', () => application.evaluate(({ BrowserWindow }) => ({ events: (globalThis as any).bitwardenPopupEvents, windows: BrowserWindow.getAllWindows().map(window => ({ url: window.webContents.getURL(), loading: window.webContents.isLoadingMainFrame(), visible: window.isVisible() })) })), { timeout: 5000 }).catch(error => String(error)))
    await test.step('Close the disposable extension browser', () => closeTestApplication(application))
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
