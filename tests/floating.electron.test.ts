import { test, expect, _electron as electron } from '@playwright/test'
import { closeTestApplication, waitForControlStatus } from './electron-fixture'
import type { ElectronApplication, Page } from '@playwright/test'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import http from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { observeNativeFocus, recordNativeFocus, sendNativeKeys } from './native-focus'

let application: ElectronApplication, chrome: Page, directory: string, server: http.Server, url: string
let imagePng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64')
let rpc = (method: string, args: Record<string, unknown> = {}) => chrome.evaluate(({ method, args }) => (window as any).bmux.command({ method, args }), { method, args })
let state = () => chrome.evaluate(() => (window as any).bmux.state())
let expectLinkMenu = () => expect.poll(() => application.evaluate(() => {
  let menu: Electron.Menu | undefined = (globalThis as any).floatingMenu
  return menu?.items.find(item => item.label === 'Open link in…')?.submenu?.items.map(item => item.label)
})).toEqual(['New window', 'Floating pane', 'Right pane', 'Bottom pane'])
let openLinkIn = async (destination: string) => {
  await expectLinkMenu()
  await application.evaluate((_, destination) => {
    let menu: Electron.Menu = (globalThis as any).floatingMenu
    let item = menu.items.find(item => item.label === 'Open link in…')!.submenu!.items.find(item => item.label === destination)!
    ;(globalThis as any).floatingMenu = undefined
    item.click()
  }, destination)
}
let frame = async (paneId: string) => {
  await expect.poll(() => application.context().pages().some(page => page.url().endsWith(`#float=${paneId}`))).toBe(true)
  let page = application.context().pages().find(page => page.url().endsWith(`#float=${paneId}`))!
  await expect(page.getByRole('textbox', { name: 'Address', exact: true })).toBeVisible()
  return page
}
let views = () => application.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().filter(window => window.isVisible()).map(window => ({ id: window.id, bounds: window.getContentBounds(), children: window.contentView.children.flatMap(view => 'webContents' in view ? [{ url: (view as Electron.WebContentsView).webContents.getURL(), bounds: view.getBounds(), visible: view.getVisible() }] : []) })))
let nativeMouse = async (events: { type: number; x: number; y: number }[]) => {
  // Quartz posts to the guest desktop, exercising native view hit testing.
  let script = `ObjC.import('CoreGraphics'); let events = ${JSON.stringify(events)}; events.forEach(e => { let event = $.CGEventCreateMouseEvent(null, e.type, $.CGPointMake(e.x, e.y), 0); $.CGEventPost(0, event); delay(0.08); });`
  await promisify(execFile)('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script])
}
let click = (x: number, y: number) => nativeMouse([{ type: 5, x, y }, { type: 1, x, y }, { type: 2, x, y }])
let drag = (x: number, y: number, dx: number, dy: number) => nativeMouse([{ type: 5, x, y }, { type: 1, x, y }, ...Array.from({ length: 8 }, (_, i) => ({ type: 6, x: x + dx * (i + 1) / 8, y: y + dy * (i + 1) / 8 })), { type: 2, x: x + dx, y: y + dy }])
let expectCoveredCorners = async (pageUrl: string, screenshotPath: string, insideColor = [0xd9, 0xe7, 0xee]) => {
  await expect(async () => {
    await promisify(execFile)('/usr/sbin/screencapture', ['-x', screenshotPath])
    let colors = await application.evaluate(({ BaseWindow, nativeImage, screen }, { pageUrl, screenshotPath }) => {
      let window = BaseWindow.getAllWindows().find(window => window.isVisible())!
      let page = window.contentView.children.find(view => 'webContents' in view && (view as Electron.WebContentsView).webContents.getURL() === pageUrl)!
      let bounds = page.getBounds(), origin = window.getContentBounds()
      let image = nativeImage.createFromPath(screenshotPath), size = image.getSize(), pixels = image.toBitmap()
      let display = screen.getPrimaryDisplay().bounds, scale = size.width / display.width
      let color = (x: number, y: number) => {
        let offset = (Math.floor((origin.y + bounds.y + y - display.y) * scale) * size.width + Math.floor((origin.x + bounds.x + x - display.x) * scale)) * 4
        return [pixels[offset + 2], pixels[offset + 1], pixels[offset]]
      }
      return {
        border: color(bounds.width / 2, -37),
        frameCorners: [[-3, -35], [bounds.width + 2, -35], [-3, bounds.height + 4], [bounds.width + 2, bounds.height + 4]].map(([x, y]) => color(x, y)),
        corners: [[0, 0], [bounds.width - 1, 0], [0, bounds.height / 2], [bounds.width - 1, bounds.height - 1]].map(([x, y]) => color(x, y)),
        well: [[-2, bounds.height / 2], [bounds.width + 1, bounds.height / 2], [bounds.width / 2, -3], [bounds.width / 2, bounds.height + 2]].map(([x, y]) => color(x, y)),
      }
    }, { pageUrl, screenshotPath })
    // The fixture textarea can reach the bottom left after resizing; sample clear page space halfway down.
    // A native scrollbar can cover either right corner with a gray track.
    expect(colors.corners[0]).toEqual(insideColor)
    expect(colors.corners[2]).toEqual(insideColor)
    for (let corner of [colors.corners[1], colors.corners[3]]) {
      if (corner.join(',') === insideColor.join(',')) continue
      expect(corner[0]).toBe(corner[1])
      expect(corner[1]).toBe(corner[2])
    }
    for (let color of colors.frameCorners) expect(color).toEqual(colors.border)
    expect([[0x62, 0x77, 0x66], [0x34, 0x3c, 0x48]]).toContainEqual(colors.border)
    for (let color of colors.well) expect(color).toEqual([0x11, 0x13, 0x18])
  }).toPass({ timeout: 5000 })
}
let launch = async () => {
  application = await electron.launch({ args: [process.cwd()], env: { ...process.env, BMUX_DATA_DIR: directory, BMUX_CONFIG: path.join(directory, 'config.yaml'), BMUX_BACKGROUND: '0' } })
  await observeNativeFocus(application)
  await expect.poll(async () => {
    for (let page of application.context().pages().filter(page => page.url().endsWith('/renderer/index.html'))) {
      if (await page.getByRole('contentinfo', { name: 'Browser status' }).count() !== 1) continue
      chrome = page
      return true
    }
    return false
  }).toBe(true)
  await expect.poll(async () => (await state()).model.clients.length).toBe(1)
}
test.beforeAll(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bmux-floating-'))
  await fs.writeFile(path.join(directory, 'config.yaml'), 'keyboard:\n  shortcuts:\n    Cmd+W: close-pane-or-window\nbrowser:\n  autoUpdateFilters: false\n')
  server = http.createServer((request, response) => {
    if (request.url === '/context-image.png') {
      response.setHeader('Content-Type', 'image/png')
      response.end(imagePng)
      return
    }
    response.setHeader('Content-Type', 'text/html')
    if (request.url === '/context-images') {
      response.end('<!doctype html><title>Image menu</title><style>img{width:80px;height:80px}a{display:block}</style><img id="plain-image" src="/context-image.png"><a href="/linked"><img id="linked-image" src="/context-image.png"></a><p id="plain-text">Plain text</p>')
      return
    }
    response.end(`<!doctype html><title>${request.url}</title><style>body{margin:0;height:2000px;background:#d9e7ee;font:20px sans-serif}button,a{display:block;margin:20px;padding:15px}</style><button id="counter" onclick="this.textContent=++window.count">0</button><a href="/linked">Open linked page</a><p id="lookup-text">dictionary text</p><textarea id="spelling" spellcheck="true"></textarea><article><div id="script-link">JavaScript-driven post</div></article><script>window.count=0;window.identity=Math.random();document.addEventListener('mousedown',()=>window.clicked=(window.clicked||0)+1);document.addEventListener('bmux:resolve-context-link',event=>{if(event.detail.target.closest('#script-link'))event.detail.url='/resolved-post'})</script>`)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve)); url = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  await launch()
  expect((await state()).configError).toBeNull()
})
test.afterEach(async ({}, info) => { await recordNativeFocus(application, info) })
test.afterAll(async () => {
  await closeTestApplication(application).catch(() => undefined)
  server?.closeAllConnections()
  if (server) await new Promise<void>(resolve => server.close(() => resolve()))
  if (directory) await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

test('floating pane agent controls follow the page, respect stacking and override the input lock', async ({}, info) => {
  let client = (await state()).model.clients[0]
  let tiled = await rpc('new-window', { session: client.sessionId, client: client.id })
  try {
    let pageUrl = `${url}/agent`
    let floating = await rpc('new-pane', { pane: tiled.panes[0].id, client: client.id, url: pageUrl })
    await rpc('activate-client', { client: client.id })
    await rpc('select-pane', { client: client.id, pane: floating.id })
    await rpc('wait', { tab: floating.id, selector: '#counter' })
    await frame(floating.id)
    let cli = async (...args: string[]) => {
      let { stdout } = await promisify(execFile)(process.execPath, [path.resolve('bin/bmux.mjs'), ...args], { env: { ...process.env, BMUX_DATA_DIR: directory, BMUX_AGENT_ID: 'floating-fixture' }, timeout: 15000 })
      let result = JSON.parse(stdout)
      expect(result.ok, result.error).toBe(true)
      return result.result
    }
    await waitForControlStatus(cli)
    expect((await cli('diagnostics', '--no-start')).pid).toBe(application.process().pid)
    await cli('dom', '-t', floating.id, '--no-start')
    await expect.poll(async () => (await state()).lockedAgentPanes).toContain(floating.id)
    let checkPosition = async () => {
      let { children } = (await views())[0]
      let page = children.find(view => view.visible && view.url === pageUrl)
      let overlay = children.find(view => view.visible && view.url.endsWith('#plugin-overlay'))
      if (!page || !overlay) return false
      let { x, y, width } = page.bounds
      return overlay.bounds.x + overlay.bounds.width === x + width - 12 && overlay.bounds.y === y + 12
    }
    await expect.poll(checkPosition).toBe(true)
    let dock = application.context().pages().find(page => page.url().endsWith('#plugin-overlay'))!
    let agent = dock.getByRole('tab', { name: 'Agent control', exact: true })
    await expect(agent).toBeVisible()
    let rect = { x: 95, y: 85, width: 480, height: 320, commit: true }
    await rpc('float.bounds', { pane: floating.id, ...rect })
    await expect.poll(checkPosition).toBe(true)
    let other = await rpc('new-pane', { pane: tiled.panes[0].id, client: client.id })
    let cover = await frame(other.id)
    await expect(cover.getByRole('textbox', { name: 'Address', exact: true })).toBeFocused()
    await rpc('float.bounds', { pane: other.id, ...rect })
    let onTop = async () => (await views())[0].children.filter(view => view.visible && (view.url.endsWith('#plugin-overlay') || view.url.endsWith(`#float=${other.id}`))).at(-1)?.url
    await expect.poll(onTop).toContain(`#float=${other.id}`)
    await rpc('select-pane', { client: client.id, pane: floating.id })
    await expect(cover.locator('[data-floating-pane]')).toHaveAttribute('data-focused', 'false')
    await expect.poll(onTop).toContain('#plugin-overlay')
    await cli('dom', '-t', floating.id, '--no-start')
    await expect(dock.getByRole('button', { name: 'Unlock page for 5 minutes', exact: true })).toBeVisible()
    let native = (await views())[0], button = native.children.find(view => view.visible && view.url.endsWith('#plugin-overlay'))!.bounds
    await promisify(execFile)('/usr/sbin/screencapture', ['-x', info.outputPath('floating-agent-locked.png')])
    await click(native.bounds.x + button.x + button.width - 17, native.bounds.y + button.y + button.height / 2)
    await expect.poll(async () => (await state()).lockedAgentPanes).not.toContain(floating.id)
    await expect(agent).toHaveAttribute('aria-selected', 'false')
    await dock.getByRole('button', { name: 'Lock page', exact: true }).click()
    await expect.poll(async () => (await state()).lockedAgentPanes).toContain(floating.id)
    await click(native.bounds.x + button.x + 17, native.bounds.y + button.y + button.height / 2)
    await expect(dock.getByRole('status')).toHaveText('Agent controlling · input locked')
    await promisify(execFile)('/usr/sbin/screencapture', ['-x', info.outputPath('floating-agent.png')])
    await dock.getByRole('button', { name: 'Allow page input (5 min)' }).click()
    await expect.poll(async () => (await state()).lockedAgentPanes).not.toContain(floating.id)
    await agent.click()
    await dock.getByRole('button', { name: 'Restore agent lock' }).click()
    await expect.poll(async () => (await state()).lockedAgentPanes).toContain(floating.id)
  } finally {
    await rpc('select-window', { client: client.id, window: client.windowId })
    await rpc('kill-window', { window: tiled.id, confirm: true })
  }
})

test('floating pane edge drag previews a split, cancels away from the edge and docks on release', async ({}, info) => {
  let client = (await state()).model.clients[0]
  let tiled = await rpc('new-window', { session: client.sessionId, client: client.id, url: `${url}/tiled` })
  try {
    let floating = await rpc('new-pane', { pane: tiled.panes[0].id, client: client.id, url: `${url}/edge` })
    await rpc('activate-client', { client: client.id })
    await rpc('select-pane', { client: client.id, pane: floating.id, focus: false })
    for (let pane of [tiled.panes[0], floating]) await rpc('wait', { tab: pane.id, selector: '#counter' })
    let identity = () => rpc('eval', { tab: floating.id, expression: 'window.identity' })
    let original = await identity()
    await rpc('float.bounds', { pane: floating.id, x: 120, y: 90, width: 480, height: 320, commit: true })
    let page = await frame(floating.id)
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(480)
    let hint = page.getByRole('status').filter({ hasText: 'Release to split' })
    let layout = async () => (await rpc('list-windows', { session: client.sessionId })).find((item: any) => item.id === tiled.id).layout
    let knob = (await page.getByRole('button', { name: 'Move floating pane' }).boundingBox())!
    let native = (await views())[0], rect = native.children.find(view => view.url.endsWith(`#float=${floating.id}`))!.bounds
    let x = native.bounds.x + rect.x + knob.x + knob.width / 2, y = native.bounds.y + rect.y + knob.y + knob.height / 2
    let left = native.bounds.x + 8, right = native.bounds.x + native.bounds.width - 8
    await nativeMouse([{ type: 5, x, y }, { type: 1, x, y }, { type: 6, x: left, y }])
    try {
      await expect(hint).toHaveText('Release to split left')
      await nativeMouse([{ type: 6, x, y }])
      await expect(hint).toHaveCount(0)
      await nativeMouse([{ type: 6, x: right, y }])
      await expect(hint).toHaveText('Release to split right')
      expect(await layout()).toEqual({ kind: 'pane', paneId: tiled.panes[0].id })
      await page.screenshot({ path: info.outputPath('floating-split-hint.png') })
    } finally { await nativeMouse([{ type: 2, x: right, y }]) }
    await expect.poll(layout).toMatchObject({ kind: 'split', axis: 'horizontal', first: { paneId: tiled.panes[0].id }, second: { paneId: floating.id } })
    await expect(chrome.locator(`[data-pane-id="${floating.id}"]`)).toBeVisible()
    await expect.poll(async () => (await views())[0].children.find(view => view.visible && view.url === `${url}/edge`)?.bounds.x).toBeGreaterThan(native.bounds.width * .45)
    expect(await identity()).toBe(original)
  } finally {
    await rpc('select-window', { client: client.id, window: client.windowId })
    await rpc('kill-window', { window: tiled.id, confirm: true })
  }
})

test('split and floating pane titles follow the page and the floating Vim label follows URL focus', async ({}, info) => {
  let client = (await state()).model.clients[0]
  let source = await rpc('new-window', { session: client.sessionId, client: client.id, url: `${url}/overview` })
  let first = source.panes[0].id, title = 'Project notes for the next release'
  let bar = (id: string) => chrome.locator(`[data-pane-id="${id}"]`).getByRole('group', { name: 'Pane address' })
  try {
    await rpc('activate-client', { client: client.id })
    await rpc('select-pane', { pane: first, client: client.id })
    await rpc('wait', { tab: first, selector: '#counter' })
    await expect(bar(first)).toBeVisible()
    await expect(bar(first).locator('[data-pane-title]')).toHaveCount(0)
    let second = await rpc('split-window', { pane: first, client: client.id, url: `${url}/notes` })
    await rpc('wait', { tab: second.id, selector: '#counter' })
    await rpc('eval', { tab: second.id, expression: `document.title = ${JSON.stringify(title)}` })
    await expect(bar(first).locator('[data-pane-title]')).toHaveText('/overview')
    let label = bar(second.id).locator('[data-pane-title]')
    await expect(label).toHaveText(title.slice(0, 17) + '…')
    await expect(label).toHaveAttribute('title', title)
    await expect(label).toHaveCSS('text-overflow', 'ellipsis')
    await chrome.screenshot({ path: info.outputPath('split-pane-titles.png') })
    await rpc('break-pane', { pane: second.id, floating: true, client: client.id })
    await rpc('float.bounds', { pane: second.id, x: 45, y: 60, width: 760, height: 340, commit: true })
    let floating = await frame(second.id)
    let address = floating.getByRole('textbox', { name: 'Address', exact: true })
    let mode = floating.getByLabel('URL editing mode')
    await expect(floating.locator('[data-pane-title]')).toHaveText(title.slice(0, 17) + '…')
    await expect(address).toHaveValue(`${url}/notes`)
    await expect(mode).toBeHidden()
    let idleAddress = await address.boundingBox()
    await rpc('focus-ui', { client: client.id, pane: second.id })
    await expect.poll(() => application.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())).toBe(floating.url())
    await address.click()
    await address.press('i')
    await expect(mode).toBeVisible()
    await expect(mode).toHaveText('INSERT>')
    expect(await address.boundingBox()).toEqual(idleAddress)
    await rpc('focus-page', { client: client.id })
    await expect.poll(() => application.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())).toBe(`${url}/notes`)
    await expect(mode).toBeHidden()
    await rpc('eval', { tab: second.id, expression: 'document.title = "Updated notes"' })
    await expect(floating.locator('[data-pane-title]')).toHaveText('Updated notes')
    await floating.locator('form').screenshot({ path: info.outputPath('floating-title.png') })
  } finally {
    await rpc('select-window', { client: client.id, window: client.windowId })
    await rpc('kill-window', { window: source.id, confirm: true })
  }
})

test('floating pane toolbar opens profile, extensions and page tools for its own pane', async ({}, info) => {
  let current = await state(), client = current.model.clients[0], tiled = client.paneId
  let floating = await rpc('new-pane', { pane: tiled, client: client.id, profile: 'bot', url: `${url}/toolbar` })
  await rpc('wait', { tab: floating.id, selector: '#counter' })
  let floatingFrame = await frame(floating.id)
  try {
    await rpc('settings.set', { key: 'showDarkModeButton', value: true })
    await rpc('float.bounds', { client: client.id, pane: floating.id, x: 80, y: 80, width: 320, height: 300, commit: true })
    await expect.poll(() => floatingFrame.evaluate(() => innerWidth)).toBe(320)
    let controls = ['Profile: bot', 'Extensions', 'Ad blocking', 'Dark mode', 'Close floating pane']
    for (let name of controls) {
      let button = floatingFrame.getByRole('button', { name, exact: true })
      await expect(button).toBeVisible()
      let bounds = await button.boundingBox()
      expect(bounds!.x).toBeGreaterThanOrEqual(0)
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(320)
    }
    expect(await floatingFrame.getByRole('textbox', { name: 'Address', exact: true }).evaluate(input => input.clientWidth)).toBeGreaterThan(20)
    await floatingFrame.screenshot({ path: info.outputPath('floating-toolbar-compact.png') })
    let open = async (button: string, dialog: string) => {
      await rpc('select-pane', { client: client.id, pane: tiled, focus: false })
      await expect.poll(async () => (await state()).model.clients.find((item: any) => item.id === client.id).paneId).toBe(tiled)
      await floatingFrame.getByRole('button', { name: button, exact: true }).click()
      let panel = chrome.getByRole('dialog', { name: dialog, exact: true })
      await expect(panel).toBeVisible()
      await expect.poll(async () => (await state()).model.clients.find((item: any) => item.id === client.id).paneId).toBe(floating.id)
      return panel
    }
    let profile = await open('Profile: bot', 'Profile')
    await profile.getByRole('tab', { name: 'Overview', exact: true }).click()
    await expect(profile.getByRole('combobox', { name: 'Profile for this pane', exact: true })).toHaveValue('profile_bot')
    await profile.getByRole('button', { name: 'Close', exact: true }).click()
    let extensions = await open('Extensions', 'Extensions')
    await extensions.getByRole('tab', { name: 'Chrome extensions', exact: true }).click()
    await expect(extensions.getByRole('region', { name: 'Profile extensions' })).toContainText('Profile: bot')
    await extensions.getByRole('button', { name: 'Close', exact: true }).click()
    let adblock = await open('Ad blocking', 'Ad blocking')
    await adblock.getByRole('combobox', { name: 'Apply to' }).selectOption('pane')
    await adblock.getByRole('switch', { name: 'Enabled' }).click()
    await expect(floatingFrame.getByRole('button', { name: 'Ad blocking', exact: true })).toHaveAttribute('data-enabled', 'false')
    expect((await state()).browserTools.tabs[tiled].adblock).toBe(true)
    await adblock.getByRole('button', { name: 'Close', exact: true }).click()
    let dark = await open('Dark mode', 'Dark mode')
    await dark.getByRole('switch', { name: 'Enabled' }).click()
    await expect(floatingFrame.getByRole('button', { name: 'Dark mode', exact: true })).toHaveAttribute('data-enabled', 'true')
    await dark.getByRole('button', { name: 'Close', exact: true }).click()
    await rpc('float.bounds', { client: client.id, pane: floating.id, x: 80, y: 80, width: 760, height: 400, commit: true })
    await expect.poll(() => floatingFrame.evaluate(() => innerWidth)).toBe(760)
    await expect(floatingFrame.getByRole('button', { name: 'Profile: bot', exact: true })).toBeVisible()
    await floatingFrame.screenshot({ path: info.outputPath('floating-toolbar.png') })
  } finally {
    await rpc('browser.set', { tab: floating.id, setting: 'darkMode', value: 'off', scope: 'profile' })
    await rpc('settings.set', { key: 'showDarkModeButton', value: false })
    await rpc('kill-pane', { pane: floating.id, confirm: true })
    await rpc('select-pane', { client: client.id, pane: tiled, focus: false })
  }
})

test('floating frame border stays visible around square composited pages after repainting', async ({}, info) => {
  let current = await state(), client = current.model.clients[0]
  let floating = await rpc('new-pane', { pane: client.paneId, client: client.id })
  let floatingFrame = await frame(floating.id)
  let address = floatingFrame.getByRole('textbox', { name: 'Address', exact: true })
  await address.fill(`${url}/composited`); await address.press('Enter')
  await rpc('wait', { tab: floating.id, selector: '#counter' })
  let paint = () => rpc('eval', { tab: floating.id, expression: `(() => {
    let canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:2147483647;transform:translateZ(0)';
    document.body.append(canvas);
    let gl = canvas.getContext('webgl');
    if (!gl) throw new Error('WebGL unavailable');
    let draw = () => { gl.clearColor(1, 0, 1, 1); gl.clear(gl.COLOR_BUFFER_BIT); requestAnimationFrame(draw) };
    draw();
    return true;
  })()` })
  await paint()
  await rpc('activate-client', { client: client.id })
  await expectCoveredCorners(`${url}/composited`, info.outputPath('floating-webgl.png'), [255, 0, 255])
  await rpc('float.bounds', { client: client.id, pane: floating.id, x: 150, y: 100, width: 530, height: 360, commit: true })
  await rpc('client.overlay', { client: client.id, visible: true })
  await expect.poll(async () => !!(await state()).snapshots[floating.id]).toBe(true)
  await expect(floatingFrame.locator('img')).toBeVisible()
  await rpc('client.overlay', { client: client.id, visible: false })
  await expect(floatingFrame.locator('img')).toBeHidden()
  await expectCoveredCorners(`${url}/composited`, info.outputPath('floating-webgl-resized.png'), [255, 0, 255])
  await rpc('reload', { tab: floating.id })
  await rpc('wait', { tab: floating.id, selector: '#counter' })
  await paint()
  await expectCoveredCorners(`${url}/composited`, info.outputPath('floating-webgl-reloaded.png'), [255, 0, 255])
  let otherOrigin = url.replace('127.0.0.1', 'localhost')
  await rpc('navigate', { tab: floating.id, url: `${otherOrigin}/composited` })
  await rpc('wait', { tab: floating.id, selector: '#counter' })
  await paint()
  await expectCoveredCorners(`${otherOrigin}/composited`, info.outputPath('floating-webgl-new-origin.png'), [255, 0, 255])
  await rpc('kill-pane', { pane: floating.id, confirm: true })
})

for (let axis of ['horizontal', 'vertical']) test(`dragging a ${axis} split resizes both live pages before release`, async () => {
  let client = (await state()).model.clients[0]
  let urls = [`${url}/first-${axis}`, `${url}/second-${axis}`]
  let tiled = await rpc('new-window', { session: client.sessionId, client: client.id, url: urls[0] })
  try {
    let first = tiled.panes[0], second = await rpc('split-window', { pane: first.id, axis, url: urls[1] })
    await rpc('activate-client', { client: client.id })
    await rpc('select-pane', { client: client.id, pane: first.id })
    for (let pane of [first, second]) await rpc('wait', { tab: pane.id, selector: '#counter' })
    let gutter = chrome.getByRole('separator', { name: 'Resize split' })
    await expect(gutter).toBeVisible()
    let horizontal = axis === 'horizontal'
    let dimension: 'width' | 'height' = horizontal ? 'width' : 'height'
    let sizes = async () => {
      let { children } = (await views())[0]
      return urls.map(url => children.find(view => view.visible && view.url === url)?.bounds[dimension] ?? 0)
    }
    await expect.poll(async () => Math.min(...(await sizes()))).toBeGreaterThan(100)
    let [a, b] = await sizes()
    let bounds = (await views())[0].bounds, handle = (await gutter.boundingBox())!
    let x = bounds.x + Math.floor(handle.x + handle.width / 2), y = bounds.y + Math.floor(handle.y + handle.height / 2)
    let target = { x: x + (horizontal ? 80 : 0), y: y + (horizontal ? 0 : 80) }
    let resized = async () => {
      let [first, second] = await sizes()
      return Math.abs(first - a - 80) <= 1 && Math.abs(second - b + 80) <= 1
    }
    let layout = async () => (await rpc('list-windows', { session: client.sessionId })).find((item: any) => item.id === tiled.id).layout
    await nativeMouse([{ type: 5, x, y }, { type: 1, x, y }, { type: 6, ...target }])
    try {
      await expect.poll(resized).toBe(true)
      await rpc('rename-window', { window: tiled.id, name: 'during-drag' })
      await expect(chrome.locator(`[data-window-id="${tiled.id}"]`)).toHaveAttribute('title', 'during-drag')
      expect((await layout()).ratio).toBe(.5)
      expect(await resized()).toBe(true)
    } finally { await nativeMouse([{ type: 2, ...target }]) }
    await expect.poll(async () => (await layout()).ratio).toBeGreaterThan(.5)
    await expect.poll(resized).toBe(true)
  } finally {
    await rpc('select-window', { client: client.id, window: client.windowId })
    await rpc('kill-window', { window: tiled.id, confirm: true })
  }
})

test('floating panes preserve live pages, stack, drag, resize, dock and restore', async ({}, info) => {
  test.setTimeout(180_000)
  let initial = await state(), client = initial.model.clients[0], window = initial.model.sessions[0].windows[0], tiled = window.panes[0]
  await chrome.getByRole('button', { name: 'Address', exact: true }).click()
  let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
  await address.fill(`${url}/tiled`); await address.press('Enter')
  await rpc('wait', { tab: tiled.id, selector: '#counter' })
  let right = await rpc('split-window', { pane: tiled.id, url: `${url}/right` })
  await rpc('wait', { tab: right.id, selector: '#counter' })
  let identity = await rpc('eval', { tab: right.id, expression: 'window.identity' })
  let systemWindows = await application.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length)
  await rpc('break-pane', { pane: right.id, floating: true, client: client.id })
  await rpc('float.bounds', { pane: right.id, x: 80, y: 60, width: 620, height: 380, commit: true })
  let firstFrame = await frame(right.id)
  await expect.poll(() => firstFrame.evaluate(() => innerWidth)).toBe(620)
  let knobControl = firstFrame.getByRole('button', { name: 'Move floating pane' })
  let knob = await knobControl.boundingBox()
  let backButton = await firstFrame.getByRole('button', { name: 'Back' }).boundingBox()
  let reloadButton = await firstFrame.getByRole('button', { name: 'Reload' }).boundingBox()
  let floatingAddressBox = await firstFrame.getByRole('textbox', { name: 'Address', exact: true }).boundingBox()
  let dragSpace = await firstFrame.locator('[data-drag-space]').boundingBox()
  let closeButton = await firstFrame.getByRole('button', { name: 'Close floating pane' }).boundingBox()
  expect(knob!.y + knob!.height / 2).toBe(floatingAddressBox!.y + floatingAddressBox!.height / 2)
  expect(closeButton!.y + closeButton!.height / 2).toBe(floatingAddressBox!.y + floatingAddressBox!.height / 2)
  expect([knob, backButton, reloadButton, closeButton].map(box => [box?.width, box?.height])).toEqual(Array(4).fill([30, 30]))
  let knobBackground = await knobControl.evaluate(element => getComputedStyle(element).backgroundColor)
  await knobControl.hover()
  expect(await knobControl.evaluate(element => getComputedStyle(element).backgroundColor)).toBe(knobBackground)
  expect(dragSpace!.width).toBeGreaterThanOrEqual(40)
  let textWidth = await firstFrame.getByRole('textbox', { name: 'Address', exact: true }).evaluate(element => {
    let input = element as HTMLInputElement, canvas = document.createElement('canvas'), context = canvas.getContext('2d')!
    context.font = getComputedStyle(input).font
    return context.measureText(input.value).width
  })
  let paneIdBox = await firstFrame.getByTitle(`Pane ID: ${right.id}`, { exact: true }).boundingBox()
  expect(dragSpace!.x - floatingAddressBox!.x - textWidth - paneIdBox!.width).toBeLessThan(12)
  expect(await firstFrame.locator('header').count()).toBe(0)
  expect(await rpc('eval', { tab: right.id, expression: 'window.identity' })).toBe(identity)
  expect(await application.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length)).toBe(systemWindows)
  await rpc('activate-client', { client: client.id })
  let before = (await views())[0], rect = before.children.find(view => view.url.endsWith(`#float=${right.id}`))!.bounds
  await expect.poll(async () => (await views())[0].children.find(view => view.url === `${url}/right`)?.bounds).toEqual({ x: rect.x + 6, y: rect.y + 38, width: rect.width - 12, height: rect.height - 46 })
  await drag(before.bounds.x + rect.x + dragSpace!.x + 2, before.bounds.y + rect.y + dragSpace!.y + dragSpace!.height / 2, 180, 100)
  await expect.poll(async () => (await state()).model.sessions[0].windows[0].floating[0].x).toBe(rect.x + 180)
  let moved = (await views())[0].children.find(view => view.url.endsWith(`#float=${right.id}`))!.bounds
  let above = await firstFrame.locator('[data-drag-above]').boundingBox()
  await drag(before.bounds.x + moved.x + above!.x + 10, before.bounds.y + moved.y + above!.y + above!.height / 2, 20, 10)
  await expect.poll(async () => (await state()).model.sessions[0].windows[0].floating[0].x).toBe(moved.x + 20)
  moved = (await views())[0].children.find(view => view.url.endsWith(`#float=${right.id}`))!.bounds
  let resizeHandle = await firstFrame.locator('[data-edge="se"]').boundingBox()
  let resizeX = resizeHandle!.x + resizeHandle!.width / 2, resizeY = resizeHandle!.y + resizeHandle!.height / 2
  await firstFrame.mouse.move(resizeX, resizeY)
  await firstFrame.mouse.down()
  await firstFrame.mouse.move(resizeX - 100, resizeY - 80, { steps: 8 })
  await firstFrame.mouse.up()
  await expect.poll(async () => (await state()).model.sessions[0].windows[0].floating[0].width).toBe(moved.width - 100)
  await expectCoveredCorners(`${url}/right`, info.outputPath('floating-resized-corners.png'))

  let second = await rpc('new-pane', { pane: tiled.id, client: client.id })
  let secondFrame = await frame(second.id)
  let floatingAddress = secondFrame.getByRole('textbox', { name: 'Address', exact: true })
  await floatingAddress.fill(`${url}/float`); await floatingAddress.press('Enter')
  await rpc('wait', { tab: second.id, selector: '#counter' })
  await expect.poll(async () => (await views())[0].children.some(view => view.url === `${url}/float` && view.bounds.width > 300)).toBe(true)
  let native = (await views())[0]
  let page = native.children.find(view => view.url === `${url}/float`)!
  await click(native.bounds.x + page.bounds.x + 45, native.bounds.y + page.bounds.y + 40)
  await expect.poll(() => rpc('eval', { tab: second.id, expression: 'window.count' })).toBe(1)
  expect(await rpc('eval', { tab: tiled.id, expression: 'window.count' })).toBe(0)
  await rpc('select-pane', { client: client.id, pane: right.id })
  await expect.poll(async () => (await views())[0].children.filter(view => [url + '/right', url + '/float'].includes(view.url)).at(-1)?.url).toBe(url + '/right')
  await firstFrame.screenshot({ path: info.outputPath('floating-frame.png') })
  await promisify(execFile)('/usr/sbin/screencapture', ['-x', info.outputPath('floating-desktop.png')])
  await expectCoveredCorners(`${url}/right`, info.outputPath('floating-stacked-corners.png'))
  let link = await application.context().pages().find(page => page.url() === `${url}/right`)!.locator('a').boundingBox()
  let hoveredWindow = (await views())[0], hoveredPage = hoveredWindow.children.find(view => view.url === `${url}/right`)!
  await nativeMouse([{ type: 5, x: hoveredWindow.bounds.x + hoveredPage.bounds.x + link!.x + 10, y: hoveredWindow.bounds.y + hoveredPage.bounds.y + link!.y + 10 }])
  await expect.poll(async () => (await views())[0].children.some(view => view.url.endsWith('#link-preview') && view.visible)).toBe(true)
  await expectCoveredCorners(`${url}/right`, info.outputPath('floating-link-preview-corners.png'))
  await nativeMouse([{ type: 5, x: hoveredWindow.bounds.x + 5, y: hoveredWindow.bounds.y + 5 }])

  await rpc('toggle-pane-zoom', { client: client.id })
  await expect.poll(async () => (await views())[0].children.filter(view => view.visible && view.url.startsWith(url)).map(view => view.url)).toEqual([url + '/right'])
  await rpc('toggle-pane-zoom', { client: client.id })
  await frame(right.id)
  await rpc('client.overlay', { client: client.id, visible: true })
  expect((await views())[0].children.filter(view => view.visible && (view.url.startsWith(url) || view.url.includes('#float=')))).toHaveLength(0)
  await rpc('client.overlay', { client: client.id, visible: false })
  await rpc('join-pane', { pane: right.id, client: client.id })
  expect(await rpc('eval', { tab: right.id, expression: 'window.identity' })).toBe(identity)
  let saved = (await state()).model.sessions[0].windows[0].floating
  expect(saved).toHaveLength(1)
  await rpc('save-layout', { window: window.id, name: 'floats' })
  await closeTestApplication(application)
  await launch()
  expect((await state()).model.sessions[0].windows[0].floating).toEqual(saved)
  await frame(second.id)
  let destination = await rpc('new-window', { session: initial.model.sessions[0].id, name: 'destination' })
  await rpc('move-pane', { pane: second.id, window: destination.id })
  let after = await state()
  expect(after.model.sessions[0].windows.find((item: any) => item.id === destination.id).panes.some((pane: any) => pane.id === second.id)).toBe(true)
  expect(after.model.sessions[0].windows[0].floating).toHaveLength(0)
})

test('configured Command+W closes a selected float before its window', async () => {
  let current = await state(), client = current.model.clients[0]
  let session = await rpc('new-session', { name: 'close-floating', profile: 'bot' })
  await rpc('switch-client', { client: client.id, session: session.id })
  let window = session.windows[0], tiled = window.panes[0]
  await rpc('navigate', { pane: tiled.id, url: `${url}/close-tiled` })
  let floating = await rpc('new-pane', { pane: tiled.id, client: client.id, url: `${url}/close-floating` })
  await frame(floating.id)
  await rpc('wait', { pane: floating.id, selector: '#counter' })
  await rpc('activate-client', { client: client.id })
  await rpc('select-pane', { client: client.id, pane: floating.id })
  await rpc('focus-page', { client: client.id })
  await expect.poll(() => application.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())).toBe(`${url}/close-floating`)
  await sendNativeKeys(application, [{ keyCode: 'w', modifiers: ['meta'] }])
  await expect.poll(async () => (await rpc('list-windows', { session: session.id }))[0].panes.some((pane: { id: string }) => pane.id === floating.id)).toBe(false)
  expect((await rpc('list-windows', { session: session.id }))[0].id).toBe(window.id)
  await rpc('select-pane', { client: client.id, pane: tiled.id })
  await rpc('focus-page', { client: client.id })
  await expect.poll(() => application.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())).toBe(`${url}/close-tiled`)
  await sendNativeKeys(application, [{ keyCode: 'w', modifiers: ['meta'] }])
  await expect.poll(async () => (await rpc('list-sessions')).some((item: { id: string }) => item.id === session.id)).toBe(false)
})

test('page context menu opens links in a window, float or adjacent split using the source profile', async () => {
  let client = (await state()).model.clients[0]
  let source = await rpc('new-window', { session: client.sessionId, client: client.id, profile: 'bot', url: `${url}/link-menu` })
  let pane = source.panes[0]
  await rpc('activate-client', { client: client.id })
  await rpc('select-pane', { pane: pane.id, client: client.id })
  await rpc('wait', { pane: pane.id, selector: 'a' })
  // Observe the native menu, then invoke the actual menu item's click handler.
  await application.evaluate(({ Menu }) => {
    let build = Menu.buildFromTemplate
    ;(globalThis as any).restoreFloatingMenu = () => { Menu.buildFromTemplate = build }
    Menu.buildFromTemplate = template => {
      let menu = build(template)
      ;(globalThis as any).floatingMenu = menu
      menu.popup = () => undefined
      return menu
    }
  })
  try {
    let page = application.context().pages().find(page => page.url() === `${url}/link-menu`)!
    for (let destination of ['New window', 'Floating pane', 'Right pane', 'Bottom pane']) {
      await expect.poll(async () => (await views())[0].children.some(view => view.visible && view.url === page.url())).toBe(true)
      await page.locator('a').click({ button: 'right' })
      await openLinkIn(destination)
      await expect.poll(async () => (await state()).model.clients[0].paneId).not.toBe(pane.id)
      let current = await state(), selected = current.model.clients[0]
      let window = current.model.sessions.flatMap((session: any) => session.windows).find((item: any) => item.id === selected.windowId)
      let added = window.panes.find((item: any) => item.id === selected.paneId)
      expect(added).toMatchObject({ profileId: pane.profileId, url: `${url}/linked` })
      expect(current.lockedAgentPanes).not.toContain(added.id)
      expect(window.id !== source.id).toBe(destination === 'New window')
      if (destination === 'Floating pane') expect(window.floating).toMatchObject([{ paneId: added.id }])
      if (destination === 'Right pane' || destination === 'Bottom pane') {
        expect(window.layout).toMatchObject({ axis: destination === 'Right pane' ? 'horizontal' : 'vertical', first: { paneId: pane.id }, second: { paneId: added.id } })
      }
      await rpc('wait', { tab: added.id, selector: '#counter' })
      await rpc('select-pane', { client: client.id, pane: pane.id })
      await rpc('focus-page', { client: client.id })
      await expect.poll(() => application.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())).toBe(page.url())
      await rpc('kill-pane', { pane: added.id, confirm: true })
      await expect(page).toHaveURL(`${url}/link-menu`)
    }
  } finally {
    await application.evaluate(() => (globalThis as any).restoreFloatingMenu())
    await rpc('select-window', { client: client.id, window: client.windowId })
    await rpc('kill-window', { window: source.id, confirm: true })
  }
})

test('page context menu copies and saves plain and linked images', async () => {
  let current = await state(), client = current.model.clients[0], pane = current.model.sessions[0].windows[0].panes[0]
  await rpc('select-pane', { client: client.id, pane: pane.id })
  await chrome.locator(`[data-pane-id="${pane.id}"]`).getByRole('button', { name: 'Address', exact: true }).click()
  let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
  await address.fill(`${url}/context-images`); await address.press('Enter')
  await rpc('wait', { tab: pane.id, selector: '#plain-image' })
  let page = application.context().pages().find(page => page.url() === `${url}/context-images`)!
  await expect.poll(() => page.locator('img').evaluateAll(images => images.every(image => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth === 1))).toBe(true)
  await application.evaluate(({ Menu, app }, directory) => {
    let build = Menu.buildFromTemplate, downloads = app.getPath('downloads')
    app.setPath('downloads', directory)
    ;(globalThis as any).restoreImageMenu = () => { Menu.buildFromTemplate = build; app.setPath('downloads', downloads) }
    Menu.buildFromTemplate = template => {
      let menu = build(template)
      ;(globalThis as any).imageMenu = menu
      menu.popup = () => undefined
      return menu
    }
  }, directory)
  try {
    for (let selector of ['#plain-image', '#linked-image']) {
      await application.evaluate(({ clipboard }) => { clipboard.clear(); (globalThis as any).imageMenu = undefined })
      await page.locator(selector).click({ button: 'right' })
      await expect.poll(() => application.evaluate(() => (globalThis as any).imageMenu?.items.some((item: any) => item.label === 'Copy image'))).toBe(true)
      let items = await application.evaluate(() => (globalThis as any).imageMenu.items.map((item: any) => ({ label: item.label, type: item.type, enabled: item.enabled })))
      let copyIndex = items.findIndex((item: any) => item.label === 'Copy image')
      expect(items[copyIndex - 1].type).toBe('separator')
      expect(items.slice(copyIndex)).toEqual([
        { label: 'Copy image', type: 'normal', enabled: true },
        { label: 'Copy image address', type: 'normal', enabled: true },
        { label: 'Save image', type: 'normal', enabled: true },
      ])
      expect(items.some((item: any) => item.label === 'Open link')).toBe(selector === '#linked-image')
      await application.evaluate(() => (globalThis as any).imageMenu.items.find((item: any) => item.label === 'Copy image').click())
      await expect.poll(() => application.evaluate(async ({ clipboard, nativeImage }) => {
        let item = (await clipboard.read()).find(item => item.types.includes('image/png'))
        if (!item) return undefined
        let blob = await item.getType('image/png') as Blob
        return nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer())).getSize()
      })).toEqual({ width: 1, height: 1 })
      await application.evaluate(() => (globalThis as any).imageMenu.items.find((item: any) => item.label === 'Copy image address').click())
      await expect.poll(() => application.evaluate(({ clipboard }) => clipboard.readText())).toBe(`${url}/context-image.png`)
      await application.evaluate(() => (globalThis as any).imageMenu.items.find((item: any) => item.label === 'Save image').click())
      let name = selector === '#plain-image' ? 'context-image.png' : 'context-image (1).png'
      await expect.poll(async () => ((await rpc('downloads')) as any[]).find(item => item.name === name)?.state).toBe('completed')
      expect(await fs.readFile(path.join(directory, name))).toEqual(imagePng)
      expect(page.url()).toBe(`${url}/context-images`)
    }
    await application.evaluate(() => { (globalThis as any).imageMenu = undefined })
    await page.locator('#plain-text').click({ button: 'right' })
    await expect.poll(() => application.evaluate(() => !!(globalThis as any).imageMenu)).toBe(true)
    expect(await application.evaluate(() => (globalThis as any).imageMenu.items.some((item: any) => ['Copy image', 'Copy image address', 'Save image'].includes(item.label)))).toBe(false)
  } finally { await application.evaluate(() => (globalThis as any).restoreImageMenu()) }
})

test('page context menu replaces a misspelled word', async () => {
  let current = await state(), client = current.model.clients[0], pane = current.model.sessions[0].windows[0].panes[0]
  await rpc('select-pane', { client: client.id, pane: pane.id })
  await rpc('navigate', { tab: pane.id, url: `${url}/spelling` })
  await rpc('wait', { tab: pane.id, selector: '#spelling' })
  let page = application.context().pages().find(page => page.url() === `${url}/spelling`)!
  let spelling = page.locator('#spelling')
  await spelling.click()
  await spelling.pressSequentially('recieve ', { delay: 30 })
  await application.evaluate(({ Menu }) => {
    let build = Menu.buildFromTemplate
    ;(globalThis as any).restoreSpellingMenu = () => { Menu.buildFromTemplate = build }
    Menu.buildFromTemplate = template => {
      let menu = build(template)
      ;(globalThis as any).spellingMenu = menu
      menu.popup = () => undefined
      return menu
    }
  })
  try {
    await expect(async () => {
      await spelling.click({ button: 'right', position: { x: 28, y: 12 } })
      let labels = await application.evaluate(() => (globalThis as any).spellingMenu?.items.map((item: any) => item.label) ?? [])
      expect(labels).toContain('receive')
      expect(labels).toContain('Add to dictionary')
    }).toPass({ timeout: 10000 })
    await application.evaluate(() => (globalThis as any).spellingMenu.items.find((item: any) => item.label === 'receive').click())
    await expect(spelling).toHaveValue('receive ')
  } finally { await application.evaluate(() => (globalThis as any).restoreSpellingMenu()) }
})

test('selected page text offers macOS Look Up on plain text and links', async () => {
  let current = await state(), client = current.model.clients[0], pane = current.model.sessions[0].windows[0].panes[0]
  await rpc('select-pane', { client: client.id, pane: pane.id })
  await rpc('navigate', { tab: pane.id, url: `${url}/lookup` })
  await rpc('wait', { tab: pane.id, selector: '#lookup-text' })
  let page = application.context().pages().find(page => page.url() === `${url}/lookup`)!
  await application.evaluate(({ Menu, webContents }, pageUrl) => {
    let build = Menu.buildFromTemplate
    let contents = webContents.getAllWebContents().find(item => item.getURL() === pageUrl)!
    let lookUp = contents.showDefinitionForSelection
    ;(globalThis as any).lookUpCalls = 0
    ;(globalThis as any).restoreLookUpMenu = () => { Menu.buildFromTemplate = build; contents.showDefinitionForSelection = lookUp }
    contents.showDefinitionForSelection = () => { (globalThis as any).lookUpCalls++ }
    Menu.buildFromTemplate = template => {
      let menu = build(template)
      ;(globalThis as any).lookUpMenu = menu
      menu.popup = () => undefined
      return menu
    }
  }, `${url}/lookup`)
  let select = (selector: string, word: string) => page.locator(selector).evaluate((element, word) => {
    let range = document.createRange()
    range.setStart(element.firstChild!, element.textContent!.indexOf(word))
    range.setEnd(element.firstChild!, element.textContent!.indexOf(word) + word.length)
    window.getSelection()!.removeAllRanges()
    window.getSelection()!.addRange(range)
  }, word)
  try {
    await select('#lookup-text', 'dictionary')
    await page.locator('#lookup-text').click({ button: 'right', position: { x: 35, y: 12 } })
    await expect.poll(() => application.evaluate(() => (globalThis as any).lookUpMenu?.items.some((item: any) => item.label === 'Look Up'))).toBe(true)
    await application.evaluate(() => (globalThis as any).lookUpMenu.items.find((item: any) => item.label === 'Look Up').click())
    expect(await application.evaluate(() => (globalThis as any).lookUpCalls)).toBe(1)

    await select('a', 'Open')
    await application.evaluate(() => { (globalThis as any).lookUpMenu = undefined })
    await page.locator('a').click({ button: 'right', position: { x: 35, y: 22 } })
    await expect.poll(() => application.evaluate(() => (globalThis as any).lookUpMenu?.items.some((item: any) => item.label === 'Look Up'))).toBe(true)
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('Open')
    let labels = await application.evaluate(() => (globalThis as any).lookUpMenu.items.map((item: any) => item.label))
    expect(labels).toContain('Open link')
  } finally { await application.evaluate(() => (globalThis as any).restoreLookUpMenu()) }
})

test('selected page text translates in a floating pane without pane controls or changing the source window', async () => {
  let current = await state(), client = current.model.clients[0]
  let session = await rpc('new-session', { name: 'translate-selection', profile: 'bot' })
  let source = session.windows[0]
  let pane = source.panes[0]
  await rpc('select-window', { client: client.id, window: source.id })
  await rpc('activate-client', { client: client.id })
  let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
  await chrome.locator(`[data-pane-id="${pane.id}"]`).getByRole('button', { name: 'Address', exact: true }).or(address).click()
  await address.fill(`${url}/translate-selection`); await address.press('Enter')
  await rpc('wait', { tab: pane.id, selector: '#lookup-text' })
  let page = application.context().pages().find(page => page.url() === `${url}/translate-selection`)!
  let text = 'Tere & head päeva? #1 + 你好'
  let multiline = `${text}\nTeine rida`
  await page.locator('#lookup-text').evaluate((element, text) => { element.textContent = text; (element as HTMLElement).style.minHeight = '24px' }, text)
  await page.locator('a').evaluate((element, text) => { element.textContent = text }, text)
  await page.locator('#spelling').fill(multiline)
  await page.evaluate(src => { let frame = document.createElement('iframe'); frame.src = src; document.body.append(frame) }, `${url}/translate-frame`)
  let iframeText = page.frameLocator('iframe').locator('#lookup-text')
  await expect(iframeText).toHaveText('dictionary text')
  await application.context().route('https://translate.google.com/**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Translation fixture</title><h1>Translation fixture</h1>' }))
  await application.evaluate(({ Menu }) => {
    let build = Menu.buildFromTemplate
    ;(globalThis as any).restoreTranslateMenu = () => { Menu.buildFromTemplate = build }
    Menu.buildFromTemplate = template => {
      let menu = build(template)
      ;(globalThis as any).translateMenu = menu
      menu.popup = () => undefined
      return menu
    }
  })
  try {
    for (let [selected, expected] of [[page.locator('#lookup-text'), text], [page.locator('a'), text], [page.locator('#spelling'), multiline], [iframeText, 'dictionary text']] as const) {
      await expect.poll(async () => (await views()).flatMap(window => window.children).some(view => view.url === `${url}/translate-selection` && view.visible)).toBe(true)
      await selected.evaluate(element => {
        if (element instanceof HTMLTextAreaElement) { element.focus(); element.select(); return }
        let range = document.createRange()
        range.selectNodeContents(element)
        window.getSelection()!.removeAllRanges()
        window.getSelection()!.addRange(range)
      })
      await application.evaluate(() => { (globalThis as any).translateMenu = undefined })
      await selected.click({ button: 'right', position: { x: 10, y: 12 } })
      await expect.poll(() => application.evaluate(() => (globalThis as any).translateMenu?.items.some((item: any) => item.label === 'Translate'))).toBe(true)
      let labels = await application.evaluate(() => (globalThis as any).translateMenu.items.map((item: any) => item.label))
      expect(labels).not.toContain('Close Pane')
      expect(labels).not.toContain('Float Pane')
      expect(labels).not.toContain('Keep Page Loaded')
      expect(labels).toContain('Copy')
      await application.evaluate(() => {
        let action = (globalThis as any).translateMenu.items.find((item: any) => item.label === 'Translate').click
        ;(globalThis as any).translateLastAction = action
        action()
      })
      await expect.poll(() => application.context().pages().some(page => page.url().startsWith('https://translate.google.com/'))).toBe(true)
      let translation = application.context().pages().find(page => page.url().startsWith('https://translate.google.com/'))!
      let destination = new URL(translation.url())
      expect(destination.origin).toBe('https://translate.google.com')
      expect(Object.fromEntries(destination.searchParams)).toEqual({ sl: 'auto', tl: 'en', text: expected, op: 'translate' })
      await expect(translation.locator('h1')).toHaveText('Translation fixture')
      let after = await state()
      let window = after.model.sessions.find((item: any) => item.id === session.id).windows[0]
      let translated = window.panes.find((item: any) => item.id !== pane.id)
      expect(window.floating.map((item: any) => item.paneId)).toEqual([translated.id])
      expect(translated.profileId).toBe(pane.profileId)
      expect(after.model.sessions.find((item: any) => item.id === session.id).windows).toHaveLength(1)
      expect(after.model.clients.find((item: any) => item.id === client.id).windowId).toBe(source.id)
      expect(after.model.clients.find((item: any) => item.id === client.id).paneId).toBe(translated.id)
      expect(await rpc('eval', { tab: pane.id, expression: 'location.href' })).toBe(`${url}/translate-selection`)
      let floatingFrame = await frame(translated.id)
      await expect(floatingFrame.getByRole('textbox', { name: 'Address', exact: true })).toHaveValue(destination.href)
      await expect.poll(async () => (await views()).flatMap(window => window.children).some(view => view.url === destination.href && view.visible && view.bounds.width > 100 && view.bounds.height > 100)).toBe(true)
      expect(await application.evaluate(({ webContents }, urls) => {
        let all = webContents.getAllWebContents()
        return all.find(contents => contents.getURL() === urls.destination)!.session === all.find(contents => contents.getURL() === urls.source)!.session
      }, { destination: destination.href, source: `${url}/translate-selection` })).toBe(true)
      expect(await application.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().filter(window => window.isVisible()).length)).toBe(1)
      await translation.screenshot({ path: path.resolve('artifacts/translation-floating.png') })
      await promisify(execFile)('/usr/sbin/screencapture', ['-x', path.resolve('artifacts/translation-floating-desktop.png')])
      await rpc('kill-pane', { pane: translated.id, confirm: true })
      await expect.poll(() => translation.isClosed()).toBe(true)
      await rpc('select-pane', { client: client.id, pane: pane.id })
      await rpc('activate-client', { client: client.id })
    }
    for (let empty of ['', '   ']) {
      await page.locator('#lookup-text').evaluate((element, text) => {
        element.textContent = text
        let range = document.createRange()
        range.selectNodeContents(element)
        window.getSelection()!.removeAllRanges()
        window.getSelection()!.addRange(range)
      }, empty)
      await application.evaluate(() => { (globalThis as any).translateMenu = undefined })
      await page.locator('#lookup-text').click({ button: 'right', position: { x: 10, y: 12 } })
      await expect.poll(() => application.evaluate(() => !!(globalThis as any).translateMenu)).toBe(true)
      expect(await application.evaluate(() => (globalThis as any).translateMenu.items.some((item: any) => item.label === 'Translate'))).toBe(false)
      let labels = await application.evaluate(() => (globalThis as any).translateMenu.items.map((item: any) => item.label))
      expect(labels).toContain('Close Pane')
      expect(labels).not.toContain('Keep Page Loaded')
    }
    await application.evaluate(() => (globalThis as any).translateLastAction())
    await expect.poll(async () => (await views()).flatMap(window => window.children).some(view => view.url.startsWith('https://translate.google.com/') && view.visible)).toBe(true)
  } finally {
    await application.evaluate(() => (globalThis as any).restoreTranslateMenu())
    await application.context().unroute('https://translate.google.com/**')
    await rpc('select-window', { client: client.id, window: current.model.clients[0].windowId })
    await rpc('kill-session', { session: session.id, confirm: true })
    await expect.poll(() => application.context().pages().some(page => page.url().startsWith('https://translate.google.com/'))).toBe(false)
  }
})

test('reopens a closed float at its remembered position and adapts after window resizing', async () => {
  let current = await state(), client = current.model.clients[0], session = current.model.sessions.find((item: any) => item.id === client.sessionId)
  let originalWindowId = client.windowId
  let memoryWindow = await rpc('new-window', { session: session.id, name: 'floating-memory' })
  await rpc('select-window', { client: client.id, window: memoryWindow.id })
  let tiled = (await state()).model.sessions.flatMap((item: any) => item.windows).find((item: any) => item.id === memoryWindow.id).panes[0]
  let first = await rpc('new-pane', { pane: tiled.id, client: client.id })
  await frame(first.id)
  let before = (await state()).model.clients.find((item: any) => item.id === client.id)
  let remembered = { x: 500, y: 260, width: 420, height: 310 }
  await rpc('float.bounds', { client: client.id, pane: first.id, ...remembered, commit: true })
  expect(await rpc('kill-pane', { pane: first.id, confirm: true })).toEqual({ closed: first.id })
  let reopened = await rpc('new-pane', { pane: tiled.id, client: client.id })
  await frame(reopened.id)
  await expect.poll(async () => (await state()).model.sessions.flatMap((item: any) => item.windows).find((item: any) => item.id === memoryWindow.id).floating.find((item: any) => item.paneId === reopened.id)).toMatchObject(remembered)
  expect(await rpc('kill-pane', { pane: reopened.id, confirm: true })).toEqual({ closed: reopened.id })

  let systemWindow = await application.evaluate(({ BaseWindow }) => {
    let window = BaseWindow.getAllWindows().find(window => window.isVisible())!
    let bounds = window.getBounds()
    window.setBounds({ ...bounds, width: bounds.width - 240, height: bounds.height - 140 })
    return bounds
  })
  await expect.poll(async () => (await state()).model.clients.find((item: any) => item.id === client.id).width).toBeLessThan(before.width)
  let resized = (await state()).model.clients.find((item: any) => item.id === client.id)
  let sourceHeight = before.height - 28, resizedHeight = resized.height - 28
  let expected = {
    x: Math.round(remembered.x / (before.width - remembered.width) * (resized.width - remembered.width)),
    y: Math.round(remembered.y / (sourceHeight - remembered.height) * (resizedHeight - remembered.height)),
    width: remembered.width,
    height: remembered.height,
  }
  let scaled = await rpc('new-pane', { pane: tiled.id, client: client.id })
  await expect.poll(async () => (await state()).model.sessions.flatMap((item: any) => item.windows).find((item: any) => item.id === memoryWindow.id).floating.find((item: any) => item.paneId === scaled.id)).toMatchObject(expected)
  await application.evaluate(({ BaseWindow }, bounds) => BaseWindow.getAllWindows().find(window => window.isVisible())!.setBounds(bounds), systemWindow)
  await rpc('select-window', { client: client.id, window: originalWindowId })
  await rpc('kill-window', { window: memoryWindow.id, confirm: true })
})

test('page context menu resolves JavaScript-driven links', async () => {
  let current = await state(), client = current.model.clients[0], pane = current.model.sessions[0].windows[0].panes[0]
  await rpc('select-pane', { client: client.id, pane: pane.id })
  await rpc('navigate', { tab: pane.id, url: `${url}/script-link` })
  await rpc('wait', { tab: pane.id, selector: '#script-link' })
  await application.evaluate(({ Menu }) => {
    let build = Menu.buildFromTemplate
    ;(globalThis as any).restoreFloatingMenu = () => { Menu.buildFromTemplate = build }
    Menu.buildFromTemplate = template => {
      let menu = build(template)
      ;(globalThis as any).floatingMenu = menu
      menu.popup = () => undefined
      return menu
    }
  })
  try {
    let page = application.context().pages().find(page => page.url() === `${url}/script-link`)!
    await page.locator('#script-link').click({ button: 'right' })
    await openLinkIn('Floating pane')
    await expect.poll(async () => (await state()).model.sessions[0].windows[0].panes.at(-1).url).toBe(`${url}/resolved-post`)
  } finally { await application.evaluate(() => (globalThis as any).restoreFloatingMenu()) }
})

test('page context menu falls back to the hovered target and main frame', async () => {
  let current = await state(), client = current.model.clients[0], pane = current.model.sessions[0].windows[0].panes[0]
  await rpc('select-pane', { client: client.id, pane: pane.id })
  await rpc('navigate', { tab: pane.id, url: `${url}/hovered-script-link` })
  await rpc('wait', { tab: pane.id, selector: '#script-link' })
  let page = application.context().pages().find(page => page.url() === `${url}/hovered-script-link`)!
  await page.locator('#script-link').hover()
  await application.evaluate(({ Menu }) => {
    let build = Menu.buildFromTemplate
    ;(globalThis as any).restoreFloatingMenu = () => { Menu.buildFromTemplate = build }
    Menu.buildFromTemplate = template => {
      let menu = build(template)
      ;(globalThis as any).floatingMenu = menu
      menu.popup = () => undefined
      return menu
    }
  })
  try {
    await application.evaluate(({ webContents }, pageUrl) => {
      let contents = webContents.getAllWebContents().find(item => item.getURL() === pageUrl)!
      ;(contents as any).emit('context-menu', { preventDefault: () => undefined }, { linkURL: '', x: -100, y: -100, frame: undefined, selectionText: '', isEditable: false })
    }, `${url}/hovered-script-link`)
    await expectLinkMenu()
  } finally { await application.evaluate(() => (globalThis as any).restoreFloatingMenu()) }
})

test('only-floating windows support saved layouts, window switching and competing clients', async () => {
  let original = await state(), client = original.model.clients[0]
  let session = await rpc('new-session', { name: 'floating-only', profile: 'bot' })
  let window = session.windows[0], pane = window.panes[0]
  await rpc('switch-client', { client: client.id, session: session.id })
  await rpc('navigate', { tab: pane.id, url: `${url}/only` })
  await rpc('wait', { tab: pane.id, selector: '#counter' })
  let identity = await rpc('eval', { tab: pane.id, expression: 'window.identity' })
  await rpc('break-pane', { client: client.id, pane: pane.id, floating: true })
  await frame(pane.id)
  expect((await rpc('list-windows', { session: session.id }))[0].layout).toBeNull()
  await rpc('save-layout', { window: window.id, name: 'only-floating' })
  let other = await rpc('new-window', { session: session.id, name: 'other' })
  await rpc('select-window', { client: client.id, window: other.id })
  await expect.poll(async () => (await views())[0].children.some(view => view.url.includes('#float='))).toBe(false)
  await rpc('select-window', { client: client.id, window: window.id })
  await frame(pane.id)
  let secondClient = await rpc('attach-session', { session: session.id })
  await rpc('activate-client', { client: secondClient.id })
  await expect.poll(async () => (await views()).flatMap(window => window.children).filter(view => view.url === `${url}/only`).length).toBe(1)
  expect(await rpc('eval', { tab: pane.id, expression: 'window.identity' })).toBe(identity)
  await expect.poll(async () => !!(await state()).snapshots[pane.id]).toBe(true)
  await rpc('detach-client', { client: secondClient.id })
  await rpc('activate-client', { client: client.id })
  await rpc('restore-layout', { window: window.id, name: 'only-floating', confirm: true })
  let restored = (await rpc('list-windows', { session: session.id }))[0]
  expect(restored.floating[0].paneId).toBe(restored.panes[0].id)
  expect(restored.panes[0].profileId).toBe('profile_bot')
  expect(restored.panes[0].id).not.toBe(pane.id)
  await frame(restored.panes[0].id)
  await rpc('wait', { tab: restored.panes[0].id, selector: '#counter' })
  expect(await rpc('kill-pane', { pane: restored.panes[0].id })).toEqual({ closed: restored.panes[0].id })
  expect((await rpc('list-windows', { session: session.id })).map((window: any) => window.id)).toEqual([other.id])
})
