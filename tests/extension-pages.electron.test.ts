import { expect } from '@playwright/test'
import { test } from './desktop-fixture'
import fs from 'node:fs/promises'
import path from 'node:path'

// Wallets such as Rabby wait for their setup page before they answer websites.
test('an extension installed in a background profile opens its setup page and answers from an approval window', async ({ desktop }) => {
  let extensionPath = path.join(desktop.directory, 'extension')
  await fs.mkdir(extensionPath)
  let files = {
    'manifest.json': JSON.stringify({ manifest_version: 3, name: 'Wallet fixture', version: '1.0', permissions: ['storage'], background: { service_worker: 'background.js' }, content_scripts: [{ matches: ['http://127.0.0.1/*'], js: ['content.js'] }] }),
    'background.js': `
      // webextension-polyfill picks Chromium's browser object over chrome.
      let api = globalThis.browser?.runtime?.id ? globalThis.browser : chrome
      api.windows.onFocusChanged.addListener(() => {})
      let setup = api.tabs.create({ active: true, url: './index.html#/setup' })
      api.runtime.onMessage.addListener((message, _sender, reply) => {
        if (message.type !== 'connect') return
        Promise.all([setup, api.windows.getLastFocused()])
          .then(([tab, last]) => api.windows.create({ type: 'popup', left: last.left, url: 'notification.html#/connect' }).then(window => reply({ tab: typeof tab.id, window: typeof window.id })))
          .catch(error => reply({ error: error.message }))
        return true
      })
    `,
    'content.js': `chrome.runtime.sendMessage({ type: 'connect' }).then(result => { document.documentElement.dataset.wallet = JSON.stringify(result) })`,
    'index.html': '<!doctype html><h1>Wallet setup</h1>',
    'notification.html': '<!doctype html><h1>Connect to site</h1>',
  }
  await Promise.all(Object.entries(files).map(([name, text]) => fs.writeFile(path.join(extensionPath, name), text)))
  await fs.writeFile(path.join(desktop.directory, 'config.yaml'), 'keyboard: {}\nbrowser:\n  autoUpdateFilters: false\n')
  let url = await desktop.serve((_request, response) => { response.setHeader('Content-Type', 'text/html'); response.end('<!doctype html><h1>Site</h1>') })
  let application = await desktop.launch()
  let pageAt = (match: (url: string) => boolean) => application.context().pages().find(page => match(page.url()))
  await expect.poll(() => !!pageAt(url => url.endsWith('/renderer/index.html')), { timeout: 15000 }).toBe(true)
  let chrome = pageAt(url => url.endsWith('/renderer/index.html'))!
  let rpc = (method: string, args: Record<string, unknown> = {}) => chrome.evaluate(({ method, args }) => (window as any).bmux.command({ method, args }), { method, args })
  let profile = await rpc('profile.create', { name: 'Wallet', background: true })
  let extension = await rpc('extension.load', { profile: profile.id, path: extensionPath })
  let origin = `chrome-extension://${extension.id}`

  await expect.poll(() => !!pageAt(url => url === `${origin}/index.html#/setup`)).toBe(true)
  await expect(pageAt(url => url === `${origin}/index.html#/setup`)!.getByRole('heading', { name: 'Wallet setup' })).toBeVisible()
  let focused = await application.evaluate(({ BrowserWindow }, origin) => BrowserWindow.getAllWindows().some(window => window.webContents.getURL().startsWith(origin) && window.isFocused()), origin)
  expect(focused).toBe(false)

  let session = await rpc('new-session', { name: 'wallet', profile: profile.id })
  await rpc('new-window', { session: session.id, profile: profile.id, url })
  await expect.poll(() => !!pageAt(page => page.startsWith(url))).toBe(true)
  let site = pageAt(page => page.startsWith(url))!
  let approval = async () => {
    await expect(site.locator('html')).toHaveAttribute('data-wallet', JSON.stringify({ tab: 'number', window: 'number' }))
    let page = pageAt(url => url === `${origin}/notification.html#/connect`)!
    await expect(page.getByRole('heading', { name: 'Connect to site' })).toBeVisible()
    return page
  }
  let first = await approval()
  await first.evaluate(() => { setTimeout(() => window.close()) })
  await expect.poll(() => first.isClosed()).toBe(true)
  await site.reload()
  await approval()
})
