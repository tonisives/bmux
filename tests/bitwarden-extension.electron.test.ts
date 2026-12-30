import { test, expect, _electron as electron } from '@playwright/test'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { closeTestApplication } from './electron-fixture'
import { installBitwardenExtension } from '../src/main/bitwarden-extension'

let config = 'keyboard: {}\nbrowser:\n  autoUpdateFilters: false\n'

// Bitwarden offers its icon only to a signed-in account. This worker code saves
// a locked one after Bitwarden has prepared its storage, then reports /saved.
let saveLockedAccount = (origin: string) => {
  let user = '00000000-0000-4000-8000-000000000001'
  let token = [{ alg: 'none', typ: 'JWT' }, { sub: user, email: 'fixture@example.test', exp: 4102444800 }].map(part => Buffer.from(JSON.stringify(part)).toString('base64url')).join('.') + '.fixture'
  // Bitwarden refuses servers without HTTPS, which keeps this account offline.
  let environment = { region: 'Self-hosted', urls: { base: origin } }
  let account = {
    global_account_accounts: { [user]: { email: 'fixture@example.test', emailVerified: true, name: 'Fixture' } },
    global_account_activeAccountId: user,
    global_environment_environment: environment,
    [`user_${user}_environment_environment`]: environment,
    [`user_${user}_token_accessToken`]: token,
  }
  let saved = Object.fromEntries(Object.entries(account).map(([key, value]) => [key, { __json__: true, value: JSON.stringify(value) }]))
  return `\n;(async () => { while ((await chrome.storage.local.get('stateVersion')).stateVersion == null) await new Promise(resolve => setTimeout(resolve, 100)); await chrome.storage.local.set(${JSON.stringify(saved)}); await fetch('${origin}/saved') })();`
}
let loginPage = '<!doctype html><form><label>Email <input id="email" type="email" autocomplete="username"></label><label>Password <input id="password" type="password" autocomplete="current-password"></label><button>Sign in</button></form>'

for (let release of ['2026.6.1', '2026.10.0']) test(`official Bitwarden ${release} keeps login ports working across profiles and idle time`, async () => {
  let directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bmux-extension-probe-'))
  await fs.writeFile(path.join(directory, 'config.yaml'), config)
  let installed = process.env.BMUX_TEST_INSTALLED === '1'
  let application = await electron.launch({ ...(installed ? { executablePath: path.resolve(process.env.BMUX_OUTPUT_DIR || 'build', 'bmux.app/Contents/MacOS/bmux') } : {}), args: installed ? [] : [process.cwd()], env: { ...process.env, BMUX_DATA_DIR: directory, BMUX_CONFIG: path.join(directory, 'config.yaml'), BMUX_BACKGROUND: '0' } })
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
        // bmux also opens short-lived Bitwarden pages to share a sign-in.
        let isPopup = (page: { url: () => string }) => page.url().startsWith('chrome-extension://') && page.url().includes('/popup/')
        await expect.poll(() => application.context().pages().some(isPopup)).toBe(true)
        let popup = application.context().pages().find(isPopup)!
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
    await test.step('Close the disposable extension browser', () => closeTestApplication(application))
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

for (let release of ['2026.6.1', '2026.10.0']) test(`signed-out Bitwarden ${release} offers itself or a security key for a passkey`, async ({}, testInfo) => {
  let directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bmux-passkey-choice-'))
  await fs.writeFile(path.join(directory, 'config.yaml'), config)
  let server = http.createServer((_request, response) => {
    response.setHeader('Content-Type', 'text/html')
    response.end(`<!doctype html><h1>Passkey sign-in</h1><button id="any">Any passkey</button><button id="usb">USB key only</button><p id="status"></p><script>
      let ask = async transports => {
        let status = document.querySelector('#status'); status.textContent = 'Waiting'
        try { status.textContent = await navigator.credentials.get({ publicKey: { challenge: new Uint8Array(32), allowCredentials: [{ type: 'public-key', id: new Uint8Array(16), transports }] } }) }
        catch (error) { status.textContent = error.name }
      }
      document.querySelector('#any').onclick = () => ask(['internal', 'hybrid'])
      document.querySelector('#usb').onclick = () => ask(['usb'])
    </script>`)
  })
  await new Promise<void>(resolve => server.listen(0, 'localhost', resolve))
  let host = `localhost:${(server.address() as { port: number }).port}`, url = `http://${host}/`
  let installed = process.env.BMUX_TEST_INSTALLED === '1'
  let application = await electron.launch({ ...(installed ? { executablePath: path.resolve(process.env.BMUX_OUTPUT_DIR || 'build', 'bmux.app/Contents/MacOS/bmux') } : {}), args: installed ? [] : [process.cwd()], env: { ...process.env, BMUX_DATA_DIR: directory, BMUX_CONFIG: path.join(directory, 'config.yaml'), BMUX_BACKGROUND: '0' } })
  try {
    await expect.poll(() => application.context().pages().some(page => page.url().endsWith('/renderer/index.html'))).toBe(true)
    let chrome = application.context().pages().find(page => page.url().endsWith('/renderer/index.html'))!
    expect((await chrome.evaluate(() => (window as any).bmux.state())).configError).toBeNull()
    let packagePath = await installBitwardenExtension(directory, path.join(directory, 'extension-packages', `bitwarden-${release}`), release)
    await chrome.evaluate(path => (window as any).bmux.command({ method: 'extension.load', args: { profile: 'profile_default', path } }), packagePath)
    // Stand in for the browser's security key request before Bitwarden's page
    // script captures it.
    await application.context().addInitScript(() => {
      if (!location.hostname.endsWith('localhost')) return
      let native = async () => 'browser security key' as unknown as Credential
      navigator.credentials.get = native
      ;(window as any).hooked = () => navigator.credentials.get !== native
    })
    await chrome.getByRole('button', { name: 'Address', exact: true }).click()
    let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
    await address.fill(url); await address.press('Enter')
    await expect.poll(() => application.context().pages().some(page => page.url() === url)).toBe(true)
    let page = application.context().pages().find(page => page.url() === url)!
    await expect.poll(() => page.evaluate(() => (window as any).hooked?.()), { timeout: 20000 }).toBe(true)
    let prompt = chrome.getByRole('alertdialog', { name: `Sign in to ${host} with a passkey`, exact: true })
    let status = page.locator('#status')
    let focusedUrl = () => application.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())
    let choose = async (label: string) => {
      await test.step(`Ask for a passkey before choosing ${label}`, async () => {
        await expect.poll(focusedUrl).toBe(url)
        await page.locator('#any').click()
        await expect(prompt).toBeVisible()
        await expect(prompt).toContainText('Bitwarden is signed out.')
        // The dialog can render before Electron raises and focuses the chrome view.
        await expect.poll(focusedUrl).toBe(chrome.url())
      })
      if (label === 'Security key') await test.step('Capture the dialog', () => prompt.screenshot({ path: testInfo.outputPath('passkey-choice.png') }))
      await test.step(`Choose ${label}`, async () => {
        await prompt.getByRole('button', { name: label }).click()
        await expect(prompt).toHaveCount(0)
      })
    }
    await choose('Security key')
    await test.step('The browser answers', () => expect(status).toHaveText('browser security key'))
    await choose('Cancel')
    await test.step('The page sees the cancellation', () => expect(status).toHaveText('NotAllowedError'))
    await test.step('A USB-only request skips the dialog', async () => {
      await page.locator('#usb').click()
      await expect(status).toHaveText('browser security key')
      await expect(prompt).toHaveCount(0)
    })
    expect(application.context().pages().filter(page => page.url().startsWith('chrome-extension://') && page.url().includes('/popup/'))).toHaveLength(0)
    await choose('Bitwarden')
    // Opening the sign-in window has its own five-second limit.
    await expect(status).toHaveText('NotAllowedError', { timeout: 15000 })
    await expect.poll(() => application.context().pages().some(page => page.url().startsWith('chrome-extension://') && page.url().includes('/popup/'))).toBe(true)
    let popup = application.context().pages().find(page => page.url().startsWith('chrome-extension://') && page.url().includes('/popup/'))!
    // This profile never signed in. Bitwarden's welcome page must not block it.
    await expect(popup.getByRole('textbox', { name: /email/i })).toBeVisible({ timeout: 20000 })
  } finally {
    await test.step('Close the browser', () => closeTestApplication(application))
    await test.step('Close the fixture server', () => new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections() }))
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

for (let release of ['2026.6.1', '2026.10.0']) test(`Bitwarden ${release} runs a changed bmux patch after restart and keeps its data`, async () => {
  // Only packages inside the data directory's real path are managed by bmux.
  let directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'bmux-worker-update-')))
  await fs.writeFile(path.join(directory, 'config.yaml'), config)
  // The worker reports itself. Opening any Bitwarden page would make Chromium
  // check for a new worker and hide a stale one.
  let reports: string[] = []
  let server = http.createServer((request, response) => { reports.push(request.url!); response.end() })
  await new Promise<void>(resolve => server.listen(0, 'localhost', resolve))
  let report = `http://localhost:${(server.address() as { port: number }).port}`
  let installed = process.env.BMUX_TEST_INSTALLED === '1'
  let application: Awaited<ReturnType<typeof electron.launch>> | undefined
  let start = async () => {
    application = await electron.launch({ ...(installed ? { executablePath: path.resolve(process.env.BMUX_OUTPUT_DIR || 'build', 'bmux.app/Contents/MacOS/bmux') } : {}), args: installed ? [] : [process.cwd()], env: { ...process.env, BMUX_DATA_DIR: directory, BMUX_CONFIG: path.join(directory, 'config.yaml'), BMUX_BACKGROUND: '0' } })
    await expect.poll(() => application!.context().pages().some(page => page.url().endsWith('/renderer/index.html'))).toBe(true)
    return application.context().pages().find(page => page.url().endsWith('/renderer/index.html'))!
  }
  try {
    let packagePath = await installBitwardenExtension(directory, path.join(directory, 'extension-packages', `bitwarden-${release}`), release)
    let background = path.join(packagePath, 'background.js'), source = await fs.readFile(background, 'utf8')
    await fs.writeFile(background, `${source}\n;chrome.storage.local.set({ bmuxTestSignIn: 'kept' }).then(() => fetch('${report}/first'));`)
    let chrome = await start()
    await chrome.evaluate(path => (window as any).bmux.command({ method: 'extension.load', args: { profile: 'profile_default', path } }), packagePath)
    await expect.poll(() => reports, { timeout: 20000 }).toContain('/first')
    await closeTestApplication(application)
    application = undefined
    await fs.writeFile(background, `${source}\n;chrome.storage.local.get('bmuxTestSignIn').then(values => fetch('${report}/second/' + values.bmuxTestSignIn));`)
    await start()
    await expect.poll(() => reports, { timeout: 20000 }).toContain('/second/kept')
  } finally {
    await closeTestApplication(application)
    await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections() })
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

for (let release of ['2026.6.1', '2026.10.0']) test(`Bitwarden ${release} shows its field icon for an account with no saved icon setting`, async ({}, testInfo) => {
  let directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'bmux-field-icon-')))
  await fs.writeFile(path.join(directory, 'config.yaml'), config)
  let reports: string[] = []
  let server = http.createServer((request, response) => {
    if (/^\/(saved|setting)/.test(request.url!)) { reports.push(request.url!); return response.end() }
    if (request.url !== '/login') { response.statusCode = 404; return response.end() }
    response.setHeader('Content-Type', 'text/html')
    response.end(loginPage)
  })
  await new Promise<void>(resolve => server.listen(0, 'localhost', resolve))
  let origin = `http://localhost:${(server.address() as { port: number }).port}`, url = `${origin}/login`
  let installed = process.env.BMUX_TEST_INSTALLED === '1'
  let application: Awaited<ReturnType<typeof electron.launch>> | undefined
  let start = async () => {
    application = await electron.launch({ ...(installed ? { executablePath: path.resolve(process.env.BMUX_OUTPUT_DIR || 'build', 'bmux.app/Contents/MacOS/bmux') } : {}), args: installed ? [] : [process.cwd()], env: { ...process.env, BMUX_DATA_DIR: directory, BMUX_CONFIG: path.join(directory, 'config.yaml'), BMUX_BACKGROUND: '0' } })
    await expect.poll(() => application!.context().pages().some(page => page.url().endsWith('/renderer/index.html'))).toBe(true)
    return application.context().pages().find(page => page.url().endsWith('/renderer/index.html'))!
  }
  try {
    let packagePath = await installBitwardenExtension(directory, path.join(directory, 'extension-packages', `bitwarden-${release}`), release)
    let background = path.join(packagePath, 'background.js'), source = await fs.readFile(background, 'utf8')
    await fs.writeFile(background, source + saveLockedAccount(origin))
    let chrome = await start()
    await chrome.evaluate(path => (window as any).bmux.command({ method: 'extension.load', args: { profile: 'profile_default', path } }), packagePath)
    await expect.poll(() => reports, { timeout: 20000 }).toContain('/saved')
    await closeTestApplication(application)
    application = undefined

    await fs.writeFile(background, `${source}\n;chrome.storage.local.get(null).then(values => fetch('${origin}/setting/' + Object.keys(values).some(key => key.includes('inlineMenuVisibility')) + '/' + ('global_account_activeAccountId' in values)));`)
    chrome = await start()
    // The icon must come from the default, not from a saved setting.
    await expect.poll(() => reports, { timeout: 20000 }).toContain('/setting/false/true')
    await chrome.getByRole('button', { name: 'Address', exact: true }).click()
    let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
    await address.fill(url); await address.press('Enter')
    await expect.poll(() => application!.context().pages().some(page => page.url() === url)).toBe(true)
    let page = application!.context().pages().find(page => page.url() === url)!
    // The icon is an extension frame in its own process; ask Electron for it.
    let frames = () => application!.evaluate(({ webContents }, url) => webContents.getAllWebContents().find(contents => contents.getURL() === url)!.mainFrame.framesInSubtree.map(frame => frame.url), url)
    await expect(async () => {
      await page.locator('#email').click()
      await page.locator('#password').click()
      await expect.poll(async () => (await frames()).some(frame => frame.includes('/overlay/menu-button.html')), { timeout: 3000 }).toBe(true)
    }).toPass({ timeout: 30000 })
    await page.screenshot({ path: testInfo.outputPath('field-icon.png') })
  } finally {
    await closeTestApplication(application)
    await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections() })
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

for (let release of ['2026.6.1', '2026.10.0']) test(`Bitwarden ${release} copies its sign-in into a profile where it was never signed in`, async ({}, testInfo) => {
  let directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'bmux-shared-sign-in-')))
  await fs.writeFile(path.join(directory, 'config.yaml'), config)
  let reports: string[] = []
  let server = http.createServer((request, response) => {
    if (request.url === '/saved') { reports.push(request.url); return response.end() }
    if (request.url !== '/login') { response.statusCode = 404; return response.end() }
    response.setHeader('Content-Type', 'text/html')
    response.end(loginPage)
  })
  await new Promise<void>(resolve => server.listen(0, 'localhost', resolve))
  let origin = `http://localhost:${(server.address() as { port: number }).port}`, url = `${origin}/login`
  let installed = process.env.BMUX_TEST_INSTALLED === '1'
  let application: Awaited<ReturnType<typeof electron.launch>> | undefined
  let start = async () => {
    application = await electron.launch({ ...(installed ? { executablePath: path.resolve(process.env.BMUX_OUTPUT_DIR || 'build', 'bmux.app/Contents/MacOS/bmux') } : {}), args: installed ? [] : [process.cwd()], env: { ...process.env, BMUX_DATA_DIR: directory, BMUX_CONFIG: path.join(directory, 'config.yaml'), BMUX_BACKGROUND: '0' } })
    await expect.poll(() => application!.context().pages().some(page => page.url().endsWith('/renderer/index.html'))).toBe(true)
    let chrome = application.context().pages().find(page => page.url().endsWith('/renderer/index.html'))!
    return (method: string, args: Record<string, unknown>) => chrome.evaluate(({ method, args }) => (window as any).bmux.command({ method, args }), { method, args })
  }
  try {
    let packagePath = await installBitwardenExtension(directory, path.join(directory, 'extension-packages', `bitwarden-${release}`), release)
    let background = path.join(packagePath, 'background.js'), source = await fs.readFile(background, 'utf8')
    await fs.writeFile(background, source + saveLockedAccount(origin))
    let rpc = await start()
    let signedIn = await rpc('profile.create', { name: 'Signed in' }) as { id: string }
    await rpc('extension.load', { profile: signedIn.id, path: packagePath })
    await expect.poll(() => reports, { timeout: 20000 }).toContain('/saved')
    await closeTestApplication(application)
    application = undefined

    await fs.writeFile(background, source)
    rpc = await start()
    // Listing starts the signed-in profile's browser session and its Bitwarden.
    await rpc('extension.list', { profile: signedIn.id })
    await rpc('extension.load', { profile: 'profile_default', path: packagePath })
    expect(await rpc('extension.list', { profile: 'profile_default' })).toMatchObject({ extensions: [{ name: 'Bitwarden Password Manager', shareSignIn: true }] })
    let chrome = application!.context().pages().find(page => page.url().endsWith('/renderer/index.html'))!
    await chrome.getByRole('button', { name: 'Address', exact: true }).click()
    let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
    await address.fill(url); await address.press('Enter')
    await expect.poll(() => application!.context().pages().some(page => page.url() === url)).toBe(true)
    let page = application!.context().pages().find(page => page.url() === url)!
    let frames = () => application!.evaluate(({ webContents }, url) => webContents.getAllWebContents().find(contents => contents.getURL() === url)!.mainFrame.framesInSubtree.map(frame => frame.url), url)
    // Bitwarden restarts after the copy, so reload until the page has its new
    // content script.
    await expect(async () => {
      await page.reload()
      await page.locator('#email').click()
      await page.locator('#password').click()
      await expect.poll(async () => (await frames()).some(frame => frame.includes('/overlay/menu-button.html')), { timeout: 3000 }).toBe(true)
    }).toPass({ timeout: 60000 })
    await page.screenshot({ path: testInfo.outputPath('shared-sign-in.png') })

    await chrome.getByRole('button', { name: 'Extensions', exact: true }).click()
    let panel = chrome.getByRole('dialog', { name: 'Extensions', exact: true })
    await panel.getByRole('tab', { name: 'Chrome extensions', exact: true }).click()
    await panel.getByRole('button', { name: 'Bitwarden Password Manager', exact: true }).click()
    let details = panel.getByRole('region', { name: 'Extension details' })
    let share = details.getByRole('switch', { name: 'Share sign-in with all profiles' })
    await expect(share).toBeChecked()
    let help = details.locator('[data-help^="Profiles where Bitwarden"]')
    await help.click()
    await expect(chrome.getByRole('tooltip')).toHaveText(/get the sign-in from another profile/)
    await expect(share).toBeChecked()
    await chrome.screenshot({ path: testInfo.outputPath('share-sign-in-help.png') })
    let hasAccount = (profile: string) => application!.evaluate(async ({ BrowserWindow, session }, profile) => {
      let browser = session.fromPartition(`persist:${profile}`), id = browser.extensions.getAllExtensions().find(extension => extension.name === 'Bitwarden Password Manager')!.id
      let window = new BrowserWindow({ show: false, webPreferences: { session: browser } })
      try {
        await window.loadURL(`chrome-extension://${id}/sidepanel-disabled.html`)
        return await window.webContents.executeJavaScript("chrome.storage.local.get('global_account_accounts').then(saved => saved.global_account_accounts !== undefined)") as boolean
      } finally { window.destroy() }
    }, profile)
    expect(await hasAccount('profile_default')).toBe(true)

    await share.click()
    let choices = details.getByRole('form', { name: 'Turn off Share sign-in' })
    await expect(share).toBeChecked()
    await expect(choices.getByRole('checkbox', { name: 'Signed in', exact: true })).toBeChecked()
    await choices.getByRole('checkbox', { name: 'default', exact: true }).uncheck()
    await chrome.screenshot({ path: testInfo.outputPath('share-sign-in-profiles.png') })
    await choices.getByRole('button', { name: 'Turn off and sign out of 1', exact: true }).click()
    await expect(share).not.toBeChecked({ timeout: 20000 })
    await expect(choices).toHaveCount(0)
    for (let profile of ['profile_default', signedIn.id]) expect(await rpc('extension.list', { profile })).toMatchObject({ extensions: [{ shareSignIn: false }] })
    expect(await hasAccount('profile_default')).toBe(false)
    expect(await hasAccount(signedIn.id)).toBe(true)
  } finally {
    await closeTestApplication(application)
    await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections() })
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
