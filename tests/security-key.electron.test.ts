import { test, expect, _electron as electron } from '@playwright/test'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { closeTestApplication } from './electron-fixture'

test('a site waiting for a security key shows a prompt until the key answers or it is cancelled', async ({}, testInfo) => {
  let directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bmux-security-key-'))
  let config = path.join(directory, 'config.yaml')
  await fs.writeFile(config, 'keyboard: {}\nbrowser:\n  autoUpdateFilters: false\n')
  let server = http.createServer((_request, response) => {
    response.setHeader('Content-Type', 'text/html')
    response.end(`<!doctype html><h1>Security key</h1><button id="add">Add key</button><button id="signin">Sign in</button><p id="status"></p><script>
      let challenge = new Uint8Array(32), id
      let run = action => async () => {
        let status = document.querySelector('#status'); status.textContent = 'Waiting'
        try { id = (await action()).rawId; status.textContent = 'Done' } catch (error) { status.textContent = error.name }
      }
      document.querySelector('#add').onclick = run(() => navigator.credentials.create({ publicKey: { challenge, rp: { name: 'Fixture' }, user: { id: new Uint8Array([1]), name: 'user', displayName: 'User' }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }] } }))
      document.querySelector('#signin').onclick = run(() => navigator.credentials.get({ publicKey: { challenge, allowCredentials: [{ type: 'public-key', id }] } }))
    </script>`)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  let host = `localhost:${(server.address() as { port: number }).port}`, url = `http://${host}/`
  let application = await electron.launch({ args: [process.cwd()], env: { ...process.env, BMUX_DATA_DIR: directory, BMUX_CONFIG: config, BMUX_BACKGROUND: '0' } })
  try {
    let findPage = async (matches: (url: string) => boolean) => {
      await expect.poll(() => application.context().pages().some(page => matches(page.url()))).toBe(true)
      return application.context().pages().find(page => matches(page.url()))!
    }
    let chrome = await findPage(url => url.endsWith('/renderer/index.html'))
    let client = await chrome.evaluate(async () => (await (window as any).bmux.state()).clientId)
    await chrome.evaluate(client => (window as any).bmux.command({ method: 'activate-client', args: { client } }), client)
    await chrome.getByRole('button', { name: 'Address', exact: true }).click()
    let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
    await address.fill(url); await address.press('Enter')
    let page = await findPage(current => current === url)
    let webauthn = (method: string, params: Record<string, unknown> = {}) => application.evaluate(({ webContents }, { url, method, params }) =>
      webContents.getAllWebContents().find(contents => contents.getURL() === url)!.debugger.sendCommand(`WebAuthn.${method}`, params), { url, method, params })
    // Adding a key that is already touched answers the request that is waiting.
    let touch = () => webauthn('addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'usb', automaticPresenceSimulation: true } }) as Promise<{ authenticatorId: string }>
    await webauthn('enable')
    let prompt = chrome.getByRole('alertdialog', { name: 'Touch your security key', exact: true })

    await page.getByRole('button', { name: 'Add key', exact: true }).click()
    await expect(prompt).toContainText(`Add it to ${host}`)
    let { authenticatorId } = await touch()
    await expect(page.locator('#status')).toHaveText('Done')
    await expect(prompt).toHaveCount(0)
    await webauthn('removeVirtualAuthenticator', { authenticatorId })

    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(prompt).toContainText(`Sign in to ${host}`)
    await chrome.screenshot({ path: testInfo.outputPath('security-key.png') })
    await prompt.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.locator('#status')).toHaveText('NotAllowedError')
    await expect(prompt).toHaveCount(0)

    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(prompt).toBeVisible()
    await page.reload()
    await expect(prompt).toHaveCount(0)
  } finally {
    await closeTestApplication(application)
    await new Promise<void>(resolve => server.close(() => resolve()))
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
