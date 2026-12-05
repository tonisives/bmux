import { test, expect, _electron as electron } from '@playwright/test'
import type { ElectronApplication } from '@playwright/test'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { closeTestApplication } from './electron-fixture'
import { sendNativeKeys } from './native-focus'

test('idle automation profile releases a stalled background renderer and preserves its cookies', async () => {
  let directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bmux-idle-automation-'))
  let stall = true
  let server = http.createServer((request, response) => {
    if (request.url === '/slow' && stall) {
      response.writeHead(200, { 'Content-Type': 'text/html', 'Set-Cookie': 'fixture=retained; Path=/' })
      response.write('<!doctype html><h1>Waiting for more content</h1>')
      return
    }
    response.writeHead(200, { 'Content-Type': 'text/html' })
    response.end('<!doctype html><h1>Ready</h1>')
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  let origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  let env = { ...process.env, BMUX_DATA_DIR: directory, BMUX_CONFIG: path.join(directory, 'config.yaml'), BMUX_BACKGROUND: '0', BMUX_UNLOAD_IDLE_AUTOMATION_PROFILE: 'bot' }
  await fs.writeFile(env.BMUX_CONFIG, 'keyboard: {}\nbrowser:\n  autoUpdateFilters: false\n')
  let application: ElectronApplication | undefined
  try {
    application = await electron.launch({ args: [process.cwd()], env })
    await expect.poll(() => application!.context().pages().some(page => page.url().endsWith('/renderer/index.html'))).toBe(true)
    let chrome = application.context().pages().find(page => page.url().endsWith('/renderer/index.html'))!
    let rpc = (method: string, args: Record<string, unknown> = {}): Promise<any> => chrome.evaluate(({ method, args }) => (window as any).bmux.command({ method, args }), { method, args })
    let selection = (await rpc('status')).model.clients
    let session = selection[0].sessionId
    let target = await rpc('new-window', { session, profile: 'bot', url: `${origin}/ready` })
    let other = await rpc('new-window', { session, url: `${origin}/other` })
    let pane = target.panes[0].id
    let navigate = async (pane: string, url: string) => {
      let { stdout } = await promisify(execFile)(process.execPath, ['bin/bmux.mjs', 'rpc', 'navigate', JSON.stringify({ pane, url, waitUntil: 'none', agentId: 'fixture' })], { env })
      expect(JSON.parse(stdout).ok).toBe(true)
    }
    await expect.poll(() => application!.context().pages().some(page => page.url() === `${origin}/ready`)).toBe(true)
    await navigate(pane, `${origin}/slow`)
    let runtimeState = async (window: string) => (await rpc('list-panes', { window }))[0].runtimeState
    await expect.poll(() => runtimeState(target.id)).toBe('loading')
    await expect.poll(() => application!.context().pages().some(page => page.url() === `${origin}/slow`)).toBe(true)
    await application.evaluate(() => { let now = Date.now; Date.now = () => now() + 6 * 60_000 })
    await rpc('settings.set', { key: 'memory.maxLoadedBackgroundPages', value: 7 })
    await expect.poll(() => runtimeState(target.id), { timeout: 35000 }).toBe('unloaded')
    expect(await runtimeState(other.id)).toBe('loaded')
    expect((await rpc('status')).model.clients).toEqual(selection)
    stall = false
    await navigate(pane, `${origin}/reopened`)
    await expect.poll(() => runtimeState(target.id)).toBe('loaded')
    expect(await rpc('eval', { pane, expression: 'document.cookie' })).toBe('fixture=retained')
  } finally {
    await closeTestApplication(application)
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
    await fs.rm(directory, { recursive: true, force: true })
  }
})

test('background page limit unloads older applications and restores them without changing selection', async () => {
  test.setTimeout(120000)
  let directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bmux-page-budget-'))
  let holdOldRestore = false
  let heldOld = new Set<http.ServerResponse>()
  let server = http.createServer((request, response) => {
    if (request.url === '/favicon.svg') {
      response.writeHead(200, { 'Content-Type': 'image/svg+xml' })
      response.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="green"/></svg>')
      return
    }
    if (holdOldRestore && request.url === '/old') {
      heldOld.add(response)
      response.once('close', () => heldOld.delete(response))
      return
    }
    response.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store', 'Set-Cookie': 'fixture=retained; Path=/' })
    response.end('<!doctype html><title>Page budget fixture</title><link rel="icon" href="/favicon.svg"><h1>Page budget fixture</h1><input id="draft" value=""><div contenteditable="true"></div><div id="rich-draft" contenteditable="true"></div><script>window.loadedAt=Date.now()</script>')
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  let origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  await fs.writeFile(path.join(directory, 'config.yaml'), 'keyboard: {}\nbrowser:\n  autoUpdateFilters: false\nagentFeedback:\n  inputUnlockMs: 0\n  actionDelayMinMs: 0\n  actionDelayMaxMs: 0\nmemory:\n  maxLoadedBackgroundPages: 0\n')
  let application: ElectronApplication | undefined
  try {
    application = await electron.launch({ args: [process.cwd()], env: { ...process.env, BMUX_DATA_DIR: directory, BMUX_CONFIG: path.join(directory, 'config.yaml'), BMUX_BACKGROUND: '0' } })
    await expect.poll(() => application!.context().pages().some(page => page.url().endsWith('/renderer/index.html'))).toBe(true)
    let chrome = application.context().pages().find(page => page.url().endsWith('/renderer/index.html'))!
    let command = (method: string, args: Record<string, unknown> = {}): Promise<any> => chrome.evaluate(({ method, args }) => (window as any).bmux.command({ method, args }), { method, args })
    let rpc = (method: string, args: Record<string, unknown> = {}) => test.step(`Budget RPC ${method}`, () => command(method, args), { timeout: 10000 })
    let navigate = (pane: string, url: string) => rpc('navigate', { pane, url })
    let state = () => chrome.evaluate(() => (window as any).bmux.state())
    let current = await state(), client = current.model.clients.find((item: any) => item.id === current.clientId)
    await rpc('activate-client', { client: client.id })
    await chrome.getByRole('button', { name: 'Address', exact: true }).click()
    let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
    await address.fill(`${origin}/visible`); await address.press('Enter')
    await expect.poll(() => application!.context().pages().some(page => page.url() === `${origin}/visible`)).toBe(true)
    let visiblePage = application.context().pages().find(page => page.url() === `${origin}/visible`)!
    await expect(visiblePage.locator('h1')).toHaveText('Page budget fixture')
    let create = async (name: string, profile?: string) => {
      let window = await rpc('new-window', { session: client.sessionId, url: `${origin}/${name}`, ...(profile ? { profile } : {}) })
      await expect.poll(() => application!.context().pages().some(page => page.url() === `${origin}/${name}`)).toBe(true)
      let page = application!.context().pages().find(page => page.url() === `${origin}/${name}`)!
      await expect(page.locator('h1')).toHaveText('Page budget fixture')
      return { window, pane: window.panes[0], page }
    }
    let old = await create('old')
    await navigate(old.pane.id, `${origin}/old-second`)
    await expect.poll(() => old.page.url()).toBe(`${origin}/old-second`)
    let oldTab = chrome.locator(`[data-window-id="${old.window.id}"]`)
    let favicon = oldTab.locator('img')
    await expect(favicon).toHaveAttribute('src', /^data:image\/svg\+xml;base64,/)
    let icon = (await favicon.getAttribute('src'))!
    let bot = await create('background-profile', 'bot')
    let kept = await create('kept')
    await rpc('pane.keep-alive', { pane: kept.pane.id, enabled: true })
    let edited = await create('edited')
    await edited.page.locator('#draft').fill('Unsaved draft')
    let rich = await create('edited-rich')
    await rich.page.locator('#rich-draft').fill('Unsaved rich text')
    let newest = await create('newest')
    let selection = (await state()).model.clients
    let expireRecent = () => application!.evaluate(() => {
      let now = Date.now
      Date.now = () => now() + 20 * 60_000
    })
    await rpc('settings.set', { key: 'memory.maxLoadedBackgroundPages', value: 5 })
    let live = async (pane: string) => (await rpc('memory')).current.panes.find((item: any) => item.paneId === pane).webContentsId
    await expect.poll(() => live(old.pane.id)).toBeNull()
    await expect(favicon).toHaveAttribute('src', icon)
    await rpc('lock-window', { window: old.window.id })
    await rpc('toggle-window-pin', { window: old.window.id })
    await expect(oldTab).toHaveAttribute('data-pinned', 'true')
    let lock = oldTab.getByRole('img', { name: 'Locked', exact: true })
    await expect(lock).toBeVisible()
    await expect(favicon).toHaveAttribute('src', icon)
    let tabBounds = (await oldTab.boundingBox())!
    let iconBounds = (await favicon.boundingBox())!
    let lockBounds = (await lock.boundingBox())!
    expect(iconBounds.x).toBeGreaterThanOrEqual(tabBounds.x)
    expect(lockBounds.x).toBeGreaterThanOrEqual(iconBounds.x + iconBounds.width)
    expect(lockBounds.x + lockBounds.width).toBeLessThanOrEqual(tabBounds.x + tabBounds.width)
    await rpc('toggle-window-pin', { window: old.window.id })
    await rpc('unlock-window', { window: old.window.id })
    expect(await live(bot.pane.id)).not.toBeNull()
    expect(await live(newest.pane.id)).not.toBeNull()
    let busy = command('eval', { pane: bot.pane.id, expression: 'new Promise(resolve => { window.releaseBudget = () => resolve("finished") })' })
    await expect.poll(async () => (await rpc('memory')).current.panes.find((item: any) => item.paneId === bot.pane.id).busy).toBe(true)
    await rpc('settings.set', { key: 'memory.maxLoadedBackgroundPages', value: 3 })
    await expect.poll(() => live(newest.pane.id)).toBeNull()
    expect(await live(bot.pane.id)).not.toBeNull()
    await bot.page.evaluate(() => (window as any).releaseBudget())
    expect(await busy).toBe('finished')
    // Finishing a command does not change selection; the periodic budget check
    // unloads the now inactive background-profile page as well.
    await rpc('settings.set', { key: 'memory.maxLoadedBackgroundPages', value: 3 })
    await expect.poll(() => live(bot.pane.id), { timeout: 35000 }).toBeNull()
    expect(await live(kept.pane.id)).not.toBeNull()
    expect(await live(edited.pane.id)).not.toBeNull()
    expect(await live(rich.pane.id)).not.toBeNull()
    expect(await live(client.paneId)).not.toBeNull()
    expect((await state()).model.clients).toEqual(selection)
    await expect(edited.page.locator('#draft')).toHaveValue('Unsaved draft')
    await expect(rich.page.locator('#rich-draft')).toHaveText('Unsaved rich text')
    expect((await rpc('list-panes', { window: old.window.id }))[0].runtimeState).toBe('unloaded')

    // A quick switch away and back keeps the same document even below four slots.
    await rpc('select-window', { client: client.id, window: old.window.id })
    await rpc('eval', { pane: old.pane.id, expression: 'window.quickSwitchMarker = "retained"' })
    let originalContents = await live(old.pane.id)
    await rpc('select-window', { client: client.id, window: client.windowId })
    await rpc('settings.set', { key: 'memory.maxLoadedBackgroundPages', value: 0 })
    let sentinel = await create('quick-budget-check')
    await rpc('settings.set', { key: 'memory.maxLoadedBackgroundPages', value: 1 })
    // Another eligible page unloading proves that the budget check has completed.
    await expect.poll(() => live(sentinel.pane.id), { timeout: 35000 }).toBeNull()
    expect(await live(old.pane.id)).toBe(originalContents)
    await rpc('select-window', { client: client.id, window: old.window.id })
    expect(await rpc('eval', { pane: old.pane.id, expression: 'window.quickSwitchMarker' })).toBe('retained')
    expect(await live(old.pane.id)).toBe(originalContents)
    await rpc('select-window', { client: client.id, window: client.windowId })
    await expireRecent()
    await rpc('settings.set', { key: 'memory.maxLoadedBackgroundPages', value: 3 })
    await expect.poll(() => live(old.pane.id), { timeout: 35000 }).toBeNull()
    selection = (await state()).model.clients

    // Agent access restores history and cookies even when all budget slots are protected.
    expect(await rpc('eval', { pane: old.pane.id, expression: '({url:location.href,cookie:document.cookie})' })).toEqual({ url: `${origin}/old-second`, cookie: 'fixture=retained' })
    await rpc('back', { pane: old.pane.id })
    await expect.poll(async () => (await rpc('list-panes', { window: old.window.id }))[0].url).toBe(`${origin}/old`)
    expect((await state()).model.clients).toEqual(selection)

    // Explicit navigation from an unloaded page retains the previous history.
    await rpc('settings.set', { key: 'memory.maxLoadedBackgroundPages', value: 3 })
    await expect.poll(() => live(old.pane.id), { timeout: 35000 }).toBeNull()
    await navigate(old.pane.id, `${origin}/old-third`)
    await rpc('back', { pane: old.pane.id })
    await expect.poll(async () => (await rpc('list-panes', { window: old.window.id }))[0].url).toBe(`${origin}/old`)

    // Selecting an unloaded page starts restoration. A new navigation must
    // interrupt even a server that never answers the restored request.
    for (let destination of ['old-third', 'old']) {
      await expireRecent()
      await rpc('settings.set', { key: 'memory.maxLoadedBackgroundPages', value: 3 })
      await expect.poll(() => live(old.pane.id), { timeout: 35000 }).toBeNull()
      holdOldRestore = true
      await rpc('select-window', { client: client.id, window: old.window.id })
      await expect.poll(() => heldOld.size).toBeGreaterThan(0)
      holdOldRestore = false
      await navigate(old.pane.id, `${origin}/${destination}`)
      expect(await rpc('eval', { pane: old.pane.id, expression: 'location.href' })).toBe(`${origin}/${destination}`)
      for (let response of heldOld) response.destroy()
      if (destination !== 'old') {
        await rpc('back', { pane: old.pane.id })
        await expect.poll(async () => (await rpc('list-panes', { window: old.window.id }))[0].url).toBe(`${origin}/old`)
      }
      await rpc('select-window', { client: client.id, window: client.windowId })
    }
    expect((await state()).model.clients.find((item: any) => item.id === client.id)).toMatchObject({ sessionId: client.sessionId, windowId: client.windowId, paneId: client.paneId })

    // The setting is editable through the existing Memory panel and applies live.
    await rpc('settings.set', { key: 'memory.maxLoadedBackgroundPages', value: 0 })
    await rpc('focus-ui', { client: client.id })
    await sendNativeKeys(application, [{ keyCode: ',', modifiers: ['meta', 'shift'] }])
    let panel = chrome.getByRole('dialog', { name: 'Settings', exact: true })
    await panel.getByRole('tab', { name: 'Memory', exact: true }).click()
    let limit = panel.locator('[name="memory.maxLoadedBackgroundPages"]')
    await expect(limit).toHaveValue('0')
    await limit.selectOption('4')
    await expect.poll(async () => (await state()).memory.maxLoadedBackgroundPages).toBe(4)
    await panel.screenshot({ path: test.info().outputPath('memory-page-limit.png') })
  } finally {
    await closeTestApplication(application)
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
    await fs.rm(directory, { recursive: true, force: true })
  }
})
