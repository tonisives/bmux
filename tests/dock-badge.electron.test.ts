import { test, expect, _electron as electron } from '@playwright/test'
import { closeTestApplication } from './electron-fixture'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

test('a page badge count stays off the Dock icon', async () => {
  test.skip(process.platform !== 'darwin')
  let directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bmux-dock-badge-'))
  let config = path.join(directory, 'config.yaml')
  let application: Awaited<ReturnType<typeof electron.launch>> | undefined
  let server = http.createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html' })
    response.end('<!doctype html><title>Badge fixture</title><h1>Badge fixture</h1>')
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  let url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`
  try {
    await fs.writeFile(config, 'keyboard: {}\nbrowser:\n  autoUpdateFilters: false\n')
    application = await electron.launch({ args: [process.cwd()], env: { ...process.env, BMUX_DATA_DIR: directory, BMUX_CONFIG: config, BMUX_BACKGROUND: '0' } })
    await expect.poll(() => application!.context().pages().some(page => page.url().endsWith('/renderer/index.html'))).toBe(true)
    let chrome = application.context().pages().find(page => page.url().endsWith('/renderer/index.html'))!
    await chrome.getByRole('button', { name: 'Address', exact: true }).click()
    let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
    await address.fill(url); await address.press('Enter')
    await expect.poll(() => application!.context().pages().some(page => page.url() === url)).toBe(true)
    let page = application.context().pages().find(page => page.url() === url)!
    await expect(page.getByRole('heading')).toHaveText('Badge fixture')
    await page.evaluate(() => (navigator as any).setAppBadge(3))
    // Electron still counts the badge, which shows the page's call arrived.
    await expect.poll(() => application!.evaluate(({ app }) => app.getBadgeCount())).toBe(3)
    expect(await application.evaluate(({ app }) => app.dock?.getBadge())).toBe('')
  } finally {
    await closeTestApplication(application)
    await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections() })
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
