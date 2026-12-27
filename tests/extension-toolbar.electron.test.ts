import { test, expect, _electron as electron } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { closeTestApplication } from './electron-fixture'

test('extension rows open details, tell same-name packages apart, and can show next to the URL bar', async ({}, info) => {
  let directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bmux-extension-toolbar-'))
  let fixture = async (folder: string, manifest: Record<string, unknown>) => {
    let location = path.join(directory, folder)
    await fs.mkdir(location)
    await fs.copyFile(path.resolve('src/renderer/bmux-icon.png'), path.join(location, 'icon.png'))
    // No storage permission: the active tab below must still come from bmux.
    await fs.writeFile(path.join(location, 'manifest.json'), JSON.stringify({ manifest_version: 3, permissions: ['tabs'], ...manifest }))
    await fs.writeFile(path.join(location, 'popup.html'), '<!doctype html><h1>Toolbar popup</h1><p id="active"></p><script src="popup.js"></script>')
    await fs.writeFile(path.join(location, 'popup.js'), "chrome.tabs.query({ active: true, currentWindow: true }, tabs => { document.querySelector('#active').textContent = tabs[0]?.url || 'missing' })")
    return location
  }
  let stable = await fixture('stable', { name: 'Twin', version: '1.0', icons: { 128: 'icon.png' }, action: { default_popup: 'popup.html' } })
  let preview = await fixture('preview', { name: 'Twin', version: '2.0', action: { default_popup: 'popup.html' } })
  let background = await fixture('background', { name: 'No popup', version: '1.0' })
  let server = http.createServer((request, response) => { response.setHeader('Content-Type', 'text/html'); response.end(`<!doctype html><h1>${request.url}</h1>`) })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  let url = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  let application: ElectronApplication | undefined, chrome!: Page
  let launch = async () => {
    application = await electron.launch({ args: [process.cwd()], env: { ...process.env, BMUX_DATA_DIR: directory, BMUX_CONFIG: path.join(directory, 'config.yaml'), BMUX_BACKGROUND: '0' } })
    await expect.poll(() => application!.context().pages().some(page => page.url().endsWith('/renderer/index.html')), { timeout: 15000 }).toBe(true)
    chrome = application.context().pages().find(page => page.url().endsWith('/renderer/index.html'))!
  }
  let rpc = (method: string, args: Record<string, unknown> = {}) => chrome.evaluate(({ method, args }) => (window as any).bmux.command({ method, args }), { method, args })
  let state = () => chrome.evaluate(() => (window as any).bmux.state())
  let selectedPane = async () => { let current = await state(); return current.model.clients.find((client: any) => client.id === current.clientId).paneId }
  let popupPage = (id: string) => application!.context().pages().find(page => page.url() === `chrome-extension://${id}/popup.html`)
  let openPanel = async () => {
    await chrome.getByRole('button', { name: 'Extensions', exact: true }).first().click()
    let panel = chrome.getByRole('dialog', { name: 'Extensions', exact: true })
    await panel.getByRole('tab', { name: 'Chrome extensions', exact: true }).click()
    return panel
  }
  try {
    await launch()
    let profile = 'profile_default', first = await selectedPane()
    let one = await rpc('extension.load', { profile, path: stable })
    await rpc('navigate', { pane: first, url: `${url}/first` })
    let panel = await openPanel()
    await expect(panel.getByRole('button', { name: 'Twin', exact: true })).toBeVisible()
    await panel.getByRole('button', { name: 'Close', exact: true }).click()
    let two = await rpc('extension.load', { profile, path: preview })
    await rpc('extension.load', { profile, path: background })

    panel = await openPanel()
    let details = panel.getByRole('region', { name: 'Extension details' })
    await panel.getByRole('button', { name: 'Twin Version 1.0' }).click()
    await expect(details).toContainText(one.id)
    expect(popupPage(one.id)).toBeUndefined()
    await panel.getByRole('button', { name: 'Twin Version 2.0' }).click()
    await expect(details).toContainText(two.id)
    await panel.getByRole('button', { name: 'No popup', exact: true }).click()
    await expect(details.getByRole('heading', { name: 'No popup' })).toBeVisible()
    await expect(details.getByRole('switch', { name: 'Show next to URL bar' })).toHaveCount(0)
    await expect(details.getByRole('button', { name: 'Open', exact: true })).toHaveCount(0)

    let shown = (id: string) => chrome.locator(`[data-extension="${id}"]`)
    await expect(chrome.locator('[data-extension]')).toHaveCount(0)
    for (let id of [one.id, two.id]) {
      await panel.getByRole('button', { name: id === one.id ? 'Twin Version 1.0' : 'Twin Version 2.0' }).click()
      let setting = details.getByRole('switch', { name: 'Show next to URL bar' })
      await setting.click()
      await expect(setting).toBeChecked()
      await expect(shown(id)).toHaveCount(1)
    }
    await panel.screenshot({ path: info.outputPath('extension-details.png') })
    await panel.getByRole('button', { name: 'Close', exact: true }).click()
    await expect.poll(() => shown(one.id).locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(32)
    await expect(shown(two.id)).toHaveText('T')
    await chrome.getByRole('group', { name: 'Pane address' }).screenshot({ path: info.outputPath('extension-toolbar.png') })

    // The button acts on its own pane, not on the pane selected before the click.
    let second = await rpc('split-window', { pane: first, profile, axis: 'vertical' })
    await rpc('navigate', { pane: second.id, url: `${url}/second` })
    let other = await rpc('profile.create', { name: 'Other profile' })
    let third = await rpc('split-window', { pane: second.id, profile: other.id, axis: 'vertical' })
    let pane = (id: string) => chrome.locator(`[data-pane-id="${id}"]`)
    await expect(pane(third.id)).toBeVisible()
    await expect(pane(third.id).locator('[data-extension]')).toHaveCount(0)
    await rpc('select-pane', { client: (await state()).clientId, pane: third.id })
    await expect.poll(selectedPane).toBe(third.id)
    await pane(first).locator(`[data-extension="${one.id}"]`).click()
    await expect.poll(() => !!popupPage(one.id)).toBe(true)
    await expect(popupPage(one.id)!.locator('#active')).toHaveText(`${url}/first`)
    expect(await selectedPane()).toBe(first)

    await closeTestApplication(application)
    await launch()
    await expect(pane(first).locator(`[data-extension="${one.id}"]`)).toBeVisible()
    await rpc('extension.disable', { profile, id: one.id })
    await expect(shown(one.id)).toHaveCount(0)
    await rpc('extension.enable', { profile, id: one.id })
    await expect(pane(first).locator(`[data-extension="${one.id}"]`)).toBeVisible()
    await rpc('extension.remove', { profile, id: two.id })
    await expect(shown(two.id)).toHaveCount(0)
    await rpc('extension.toolbar', { profile, id: one.id, enabled: false })
    await expect(shown(one.id)).toHaveCount(0)
  } finally {
    await closeTestApplication(application)
    await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections() })
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
