import { test, expect, _electron as electron } from '@playwright/test'
import type { Frame, Page } from '@playwright/test'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { installBitwardenExtension } from '../src/main/bitwarden-extension'
import { closeTestApplication } from './electron-fixture'

let html = `<!doctype html><h1>Security key</h1><button id="add">Add key</button><button id="signin">Sign in</button><button id="account">Choose account</button><p id="status"></p><script>
  let challenge = new Uint8Array(32), id = new Uint8Array(16)
  let run = action => async () => {
    let status = document.querySelector('#status'); status.textContent = 'Waiting'
    try {
      let credential = await action(), user = credential.response.userHandle
      id = credential.rawId; status.textContent = 'Done' + (user ? ' ' + new TextDecoder().decode(user) : '')
    } catch (error) { status.textContent = error.name }
  }
  let add = (name = 'user', residentKey = 'discouraged') => navigator.credentials.create({ publicKey: { challenge, rp: { name: 'Fixture' }, user: { id: new TextEncoder().encode(name), name, displayName: name }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }], authenticatorSelection: { residentKey } } })
  document.querySelector('#add').onclick = run(() => add())
  document.querySelector('#signin').onclick = run(() => navigator.credentials.get({ publicKey: { challenge, allowCredentials: [{ type: 'public-key', id, transports: ['usb'] }] } }))
  document.querySelector('#account').onclick = run(() => navigator.credentials.get({ publicKey: { challenge } }))
</script>`

let launch = async () => {
  let directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bmux-security-key-'))
  let config = path.join(directory, 'config.yaml')
  await fs.writeFile(config, 'keyboard: {}\nbrowser:\n  autoUpdateFilters: false\n')
  let server = http.createServer((request, response) => {
    response.setHeader('Content-Type', 'text/html')
    response.end(request.url === '/framed' ? `<!doctype html><h1>Framed</h1><iframe style="width:100%;height:400px" allow="publickey-credentials-get *; publickey-credentials-create *" src="http://localhost:${port}/"></iframe>` : html)
  })
  await new Promise<void>(resolve => server.listen(0, resolve))
  let port = (server.address() as { port: number }).port
  let application = await electron.launch({ args: [process.cwd()], env: { ...process.env, BMUX_DATA_DIR: directory, BMUX_CONFIG: config, BMUX_BACKGROUND: '0' } })
  let findPage = async (matches: (url: string) => boolean) => {
    await expect.poll(() => application.context().pages().some(page => matches(page.url()))).toBe(true)
    return application.context().pages().find(page => matches(page.url()))!
  }
  let chrome = await findPage(url => url.endsWith('/renderer/index.html'))
  let rpc = (method: string, args: Record<string, unknown> = {}) => chrome.evaluate(({ method, args }) => (window as any).bmux.command({ method, args }), { method, args })
  await rpc('activate-client', { client: await chrome.evaluate(async () => (await (window as any).bmux.state()).clientId) })
  let visit = async (url: string) => {
    await chrome.getByRole('button', { name: 'Address', exact: true }).click()
    let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
    await address.fill(url); await address.press('Enter')
    let page = await findPage(current => current === url)
    // The page can be there a moment before the main process reports its address.
    await expect.poll(() => application.evaluate(({ webContents }, url) => webContents.getAllWebContents().some(contents => contents.getURL() === url), url)).toBe(true)
    let webauthn = (method: string, params: Record<string, unknown> = {}) => application.evaluate(({ webContents }, { url, method, params }) =>
      webContents.getAllWebContents().find(contents => contents.getURL() === url)!.debugger.sendCommand(`WebAuthn.${method}`, params), { url, method, params })
    await webauthn('enable')
    // Adding a key that is already touched answers the request that is waiting.
    let touch = (options = {}) => webauthn('addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'usb', automaticPresenceSimulation: true, ...options } }) as Promise<{ authenticatorId: string }>
    return { page, webauthn, touch }
  }
  let close = async () => {
    await closeTestApplication(application)
    await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections() })
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
  let prompt = chrome.getByRole('alertdialog', { name: 'Touch your security key', exact: true })
  return { chrome, close, directory, port, prompt, rpc, visit }
}
let click = (page: Page | Frame, name: string) => page.getByRole('button', { name, exact: true }).click()

test('a site waiting for a security key shows a prompt until the key answers or it is cancelled', async ({}, testInfo) => {
  let { chrome, close, port, prompt, rpc, visit } = await launch()
  try {
    let host = `localhost:${port}`
    let { page, webauthn, touch } = await visit(`http://${host}/`)
    let status = page.locator('#status')
    await click(page, 'Add key')
    await expect(prompt).toContainText(`Add it to ${host}`)
    let { authenticatorId } = await touch()
    await expect(status).toHaveText('Done')
    await expect(prompt).toHaveCount(0)
    await webauthn('removeVirtualAuthenticator', { authenticatorId })

    await click(page, 'Sign in')
    await expect(prompt).toContainText(`Sign in to ${host}`)
    await chrome.screenshot({ path: testInfo.outputPath('security-key.png') })
    // Text typed as the prompt opens must not cancel the request.
    await expect(prompt).toBeFocused()
    await chrome.keyboard.press('Enter'); await chrome.keyboard.press('Space')
    await expect(prompt).toBeVisible()
    await chrome.keyboard.press('Escape')
    await expect(status).toHaveText('NotAllowedError')
    await expect(prompt).toHaveCount(0)

    await click(page, 'Sign in')
    await expect(prompt).toBeVisible()
    await page.reload()
    await expect(prompt).toHaveCount(0)

    // The key waits for a page in another window too.
    let client = () => chrome.evaluate(async () => { let state = await (globalThis as any).bmux.state(); return state.model.clients.find((client: { id: string }) => client.id === state.clientId) as { id: string; sessionId: string; windowId: string } })
    let { id, sessionId, windowId } = await client()
    await rpc('new-window', { session: sessionId, client: id })
    await expect.poll(async () => (await client()).windowId).not.toBe(windowId)
    await page.evaluate(() => document.querySelector<HTMLButtonElement>('#signin')!.click())
    await expect(prompt).toContainText(`Sign in to ${host}`)
    await prompt.getByRole('button', { name: 'Cancel' }).click()
    await expect(status).toHaveText('NotAllowedError')
  } finally { await close() }
})

test('a security key with several accounts asks which one to use', async ({}, testInfo) => {
  let { chrome, close, port, prompt, visit } = await launch()
  try {
    let { page, touch } = await visit(`http://localhost:${port}/`)
    await touch({ hasResidentKey: true, hasUserVerification: true, isUserVerified: true })
    await page.evaluate("(async () => { for (let name of ['one@example.com', 'two@example.com']) await add(name, 'required') })()")
    let accounts = chrome.getByRole('alertdialog', { name: 'Choose an account', exact: true })
    await click(page, 'Choose account')
    await expect(accounts).toContainText(`Sign in to localhost:${port}`)
    await expect(prompt).toHaveCount(0)
    await chrome.screenshot({ path: testInfo.outputPath('security-key-accounts.png') })
    await accounts.getByRole('button', { name: 'two@example.com' }).click()
    await expect(page.locator('#status')).toHaveText('Done two@example.com')
    await expect(accounts).toHaveCount(0)

    await click(page, 'Choose account')
    await accounts.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.locator('#status')).toHaveText('NotAllowedError')
    await expect(accounts).toHaveCount(0)
  } finally { await close() }
})

for (let bitwarden of [false, true]) test(`a sign-in form from another site shows the security key prompt${bitwarden ? ' with Bitwarden installed' : ''}`, async () => {
  let { close, directory, port, prompt, rpc, visit } = await launch()
  try {
    if (bitwarden) await rpc('extension.load', { profile: 'profile_default', path: await installBitwardenExtension(directory) })
    let { page } = await visit(`http://localhost:${port}/`)
    // Bitwarden registers its page script a moment after it loads.
    if (bitwarden) await expect.poll(() => page.evaluate(() => Object.hasOwn(navigator.credentials, 'get')), { timeout: 20000 }).toBe(true)
    await page.goto(`http://127.0.0.1:${port}/framed`)
    let form = () => page.frames().find(frame => frame !== page.mainFrame() && frame.url() === `http://localhost:${port}/`)
    // Bitwarden puts its own methods on the page's object, bmux on the prototype.
    await expect.poll(() => form()?.evaluate(() => ({ bitwarden: Object.hasOwn(navigator.credentials, 'get'), bmux: !String(CredentialsContainer.prototype.get).includes('get') })).catch(() => undefined), { timeout: 20000 }).toEqual({ bitwarden, bmux: true })
    let frame = form()!
    await click(frame, 'Sign in')
    await expect(prompt).toContainText(`Sign in to 127.0.0.1:${port}`)
    await prompt.getByRole('button', { name: 'Cancel' }).click()
    await expect(frame.locator('#status')).toHaveText('NotAllowedError')

    await click(frame, 'Sign in')
    await expect(prompt).toBeVisible()
    await page.evaluate(() => document.querySelector('iframe')!.remove())
    await expect(prompt).toHaveCount(0)
  } finally { await close() }
})
