import { expect } from '@playwright/test'
import { test, type Desktop } from './desktop-fixture'
import { closeTestApplication } from './electron-fixture'
import type { ElectronApplication, Page } from '@playwright/test'
import http from 'node:http'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import net from 'node:net'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { parseDocument } from 'yaml'
import { observeNativeFocus, recordNativeFocus, sendNativeKeys } from './native-focus'
import { initialModel, newPane, newWindow } from '../src/main/model'

let exec = promisify(execFile)
let root = process.cwd()
let application: ElectronApplication
let directory: string
let url: string
let heldResponses = new Set<http.ServerResponse>()
let heldRequests = 0
let slowFixture = 0
let pendingPages = new Set<http.ServerResponse>()
let deferredLinkRequests = new Map<string, { count: number; referrer?: string }>()
let cli = async (method: string, args: Record<string, unknown> = {}) => {
  console.log(`CLI ${method} ${args.tab ?? args.client ?? ''}`)
  let result = await exec(process.execPath, [path.join(root, 'bin/bmux.mjs'), 'rpc', method, JSON.stringify(args)], { env: { ...process.env, BMUX_AGENT_ID: 'test-agent', BMUX_DATA_DIR: directory }, timeout: 90000, maxBuffer: 16 * 1024 * 1024 }).catch(error => { throw new Error(`${method}: ${error.stdout || error.stderr || error.message}`) })
  let response = JSON.parse(result.stdout)
  if (!response.ok) throw new Error(response.error)
  return response.result
}
let rendererForClient = async (clientId: string, expected?: { sessionId: string; windowId: string; paneId: string | null }) => {
  let selected: Page | undefined
  let rendererState = async (page: Page) => {
    let state: any = await page.evaluate(() => (window as any).bmux.state())
    let client = state.model.clients.find((item: { id: string }) => item.id === state.clientId)
    if (state.clientId !== clientId || expected && (client?.sessionId !== expected.sessionId || client.windowId !== expected.windowId || client.paneId !== expected.paneId)) return
    if (!expected) return { state, client }
    let session = state.model.sessions.find((item: { id: string }) => item.id === client.sessionId)
    let window = session?.windows.find((item: { id: string }) => item.id === client.windowId)
    let pane = window?.panes.find((item: { id: string }) => item.id === client.paneId)
    let tab = pane
    if (!tab) return
    let address = tab.url === 'about:blank' ? 'Cmd+L to open a URL' : state.pendingUrls[tab.id] ?? tab.url
    if (await page.getByRole('button', { name: 'Address', exact: true }).inputValue() !== address) return
    return { state, client, address }
  }
  await expect.poll(async () => {
    for (let page of application.context().pages().filter(page => page.url().endsWith('/renderer/index.html'))) {
      try {
        let match = await rendererState(page)
        if (!match) continue
        if (expected) {
          await page.waitForTimeout(75)
          let stable = await rendererState(page)
          if (!stable || stable.address !== match.address) continue
        }
        selected = page; return true
      } catch {
        // The renderer may close while a client is being detached.
      }
    }
    selected = undefined
    return false
  }).toBe(true)
  return selected!
}
// Native interaction fixtures must not renew an agent input lock while inspecting readiness.
let ui = (chrome: Page, method: string, args: Record<string, unknown> = {}) => chrome.evaluate(({ method, args }) => (window as any).bmux.command({ method, args }), { method, args })
let waitForServer = async () => {
  // The public CLI auto-starts a server. During a slow restore that can launch the
  // installed build against this same fixture before the test app starts listening.
  let socket = path.join('/tmp', `bmux-${process.getuid?.() ?? 'user'}`, `${createHash('sha256').update(directory).digest('hex').slice(0, 16)}.sock`)
  let serverPid = () => new Promise<number>((resolve, reject) => {
    let connection = net.createConnection(socket), response = ''
    connection.setEncoding('utf8'); connection.setTimeout(1000)
    connection.on('connect', () => connection.write(JSON.stringify({ method: 'diagnostics' }) + '\n'))
    connection.on('data', chunk => { response += chunk })
    connection.on('timeout', () => connection.destroy(new Error('Test server did not respond')))
    connection.on('error', reject)
    connection.on('end', () => { try { resolve(JSON.parse(response).result.pid) } catch (error) { reject(error) } })
  })
  await expect.poll(() => serverPid().catch(() => null), { timeout: 20000 }).toBe(application.process().pid)
}
let launch = async (desktop: Desktop) => {
  let packaged = process.env.BMUX_TEST_PACKAGED === '1'
  application = await desktop.launch({ ...(packaged ? { executablePath: path.join(root, 'build/bmux.app/Contents/MacOS/bmux') } : {}), args: [...(packaged ? [] : [root]), '--background'], env: { BMUX_AGENT_ID: 'test-agent', BMUX_BACKGROUND: '1' } })
  application.process().stderr?.on('data', chunk => console.log('ELECTRON', String(chunk).slice(0, 1500)))
  await waitForServer()
  // Let startup finish before entering the main process through the inspector.
  await observeNativeFocus(application)
}
let frontmost = async () => (await exec('/usr/bin/osascript', ['-e', 'tell application "System Events" to get unix id of first application process whose frontmost is true'])).stdout.trim()
let fixture = `<!doctype html><html><head><title>bmux fixture</title><style>body{margin:0;font:20px sans-serif;background:#e8eef8}header{padding:30px;background:#173353;color:white}section{height:2500px;padding:30px}footer{height:200px;background:#bd4135;color:white;padding:30px}</style></head><body><header>Fixture top</header><section><input id="text" placeholder="Type here"><button id="inc" onclick="window.count++;document.querySelector('#count').textContent=window.count">Increment</button><span id="count">0</span><a id="popup" href="/popup" target="_blank" rel="noopener">Popup</a><a id="background-link" href="/popup">Background link</a><a href="/download">Download</a></section><footer id="bottom">BOTTOM OF FULL PAGE</footer><script>window.count=0;window.identity=Math.random();window.ticks=0;setInterval(()=>window.ticks++,100);</script></body></html>`

test.beforeEach(async ({ desktop }) => {
  directory = desktop.directory
  heldRequests = slowFixture = 0
  heldResponses.clear()
  pendingPages.clear()
  deferredLinkRequests.clear()
  await fs.writeFile(path.join(directory, 'config.yaml'), 'keyboard: {}\nbrowser:\n  autoUpdateFilters: false\n')
  url = await desktop.serve((request, response) => {
    if (request.url?.startsWith('/deferred-link?')) {
      let previous = deferredLinkRequests.get(request.url)
      deferredLinkRequests.set(request.url, { count: (previous?.count ?? 0) + 1, referrer: request.headers.referer })
    }
    if (request.url === '/pending-tab') { pendingPages.add(response); response.on('close', () => pendingPages.delete(response)); return }
    if (request.url === '/redirect-abort') { response.writeHead(200, { 'Content-Type': 'text/html' }); response.end('<!doctype html><script>location.replace("/slow-redirected")</script>'); return }
    if (request.url === '/history-redirect') { response.writeHead(302, { Location: `http://localhost:${new URL(url).port}/history-redirect-step` }); response.end(); return }
    if (request.url === '/history-redirect-step') { response.writeHead(302, { Location: '/history-redirect-final' }); response.end(); return }
    if (request.url === '/navigation-failure') { response.destroy(); return }
    if (request.url === '/tab-icon.svg') { response.writeHead(200, { 'Content-Type': 'image/svg+xml' }); response.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="#588e73"/></svg>'); return }
    if (request.url?.startsWith('/cached-favicon/')) { response.writeHead(200, { 'Content-Type': 'text/html' }); response.end(fixture.replace('</head>', '<link rel="icon" href="/tab-icon.svg" type="image/svg+xml"></head>')); return }
    if (request.url?.startsWith('/slow')) { response.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' }); response.end(`<!doctype html><title>Slow fixture</title><h1>Loading fixture</h1><script src="/held.js?fixture=${++slowFixture}"></script>`); return }
    if (request.url?.startsWith('/held.js?')) { response.writeHead(200, { 'Cache-Control': 'no-store' }); heldRequests++; heldResponses.add(response); response.on('close', () => heldResponses.delete(response)); return }
    if (request.url === '/download') { response.writeHead(200, { 'Content-Disposition': 'attachment; filename="fixture.txt"', 'Content-Type': 'text/plain' }); response.end('download fixture'); return }
    response.writeHead(200, { 'Content-Type': 'text/html' })
    response.end(request.url === '/paint-second' ? fixture.replace('#e8eef8', '#cdf0dc') : fixture)
  })
  await launch(desktop)
})
test.afterEach(async ({}, info) => {
  for (let response of heldResponses) response.end()
  for (let response of pendingPages) response.end()
  await recordNativeFocus(application, info)
  if (info.status !== info.expectedStatus) console.log('FOCUS_DIAGNOSTICS', { frontmostPid: await frontmost(), expectedPid: application.process().pid })
})

test('memory diagnostics map background pages without changing selection or page state', async () => {
  let initial = await cli('state')
  let pane = initial.model.sessions[0].windows[0].panes[0]
  let paneId = pane.id
  await cli('navigate', { pane: paneId, url })
  let identity = await cli('eval', { pane: paneId, expression: 'window.identity' })
  let bot = await cli('split-window', { pane: pane.id, profile: 'bot', url })
  await cli('wait', { pane: bot.id, selector: '#text' })
  let before = await cli('state')
  let focused = await application.evaluate(({ BrowserWindow, webContents }) => ({ window: BrowserWindow.getFocusedWindow()?.id ?? null, contents: webContents.getFocusedWebContents()?.id ?? null }))
  let output = await exec(process.execPath, [path.join(root, 'bin/bmux.mjs'), 'memory', '--history'], { env: { ...process.env, BMUX_AGENT_ID: 'test-agent', BMUX_DATA_DIR: directory } })
  let report = JSON.parse(output.stdout).result
  let current = report.current
  expect(report.metric).toBe('working-set-bytes')
  expect(report.history.length).toBeGreaterThan(0)
  expect(current.totalWorkingSetBytes).toBeGreaterThan(0)
  expect(current.totalWorkingSetBytes).toBe(current.processes.reduce((sum: number, row: { workingSetBytes: number }) => sum + row.workingSetBytes, 0))
  expect(new Set(current.processes.map((row: { pid: number }) => row.pid)).size).toBe(current.processes.length)
  let mapped = current.panes.find((row: { paneId: string }) => row.paneId === paneId)
  expect(mapped).toMatchObject({ profileId: pane.profileId, visible: false, backgroundThrottling: true, busy: false })
  expect(mapped.processIds.length).toBeGreaterThan(0)
  expect(current.panes.find((row: { paneId: string }) => row.paneId === bot.id)).toMatchObject({ visible: false, backgroundThrottling: false })
  expect(JSON.stringify(report)).not.toContain(url)
  expect((await cli('state')).model.clients).toEqual(before.model.clients)
  expect(await application.evaluate(({ BrowserWindow, webContents }) => ({ window: BrowserWindow.getFocusedWindow()?.id ?? null, contents: webContents.getFocusedWebContents()?.id ?? null }))).toEqual(focused)
  expect(await cli('eval', { pane: paneId, expression: 'window.identity' })).toBe(identity)
  await cli('kill-pane', { pane: bot.id, confirm: true })
  let after = (await cli('memory')).current
  expect(after.panes.some((row: { paneId: string }) => row.paneId === bot.id)).toBe(false)
  expect(after.processes.every((row: { paneIds: string[] }) => !row.paneIds.includes(bot.id))).toBe(true)
  await expect(cli('memory', { history: 'yes' })).rejects.toThrow('history must be a boolean')
})

test('the CLI deletes an unused profile and its cookies only after confirmation', async () => {
  let profileCli = async (...args: string[]) => {
    let { stdout } = await exec(process.execPath, [path.join(root, 'bin/bmux.mjs'), 'profile', ...args], { env: { ...process.env, BMUX_AGENT_ID: 'test-agent', BMUX_DATA_DIR: directory }, timeout: 20000 }).catch(error => ({ stdout: error.stdout }))
    return JSON.parse(stdout)
  }
  let profile = (await profileCli('create', 'cli-disposable')).result
  let exists = async () => (await profileCli('list')).result.some((item: { id: string }) => item.id === profile.id)
  let cookies = () => application.evaluate(async ({ session }, id) => (await session.fromPartition(`persist:${id}`).cookies.get({})).map(cookie => cookie.name), profile.id)
  let session = await cli('new-session', { name: 'cli-disposable', profile: profile.id })
  let pane = session.windows[0].panes[0].id
  await cli('navigate', { pane, url })
  await cli('eval', { pane, expression: 'document.cookie = "disposable=yes; path=/; max-age=3600"' })
  await expect.poll(cookies).toEqual(['disposable'])
  expect((await profileCli('delete', profile.name, '--confirm')).error).toContain('Close this profile')
  await cli('kill-session', { session: session.id, confirm: true })
  expect((await profileCli('delete', profile.name)).error).toContain('pass --confirm')
  expect((await profileCli('delete')).error).toContain('profile is required')
  expect((await profileCli('delete', 'default', '--confirm')).error).toContain('default profile cannot be deleted')
  expect(await exists()).toBe(true)
  expect(await cookies()).toEqual(['disposable'])
  expect(await profileCli('delete', profile.name, '--confirm')).toEqual({ ok: true, result: { id: profile.id, name: 'cli-disposable' } })
  expect(await exists()).toBe(false)
  expect(await cookies()).toEqual([])
})

test('closing a shared window preserves full native page rendering after reload', async ({}, info) => {
  let session = (await cli('state')).model.sessions[0]
  let first = session.windows[0], tab = first.panes[0].id
  let extensionPath = path.join(directory, 'handoff-extension')
  await fs.mkdir(extensionPath)
  await fs.writeFile(path.join(extensionPath, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Handoff fixture', version: '1.0', permissions: ['tabs'] }))
  let extension = await cli('extension.load', { profile: first.panes[0].profileId, path: extensionPath })
  let large = await cli('attach-session', { session: session.id })
  let chrome = await rendererForClient(large.id)
  await cli('activate-client', { client: large.id })
  await chrome.getByRole('button', { name: 'Address', exact: true }).click()
  let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
  await address.fill(`${url}/paint-first`); await address.press('Enter')
  await cli('wait', { tab, selector: '#text' })
  let second = await cli('new-window', { session: session.id, url: `${url}/paint-second` })
  let secondTab = second.panes[0].id
  await cli('wait', { tab: secondTab, selector: '#text' })
  let small = await cli('attach-session', { session: session.id })
  let nativeClients = (await cli('diagnostics')).windows
  let largeId = nativeClients.find((item: { id: string }) => item.id === large.id).nativeId
  let smallId = nativeClients.find((item: { id: string }) => item.id === small.id).nativeId
  await application.evaluate(({ BaseWindow }, { largeId, smallId }) => {
    BaseWindow.fromId(largeId)!.setBounds({ x: 20, y: 50, width: 1100, height: 850 })
    BaseWindow.fromId(smallId)!.setBounds({ x: 40, y: 70, width: 640, height: 600 })
  }, { largeId, smallId })
  for (let window of [second, first]) await cli('select-window', { client: small.id, window: window.id })
  await cli('activate-client', { client: small.id })
  await application.evaluate(({ BaseWindow }, id) => BaseWindow.fromId(id)!.close(), smallId)
  await cli('activate-client', { client: large.id })
  for (let window of [first, second, first]) {
    let pane = window.panes[0].id
    await cli('select-window', { client: large.id, window: window.id })
    for (let stage of ['selected', 'reloaded']) {
      if (stage === 'reloaded') { await cli('reload', { tab: pane }); await cli('wait', { tab: pane, selector: '#text' }) }
      await expect.poll(async () => {
        let expected = Math.round((await chrome.locator(`[data-browser-content][data-content-pane-id="${pane}"]`).boundingBox())!.width)
        return Math.abs(await cli('eval', { tab: pane, expression: 'innerWidth' }) - expected)
      }).toBeLessThanOrEqual(1)
      let windowInfo = JSON.parse((await exec('/usr/bin/osascript', ['-l', 'JavaScript', '-e', `ObjC.import('CoreGraphics'); JSON.stringify(ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1, 0))).find(window => window.kCGWindowOwnerPID === ${application.process().pid} && window.kCGWindowLayer === 0));`])).stdout)
      await expect(async () => {
        let screenshotPath = info.outputPath(`paint-${pane.slice(1)}-${stage}.png`)
        await exec('/usr/sbin/screencapture', ['-x', '-o', '-l', String(windowInfo.kCGWindowNumber), screenshotPath])
        let colors = await application.evaluate(({ BaseWindow, nativeImage }, { largeId, screenshotPath, windowBounds }) => {
          let window = BaseWindow.fromId(largeId)!, origin = window.getContentBounds()
          let view = window.contentView.children.find(view => 'webContents' in view && (view as Electron.WebContentsView).webContents.getURL().includes('/paint-'))!
          let bounds = view.getBounds(), image = nativeImage.createFromPath(screenshotPath), size = image.getSize(), pixels = image.toBitmap()
          let scale = size.width / windowBounds.Width
          return [20, bounds.width - 20].map(x => {
            let offset = (Math.floor((origin.y + bounds.y + bounds.height / 2 - windowBounds.Y) * scale) * size.width + Math.floor((origin.x + bounds.x + x - windowBounds.X) * scale)) * 4
            return [pixels[offset + 2], pixels[offset + 1], pixels[offset]]
          })
        }, { largeId, screenshotPath, windowBounds: windowInfo.kCGWindowBounds })
        let color = window.id === second.id ? [0xcd, 0xf0, 0xdc] : [0xe8, 0xee, 0xf8]
        expect(colors).toEqual([color, color])
      }).toPass({ timeout: 10000 })
    }
  }
  await cli('detach-client', { client: large.id })
  await cli('kill-window', { window: second.id, confirm: true })
  await cli('extension.remove', { profile: first.panes[0].profileId, id: extension.id })
})

test('profiles, clients, handoff, hidden automation, and restart', async ({ desktop }) => {
  expect(await application.evaluate(({ app }) => app.commandLine.getSwitchValue('force-webrtc-ip-handling-policy'))).toBe('disable_non_proxied_udp')
  let initial = await cli('state')
  expect(initial.model.clients).toHaveLength(0)
  let session = initial.model.sessions[0]
  let mainWindow = session.windows[0]
  let mainPane = mainWindow.panes[0]
  let mainTab = mainPane
  await cli('navigate', { tab: mainTab.id, url })
  await cli('eval', { tab: mainTab.id, expression: 'localStorage.setItem("profile", "personal"); document.cookie="profile=personal;path=/"' })
  let botPane = await cli('split-window', { pane: mainPane.id, profile: 'bot', url })
  let botTab = botPane
  await cli('wait', { tab: botTab.id, selector: '#text' })
  expect(await cli('eval', { tab: botTab.id, expression: '({storage:localStorage.getItem("profile"),cookie:document.cookie})' })).toEqual({ storage: null, cookie: '' })
  await cli('eval', { tab: botTab.id, expression: 'localStorage.setItem("profile", "bot"); document.cookie="profile=bot;path=/"' })
  let another = await cli('split-window', { pane: botPane.id, profile: 'default', url })
  await cli('wait', { tab: another.id, selector: '#text' })
  expect(await cli('eval', { tab: another.id, expression: 'localStorage.getItem("profile")' })).toBe('personal')

  let clientA = await cli('attach-session', { session: session.id })
  let clientB = await cli('attach-session', { session: session.id })
  let secondWindow = await cli('new-window', { session: session.id, name: 'other' })
  await cli('select-window', { client: clientB.id, window: secondWindow.id })
  let state = await cli('state')
  expect(state.model.clients.find((client: { id: string }) => client.id === clientA.id).windowId).toBe(mainWindow.id)
  expect(state.model.clients.find((client: { id: string }) => client.id === clientB.id).windowId).toBe(secondWindow.id)

  let secondTab = secondWindow.panes[0].id
  await cli('navigate', { tab: secondTab, url: `${url}/other-visible` })
  let visibleOwners = () => application.evaluate(({ BaseWindow }, urls) => urls.map(url => BaseWindow.getAllWindows().find(window => window.isVisible() && window.contentView.children.some((view: any) => view.webContents?.getURL() === url))?.id), [`${url}/`, `${url}/other-visible`])
  await expect.poll(async () => (await visibleOwners()).every(Boolean)).toBe(true)
  let owners = await visibleOwners()
  expect(owners[0]).not.toBe(owners[1])
  await application.evaluate(({ BrowserWindow }) => {
    let runtime = globalThis as any
    runtime.fixtureFocusWindow = new BrowserWindow({ width: 300, height: 200 })
    runtime.fixtureFocusWindow.focus()
  })
  try {
    await expect.poll(async () => (await cli('state')).focusedClientId).toBeNull()
    await new Promise(resolve => setTimeout(resolve, 700))
    expect(await visibleOwners()).toEqual(owners)
  } finally {
    await application.evaluate(() => { let runtime = globalThis as any; runtime.fixtureFocusWindow.destroy(); delete runtime.fixtureFocusWindow })
  }

  await cli('select-window', { client: clientB.id, window: mainWindow.id })
  await cli('activate-client', { client: clientA.id })
  await cli('type', { tab: mainTab.id, selector: '#text', text: 'Retain this form' })
  await cli('click', { tab: mainTab.id, selector: '#inc' })
  let identity = await cli('eval', { tab: mainTab.id, expression: 'window.identity' })
  let targetBefore = await cli('cdp', { tab: mainTab.id, method: 'Target.getTargetInfo' })
  let nativeClients = (await cli('diagnostics')).windows
  await application.evaluate(({ BaseWindow }, sizes) => {
    for (let { nativeId, width } of sizes) {
      let window = BaseWindow.fromId(nativeId)!
      window.setBounds({ ...window.getBounds(), width })
    }
  }, [{ nativeId: nativeClients.find((item: { id: string }) => item.id === clientA.id).nativeId, width: 1100 }, { nativeId: nativeClients.find((item: { id: string }) => item.id === clientB.id).nativeId, width: 700 }])
  for (let client of [clientB, clientA, clientB]) {
    await cli('activate-client', { client: client.id })
    await expect.poll(async () => { await cli('activate-client', { client: client.id }); return (await cli('state')).focusedClientId }).toBe(client.id).catch(async error => { console.log(JSON.stringify(await cli('diagnostics'))); console.log('FRONTMOST', await frontmost()); throw error })
    let chrome = await rendererForClient(client.id)
    let nativeId = nativeClients.find((item: { id: string }) => item.id === client.id).nativeId
    await expect.poll(async () => {
      let expected = Math.round((await chrome.locator(`[data-browser-content][data-content-pane-id="${mainTab.id}"]`).boundingBox())!.width)
      let page = await application.evaluate(({ BaseWindow }, { nativeId, url }) => {
        let window = BaseWindow.fromId(nativeId)!
        return window.contentView.children.find(view => 'webContents' in view && (view as Electron.WebContentsView).webContents.getURL() === url)?.getBounds().width
      }, { nativeId, url: `${url}/` })
      return page === undefined ? null : Math.abs(page - expected)
    }).toBeLessThanOrEqual(1)
  }
  let smallClient = await cli('attach-session', { session: session.id })
  await application.evaluate(({ BaseWindow }, nativeId) => {
    let window = BaseWindow.fromId(nativeId)!
    window.setBounds({ ...window.getBounds(), width: 640 })
  }, (await cli('diagnostics')).windows.find((item: { id: string }) => item.id === smallClient.id).nativeId)
  await cli('activate-client', { client: smallClient.id })
  await expect.poll(async () => (await cli('state')).focusedClientId).toBe(smallClient.id)
  await cli('detach-client', { client: smallClient.id })
  await cli('activate-client', { client: clientA.id })
  await expect.poll(async () => {
    let chrome = await rendererForClient(clientA.id)
    let expected = Math.round((await chrome.locator(`[data-browser-content][data-content-pane-id="${mainTab.id}"]`).boundingBox())!.width)
    let page = await application.evaluate(({ BaseWindow }, { nativeId, url }) => BaseWindow.fromId(nativeId)!.contentView.children.find(view => 'webContents' in view && (view as Electron.WebContentsView).webContents.getURL() === url)?.getBounds().width, { nativeId: nativeClients.find((item: { id: string }) => item.id === clientA.id).nativeId, url: `${url}/` })
    return page === undefined ? null : Math.abs(page - expected)
  }).toBeLessThanOrEqual(1)
  expect(await cli('eval', { tab: mainTab.id, expression: '({text:document.querySelector("#text").value,count:window.count,identity:window.identity})' })).toEqual({ text: 'Retain this form', count: 1, identity })
  expect((await cli('cdp', { tab: mainTab.id, method: 'Target.getTargetInfo' })).targetInfo.targetId).toBe(targetBefore.targetInfo.targetId)
  await expect.poll(async () => Boolean((await cli('state')).snapshots[mainTab.id]?.image)).toBe(true)

  let chromePages = application.context().pages().filter(page => page.url().endsWith('index.html'))
  expect(chromePages.length).toBe(2)
  let chrome = chromePages[1]
  await application.evaluate(({ BaseWindow }) => { for (let window of BaseWindow.getAllWindows()) if (window.isVisible()) window.setBounds({ x: 90, y: 90, width: 1280, height: 850 }) })
  let statusBar = chrome.getByRole('contentinfo', { name: 'Browser status' })
  await expect(statusBar).toBeVisible()
  await expect.poll(async () => (await statusBar.boundingBox())!.y - (await chrome.locator('main').boundingBox())!.y).toBeLessThan(0)
  await chrome.getByRole('button', { name: 'Help', exact: true }).click()
  await expect(chrome.getByRole('dialog', { name: 'Help' })).toBeVisible()
  await chrome.getByRole('button', { name: 'Close', exact: true }).last().click()
  await fs.mkdir(path.join(root, 'artifacts'), { recursive: true })
  await cli('client.overlay', { client: clientB.id, visible: true })
  await chrome.waitForTimeout(200)
  await chrome.screenshot({ path: path.join(root, 'artifacts/client.png') })
  await cli('client.overlay', { client: clientB.id, visible: false })

  // Hide the app and ensure the next automation operations leave the OS focus unchanged.
  await application.evaluate(({ app }) => app.hide())
  await new Promise(resolve => setTimeout(resolve, 350))
  let before = await frontmost()
  await cli('navigate', { tab: botTab.id, url: `${url}/background` })
  await cli('type', { tab: botTab.id, selector: '#text', text: 'Background input' })
  expect((await cli('dom', { tab: botTab.id })).content).toContain('BOTTOM OF FULL PAGE')
  let screenshot = path.join(directory, 'full.png')
  await cli('screenshot', { tab: botTab.id, output: screenshot })
  let png = await fs.readFile(screenshot)
  expect(png.readUInt32BE(20)).toBeGreaterThan(2700)
  expect(await frontmost()).toBe(before)
  expect(await cli('eval', { tab: botTab.id, expression: 'document.querySelector("#text").value' })).toBe('Background input')

  let windowsBeforePopup = await cli('list-windows', { session: session.id })
  await cli('eval', { tab: botTab.id, expression: `window.open(${JSON.stringify(`${url}/popup`)}, '_blank'); true` })
  await expect.poll(async () => (await cli('list-windows', { session: session.id })).length).toBe(windowsBeforePopup.length + 1)
  let popupWindow = (await cli('list-windows', { session: session.id })).find((window: { id: string }) => !windowsBeforePopup.some((existing: { id: string }) => existing.id === window.id))
  let popup = popupWindow.panes[0]
  await cli('wait', { tab: popup.id, selector: '#text' })
  expect(await cli('eval', { tab: popup.id, expression: '({profile:localStorage.getItem("profile"),opener:!!window.opener})' })).toEqual({ profile: 'bot', opener: true })
  expect(await cli('tab.list', { pane: botPane.id })).toHaveLength(1)
  expect(await frontmost()).toBe(before)

  await cli('save-layout', { window: mainWindow.id, name: 'development' })
  await cli('restore-layout', { window: secondWindow.id, name: 'development', confirm: true })
  let restored = await cli('list-panes', { window: secondWindow.id })
  expect(restored.map((pane: { profileId: string }) => pane.profileId)).toEqual(['profile_default', 'profile_bot', 'profile_default'])
  await cli('detach-client', { client: clientA.id })
  await cli('detach-client', { client: clientB.id })
  expect(await cli('list-clients')).toHaveLength(0)
  expect(await cli('eval', { tab: botTab.id, expression: 'localStorage.getItem("profile")' })).toBe('bot')

  await closeTestApplication(application)
  await launch(desktop)
  expect((await cli('list-sessions'))[0].windows).toHaveLength(3)
  await cli('wait', { tab: mainTab.id, selector: '#text' })
  await cli('wait', { tab: botTab.id, selector: '#text' })
  expect(await cli('eval', { tab: mainTab.id, expression: 'localStorage.getItem("profile")' })).toBe('personal')
  expect(await cli('eval', { tab: botTab.id, expression: 'localStorage.getItem("profile")' })).toBe('bot')
})

test('a renderer-closed popup does not crash background page polling', async () => {
  let reportedErrors: string[] = []
  let stderr = application.process().stderr
  let report = (chunk: Buffer) => reportedErrors.push(String(chunk))
  stderr?.on('data', report)
  await application.evaluate(() => {
    let runtime = globalThis as any
    runtime.fixtureUncaughtErrors = []
    runtime.fixtureUncaughtMonitor = (error: Error) => runtime.fixtureUncaughtErrors.push(error.stack ?? error.message)
    process.on('uncaughtExceptionMonitor', runtime.fixtureUncaughtMonitor)
  })
  try {
    let session = await cli('new-session', { name: 'renderer-close' })
    let opener = session.windows[0].panes[0]
    await cli('navigate', { tab: opener.id, url })
    let before = await cli('list-windows', { session: session.id })
    await cli('eval', { tab: opener.id, expression: `window.fixtureClosingPopup = window.open(${JSON.stringify(`${url}/popup`)}, '_blank'); true` })
    await expect.poll(async () => (await cli('list-windows', { session: session.id })).length).toBe(before.length + 1)
    let popupWindow = (await cli('list-windows', { session: session.id })).find((window: { id: string }) => !before.some((existing: { id: string }) => existing.id === window.id))
    let popup = popupWindow.panes[0]
    await cli('wait', { tab: popup.id, selector: '#text' })
    await cli('eval', { tab: opener.id, expression: 'window.fixtureClosingPopup.close(); true' })
    await expect.poll(async () => (await cli('list-windows', { session: session.id })).length).toBe(before.length)
    await new Promise(resolve => setTimeout(resolve, 3000))
    expect(await application.evaluate(() => (globalThis as any).fixtureUncaughtErrors)).toEqual([])
    expect(reportedErrors.join('')).not.toContain('bmux:')
  } finally {
    stderr?.off('data', report)
    await application.evaluate(() => {
      let runtime = globalThis as any
      process.off('uncaughtExceptionMonitor', runtime.fixtureUncaughtMonitor)
      delete runtime.fixtureUncaughtMonitor
      delete runtime.fixtureUncaughtErrors
    })
  }
})

test('automatic window names follow the selected pane and stop after an explicit rename', async () => {
  let session = await cli('new-session', { name: 'automatic-window-names' })
  let window = session.windows[0], tab = window.panes[0]
  await cli('navigate', { tab: tab.id, url: `${url}/first` })
  await cli('eval', { pane: tab.id, expression: "document.title = 'First page'" })
  await expect.poll(async () => (await cli('list-windows', { session: session.id }))[0].name).toBe('First page')
  await cli('navigate', { tab: tab.id, url: `${url.replace('127.0.0.1', 'localhost')}/latest` })
  await cli('eval', { pane: tab.id, expression: "document.title = 'Latest page'" })
  await expect.poll(async () => (await cli('list-windows', { session: session.id }))[0].name).toBe('Latest page')
  let background = await cli('new-window', { session: session.id, url: `${url}/background-name` })
  await cli('wait', { pane: background.panes[0].id, selector: '#text' })
  expect((await cli('list-windows', { session: session.id }))[0].name).toBe('Latest page')
  expect((await cli('list-windows', { session: session.id }))[1].name).toBe('bmux fixture')
  let lower = await cli('split-window', { pane: window.panes[0].id, axis: 'vertical', url: `${url}/lower-name` })
  await cli('wait', { tab: lower.id, selector: '#text' })
  await cli('eval', { pane: lower.id, expression: "document.title = 'Lower page'" })
  let client = await cli('attach-session', { session: session.id })
  await cli('select-pane', { client: client.id, pane: lower.id })
  expect((await cli('list-windows', { session: session.id }))[0].name).toBe('Lower page')
  await cli('select-pane', { client: client.id, pane: window.panes[0].id })
  expect((await cli('list-windows', { session: session.id }))[0].name).toBe('Latest page')
  await cli('kill-window', { window: background.id, confirm: true })
  expect((await cli('list-windows', { session: session.id }))[0].name).toBe('Latest page')
  let destination = await cli('new-window', { session: session.id })
  await cli('move-pane', { pane: lower.id, window: destination.id })
  await cli('select-window', { client: client.id, window: destination.id })
  await cli('select-pane', { client: client.id, pane: lower.id })
  await cli('navigate', { tab: lower.id, url: `${url}/moved-name` })
  expect((await cli('list-windows', { session: session.id }))[1].name).toBe('bmux fixture')
  expect((await cli('list-windows', { session: session.id }))[0].name).toBe('Latest page')
  await cli('rename-window', { window: window.id, name: 'research' })
  await cli('navigate', { tab: tab.id, url: `${url}/manual-name` })
  expect((await cli('list-windows', { session: session.id }))[0]).toMatchObject({ name: 'research', automaticName: false })
  await cli('detach-client', { client: client.id })
})

test('session pane moves join existing windows, remove empty sources, and break panes into windows', async () => {
  let source = await cli('new-session', { name: 'move-source' })
  let target = await cli('new-session', { name: 'bmux-marketing' })
  let sourceWindow = source.windows[0], movedPane = sourceWindow.panes[0]
  let targetWindow = target.windows[0]
  let client = await cli('attach-session', { session: source.id })

  await cli('command-line', { client: client.id, line: 'movep -t bmux-marketing:' })
  await expect.poll(async () => (await cli('list-sessions')).some((session: { id: string }) => session.id === source.id)).toBe(false)
  let targetWindows = await cli('list-windows', { session: target.id })
  expect(targetWindows).toHaveLength(1)
  expect(targetWindows[0].id).toBe(targetWindow.id)
  expect(targetWindows[0].panes.map((pane: { id: string }) => pane.id)).toEqual([targetWindow.panes[0].id, movedPane.id])
  expect((await cli('list-clients')).find((item: { id: string }) => item.id === client.id)).toMatchObject({ sessionId: target.id, windowId: targetWindow.id, paneId: movedPane.id })

  await cli('command-line', { client: client.id, line: `breakp -s ${movedPane.id} -t bmux-marketing:` })
  targetWindows = await cli('list-windows', { session: target.id })
  expect(targetWindows).toHaveLength(2)
  expect(targetWindows.find((window: { id: string }) => window.id === targetWindow.id).panes).toHaveLength(1)
  let movedWindow = targetWindows.find((window: { panes: { id: string }[] }) => window.panes.some(pane => pane.id === movedPane.id))
  expect(movedWindow.id).not.toBe(targetWindow.id)
  expect((await cli('list-clients')).find((item: { id: string }) => item.id === client.id)).toMatchObject({ sessionId: target.id, windowId: movedWindow.id, paneId: movedPane.id })

  let broken = await cli('split-window', { pane: movedPane.id, client: client.id })
  await cli('activate-client', { client: client.id }); await cli('focus-page', { client: client.id })
  await sendNativeKeys(application, [{ keyCode: 'b', modifiers: ['control'] }, { keyCode: '!', modifiers: ['shift'] }])
  targetWindows = await cli('list-windows', { session: target.id })
  expect(targetWindows).toHaveLength(3)
  expect(targetWindows.find((window: { id: string }) => window.id === movedWindow.id).panes.map((pane: { id: string }) => pane.id)).toEqual([movedPane.id])
  expect(targetWindows.some((window: { panes: { id: string }[] }) => window.panes.length === 1 && window.panes[0].id === broken.id)).toBe(true)

  await cli('activate-client', { client: client.id }); await cli('focus-page', { client: client.id })
  await sendNativeKeys(application, [{ keyCode: 'b', modifiers: ['control'] }, { keyCode: '.' }])
  let chrome = application.context().pages().find(page => page.url().endsWith('/renderer/index.html'))!
  let move = chrome.getByRole('textbox', { name: 'Move window to index', exact: true })
  await expect(move).toBeFocused(); await move.fill('1'); await move.press('Enter')
  expect((await cli('list-windows', { session: target.id }))[0].panes[0].id).toBe(broken.id)
  await cli('detach-client', { client: client.id })
  await cli('kill-session', { session: target.id, confirm: true })
})

test('Command+W closes an internal window or its session while the command and menu expose native window closing', async () => {
  let session = await cli('new-session', { name: 'window-closing' })
  let client = await cli('attach-session', { session: session.id })
  let clientsBefore = await cli('list-clients')
  // Cmd+N registers the client before its renderer and native focus are ready.
  let activate = async (clientId: string, window?: { id: string; panes: { id: string }[] }) => {
    let chrome = await rendererForClient(clientId)
    if (window) {
      await expect(chrome.locator(`[data-window-id="${window.id}"]`)).toHaveAttribute('data-selected', 'true')
      await expect(chrome.locator(`[data-pane-id="${window.panes[0].id}"]`)).toHaveAttribute('data-focused-pane', 'true')
    }
    await cli('activate-client', { client: clientId })
    await expect.poll(async () => {
      let diagnostics = await cli('diagnostics')
      return diagnostics.focusedClientId === clientId && diagnostics.windows.some((window: { id: string; focused: boolean }) => window.id === clientId && window.focused)
    }).toBe(true)
  }
  try {
    await activate(client.id, session.windows[0])
    await sendNativeKeys(application, [{ keyCode: 'n', modifiers: ['meta'] }])
    await expect.poll(async () => (await cli('list-clients')).length).toBe(clientsBefore.length + 1)
    let openedClientId = (await cli('list-clients')).find((item: { id: string }) => !clientsBefore.some((prior: { id: string }) => prior.id === item.id)).id
    await activate(openedClientId, session.windows[0])
    let secondWindow = await cli('new-window', { session: session.id, client: openedClientId })
    await activate(openedClientId, secondWindow)
    await sendNativeKeys(application, [{ keyCode: 'w', modifiers: ['meta'] }])
    await expect.poll(async () => (await cli('list-windows', { session: session.id })).length).toBe(1)
    expect((await cli('list-windows', { session: session.id })).some((window: { id: string }) => window.id === secondWindow.id)).toBe(false)
    expect((await cli('list-clients')).some((item: { id: string }) => item.id === openedClientId)).toBe(true)
    await activate(openedClientId, session.windows[0])
    await sendNativeKeys(application, [{ keyCode: 'w', modifiers: ['meta'] }])
    await expect.poll(async () => (await cli('list-sessions')).some((item: { id: string }) => item.id === session.id)).toBe(false)
    expect((await cli('list-clients')).some((item: { id: string }) => item.id === openedClientId)).toBe(true)
    expect((await cli('list-clients')).some((item: { id: string; sessionId: string }) => item.id === openedClientId && item.sessionId === session.id)).toBe(false)
    await cli('detach-client', { client: openedClientId })
    await activate(client.id)
    await sendNativeKeys(application, [{ keyCode: 'n', modifiers: ['meta'] }])
    await expect.poll(async () => (await cli('list-clients')).length).toBe(clientsBefore.length + 1)
    openedClientId = (await cli('list-clients')).find((item: { id: string }) => !clientsBefore.some((prior: { id: string }) => prior.id === item.id)).id
    await activate(openedClientId)
    expect(await application.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('close-system-window')?.label)).toBe('Close System Window')
    await cli('command-line', { client: openedClientId, line: 'close-system-window' })
    await expect.poll(async () => (await cli('list-clients')).length).toBe(clientsBefore.length)
    expect((await cli('list-clients')).some((item: { id: string }) => item.id === openedClientId)).toBe(false)
  } finally {
    for (let openClient of await cli('list-clients')) if (!clientsBefore.some((item: { id: string }) => item.id === openClient.id)) await cli('detach-client', { client: openClient.id })
    if ((await cli('list-clients')).some((item: { id: string }) => item.id === client.id)) await cli('detach-client', { client: client.id })
  }
})

test('links show their target, offer browser actions, and open popups in bmux windows', async () => {
  let session = await cli('new-session', { name: 'link-behavior' })
  let sourceWindow = session.windows[0]
  let tab = sourceWindow.panes[0]
  await cli('navigate', { tab: tab.id, url: `${url}/link-behavior` })
  let client = await cli('attach-session', { session: session.id })
  let createdWindow: { id: string } | undefined
  try {
    await cli('activate-client', { client: client.id })
    let website = application.context().pages().find(page => page.url() === `${url}/link-behavior`)!
    let chrome = application.context().pages().find(page => page.url().endsWith('/renderer/index.html'))!
    let preview = application.context().pages().find(page => page.url().endsWith('#link-preview'))!
    await website.locator('#popup').hover()
    await expect(preview.locator('#root > div')).toHaveText(`${url}/popup`)
    await expect.poll(() => application.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().some(window => window.isVisible() && window.contentView.children.some(view => 'webContents' in view && (view as Electron.WebContentsView).webContents.getURL().endsWith('#link-preview') && (view as any).getVisible())))).toBe(true)
    let placement = await application.evaluate(({ BaseWindow }, target) => {
      for (let window of BaseWindow.getAllWindows()) {
        if (!window.isVisible()) continue
        let page = window.contentView.children.find(view => 'webContents' in view && (view as Electron.WebContentsView).webContents.getURL() === target)
        let preview = window.contentView.children.find(view => 'webContents' in view && (view as Electron.WebContentsView).webContents.getURL().endsWith('#link-preview'))
        if (page && preview) return { page: page.getBounds(), preview: preview.getBounds(), visible: (preview as any).getVisible() }
      }
      return null
    }, `${url}/link-behavior`)
    expect(placement?.visible).toBe(true)
    expect(placement?.preview.x).toBe(placement?.page.x)
    expect(placement!.preview.y + placement!.preview.height).toBe(placement!.page.y + placement!.page.height)

    await application.evaluate(({ Menu }) => {
      let runtime = globalThis as any
      runtime.fixtureOriginalMenuPopup = Menu.prototype.popup
      runtime.fixtureMenuLabels = []
      Menu.prototype.popup = function (this: Electron.Menu) { runtime.fixtureMenuLabels = this.items.map((item: Electron.MenuItem) => item.label) } as typeof Menu.prototype.popup
    })
    try {
      await website.locator('#popup').evaluate(element => {
        let selection = globalThis.getSelection()
        let range = document.createRange()
        range.selectNodeContents(element)
        selection?.removeAllRanges()
        selection?.addRange(range)
      })
      await website.locator('#popup').click({ button: 'right' })
      await expect.poll(() => application.evaluate(() => (globalThis as any).fixtureMenuLabels)).toEqual(['Look Up', 'Translate', '', 'Open link', 'Open link in…', 'Copy link address', '', 'Copy', 'Select All'])
      await expect.poll(() => website.evaluate(() => globalThis.getSelection()?.toString())).toBe('Popup')
    } finally {
      await application.evaluate(({ Menu }) => {
        let runtime = globalThis as any
        Menu.prototype.popup = runtime.fixtureOriginalMenuPopup
        delete runtime.fixtureOriginalMenuPopup
        delete runtime.fixtureMenuLabels
      })
    }

    let windowsBeforePopup = await cli('list-windows', { session: session.id })
    await website.locator('#popup').click()
    await expect.poll(async () => (await cli('list-windows', { session: session.id })).length).toBe(windowsBeforePopup.length + 1)
    await expect(chrome.getByRole('textbox', { name: 'URL or search', exact: true })).toHaveCount(0)
    createdWindow = (await cli('list-windows', { session: session.id })).find((window: { id: string }) => !windowsBeforePopup.some((existing: { id: string }) => existing.id === window.id))
    let openedTab = (await cli('tab.list')).find((candidate: { windowId: string }) => candidate.windowId === createdWindow!.id)
    await cli('wait', { tab: openedTab.id, selector: '#text' })
    await expect.poll(async () => (await cli('tab.list')).find((candidate: { id: string }) => candidate.id === openedTab.id)?.url).toBe(`${url}/popup`)
    openedTab = (await cli('tab.list')).find((candidate: { id: string }) => candidate.id === openedTab.id)
    expect(openedTab).toMatchObject({ url: `${url}/popup`, openerPaneId: tab.id })
    expect((await cli('list-clients')).find((candidate: { id: string }) => candidate.id === client.id).windowId).toBe(createdWindow!.id)
    let nativeBounds = () => application.evaluate(({ BaseWindow }, target) => {
      let window = BaseWindow.getAllWindows().find(window => window.isVisible() && window.contentView.children.some(view => 'webContents' in view && (view as Electron.WebContentsView).webContents.getURL() === target))
      let page = window?.contentView.children.find(view => 'webContents' in view && (view as Electron.WebContentsView).webContents.getURL() === target)
      return page?.getBounds()
    }, `${url}/popup`)
    let expectedBounds = await chrome.locator(`[data-browser-content][data-content-pane-id="${openedTab.id}"]`).evaluate(element => {
      let rect = element.getBoundingClientRect()
      return { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) }
    })
    await expect.poll(nativeBounds).toEqual(expectedBounds)
    await chrome.evaluate(({ tabId, bounds }) => (window as any).bmux.bounds([{ tabId, x: Math.round(bounds.width / 3), y: bounds.y, width: Math.round(bounds.width * 2 / 3), height: bounds.height }]), { tabId: openedTab.id, bounds: expectedBounds })
    await expect.poll(nativeBounds).toEqual(expectedBounds)
    await chrome.evaluate(({ tabId, bounds }) => (window as any).bmux.bounds([{ tabId, ...bounds }]), { tabId: tab.id, bounds: expectedBounds })
    await expect.poll(nativeBounds).toEqual(expectedBounds)
    expect(await cli('tab.list', { pane: sourceWindow.panes[0].id })).toHaveLength(1)
  } finally {
    if (createdWindow) await cli('kill-window', { window: createdWindow.id, confirm: true })
    await cli('detach-client', { client: client.id })
  }
})

test('middle and Command clicks defer background links until activation', async ({}, info) => {
  let session = await cli('new-session', { name: 'background-links' })
  let source = session.windows[0].panes[0]
  let sourceUrl = `${url}/background-links`
  await cli('navigate', { tab: source.id, url: sourceUrl })
  let client = await cli('attach-session', { session: session.id })
  let failed = false
  try {
    await cli('activate-client', { client: client.id })
    let website = application.context().pages().find(page => page.url() === sourceUrl)!
    for (let click of [{ button: 'middle' as const }, { modifiers: ['Meta' as const] }]) {
      let destination = `/deferred-link?click=${click.button ?? 'command'}`
      await website.locator('#background-link').evaluate((element, target) => element.setAttribute('href', target), destination)
      let before = await cli('list-windows', { session: session.id })
      await website.locator('#background-link').click(click)
      await expect.poll(async () => (await cli('list-windows', { session: session.id })).length).toBe(before.length + 1)
      let opened = (await cli('list-windows', { session: session.id })).find((window: { id: string }) => !before.some((item: { id: string }) => item.id === window.id))
      let tab = opened.panes[0]
      expect(tab.url).toBe(`${url}${destination}`)
      expect((await cli('list-clients')).find((item: { id: string }) => item.id === client.id).windowId).toBe(session.windows[0].id)
      // Give queued popup work a chance to run without loading the tab via RPC.
      await website.waitForTimeout(300)
      expect(deferredLinkRequests.has(destination)).toBe(false)
      expect(application.context().pages().some(page => page.url() === `${url}${destination}`)).toBe(false)
      await cli('select-window', { client: client.id, window: opened.id })
      await expect.poll(() => application.context().pages().some(page => page.url() === `${url}${destination}`)).toBe(true)
      let loaded = application.context().pages().find(page => page.url() === `${url}${destination}`)!
      await expect(loaded.locator('#text')).toBeVisible()
      expect(deferredLinkRequests.get(destination)).toEqual({ count: 1, referrer: sourceUrl })
      expect((await cli('tab.list')).find((item: { id: string }) => item.id === tab.id).backToOpener).toBe(false)
      await cli('back', { tab: tab.id })
      expect((await cli('list-windows', { session: session.id })).some((item: { id: string }) => item.id === opened.id)).toBe(true)
      await cli('select-window', { client: client.id, window: session.windows[0].id })
      await cli('select-window', { client: client.id, window: opened.id })
      expect(deferredLinkRequests.get(destination)?.count).toBe(1)
      await cli('select-window', { client: client.id, window: session.windows[0].id })
    }
  } catch (error) {
    failed = true
    // If Electron stops answering, retain the first failure and its native stack.
    // A cleanup RPC would otherwise hide it behind the CLI's longer timeout.
    let sample = info.outputPath('background-tab-process.txt')
    await exec('/usr/bin/sample', [String(application.process().pid), '1', '1', '-file', sample], { timeout: 10000 }).then(() => info.attach('background-tab-process', { path: sample, contentType: 'text/plain' })).catch(() => undefined)
    throw error
  } finally {
    if (!failed) await cli('detach-client', { client: client.id })
  }
})

test('initial blank history is removed after navigation and restart', async ({ desktop }) => {
  let session = await cli('new-session', { name: 'initial-blank-history' })
  let pane = session.windows[0].panes[0]
  await cli('navigate', { pane: pane.id, url: `${url}/initial-page` })
  for (let restarted of [false, true]) {
    if (restarted) { await closeTestApplication(application); await launch(desktop) }
    await cli('eval', { pane: pane.id, expression: 'document.readyState' })
    await expect.poll(async () => (await cli('state')).navigation[pane.id]?.entries.map((entry: { url: string }) => entry.url)).toEqual([`${url}/initial-page`])
    await cli('back', { pane: pane.id })
    expect(await cli('eval', { pane: pane.id, expression: 'location.href' })).toBe(`${url}/initial-page`)
    await cli('navigate', { pane: pane.id, url: `${url}/second-page` })
    await cli('back', { pane: pane.id })
    await expect.poll(() => cli('eval', { pane: pane.id, expression: 'location.href' })).toBe(`${url}/initial-page`)
  }
})

for (let floating of [false, true]) test(`General Vim editing toggle controls URL and rename fields in ${floating ? 'floating' : 'tiled'} panes`, async ({}, info) => {
  let config = path.join(directory, 'config.yaml'), previous = await fs.readFile(config, 'utf8')
  let session = await cli('new-session', { name: `vim-setting-${floating}` })
  let pane = session.windows[0].panes[0], client = await cli('attach-session', { session: session.id })
  try {
    await cli('activate-client', { client: client.id })
    let chrome = await rendererForClient(client.id)
    await cli('navigate', { pane: pane.id, url: `${url}/vim-setting-${floating}` })
    let controls = chrome
    if (floating) {
      await cli('break-pane', { pane: pane.id, floating: true, client: client.id })
      await expect.poll(() => application.context().pages().some(page => page.url().endsWith(`#float=${pane.id}`))).toBe(true)
      controls = application.context().pages().find(page => page.url().endsWith(`#float=${pane.id}`))!
    }
    let settings = async () => {
      await chrome.evaluate(client => (window as any).bmux.command({ method: 'focus-ui', args: { client } }), client.id)
      await sendNativeKeys(application, [{ keyCode: ',', modifiers: ['meta', 'shift'] }])
      let panel = chrome.getByRole('dialog', { name: 'Settings', exact: true })
      await panel.getByRole('tab', { name: 'General', exact: true }).click()
      return panel
    }
    let panel = await settings(), toggle = panel.getByRole('checkbox', { name: 'Vim editing', exact: true })
    await expect(toggle).toBeChecked()
    await expect(toggle).toHaveAttribute('aria-description', /Press Ctrl\+E in a website text field/)
    await toggle.click()
    await expect(toggle).not.toBeChecked()
    await expect.poll(async () => (await cli('state')).vimEditing).toBe(false)
    expect(parseDocument(await fs.readFile(config, 'utf8')).get('vimEditing')).toBe(false)
    await panel.screenshot({ path: info.outputPath('general-vim-editing.png') })
    await chrome.keyboard.press('Escape')
    let address = controls.getByRole('textbox', { name: floating ? 'Address' : 'URL or search', exact: true })
    if (floating) await address.click()
    else await chrome.getByRole('button', { name: 'Address', exact: true }).click()
    await address.press('Meta+A'); await address.pressSequentially('hjkl')
    await expect(address).toHaveValue('hjkl')
    await expect(address).toBeFocused()
    await expect(address).toHaveValue('hjkl')
    expect(await address.evaluate(input => (input as HTMLInputElement).selectionStart)).toBe(4)
    await expect(address.locator('xpath=..').locator('[data-vim-cursor]')).toBeHidden()
    await expect(controls.getByLabel('URL editing mode')).toHaveCount(0)
    await address.press('Escape')
    if (floating) await expect(address).not.toBeFocused()
    else await expect(address).toHaveCount(0)
    for (let kind of ['window', 'session']) {
      await chrome.evaluate(client => (window as any).bmux.command({ method: 'focus-ui', args: { client } }), client.id)
      await sendNativeKeys(application, [{ keyCode: 'b', modifiers: ['control'] }, kind === 'window' ? { keyCode: ',' } : { keyCode: '$', modifiers: ['shift'] }])
      let input = chrome.getByRole('textbox', { name: kind === 'window' ? 'Rename window' : 'Rename session', exact: true })
      await input.pressSequentially('hjkl')
      await expect(input).toHaveValue('hjkl')
      await expect(input).toBeFocused()
      await expect(input.locator('xpath=..').locator('[data-vim-cursor]')).toBeHidden()
      await expect(chrome.getByLabel('Name editing mode')).toHaveCount(0)
      await input.press('Escape'); await expect(input).toHaveCount(0)
    }
    panel = await settings()
    await expect(panel.getByRole('checkbox', { name: 'Vim editing', exact: true })).not.toBeChecked()
    await panel.getByRole('checkbox', { name: 'Vim editing', exact: true }).click()
    await expect(panel.getByRole('checkbox', { name: 'Vim editing', exact: true })).toBeChecked()
    await expect.poll(async () => (await cli('state')).vimEditing).toBe(true)
    await chrome.keyboard.press('Escape')
    if (floating) await address.click()
    else await chrome.getByRole('button', { name: 'Address', exact: true }).click()
    await expect(address).toHaveAttribute('data-vim-mode', 'NORMAL')
    await expect(address.locator('xpath=..').locator('[data-vim-cursor]')).toBeVisible()
  } finally {
    await fs.writeFile(config, previous); await cli('settings.reload')
    await cli('detach-client', { client: client.id })
  }
})

for (let floating of [false, true]) test(`URL Vim mode uses Escape to leave INSERT or VISUAL then focus the page in ${floating ? 'floating' : 'tiled'} panes`, async ({}, info) => {
  let session = await cli('new-session', { name: `url-vim-${floating}` })
  let pane = session.windows[0].panes[0]
  let client = await cli('attach-session', { session: session.id })
  try {
    await cli('activate-client', { client: client.id })
    let chrome = await rendererForClient(client.id)
    let controls = chrome
    if (floating) {
      await cli('break-pane', { pane: pane.id, floating: true, client: client.id })
      await expect.poll(() => application.context().pages().some(page => page.url().endsWith(`#float=${pane.id}`))).toBe(true)
      controls = application.context().pages().find(page => page.url().endsWith(`#float=${pane.id}`))!
      await controls.getByRole('textbox', { name: 'Address', exact: true }).click()
    } else await chrome.getByRole('button', { name: 'Address', exact: true }).click()
    let address = controls.getByRole('textbox', { name: floating ? 'Address' : 'URL or search', exact: true })
    await expect(address).toBeFocused()
    await expect(address).toHaveValue('')
    await expect(address).toHaveAttribute('data-vim-mode', 'INSERT')
    let cursor = address.locator('xpath=..').locator('[data-vim-cursor]')
    await expect(cursor).toBeHidden()
    await expect(cursor).toHaveCSS('background-color', 'rgb(194, 206, 185)')
    await address.press('Escape')
    await expect(address).toHaveAttribute('data-vim-mode', 'NORMAL')
    await expect(address).toHaveValue('')
    await expect(address).toBeFocused()
    if (floating) await address.evaluate(input => input.blur())
    else await chrome.getByRole('button', { name: 'Close URL search', exact: true }).click()
    if (floating) await address.click()
    else await chrome.getByRole('button', { name: 'Address', exact: true }).click()
    await expect(address).toHaveAttribute('data-vim-mode', 'INSERT')
    await address.pressSequentially('alpha bravo')
    await address.press('Escape')
    await expect(address).toHaveValue('alpha bravo')
    await address.locator('xpath=ancestor::form').screenshot({ path: info.outputPath(`url-${floating}-block-cursor.png`) })
    await expect(address).toBeFocused()
    await expect(address).toHaveAttribute('data-vim-mode', 'NORMAL')
    await address.press('0'); await address.press('b')
    expect(await address.evaluate(input => (input as HTMLInputElement).selectionStart)).toBe(0)
    await address.press('w')
    expect(await address.evaluate(input => (input as HTMLInputElement).selectionStart)).toBe(6)
    await address.press('b'); await address.press('x')
    await expect(address).toHaveValue('lpha bravo')
    await expect(address).toHaveAttribute('data-vim-mode', 'INSERT')
    await address.press('Escape')
    await expect(address).toHaveValue('lpha bravo')
    await expect(address).toBeFocused()
    await address.press('0'); await address.press('c'); await address.press('w')
    await expect(address).toHaveValue(' bravo')
    await expect(address).toHaveAttribute('data-vim-mode', 'INSERT')
    await address.pressSequentially('alpha')
    await address.press('Escape')
    await address.press('0'); await address.press('2'); await address.press('w')
    await expect(cursor).toBeVisible()
    await address.press('/')
    await expect(address).toHaveAttribute('data-vim-mode', 'INSERT')
    await address.press('Meta+A')
    await address.pressSequentially(`${url}/url-vim-${floating}`)
    let draft = await address.inputValue()
    await address.press('Escape')
    await expect(address).toHaveValue(draft)
    await expect(address).toBeFocused()
    if (!floating) {
      await address.press('j'); await address.press('k')
      await expect(address).toBeFocused()
    }
    await address.press('Enter')
    await expect.poll(() => ui(chrome, 'eval', { pane: pane.id, expression: 'location.pathname' })).toBe(`/url-vim-${floating}`)
    expect((await cli('state')).lockedAgentPanes).not.toContain(pane.id)
    await expect.poll(() => application.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())).toBe(`${url}/url-vim-${floating}`)
    if (floating) await address.click()
    else await chrome.getByRole('button', { name: 'Address', exact: true }).click()
    await expect(address).toHaveAttribute('data-vim-mode', 'NORMAL')
    await expect(cursor).toBeVisible()
    await sendNativeKeys(application, [{ keyCode: 'l', modifiers: ['meta'] }])
    await expect.poll(() => address.evaluate(input => ({ start: (input as HTMLInputElement).selectionStart, end: (input as HTMLInputElement).selectionEnd }))).toEqual({ start: 0, end: 0 })
    await address.press('w')
    expect(await address.evaluate(input => (input as HTMLInputElement).selectionEnd)).toBe(4)
    await address.press('i'); await address.fill('alpha u U x'); await address.press('Escape'); await address.press('0')
    await address.press('f'); await address.press('Shift+U')
    expect(await address.evaluate(input => (input as HTMLInputElement).selectionStart)).toBe(8)
    await expect(address).toHaveValue('alpha u U x')
    await address.press('f'); await address.press('x')
    expect(await address.evaluate(input => (input as HTMLInputElement).selectionStart)).toBe(10)
    await expect(address).toBeFocused()
    await address.press('v'); await expect(address).toHaveAttribute('data-vim-mode', 'VISUAL')
    await address.press('Escape'); await expect(address).toHaveAttribute('data-vim-mode', 'NORMAL')
    await expect(address).toBeFocused()
    await address.press('i'); await address.press('x')
    await expect(address).toHaveValue('alpha u U xx')
    await expect(address).toBeFocused()
    if (!floating) {
      await address.fill(`url-vim-${floating}`)
      await expect(controls.getByRole('listbox', { name: 'Address suggestions' })).toBeVisible()
    }
    await address.press('Escape')
    await address.press('Escape')
    await expect(controls.getByRole('listbox', { name: 'Address suggestions' })).toHaveCount(0)
    await expect.poll(() => application.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())).toBe(`${url}/url-vim-${floating}`)
    if (floating) { await expect(address).not.toBeFocused(); await expect(address).toHaveValue('alpha u U xx') }
    else await expect(address).toHaveCount(0)
  } finally { await cli('detach-client', { client: client.id }) }
})

for (let field of ['tiled URL', 'floating URL', 'window name', 'session name']) test(`Vim character finds and Escape cancellation work in ${field}`, async () => {
  let session = await cli('new-session', { name: `find-${field}` }), pane = session.windows[0].panes[0]
  let client = await cli('attach-session', { session: session.id })
  try {
    await cli('activate-client', { client: client.id })
    let chrome = await rendererForClient(client.id), controls = chrome
    if (field === 'floating URL') {
      await cli('break-pane', { pane: pane.id, floating: true, client: client.id })
      await expect.poll(() => application.context().pages().some(page => page.url().endsWith(`#float=${pane.id}`))).toBe(true)
      controls = application.context().pages().find(page => page.url().endsWith(`#float=${pane.id}`))!
    } else if (field === 'tiled URL') await chrome.getByRole('button', { name: 'Address', exact: true }).click()
    else {
      await chrome.evaluate(client => (window as any).bmux.command({ method: 'focus-ui', args: { client } }), client.id)
      await sendNativeKeys(application, [{ keyCode: 'b', modifiers: ['control'] }, field === 'window name' ? { keyCode: ',' } : { keyCode: '$', modifiers: ['shift'] }])
    }
    let input = controls.getByRole('textbox', { name: field === 'tiled URL' ? 'URL or search' : field === 'floating URL' ? 'Address' : field === 'window name' ? 'Rename window' : 'Rename session', exact: true })
    let draft = 'a/v/x/y/o/v/x/y/o'
    await input.press('i'); await input.fill(draft); await input.press('Escape'); await input.press('0')
    let selection = () => input.evaluate(element => ({ start: (element as HTMLInputElement).selectionStart, end: (element as HTMLInputElement).selectionEnd, direction: (element as HTMLInputElement).selectionDirection }))
    await input.press('2'); await input.press('f'); await input.press('/')
    await expect.poll(selection).toMatchObject({ start: 3, end: 3 })
    await input.press(';'); await expect.poll(selection).toMatchObject({ start: 5, end: 5 })
    await input.press(','); await expect.poll(selection).toMatchObject({ start: 3, end: 3 })
    await input.press('Shift+F'); await input.press('/')
    await expect.poll(selection).toMatchObject({ start: 1, end: 1 })
    await input.press('f'); await input.press('Escape')
    await expect(input).toBeFocused(); await expect(input).toHaveValue(draft)
    await input.press('0'); await input.press('v'); await input.press('f'); await input.press('v')
    await expect(input).toHaveAttribute('data-vim-mode', 'VISUAL')
    await expect.poll(selection).toMatchObject({ start: 0, end: 3, direction: 'forward' })
    await input.press('f'); await input.press('x'); await expect.poll(selection).toMatchObject({ start: 0, end: 5 })
    await input.press('f'); await input.press('y'); await expect.poll(selection).toMatchObject({ start: 0, end: 7 })
    await input.press('f'); await input.press('o'); await expect.poll(selection).toMatchObject({ start: 0, end: 9 })
    await input.press('Shift+F'); await input.press('v'); await expect.poll(selection).toMatchObject({ start: 0, end: 3 })
    await expect(input).toHaveValue(draft); await expect(input).toBeFocused()
    await input.press('Escape'); await expect(input).toHaveAttribute('data-vim-mode', 'NORMAL')
    await input.press('Escape')
    if (field === 'floating URL') await expect(input).not.toBeFocused()
    else await expect(input).toHaveCount(0)
    if (field === 'window name' || field === 'session name') {
      let current = await cli('state')
      let unchanged = current.model.sessions.find((item: any) => item.id === session.id)
      expect(field === 'window name' ? unchanged.windows[0].name : unchanged.name).toBe(field === 'window name' ? session.windows[0].name : session.name)
    }
  } finally { await cli('detach-client', { client: client.id }) }
})

for (let field of ['tiled URL', 'floating URL', 'window name', 'session name']) test(`mouse selection enters VISUAL and deletion enters INSERT in ${field}`, async ({}, info) => {
  let session = await cli('new-session', { name: `visual-${field}` }), pane = session.windows[0].panes[0]
  let client = await cli('attach-session', { session: session.id })
  try {
    await cli('activate-client', { client: client.id })
    let chrome = await rendererForClient(client.id), controls = chrome
    if (field === 'floating URL') {
      await cli('break-pane', { pane: pane.id, floating: true, client: client.id })
      await expect.poll(() => application.context().pages().some(page => page.url().endsWith(`#float=${pane.id}`))).toBe(true)
      controls = application.context().pages().find(page => page.url().endsWith(`#float=${pane.id}`))!
    } else if (field === 'tiled URL') await chrome.getByRole('button', { name: 'Address', exact: true }).click()
    else {
      await chrome.evaluate(client => (window as any).bmux.command({ method: 'focus-ui', args: { client } }), client.id)
      await sendNativeKeys(application, [{ keyCode: 'b', modifiers: ['control'] }, field === 'window name' ? { keyCode: ',' } : { keyCode: '$', modifiers: ['shift'] }])
    }
    let input = controls.getByRole('textbox', { name: field === 'tiled URL' ? 'URL or search' : field === 'floating URL' ? 'Address' : field === 'window name' ? 'Rename window' : 'Rename session', exact: true })
    await input.press('i'); await input.fill('delete whole field'); await input.press('Escape')
    await application.evaluate(({ clipboard }) => clipboard.writeText('keep clipboard'))
    await input.press('d'); await input.press('d')
    await expect(input).toHaveValue('')
    await expect(input).toHaveAttribute('data-vim-mode', 'NORMAL')
    await expect(input).toBeFocused()
    expect(await controls.evaluate(() => (window as any).bmux.clipboard())).toBe('keep clipboard')
    await input.press('w'); await expect(input).toHaveValue('')
    await input.press('i'); await expect(input).toHaveAttribute('data-vim-mode', 'INSERT')
    await input.fill('single x'); await input.press('Escape'); await input.press('0'); await input.press('x')
    await expect(input).toHaveValue('ingle x')
    expect(await controls.evaluate(() => (window as any).bmux.clipboard())).toBe('keep clipboard')
    await expect(input).toHaveAttribute('data-vim-mode', 'INSERT')
    await input.fill('alpha bravo charlie'); await input.press('Escape'); await input.press('0')
    let indicator = controls.getByLabel(field.endsWith('URL') ? 'URL editing mode' : 'Name editing mode', { exact: true })
    await expect(indicator).toHaveText('NORMAL>')
    await input.press('y'); await input.press('y')
    let highlight = input.locator('xpath=..').locator('[data-vim-copy]')
    await expect(highlight).toBeVisible()
    await expect(highlight).toHaveAttribute('data-start', '0')
    await expect(highlight).toHaveAttribute('data-end', '19')
    expect(await input.evaluate(input => [(input as HTMLInputElement).selectionStart, (input as HTMLInputElement).selectionEnd])).toEqual([0, 0])
    expect((await highlight.boundingBox())!.width).toBeGreaterThan(10)
    await input.locator('xpath=..').screenshot({ path: info.outputPath(`vim-copy-${field.replaceAll(' ', '-')}.png`) })
    await expect(highlight).toHaveCount(0)
    await expect.poll(() => application.evaluate(({ clipboard }) => clipboard.readText())).toBe('alpha bravo charlie')
    await input.press('w'); await input.press('y'); await input.press('i'); await input.press('w')
    await expect(highlight).toBeVisible()
    await expect(highlight).toHaveAttribute('data-start', '6')
    await expect(highlight).toHaveAttribute('data-end', '11')
    await expect.poll(() => application.evaluate(({ clipboard }) => clipboard.readText())).toBe('bravo')
    await input.press('0'); await expect(highlight).toHaveCount(0)
    await input.press('y'); await input.press('y')
    await expect.poll(() => application.evaluate(({ clipboard }) => clipboard.readText())).toBe('alpha bravo charlie')
    let modeBounds = (await indicator.boundingBox())!, fieldBounds = (await input.boundingBox())!
    if (field === 'floating URL') expect(modeBounds.x).toBeGreaterThanOrEqual(fieldBounds.x + fieldBounds.width)
    else expect(modeBounds.x + modeBounds.width).toBeLessThanOrEqual(fieldBounds.x)
    if (!field.endsWith('URL')) {
      let labelBounds = (await controls.locator('label[for="manage"]').boundingBox())!
      expect(labelBounds.x + labelBounds.width).toBeLessThanOrEqual(modeBounds.x)
    }
    await input.dblclick({ position: { x: 25, y: 10 } })
    await expect(input).toHaveAttribute('data-vim-mode', 'VISUAL')
    await expect(indicator).toHaveText('VISUAL>')
    let selected = await input.evaluate(input => ({ start: (input as HTMLInputElement).selectionStart!, end: (input as HTMLInputElement).selectionEnd! }))
    expect(selected.end).toBeGreaterThan(selected.start)
    await input.press('l')
    expect(await input.evaluate(input => (input as HTMLInputElement).selectionEnd)).toBe(selected.end + 1)
    await input.press('x')
    await expect(input).toHaveAttribute('data-vim-mode', 'INSERT')
    await expect(indicator).toHaveText('INSERT>')
    await expect(input).toBeFocused()
    await expect(input).toHaveValue('alpha bravo charlie'.slice(0, selected.start) + 'alpha bravo charlie'.slice(selected.end + 1))
    expect(await controls.evaluate(() => (window as any).bmux.clipboard())).toBe('alpha bravo charlie')
    await input.pressSequentially('replacement')
    await expect(input).toHaveValue('alpha bravo charlie'.slice(0, selected.start) + 'replacement' + 'alpha bravo charlie'.slice(selected.end + 1))
    await input.press('Escape'); await input.press('0'); await input.press('v'); await input.press('l')
    await expect(input).toHaveAttribute('data-vim-mode', 'VISUAL')
    await expect(indicator).toHaveText('VISUAL>')
    await input.press('y')
    await expect(highlight).toBeVisible()
    await expect(highlight).toHaveAttribute('data-start', '0')
    await expect(highlight).toHaveAttribute('data-end', '2')
    await expect(input).toHaveAttribute('data-vim-mode', 'NORMAL')
    await expect.poll(() => application.evaluate(({ clipboard }) => clipboard.readText())).toBe('re')
    await input.press('P')
    await expect(input).toHaveValue('re' + 'alpha bravo charlie'.slice(0, selected.start) + 'replacement' + 'alpha bravo charlie'.slice(selected.end + 1))
    await application.evaluate(({ clipboard }) => clipboard.writeText('outside '))
    await input.press('2'); await input.press('P')
    await expect(input).toHaveValue('outside outside re' + 'alpha bravo charlie'.slice(0, selected.start) + 'replacement' + 'alpha bravo charlie'.slice(selected.end + 1))
  } finally { await cli('detach-client', { client: client.id }) }
})

for (let kind of ['window', 'session']) test(`renaming a ${kind} uses Vim motions and a block cursor`, async ({}, info) => {
  let session = await cli('new-session', { name: `rename-vim-${kind}` })
  let window = session.windows[0]
  let client = await cli('attach-session', { session: session.id })
  try {
    await cli('activate-client', { client: client.id })
    let chrome = await rendererForClient(client.id)
    await chrome.evaluate(client => (window as any).bmux.command({ method: 'focus-ui', args: { client } }), client.id)
    await sendNativeKeys(application, [{ keyCode: 'b', modifiers: ['control'] }, kind === 'window' ? { keyCode: ',' } : { keyCode: '$', modifiers: ['shift'] }])
    let input = chrome.getByRole('textbox', { name: kind === 'window' ? 'Rename window' : 'Rename session', exact: true })
    let cursor = input.locator('xpath=..').locator('[data-vim-cursor]')
    await expect(input).toBeFocused()
    await expect(input).toHaveAttribute('data-vim-mode', 'NORMAL')
    await expect(cursor).toBeVisible()
    expect(await input.evaluate(input => ({ start: (input as HTMLInputElement).selectionStart, end: (input as HTMLInputElement).selectionEnd }))).toEqual({ start: 0, end: 0 })
    await input.press('c'); await input.press('c')
    await expect(input).toHaveValue('')
    await expect(input).toHaveAttribute('data-vim-mode', 'INSERT')
    await expect(cursor).toBeHidden()
    await input.pressSequentially('alpha bravo charlie')
    await input.press('Escape')
    await expect(input).toHaveValue('alpha bravo charlie')
    await expect(input).toBeFocused()
    await expect(cursor).toBeVisible()
    await input.press('0'); await input.press('2'); await input.press('w')
    expect(await input.evaluate(input => (input as HTMLInputElement).selectionStart)).toBe(12)
    await expect(cursor).toHaveText('c')
    await input.locator('xpath=ancestor::form').screenshot({ path: info.outputPath(`rename-${kind}-block-cursor.png`) })
    await input.press('c'); await input.press('i'); await input.press('w')
    await input.pressSequentially('delta')
    await input.press('Escape')
    await expect(input).toHaveValue('alpha bravo delta')
    await input.press('0'); await input.press('f'); await input.press('b')
    expect(await input.evaluate(input => (input as HTMLInputElement).selectionStart)).toBe(6)
    await input.press('d'); await input.press('w')
    await expect(input).toHaveValue('alpha delta')
    await expect(input).toHaveAttribute('data-vim-mode', 'INSERT')
    await input.press('Escape'); await input.press('u')
    await expect(input).toHaveValue('alpha bravo delta')
    await input.press('i'); await input.fill('alpha u U'); await input.press('Escape'); await input.press('0')
    await input.press('f'); await input.press('Shift+U')
    expect(await input.evaluate(input => (input as HTMLInputElement).selectionStart)).toBe(8)
    await expect(input).toHaveValue('alpha u U')
    await input.fill('long name '.repeat(100) + 'z')
    await input.press('$')
    await expect(cursor).toHaveText('z')
    await expect.poll(async () => { let block = (await cursor.boundingBox())!, field = (await input.boundingBox())!; return block.x >= field.x && block.x + block.width <= field.x + field.width + 1 }).toBe(true)
    await input.press('0')
    await expect(cursor).toHaveText('l')
    await input.press('i'); await input.fill('alpha bravo delta')
    await input.press('Escape'); await input.press('Enter')
    await expect(input).toHaveCount(0)
    let records = () => cli(kind === 'window' ? 'list-windows' : 'list-sessions', kind === 'window' ? { session: session.id } : {})
    await expect.poll(async () => (await records()).find((item: { id: string }) => item.id === (kind === 'window' ? window.id : session.id))?.name).toBe('alpha bravo delta')
  } finally { await cli('detach-client', { client: client.id }) }
})

test('address controls navigate, refresh, and open the per-tab history on hold', async () => {
  let session = await cli('new-session', { name: 'address-navigation' })
  let pane = session.windows[0].panes[0]
  let tabId = pane.id
  await cli('navigate', { tab: tabId, url: `${url}/address-one` })
  await cli('navigate', { tab: tabId, url: `${url}/address-two` })
  await cli('navigate', { tab: tabId, url: `${url}/address-three` })
  let client = await cli('attach-session', { session: session.id })
  let chrome = application.context().pages().find(page => page.url().endsWith('/renderer/index.html'))!
  let address = chrome.locator(`[data-pane-id="${pane.id}"]`).getByRole('group', { name: 'Pane address' })
  let back = address.getByRole('button', { name: 'Back', exact: true })
  let forward = address.getByRole('button', { name: 'Forward', exact: true })
  try {
    await expect(back).toBeEnabled()
    await expect(forward).toBeDisabled()
    await back.click()
    await expect.poll(() => cli('eval', { tab: tabId, expression: 'location.pathname' })).toBe('/address-two')
    await forward.click()
    await expect.poll(() => cli('eval', { tab: tabId, expression: 'location.pathname' })).toBe('/address-three')

    let box = await back.boundingBox()
    expect(box).toBeTruthy()
    await chrome.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)
    await chrome.mouse.down()
    await expect(address.getByRole('menu', { name: 'Back history' })).toBeVisible({ timeout: 3000 })
    await chrome.mouse.up()
    let menu = address.getByRole('menu', { name: 'Back history' })
    await expect(menu.getByRole('menuitem').first()).toContainText('/address-two')
    await menu.getByRole('menuitem').filter({ hasText: '/address-one' }).click()
    await expect.poll(() => cli('eval', { tab: tabId, expression: 'location.pathname' })).toBe('/address-one')
    let stack = (await cli('state')).navigation[tabId]
    expect(stack.activeIndex).toBe(0)
    expect(stack.entries.map((entry: { url: string }) => entry.url)).toEqual(['/address-one', '/address-two', '/address-three'].map(path => `${url}${path}`))
    await cli('back', { tab: tabId })
    expect(await cli('eval', { tab: tabId, expression: 'location.pathname' })).toBe('/address-one')
    await expect(back).toBeDisabled()

    box = await forward.boundingBox()
    expect(box).toBeTruthy()
    await chrome.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)
    await chrome.mouse.down()
    await expect(address.getByRole('menu', { name: 'Forward history' })).toBeVisible({ timeout: 3000 })
    await chrome.mouse.up()
    await address.getByRole('menu', { name: 'Forward history' }).getByRole('menuitem').filter({ hasText: '/address-three' }).click()
    await expect.poll(() => cli('eval', { tab: tabId, expression: 'location.pathname' })).toBe('/address-three')

    let identity = await cli('eval', { tab: tabId, expression: 'window.identity' })
    await address.getByRole('button', { name: 'Refresh' }).click()
    await expect.poll(async () => {
      let next = await cli('eval', { tab: tabId, expression: 'window.identity' }).catch(() => undefined)
      return typeof next === 'number' && next !== identity
    }).toBe(true)
  } finally {
    await cli('detach-client', { client: client.id })
  }
})

for (let floating of [false, true]) test(`Command-click opens Back and Forward history in background windows from ${floating ? 'floating' : 'tiled'} panes`, async () => {
  let session = await cli('new-session', { name: `command-navigation-${floating}` })
  let profile = await cli('profile.create', { name: `history-profile-${floating}` })
  let client = await cli('attach-session', { session: session.id })
  let chrome = await rendererForClient(client.id)
  let pane = await ui(chrome, 'split-window', { pane: session.windows[0].panes[0].id, profile: profile.id, url: `${url}/command-one` })
  await ui(chrome, 'wait', { tab: pane.id, selector: '#text' })
  try {
    await cli('select-pane', { client: client.id, pane: pane.id })
    await cli('activate-client', { client: client.id })
    let controls = chrome.locator(`[data-pane-id="${pane.id}"]`).getByRole('group', { name: 'Pane address' })
    if (floating) {
      await cli('break-pane', { pane: pane.id, floating: true, client: client.id })
      await expect.poll(() => application.context().pages().some(page => page.url().endsWith(`#float=${pane.id}`))).toBe(true)
      controls = application.context().pages().find(page => page.url().endsWith(`#float=${pane.id}`))!.locator('form')
    }
    let openHistory = (direction: string) => chrome.evaluate(({ direction, tab }) => (window as any).bmux.command({ method: direction, args: { tab, newWindow: true } }), { direction, tab: pane.id })
    let initialWindows = await cli('list-windows', { session: session.id })
    await openHistory('back')
    expect((await cli('list-windows', { session: session.id })).map((window: { id: string }) => window.id)).toEqual(initialWindows.map((window: { id: string }) => window.id))
    await expect(controls.getByRole('button', { name: 'Back', exact: true })).toBeDisabled()
    for (let path of ['/command-two', '/command-three']) {
      if (!floating) await controls.getByRole('button', { name: 'Address', exact: true }).click()
      let address = controls.getByRole('textbox', { name: floating ? 'Address' : 'URL or search', exact: true })
      if (floating) await address.click()
      await address.fill(`${url}${path}`); await address.press('Enter')
      await expect.poll(() => ui(chrome, 'eval', { tab: pane.id, expression: 'location.pathname' })).toBe(path)
      // The floating form returns focus after navigation completes. Finish that
      // handoff before starting the next edit, or Enter can reach the page.
      if (floating) await expect.poll(() => application.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())).toBe(`${url}${path}`)
    }
    await openHistory('forward')
    expect((await cli('list-windows', { session: session.id })).map((window: { id: string }) => window.id)).toEqual(initialWindows.map((window: { id: string }) => window.id))
    await expect(controls.getByRole('button', { name: 'Forward', exact: true })).toBeDisabled()
    await controls.getByRole('button', { name: 'Back', exact: true }).click()
    await expect.poll(() => ui(chrome, 'eval', { tab: pane.id, expression: 'location.pathname' })).toBe('/command-two')
    await expect(controls.getByRole('button', { name: 'Forward', exact: true })).toBeEnabled()
    let identity = await ui(chrome, 'eval', { tab: pane.id, expression: 'window.identity' })
    let history = (await cli('state')).navigation[pane.id]
    let selection = (await cli('list-clients')).find((item: { id: string }) => item.id === client.id)
    for (let [direction, path] of [['Back', '/command-one'], ['Forward', '/command-three']]) {
      let before = await cli('list-windows', { session: session.id })
      // A modified hold should open the page, without the history menu swallowing it.
      await controls.getByRole('button', { name: direction, exact: true }).click({ modifiers: ['Meta'], delay: direction === 'Back' ? 500 : 0 })
      await expect.poll(async () => (await cli('list-windows', { session: session.id })).length).toBe(before.length + 1)
      let opened = (await cli('list-windows', { session: session.id })).find((window: { id: string }) => !before.some((item: { id: string }) => item.id === window.id))
      expect(opened.panes[0]).toMatchObject({ url: `${url}${path}`, profileId: profile.id })
      await ui(chrome, 'wait', { tab: opened.panes[0].id, selector: '#text' })
      expect(await ui(chrome, 'eval', { tab: opened.panes[0].id, expression: 'location.pathname' })).toBe(path)
      expect((await cli('state')).navigation[pane.id]).toEqual(history)
      expect(await ui(chrome, 'eval', { tab: pane.id, expression: 'window.identity' })).toBe(identity)
      expect((await cli('list-clients')).find((item: { id: string }) => item.id === client.id)).toEqual(selection)
      await expect(controls.getByRole('menu')).toHaveCount(0)
      await expect.poll(() => application.evaluate(({ BaseWindow }, target) => BaseWindow.getAllWindows().filter(window => window.isVisible()).some(window => window.contentView.children.some(view => {
        let bounds = view.getBounds()
        return 'webContents' in view && (view as Electron.WebContentsView).webContents.getURL() === target && bounds.width > 250 && bounds.height > 100
      })), `${url}/command-two`)).toBe(true)
    }
    await controls.getByRole('button', { name: 'Forward', exact: true }).click()
    await expect.poll(() => ui(chrome, 'eval', { tab: pane.id, expression: 'location.pathname' })).toBe('/command-three')
  } finally {
    await cli('detach-client', { client: client.id })
  }
})

test('refresh shows the tab spinner before Chromium begins the reload', async () => {
  let session = await cli('new-session', { name: 'immediate-refresh' })
  let tab = session.windows[0].panes[0], client = await cli('attach-session', { session: session.id })
  let chrome = await rendererForClient(client.id, client)
  let spinner = chrome.locator(`[data-window-id="${session.windows[0].id}"] [data-tab-loading]`)
  let releaseReload = () => application.evaluate(async () => {
    await new Promise<void>(resolve => setImmediate(resolve))
    ;(globalThis as any).bmuxTestReleaseReload?.()
  })
  try {
    await chrome.getByRole('button', { name: 'Address', exact: true }).click()
    let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
    await address.fill(`${url}/immediate-refresh`); await address.press('Enter')
    await cli('wait', { tab: tab.id, selector: '#text' })
    await expect(spinner).toHaveCount(0)
    let identity = await cli('eval', { tab: tab.id, expression: 'window.identity' })
    await application.evaluate(async ({ webContents }, target) => {
      // Let the interrupted Electron callback finish before touching WebContents.
      await new Promise<void>(resolve => setImmediate(resolve))
      let contents = webContents.getAllWebContents().find(contents => contents.getURL() === target)!
      let reload = contents.reload
      // Hold Chromium's reload so its loading events cannot satisfy the assertion.
      ;(globalThis as any).bmuxTestReleaseReload = () => {
        delete (globalThis as any).bmuxTestReleaseReload
        contents.reload = reload
        contents.reload()
      }
      contents.reload = () => undefined
    }, `${url}/immediate-refresh`)
    await chrome.getByRole('button', { name: 'Refresh', exact: true }).click()
    await expect(chrome.getByRole('group', { name: 'Pane address' }).getByText('loading…', { exact: true })).toHaveCount(0)
    await expect(spinner).toBeVisible()
    await releaseReload()
    await expect.poll(async () => {
      let next = await cli('eval', { tab: tab.id, expression: 'window.identity' }).catch(() => undefined)
      return typeof next === 'number' && next !== identity
    }).toBe(true)
    await expect(chrome.getByRole('group', { name: 'Pane address' }).getByText('loading…', { exact: true })).toHaveCount(0)
  } finally {
    await releaseReload()
    await cli('detach-client', { client: client.id })
  }
})

test('refresh interrupts an unfinished initial page load', async () => {
  let session = await cli('new-session', { name: 'initial-refresh' })
  let requests = heldRequests
  let window = await cli('new-window', { session: session.id, url: `${url}/slow-initial-refresh` })
  let tab = window.panes[0]
  await expect.poll(() => heldRequests).toBeGreaterThan(requests)
  requests = heldRequests
  await cli('reload', { tab: tab.id })
  await expect.poll(() => heldRequests).toBeGreaterThan(requests)
  await cli('stop', { tab: tab.id })
  await expect.poll(async () => Boolean((await cli('state')).loading[tab.id])).toBe(false)
})

test('mouse history buttons target their pane and pane shortcuts keep native keyboard focus', async () => {
  let config = path.join(directory, 'config.yaml')
  let original = await fs.readFile(config, 'utf8')
  await fs.writeFile(config, 'keyboard:\n  shortcuts:\n    Cmd+J: pane-down\n    Cmd+K: pane-up\n')
  await expect.poll(async () => (await cli('state')).keyboard.shortcuts['Cmd+J']).toBe('pane-down')
  let session = await cli('new-session', { name: 'native-navigation' })
  let upper = session.windows[0].panes[0]
  let client = await cli('attach-session', { session: session.id })
  let chrome = await rendererForClient(client.id)
  await ui(chrome, 'navigate', { tab: upper.id, url: `${url}/history-one` })
  await ui(chrome, 'navigate', { tab: upper.id, url: `${url}/history-two` })
  await ui(chrome, 'navigate', { tab: upper.id, url: `${url}/history-three` })
  let lower = await ui(chrome, 'split-window', { pane: upper.id, axis: 'vertical', url: `${url}/lower-scroll` })
  await ui(chrome, 'wait', { tab: lower.id, selector: '#text' })
  let otherClient: string | undefined
  try {
    await expect(chrome.locator('[data-browser-content]')).toHaveCount(2)
    await cli('focus-page', { client: client.id })
    let mouse = async (button: 'back' | 'forward', currentPath: string) => application.evaluate(async ({ webContents }, { button, target }) => {
      let contents = webContents.getAllWebContents().find(contents => contents.getURL() === target)!
      if (!contents.debugger.isAttached()) contents.debugger.attach('1.3')
      for (let type of ['mousePressed', 'mouseReleased']) await contents.debugger.sendCommand('Input.dispatchMouseEvent', { type, x: 100, y: 70, button, buttons: type === 'mousePressed' ? button === 'back' ? 8 : 16 : 0, clickCount: 1 })
    }, { button, target: `${url}/${currentPath}` })
    await cli('select-pane', { client: client.id, pane: lower.id })
    await mouse('back', 'history-three')
    await expect.poll(() => ui(chrome, 'eval', { tab: upper.id, expression: 'location.pathname' })).toBe('/history-two')
    expect(await ui(chrome, 'eval', { tab: lower.id, expression: 'location.pathname' })).toBe('/lower-scroll')
    await mouse('forward', 'history-two')
    await expect.poll(() => ui(chrome, 'eval', { tab: upper.id, expression: 'location.pathname' })).toBe('/history-three')
    let windowsBeforePopup = await cli('list-windows', { session: session.id })
    await ui(chrome, 'click', { tab: upper.id, selector: '#popup' })
    await expect.poll(async () => (await cli('list-windows', { session: session.id })).length).toBe(windowsBeforePopup.length + 1)
    let popupWindow = (await cli('list-windows', { session: session.id })).find((window: { id: string }) => !windowsBeforePopup.some((existing: { id: string }) => existing.id === window.id))
    await expect.poll(async () => (await cli('list-panes', { window: popupWindow.id }))[0].url).toBe(`${url}/popup`)
    expect((await cli('list-clients')).find((item: { id: string }) => item.id === client.id).windowId).toBe(popupWindow.id)
    await cli('kill-window', { window: popupWindow.id, confirm: true })
    await cli('select-window', { client: client.id, window: session.windows[0].id })
    expect((await cli('list-panes', { window: session.windows[0].id })).find((item: { id: string }) => item.id === upper.id)).toMatchObject({ id: upper.id })
    await cli('select-pane', { client: client.id, pane: upper.id })
    let focusedUrl = () => application.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())
    let key = async (keyCode: string, modifiers: Electron.KeyboardInputEvent['modifiers'] = []) => {
      await sendNativeKeys(application, [{ keyCode, modifiers }])
    }
    await expect.poll(focusedUrl).toBe(`${url}/history-three`)
    // Repeated activation must preserve the page's first responder and text caret.
    await ui(chrome, 'eval', { tab: upper.id, expression: 'document.querySelector("#text").focus()' })
    for (let attempt = 0; attempt < 3; attempt++) {
      await cli('activate-client', { client: client.id })
      expect(await focusedUrl()).toBe(`${url}/history-three`)
      expect(await ui(chrome, 'eval', { tab: upper.id, expression: 'document.hasFocus() && document.activeElement.id === "text"' })).toBe(true)
    }
    // Hand off the views to another native client, then refocus without a page click.
    let nativeId = (await cli('diagnostics')).windows.find((window: { id: string }) => window.id === client.id).nativeId
    otherClient = (await cli('attach-session', { session: session.id })).id
    await expect.poll(() => application.evaluate(({ BaseWindow }, id) => BaseWindow.fromId(id)?.isFocused(), nativeId)).toBe(false)
    // Wait for attachment to finish before reversing it. Inspector evaluations
    // can otherwise refocus the old window inside the new window's show stack.
    let otherNativeId = (await cli('diagnostics')).windows.find((window: { id: string }) => window.id === otherClient).nativeId
    await expect.poll(() => application.evaluate(({ BaseWindow }, { id, url }) => {
      let window = BaseWindow.fromId(id)
      return window?.isFocused() && window.contentView.children.some(view => 'webContents' in view && (view as Electron.WebContentsView).webContents.getURL() === url)
    }, { id: otherNativeId, url: `${url}/history-three` })).toBe(true)
    await application.evaluate(({ BaseWindow }, id) => new Promise<void>(resolve => setImmediate(() => { BaseWindow.fromId(id)!.focus(); resolve() })), nativeId)
    await expect.poll(focusedUrl).toBe(`${url}/history-three`)
    // No activate-client or focus-page calls between successive pane shortcuts.
    for (let attempt = 0; attempt < 8; attempt++) {
      await key('j', ['meta'])
      await expect.poll(focusedUrl, { intervals: [10, 20, 50] }).toBe(`${url}/lower-scroll`)
      await key('k', ['meta'])
      await expect.poll(focusedUrl, { intervals: [10, 20, 50] }).toBe(`${url}/history-three`)
    }
    await key('j', ['meta'])
    expect((await cli('list-clients')).find((item: { id: string }) => item.id === client.id).paneId).toBe(lower.id)
    await key('Down')
    await expect.poll(() => ui(chrome, 'eval', { tab: lower.id, expression: 'scrollY' })).toBeGreaterThan(0)
    expect(await ui(chrome, 'eval', { tab: upper.id, expression: 'scrollY' })).toBe(0)
  } finally {
    if (otherClient) await cli('detach-client', { client: otherClient })
    await cli('detach-client', { client: client.id })
    await fs.writeFile(config, original)
    await cli('settings.reload')
  }
})

test('permissions, downloads, pane cleanup, crash recovery, and native-client restore', async ({ desktop }) => {
  let session = (await cli('list-sessions'))[0]
  let window = session.windows[0]
  let profile = await cli('profile.create', { name: 'recovery', background: true })
  let pane = await cli('split-window', { pane: window.panes[0].id, profile: profile.id, url: `${url}/recovery` })
  let tab = pane
  await cli('wait', { tab: tab.id, selector: '#text' })
  await cli('eval', { tab: tab.id, expression: 'window.permissionResult="pending"; Notification.requestPermission().then(result=>window.permissionResult=result); true' })
  await expect.poll(async () => (await cli('permission.list')).length).toBe(1)
  let request = (await cli('permission.list'))[0]
  expect(request.profileId).toBe(profile.id)
  await cli('permission.respond', { id: request.id, allow: false })
  expect(await cli('eval', { tab: tab.id, expression: 'window.permissionResult' })).toBe('denied')

  await cli('click', { tab: tab.id, selector: 'a[href="/download"]' })
  await expect.poll(async () => (await cli('downloads')).find((download: { profileId: string }) => download.profileId === profile.id)?.state).toBe('completed')
  let download = (await cli('downloads')).find((download: { profileId: string }) => download.profileId === profile.id)
  expect(await fs.readFile(download.path, 'utf8')).toBe('download fixture')
  await fs.unlink(download.path)

  await application.evaluate(({ webContents }, url) => { let contents = webContents.getAllWebContents().find(contents => contents.getURL() === url); if (!contents) throw new Error('Fixture not found'); contents.forcefullyCrashRenderer() }, `${url}/recovery`)
  await expect.poll(async () => Boolean((await cli('state')).crashes[tab.id])).toBe(true)
  await cli('reload', { tab: tab.id })
  await cli('wait', { tab: tab.id, selector: '#text' })
  expect((await cli('state')).crashes[tab.id]).toBeUndefined()

  let before = (await cli('diagnostics')).panes
  await cli('kill-pane', { pane: pane.id })
  expect((await cli('diagnostics')).panes).toBe(before - 1)
  let sourceWindow = await cli('new-window', { session: session.id, name: 'move source' })
  let source = await cli('split-window', { pane: sourceWindow.panes[0].id })
  await cli('move-pane', { pane: source.id, window: window.id })
  expect((await cli('list-panes', { window: window.id })).some((pane: { id: string }) => pane.id === source.id)).toBe(true)

  let client = await cli('attach-session', { session: session.id })
  await cli('select-window', { client: client.id, window: sourceWindow.id })
  await closeTestApplication(application)
  application = await desktop.launch({ env: { BMUX_AGENT_ID: 'test-agent' } })
  await application.evaluate(async ({ app }) => { await app.whenReady() })
  await waitForServer()
  await expect.poll(async () => (await cli('list-clients')).length).toBe(1)
  expect((await cli('list-clients'))[0].windowId).toBe(sourceWindow.id)
  await cli('detach-client', { client: client.id })
  await cli('diagnostics')
  await new Promise(resolve => setTimeout(resolve, 2000))
  let metrics = await cli('diagnostics')
  let totalWorkingSetKB = metrics.processes.reduce((sum: number, process: { memory: { workingSetSize: number } }) => sum + process.memory.workingSetSize, 0)
  await fs.mkdir(path.join(root, 'artifacts'), { recursive: true })
  await fs.writeFile(path.join(root, 'artifacts/resource-sample.json'), JSON.stringify({ livePanes: metrics.panes, clients: metrics.visibleClients, workingSetMB: Math.round(totalWorkingSetKB / 1024), processes: metrics.processes }, null, 2))
})

test('removes a pane after an interrupted navigation and reports the recovery on restart', async ({ desktop }) => {
  let session = await cli('new-session', { name: 'navigation crash recovery' })
  let retained = session.windows[0].panes[0]
  let crashed = await cli('split-window', { pane: retained.id, url: `${url}/crash-candidate` })
  await cli('wait', { tab: crashed.id, selector: '#text' })
  let client = await cli('attach-session', { session: session.id })
  await cli('select-pane', { client: client.id, pane: crashed.id })
  await closeTestApplication(application)
  await fs.writeFile(path.join(directory, 'navigation-crash.json'), JSON.stringify({ version: 2, paneId: crashed.id, tabId: crashed.id, url: 'https://chromewebstore.google.com/detail/example' }))
  await fs.writeFile(path.join(directory, 'browser-run.json'), JSON.stringify({ version: 1, recovery: false }))
  application = await desktop.launch({ env: { BMUX_AGENT_ID: 'test-agent' } })
  await application.evaluate(async ({ app }) => { await app.whenReady() })
  await waitForServer()
  await expect.poll(async () => (await cli('state')).startupNotice).toBe('Removed a pane after chromewebstore.google.com crashed bmux during navigation.')
  expect((await cli('list-panes', { window: session.windows[0].id })).map((pane: { id: string }) => pane.id)).toEqual([retained.id])
  expect((await cli('list-clients')).find((item: { id: string }) => item.id === client.id).paneId).toBe(retained.id)
  let chrome = application.context().pages().find(page => page.url().endsWith('index.html'))!
  let notice = chrome.getByRole('status').filter({ hasText: 'Removed a pane after chromewebstore.google.com crashed bmux during navigation.' })
  await expect(notice).toBeVisible()
  let positions = await chrome.locator('[aria-label="Browser status"], [aria-label="Notifications"]').evaluateAll(elements => elements.map(element => element.getBoundingClientRect().top))
  expect(positions[1]).toBeGreaterThan(positions[0])
  await notice.getByRole('button', { name: 'Dismiss notification' }).click()
  await expect(notice).toHaveCount(0)
  await cli('detach-client', { client: client.id })
})

test('restores concurrently normally and one at a time after an application crash', async ({ desktop }) => {
  let originalConfig = await fs.readFile(path.join(directory, 'config.yaml'), 'utf8')
  await closeTestApplication(application)
  let eagerConfig = parseDocument(originalConfig)
  eagerConfig.setIn(['memory', 'lazyRestore'], false)
  await fs.writeFile(path.join(directory, 'config.yaml'), eagerConfig.toString())
  await launch(desktop)
  let session = await cli('new-session', { name: 'serialized restore' })
  let first = session.windows[0].panes[0]
  let second = await cli('split-window', { pane: first.id })
  await closeTestApplication(application)
  let stateFile = path.join(directory, 'state.json')
  let persisted = JSON.parse(await fs.readFile(stateFile, 'utf8'))
  let saved = persisted.sessions.find((item: { id: string }) => item.id === session.id)
  saved.windows[0].panes.find((pane: { id: string }) => pane.id === first.id).url = `${url}/slow-serialized-restore`
  saved.windows[0].panes.find((pane: { id: string }) => pane.id === second.id).url = `${url}/serialized-restore-second`
  await fs.writeFile(stateFile, JSON.stringify(persisted, null, 2))
  let before = heldRequests
  await launch(desktop)
  await expect.poll(() => heldRequests).toBeGreaterThan(before)
  await expect.poll(async () => application.evaluate(({ webContents }, target) => webContents.getAllWebContents().some(contents => contents.getURL() === target), `${url}/serialized-restore-second`)).toBe(true)
  for (let response of heldResponses) response.end()
  await closeTestApplication(application)
  await fs.writeFile(path.join(directory, 'browser-run.json'), JSON.stringify({ version: 1, recovery: false }))
  before = heldRequests
  await launch(desktop)
  await expect.poll(() => heldRequests).toBeGreaterThan(before)
  await expect.poll(async () => JSON.parse(await fs.readFile(path.join(directory, 'navigation-crash.json'), 'utf8')).paneId).toBe(first.id)
  expect(await application.evaluate(({ webContents }, target) => webContents.getAllWebContents().some(contents => contents.getURL() === target), `${url}/serialized-restore-second`)).toBe(false)
  for (let response of heldResponses) response.end()
  await expect.poll(async () => application.evaluate(({ webContents }, target) => webContents.getAllWebContents().some(contents => contents.getURL() === target), `${url}/serialized-restore-second`)).toBe(true)
  await expect.poll(() => fs.access(path.join(directory, 'navigation-crash.json')).then(() => false, () => true)).toBe(true)
})

test('imports Brave bookmark folders, opens them in the correct profile, and persists them', async ({ desktop }) => {
  let source = path.join(directory, 'brave-fixture')
  await fs.mkdir(path.join(source, 'Default'), { recursive: true })
  await fs.writeFile(path.join(source, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Imported work' } } } }))
  await fs.writeFile(path.join(source, 'Default', 'Bookmarks'), JSON.stringify({ roots: { bookmark_bar: { type: 'folder', name: 'Bookmarks bar', children: [{ type: 'folder', name: 'Projects', children: [{ type: 'url', name: 'Imported fixture', url: `${url}/imported` }, { type: 'url', name: 'Imported next fixture', url: `${url}/imported-next` }, { type: 'url', name: 'Unsupported bookmarklet', url: 'javascript:alert(1)' }] }] } } }))
  let result = await cli('import-brave', { source })
  expect(result.bookmarks).toBe(3)
  let profileId = result.profiles[0].profileId
  expect((await cli('import-brave', { source })).profiles[0]).toMatchObject({ profileId, created: false })
  let session = (await cli('list-sessions')).find((session: { defaultProfileId: string }) => session.defaultProfileId === profileId)
  let client = await cli('attach-session', { session: session.id })
  let chrome = application.windows().find(window => window.url().endsWith('/renderer/index.html'))!
  await chrome.getByRole('button', { name: 'Command prompt', exact: true }).click()
  await chrome.getByRole('combobox', { name: 'Command', exact: true }).fill('bookmarks')
  await chrome.getByRole('combobox', { name: 'Command', exact: true }).press('Enter')
  await expect(chrome.getByText('Projects', { exact: true })).toBeVisible()
  await expect(chrome.getByRole('button', { name: 'Unsupported bookmarklet', exact: true })).toBeDisabled()
  await expect(chrome.getByRole('button', { name: 'Drag Imported fixture to reorder' })).toHaveCount(0)
  await chrome.getByRole('button', { name: 'Reorder bookmarks', exact: true }).click()
  let handleSize = await chrome.getByRole('button', { name: 'Drag Imported fixture to reorder' }).evaluate(handle => {
    let title = handle.parentElement!.querySelector('[data-bookmark-title]')!
    let handleBounds = handle.getBoundingClientRect()
    let titleBounds = title.getBoundingClientRect()
    let style = getComputedStyle(handle)
    return { width: handleBounds.width, height: handleBounds.height, paddingLeft: style.paddingLeft, paddingRight: style.paddingRight, textGap: titleBounds.left - handleBounds.right }
  })
  expect(handleSize).toEqual({ width: 14, height: 18, paddingLeft: '0px', paddingRight: '0px', textGap: 18 })
  await chrome.screenshot({ path: path.join(root, 'artifacts/bookmarks.png') })
  await chrome.getByRole('textbox', { name: 'Search bookmarks' }).fill('Imported')
  await expect(chrome.getByRole('button', { name: 'Imported fixture', exact: true })).toBeVisible()
  await expect(chrome.getByRole('button', { name: 'Unsupported bookmarklet', exact: true })).toHaveCount(0)
  await expect(chrome.getByText('Profile: Imported work', { exact: true })).toHaveCount(0)
  await chrome.getByRole('textbox', { name: 'Search bookmarks' }).press('Escape')
  await expect(chrome.getByRole('textbox', { name: 'Search bookmarks' })).toHaveCount(0)
  await chrome.getByRole('button', { name: 'Command prompt', exact: true }).click()
  await chrome.getByRole('combobox', { name: 'Command', exact: true }).fill('bookmarks')
  await chrome.getByRole('combobox', { name: 'Command', exact: true }).press('Enter')
  await expect(chrome.getByRole('textbox', { name: 'Search bookmarks' })).toHaveValue('Imported')
  await chrome.getByRole('button', { name: 'Open Imported fixture in new tab', exact: true }).click()
  let opened = (await cli('list-windows', { session: session.id })).find((window: { panes: { url: string }[] }) => window.panes[0].url === `${url}/imported`)
  let pane = opened.panes[0]
  expect(pane.profileId).toBe(profileId)
  expect((await cli('list-clients')).find((item: { id: string }) => item.id === client.id).windowId).toBe(opened.id)
  await cli('wait', { pane: pane.id, selector: '#text' })
  await chrome.getByRole('button', { name: 'Address', exact: true }).click()
  let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
  await address.fill('Imported fixture')
  let bookmarkSuggestion = chrome.locator('[role="option"][data-kind="bookmark"]').filter({ hasText: 'Imported fixture' })
  await expect(bookmarkSuggestion).toHaveAttribute('data-kind', 'bookmark')
  await expect(bookmarkSuggestion.locator('svg')).toBeVisible()
  await expect(bookmarkSuggestion).not.toContainText('Bookmark')
  await address.press('ArrowDown')
  await address.press('Enter')
  await expect(address).toHaveCount(0)
  await chrome.getByRole('button', { name: 'Command prompt', exact: true }).click()
  await chrome.getByRole('combobox', { name: 'Command', exact: true }).fill('bookmarks')
  await chrome.getByRole('combobox', { name: 'Command', exact: true }).press('Enter')
  await expect(chrome.getByRole('button', { name: 'Imported fixture', exact: true })).toBeFocused()
  await chrome.getByRole('textbox', { name: 'Search bookmarks' }).hover()
  await chrome.getByRole('button', { name: 'Imported fixture', exact: true }).press('ArrowDown')
  await expect(chrome.getByRole('button', { name: 'Imported next fixture', exact: true })).toBeFocused()
  await chrome.getByRole('button', { name: 'Imported next fixture', exact: true }).press('Enter')
  expect((await cli('list-windows', { session: session.id })).some((window: { panes: { url: string }[] }) => window.panes[0].url === `${url}/imported-next`)).toBe(true)
  await chrome.getByRole('button', { name: 'Command prompt', exact: true }).click()
  await chrome.getByRole('combobox', { name: 'Command', exact: true }).fill('bookmarks')
  await chrome.getByRole('combobox', { name: 'Command', exact: true }).press('Enter')
  await chrome.getByRole('textbox', { name: 'Search bookmarks' }).fill('Imported')
  await chrome.getByRole('button', { name: 'Reorder bookmarks', exact: true }).click()
  await chrome.getByRole('button', { name: 'Drag Imported next fixture to reorder' }).dragTo(chrome.getByRole('button', { name: 'Imported fixture', exact: true }), { targetPosition: { x: 8, y: 2 } })
  await expect.poll(async () => (await cli('profile.list')).find((item: { id: string }) => item.id === profileId).bookmarks[0].children[0].children[0].title).toBe('Imported next fixture')
  let bookmarkRows = chrome.locator('div[data-bookmark-id] [data-bookmark-title]')
  await expect(bookmarkRows).toHaveText(['Imported next fixture', 'Imported fixture'])
  await chrome.getByRole('button', { name: 'Reorder bookmarks', exact: true }).click()
  await expect(bookmarkRows).toHaveText(['Imported fixture', 'Imported next fixture'])
  await chrome.getByRole('button', { name: 'Reorder bookmarks', exact: true }).click()
  await expect(bookmarkRows).toHaveText(['Imported next fixture', 'Imported fixture'])
  await chrome.getByRole('button', { name: 'Drag Imported fixture to reorder' }).dragTo(chrome.getByRole('button', { name: 'Imported next fixture', exact: true }), { targetPosition: { x: 8, y: 2 } })
  await expect(bookmarkRows).toHaveText(['Imported fixture', 'Imported next fixture'])
  await chrome.getByRole('button', { name: 'Drag Imported next fixture to reorder' }).dragTo(chrome.getByRole('button', { name: 'Imported fixture', exact: true }), { targetPosition: { x: 8, y: 2 } })
  await expect(bookmarkRows).toHaveText(['Imported next fixture', 'Imported fixture'])
  await chrome.getByRole('textbox', { name: 'Search bookmarks' }).fill('Projects')
  await expect(chrome.getByRole('button', { name: 'Imported fixture', exact: true })).toBeVisible()
  await chrome.getByRole('button', { name: 'Drag Imported fixture to reorder' }).dragTo(chrome.getByRole('button', { name: 'Imported next fixture', exact: true }), { targetPosition: { x: 8, y: 2 } })
  await expect.poll(async () => (await cli('profile.list')).find((item: { id: string }) => item.id === profileId).bookmarks[0].children[0].children[0].title).toBe('Imported fixture')
  expect(await cli('eval', { pane: pane.id, expression: 'localStorage.getItem("profile")' })).toBeNull()
  await cli('detach-client', { client: client.id })
  await closeTestApplication(application)
  await launch(desktop)
  let profile = (await cli('profile.list')).find((profile: { id: string }) => profile.id === profileId)
  expect(profile.bookmarks[0].children[0].children).toHaveLength(3)
  expect(profile.bookmarks[0].children[0].children[0].title).toBe('Imported fixture')
  expect((await fs.readdir(directory)).some(name => name.startsWith('state.before-brave-'))).toBe(true)
})

test('URL entry after import attaches the live page; native shortcuts and commands work', async () => {
  let source = path.join(directory, 'brave-fixture')
  await fs.mkdir(path.join(source, 'Default'), { recursive: true })
  await fs.writeFile(path.join(source, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Imported work' } } } }))
  await fs.writeFile(path.join(source, 'Default', 'Bookmarks'), JSON.stringify({ roots: { bookmark_bar: { type: 'folder', name: 'Bookmarks bar', children: [] } } }))
  let session = await cli('new-session', { name: 'UI regression' })
  let pane = session.windows[0].panes[0], tab = pane
  await cli('import-brave', { source })
  let client = await cli('attach-session', { session: session.id })
  let chrome = application.context().pages().find(page => page.url().endsWith('index.html'))!
  await chrome.getByRole('button', { name: 'Address', exact: true }).click()
  let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
  await address.fill(`${url}/entered-in-ui`)
  await address.press('Enter')
  await expect(address).toHaveCount(0)
  await expect.poll(async () => (await cli('tab.list', { pane: pane.id }))[0].url).toBe(`${url}/entered-in-ui`)
  await expect.poll(async () => { await cli('activate-client', { client: client.id }); return application.evaluate(({ BaseWindow }, url) => BaseWindow.getAllWindows().some(window => window.isVisible() && window.contentView.children.some(view => 'webContents' in view && (view as Electron.WebContentsView).webContents.getURL() === url)), `${url}/entered-in-ui`) }).toBe(true)
  // Deliver keys to the actual page WebContents, not to the React document.
  await application.evaluate(({ webContents }, url) => {
    let page = webContents.getAllWebContents().find(page => page.getURL() === url)!
    page.focus()
    page.sendInputEvent({ type: 'keyDown', keyCode: 'l', modifiers: ['meta'] })
    page.sendInputEvent({ type: 'keyUp', keyCode: 'l', modifiers: ['meta'] })
  }, `${url}/entered-in-ui`)
  await expect(address).toBeFocused()
  await address.fill(`${url}/second-ui-navigation`)
  await address.press('Enter')
  await expect(address).toHaveCount(0)
  await expect.poll(async () => (await cli('tab.list', { pane: pane.id }))[0].url).toBe(`${url}/second-ui-navigation`)
  await cli('activate-client', { client: client.id })
  await cli('focus-page', { client: client.id })
  await application.evaluate(({ webContents }, url) => {
    let page = webContents.getFocusedWebContents()!
    for (let event of [{ keyCode: 'b', modifiers: ['control'] }, { keyCode: 'Shift', modifiers: ['shift'] }, { keyCode: '?', modifiers: ['shift'] }] satisfies Omit<Electron.KeyboardInputEvent, 'type'>[]) {
      page.sendInputEvent({ type: 'keyDown', ...event }); page.sendInputEvent({ type: 'keyUp', ...event })
    }
  }, `${url}/second-ui-navigation`)
  await expect(chrome.getByRole('dialog', { name: 'Help' })).toBeVisible()
  await chrome.keyboard.press('Escape')
  await expect(chrome.getByRole('dialog')).toHaveCount(0)
  await application.evaluate(({ webContents }) => {
    let chrome = webContents.getAllWebContents().find(page => page.getURL().endsWith('/renderer/index.html'))!
    chrome.focus()
    for (let event of [{ keyCode: 'b', modifiers: ['control'] }, { keyCode: 'Shift', modifiers: ['shift'] }, { keyCode: ':', modifiers: ['shift'] }] satisfies Omit<Electron.KeyboardInputEvent, 'type'>[]) {
      chrome.sendInputEvent({ type: 'keyDown', ...event }); chrome.sendInputEvent({ type: 'keyUp', ...event })
    }
  })
  let command = chrome.getByRole('combobox', { name: 'Command', exact: true })
  await expect(command).toBeFocused()
  await command.fill('new-window -n "from prompt"')
  await command.press('Enter')
  await expect(command).toHaveCount(0)
  await expect(chrome.getByRole('button', { name: '2:from prompt*', exact: true })).toBeVisible()
  await chrome.getByRole('button', { name: 'Command prompt' }).click()
  await command.fill('open not-a-protocol://example')
  await command.press('Enter')
  await expect(chrome.getByRole('status')).toContainText('Only http')
  await command.press('Escape')
  await chrome.getByRole('button', { name: '1:bmux fixture', exact: true }).click()
  await cli('client.overlay', { client: client.id, visible: true })
  await chrome.waitForTimeout(200)
  await chrome.screenshot({ path: path.join(root, 'artifacts/minimal-ui.png') })
  await cli('client.overlay', { client: client.id, visible: false })
  await cli('detach-client', { client: client.id })
})

test('pane address bars navigate independently and leave window switching available', async () => {
  let profile = await cli('profile.create', { name: 'pane-addresses' })
  let session = await cli('new-session', { name: 'pane-addresses', profile: profile.id })
  let window = session.windows[0], first = window.panes[0]
  let second = await cli('split-window', { pane: first.id, url: `${url}/second-pane` })
  let third = await cli('split-window', { pane: second.id, axis: 'vertical', url: `${url}/third-pane` })
  await cli('navigate', { tab: first.id, url: `${url}/first-pane` })
  let other = await cli('new-window', { session: session.id, name: 'other' })
  let client = await cli('attach-session', { session: session.id })
  let chrome = application.context().pages().find(page => page.url().endsWith('/renderer/index.html'))!
  let status = chrome.getByRole('contentinfo', { name: 'Browser status' })
  let secondPane = chrome.locator(`[data-pane-id="${second.id}"]`)
  let address = secondPane.getByRole('textbox', { name: 'URL or search', exact: true })
  await expect(chrome.getByRole('group', { name: 'Pane address', exact: true })).toHaveCount(3)
  await expect(status.getByRole('button', { name: 'Address', exact: true })).toHaveCount(0)
  // Clicking an inactive pane must select it without handing typing focus to its page.
  await secondPane.getByRole('button', { name: 'Address', exact: true }).click()
  await expect(address).toBeFocused()
  await expect(address).toHaveValue(`${url}/second-pane`)
  await address.press('Tab')
  await expect.poll(async () => (await cli('list-clients')).find((item: { id: string }) => item.id === client.id)?.windowId).toBe(other.id)
  await cli('select-window', { client: client.id, window: window.id })
  await secondPane.getByRole('button', { name: 'Address', exact: true }).click()
  await expect(address).toBeFocused()
  await expect(status.getByRole('button', { name: '1:bmux fixture*', exact: true })).toBeVisible()
  await address.fill(`${url}/edited-second-pane`); await address.press('Enter')
  await expect(address).toHaveCount(0)
  await cli('wait', { tab: second.id, selector: '#text' })
  expect((await cli('list-panes', { window: window.id })).map((pane: { url: string }) => pane.url)).toEqual([`${url}/first-pane`, `${url}/edited-second-pane`, `${url}/third-pane`])
  await cli('select-pane', { client: client.id, pane: third.id })
  await expect.poll(async () => chrome.locator(`[data-pane-id="${third.id}"]`).getAttribute('data-focused-pane')).toBe('true')
  let activeBorder = await chrome.locator(`[data-pane-id="${third.id}"]`).evaluate(element => {
    let pane = element.getBoundingClientRect(), address = element.querySelector('[aria-label="Pane address"]')!.getBoundingClientRect(), style = getComputedStyle(element)
    return { color: style.borderTopColor, widths: [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth], addressOffset: address.y - pane.y }
  })
  expect(activeBorder).toEqual({ color: 'rgb(131, 145, 123)', widths: ['1px', '1px', '1px', '1px'], addressOffset: 1 })
  await cli('toggle-pane-zoom', { client: client.id })
  await expect(chrome.locator('[data-pane-id]')).toHaveCount(1)
  await expect(chrome.locator(`[data-pane-id="${third.id}"]`).getByRole('group', { name: 'Pane address' })).toBeVisible()
  expect((await cli('list-clients'))[0].zoomedPaneId).toBe(third.id)
  await cli('toggle-pane-zoom', { client: client.id })
  await expect(chrome.locator('[data-pane-id]')).toHaveCount(3)
  expect((await cli('list-clients'))[0].zoomedPaneId).toBeNull()
  await cli('select-pane', { client: client.id, pane: second.id })
  // Every native page must fit below its own address row in both split directions.
  await cli('activate-client', { client: client.id })
  for (let pane of [first, second, third]) {
    let container = chrome.locator(`[data-pane-id="${pane.id}"]`)
    let bar = await container.getByRole('group', { name: 'Pane address' }).boundingBox()
    let content = await container.locator('[data-browser-content]').boundingBox()
    expect(content!.y).toBe(bar!.y + bar!.height)
    let target = pane.id === second.id ? `${url}/edited-second-pane` : pane.id === first.id ? `${url}/first-pane` : `${url}/third-pane`
    await expect.poll(() => application.evaluate(({ BaseWindow }, target) => {
      let view = BaseWindow.getAllWindows().filter(window => window.isVisible()).flatMap(window => window.contentView.children).find(view => 'webContents' in view && (view as Electron.WebContentsView).webContents.getURL() === target)
      return view?.getBounds()
    }, target)).toEqual({ x: Math.round(content!.x), y: Math.round(content!.y), width: Math.round(content!.width), height: Math.round(content!.height) })
  }
  await cli('focus-page', { client: client.id })
  await application.evaluate(({ webContents }) => {
    let page = webContents.getFocusedWebContents()!
    page.sendInputEvent({ type: 'keyDown', keyCode: 'l', modifiers: ['meta'] })
    page.sendInputEvent({ type: 'keyUp', keyCode: 'l', modifiers: ['meta'] })
  })
  await expect(address).toBeFocused()
  await address.fill('not-a-protocol://example'); await address.press('Enter')
  await expect(secondPane.getByRole('status')).toContainText('Only http')
  await chrome.getByRole('button', { name: 'Close URL search', exact: true }).click()
  await expect(secondPane.getByRole('button', { name: 'Address', exact: true })).toHaveValue(`${url}/edited-second-pane`)
  await secondPane.getByRole('button', { name: 'Address', exact: true }).click()
  await expect(chrome.getByRole('listbox', { name: 'Address suggestions' })).toHaveCount(0)
  await address.fill('one two three')
  await application.evaluate(({ webContents }) => {
    let chrome = webContents.getFocusedWebContents()!
    chrome.sendInputEvent({ type: 'keyDown', keyCode: 'w', modifiers: ['control'] })
    chrome.sendInputEvent({ type: 'keyDown', keyCode: 'w', modifiers: ['control', 'isautorepeat'] })
    chrome.sendInputEvent({ type: 'keyUp', keyCode: 'w', modifiers: ['control'] })
  })
  await expect(address).toHaveValue('one ')
  // Finish navigation before checking the suggestion overlay's geometry.
  await expect.poll(async () => !!(await cli('state')).loading[second.id]).toBe(false)
  let contentBeforeSuggestions = await secondPane.locator('[data-browser-content]').boundingBox()
  await address.fill('edited-second-pane')
  let suggestions = chrome.getByRole('listbox', { name: 'Address suggestions' })
  await expect(suggestions).toBeVisible()
  await expect.poll(() => application.evaluate(({ BaseWindow, WebContentsView }, target) => BaseWindow.getAllWindows().filter(window => window.isVisible()).some(window => window.contentView.children.some(view => view instanceof WebContentsView && view.webContents.getURL() === target && view.getVisible())), `${url}/edited-second-pane`)).toBe(true)
  await expect(secondPane.locator('[data-pane-content]')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  let suggestionBounds = await suggestions.boundingBox()
  let contentWithSuggestions = await secondPane.locator('[data-browser-content]').boundingBox()
  expect(contentWithSuggestions!.y).toBe(contentBeforeSuggestions!.y)
  expect(suggestionBounds!.y).toBe(contentWithSuggestions!.y)
  expect(suggestionBounds!.x).toBe(contentWithSuggestions!.x)
  expect(suggestionBounds!.width).toBe(contentWithSuggestions!.width)
  expect(suggestionBounds!.height).toBeLessThan(contentWithSuggestions!.height / 2)
  expect(await suggestions.evaluate(element => parseFloat(getComputedStyle(element).maxHeight))).toBeLessThan(contentWithSuggestions!.height)
  await expect(suggestions.getByRole('option').first()).toHaveAttribute('data-kind', 'search')
  await expect(suggestions.getByRole('option').first()).toHaveAttribute('aria-selected', 'true')
  await address.press('ArrowDown')
  await expect(suggestions.getByRole('option').nth(1)).toHaveAttribute('aria-selected', 'true')
  await expect(address).toBeFocused()
  await expect(address).toHaveValue(`${url}/edited-second-pane`)
  await expect.poll(() => address.evaluate(element => { let input = element as HTMLInputElement; return { start: input.selectionStart, end: input.selectionEnd } })).toEqual({ start: 0, end: `${url}/edited-second-pane`.length })
  await address.press('ArrowUp')
  await expect(address).toHaveValue('edited-second-pane')
  await address.press('ArrowDown')
  await address.press('Enter')
  await expect(address).toHaveCount(0)
  await secondPane.getByRole('button', { name: 'Address', exact: true }).click()
  await address.fill('http')
  await expect.poll(() => address.evaluate(element => { let input = element as HTMLInputElement; return { value: input.value, start: input.selectionStart, end: input.selectionEnd } })).toEqual({ value: 'http', start: 4, end: 4 })
  await address.press('ArrowDown')
  await expect(address).toHaveValue(`${url}/edited-second-pane`)
  await address.press('ArrowRight')
  await expect(address).toHaveValue(`${url}/edited-second-pane`)
  await expect.poll(() => address.evaluate(element => { let input = element as HTMLInputElement; return { start: input.selectionStart, end: input.selectionEnd } })).toEqual({ start: `${url}/edited-second-pane`.length, end: `${url}/edited-second-pane`.length })
  await address.press('Backspace')
  await expect(address).toHaveValue(`${url}/edited-second-pan`)
  await application.evaluate(({ webContents }) => {
    let chrome = webContents.getFocusedWebContents()!
    chrome.sendInputEvent({ type: 'keyDown', keyCode: 'l', modifiers: ['meta'] })
    chrome.sendInputEvent({ type: 'keyUp', keyCode: 'l', modifiers: ['meta'] })
  })
  await expect.poll(() => address.evaluate(element => { let input = element as HTMLInputElement; return { start: input.selectionStart, end: input.selectionEnd, length: input.value.length } })).toEqual({ start: 0, end: 0, length: `${url}/edited-second-pan`.length })
  await address.press('Enter')
  await expect(address).toHaveCount(0)
  await expect.poll(async () => (await cli('tab.list', { pane: second.id })).find((tab: { id: string }) => tab.id === second.id)?.url).toBe(`${url}/edited-second-pan`)
  await secondPane.getByRole('button', { name: 'Address', exact: true }).click()
  await address.fill(`${url}/unsaved`)
  await status.getByRole('button', { name: '2:other', exact: true }).click()
  await expect.poll(async () => (await cli('list-clients'))[0].windowId).toBe(other.id)
  await expect(chrome.getByRole('textbox', { name: 'URL or search', exact: true })).toHaveCount(0)
  await status.getByRole('button', { name: '1:bmux fixture', exact: true }).click()
  await expect(secondPane.getByRole('button', { name: 'Address', exact: true })).toHaveValue(`${url}/edited-second-pan`)
  for (let pane of [first, third]) {
    let container = chrome.locator(`[data-pane-id="${pane.id}"]`)
    await container.getByRole('button', { name: 'Address', exact: true }).click()
    let input = container.getByRole('textbox', { name: 'URL or search', exact: true })
    await expect(input).toBeFocused()
    await expect(input).toBeVisible()
    expect((await input.boundingBox())!.width).toBeGreaterThan(24)
    await input.fill('pane')
    await expect(suggestions).toBeVisible()
    for (let ratio of [.4, .6]) {
      let layout = (await cli('list-windows', { session: session.id })).find((item: { id: string }) => item.id === window.id).layout
      await cli('resize-pane', { window: window.id, split: layout.id, ratio })
      await expect.poll(() => suggestions.evaluate(element => {
        let list = element.getBoundingClientRect()
        let content = document.querySelector('[data-focused-pane="true"] [data-browser-content]')!.getBoundingClientRect()
        return Math.abs(list.x - content.x) < 1 && Math.abs(list.width - content.width) < 1 && list.y === content.y && list.bottom <= content.bottom && parseFloat(getComputedStyle(element).maxHeight) <= content.height
      })).toBe(true)
    }
    await chrome.getByRole('button', { name: 'Close URL search', exact: true }).click()
  }
  await cli('detach-client', { client: client.id })
})

test('Command+L shows and replaces the URL during pending navigations', async () => {
  let session = await cli('new-session', { name: 'pending-address' })
  let tab = session.windows[0].panes[0]
  let client = await cli('attach-session', { session: session.id })
  let chrome = application.context().pages().find(page => page.url().endsWith('/renderer/index.html'))!
  let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
  let openAddress = async () => {
    await cli('activate-client', { client: client.id })
    await cli('focus-page', { client: client.id })
    await sendNativeKeys(application, [{ keyCode: 'l', modifiers: ['meta'] }])
  }

  await cli('navigate', { tab: tab.id, url: `${url}/pending-tab`, waitUntil: 'none' })
  await expect.poll(async () => (await cli('state')).pendingUrls[tab.id]).toBe(`${url}/pending-tab`)
  await expect(chrome.getByRole('button', { name: 'Address', exact: true })).toHaveValue(`${url}/pending-tab`)
  await openAddress()
  await expect(address).toHaveValue(`${url}/pending-tab`)
  await address.fill(`${url}/replaced`); await address.press('Enter')
  await expect.poll(async () => (await cli('tab.list', { pane: session.windows[0].panes[0].id }))[0].url).toBe(`${url}/replaced`)

  await cli('eval', { tab: tab.id, expression: 'location.href = "/pending-tab"; true' })
  await expect.poll(async () => (await cli('state')).pendingUrls[tab.id]).toBe(`${url}/pending-tab`)
  await openAddress()
  await expect(address).toHaveValue(`${url}/pending-tab`)
  await chrome.getByRole('button', { name: 'Close URL search', exact: true }).click()
  await cli('stop', { tab: tab.id })
  await cli('detach-client', { client: client.id })
})

test('replaced URL bar loads and link redirects keep the native page visible while resources load', async () => {
  let session = await cli('new-session', { name: 'navigation-aborts' })
  let tab = session.windows[0].panes[0]
  let client = await cli('attach-session', { session: session.id })
  let chrome = await rendererForClient(client.id, client)
  let openUrl = async (target: string) => {
    await cli('activate-client', { client: client.id })
    await chrome.getByRole('button', { name: 'Address', exact: true }).click()
    let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
    await address.fill(target); await address.press('Enter')
    await expect(address).toHaveCount(0)
  }
  let visibleWhileLoading = async (target: string) => {
    await expect.poll(async () => (await cli('tab.list', { pane: tab.id }))[0].url).toBe(target)
    let current = await cli('state')
    expect(current.loading[tab.id]).toBe(true)
    expect(current.crashes[tab.id]).toBeUndefined()
    expect(current.pendingUrls[tab.id]).toBeUndefined()
    await expect.poll(() => application.evaluate(({ BaseWindow }, target) => BaseWindow.getAllWindows().filter(window => window.isVisible()).some(window => window.contentView.children.some(view => 'webContents' in view && (view as Electron.WebContentsView).webContents.getURL() === target)), target)).toBe(true)
    await expect(chrome.getByText(/ERR_ABORTED/)).toHaveCount(0)
  }
  try {
    await openUrl(`${url}/pending-tab`)
    await expect.poll(async () => (await cli('state')).pendingUrls[tab.id]).toBe(`${url}/pending-tab`)
    await openUrl(`${url}/slow-replacement`)
    await visibleWhileLoading(`${url}/slow-replacement`)
    await cli('stop', { tab: tab.id })

    await openUrl(`${url}/redirect-abort`)
    await visibleWhileLoading(`${url}/slow-redirected`)
    await cli('stop', { tab: tab.id })

    await cli('navigate', { tab: tab.id, url })
    let page = application.context().pages().find(page => page.url() === url || page.url() === `${url}/`)!
    await page.locator('#background-link').evaluate(element => { element.setAttribute('href', '/redirect-abort') })
    await page.locator('#background-link').click()
    await visibleWhileLoading(`${url}/slow-redirected`)
  } finally {
    await cli('stop', { tab: tab.id })
    await cli('detach-client', { client: client.id })
    await cli('kill-session', { session: session.id, confirm: true })
  }
})

test('real navigation failures stay visible and clear as soon as a replacement commits', async () => {
  let session = await cli('new-session', { name: 'navigation-recovery' })
  let tab = session.windows[0].panes[0]
  let client = await cli('attach-session', { session: session.id })
  try {
    await cli('navigate', { tab: tab.id, url: `${url}/navigation-failure`, waitUntil: 'none' })
    await expect.poll(async () => (await cli('state')).crashes[tab.id]).toContain('ERR_EMPTY_RESPONSE')
    await cli('navigate', { tab: tab.id, url: `${url}/slow-recovery`, waitUntil: 'none' })
    await expect.poll(async () => (await cli('tab.list', { pane: tab.id }))[0].url).toBe(`${url}/slow-recovery`)
    let current = await cli('state')
    expect(current.crashes[tab.id]).toBeUndefined()
    expect(current.loading[tab.id]).toBe(true)
  } finally {
    await cli('stop', { tab: tab.id })
    await cli('detach-client', { client: client.id })
    await cli('kill-session', { session: session.id, confirm: true })
  }
})

test('stalled loads cannot block shortcuts, independent windows, or live keyboard settings', async () => {
  let session = await cli('new-session', { name: 'slow-loading' })
  let first = session.windows[0], tab = first.panes[0]
  let second = await cli('new-window', { session: session.id, name: 'second' })
  let client = await cli('attach-session', { session: session.id })
  let chrome = await rendererForClient(client.id, client)
  await chrome.getByRole('button', { name: 'Address', exact: true }).click()
  let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
  await address.fill(`${url}/slow-stalled`); await address.press('Enter')
  await expect(address).toHaveCount(0, { timeout: 1500 })
  await expect(chrome.getByRole('button', { name: 'Address', exact: true })).toHaveValue(`${url}/slow-stalled`)
  await expect.poll(async () => Boolean((await cli('state')).loading[tab.id])).toBe(true)
  let nativeKeys = async (events: Omit<Electron.KeyboardInputEvent, 'type'>[], expectedPageUrl?: string) => {
    await cli('activate-client', { client: client.id })
    await cli('focus-page', { client: client.id })
    if (expectedPageUrl) await expect.poll(() => application.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL(), expectedPageUrl), { intervals: [10, 20, 50] }).toBe(expectedPageUrl)
    await sendNativeKeys(application, events)
  }
  await cli('focus-page', { client: client.id })
  await nativeKeys([{ keyCode: 'b', modifiers: ['control'] }, { keyCode: 'c' }])
  await expect.poll(async () => (await cli('list-windows', { session: session.id })).length, { timeout: 1500 }).toBe(3)
  expect((await cli('diagnostics')).windows.find((window: { id: string }) => window.id === client.id).focused).toBe(true)
  let third = (await cli('list-windows', { session: session.id }))[2]
  await expect.poll(async () => (await cli('list-clients'))[0].windowId).toBe(third.id)
  await expect.poll(async () => application.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().filter(window => window.isVisible()).flatMap(window => window.contentView.children.filter(view => 'webContents' in view).map(view => (view as Electron.WebContentsView).webContents.getURL())).some(url => url.endsWith('/slow-stalled'))), { timeout: 1500 }).toBe(false)
  await expect(address).toBeFocused()
  await address.fill(`${url}/independent`); await address.press('Enter')
  await cli('wait', { tab: third.panes[0].id, selector: '#text' })
  let windows = await cli('list-windows', { session: session.id })
  expect(windows.map((window: { panes: { url: string }[] }) => window.panes[0].url)).toEqual([`${url}/slow-stalled`, 'about:blank', `${url}/independent`])
  let start = Date.now()
  await cli('select-window', { client: client.id, window: first.id })
  expect(Date.now() - start).toBeLessThan(1500)
  await cli('activate-client', { client: client.id })
  await expect.poll(async () => application.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().filter(window => window.isVisible()).flatMap(window => window.contentView.children.filter(view => 'webContents' in view).map(view => (view as Electron.WebContentsView).webContents.getURL())).some(url => url.endsWith('/slow-stalled')))).toBe(true)
  await cli('focus-page', { client: client.id })
  let requests = heldRequests
  await nativeKeys([{ keyCode: 'r', modifiers: ['meta'] }], `${url}/slow-stalled`)
  await expect.poll(() => heldRequests).toBeGreaterThan(requests)
  await nativeKeys([{ keyCode: 'b', modifiers: ['control'] }, { keyCode: '?', modifiers: ['shift'] }])
  await expect(chrome.getByRole('dialog', { name: 'Help' })).toBeVisible()
  await chrome.keyboard.press('Escape')
  await cli('stop', { tab: tab.id })
  await expect.poll(async () => Boolean((await cli('state')).loading[tab.id])).toBe(false)
  // A load started through the agent API also must not block human controls.
  let pending = cli('navigate', { tab: tab.id, url: `${url}/slow-stalled?agent=1` }).catch(() => undefined)
  await expect.poll(async () => Boolean((await cli('state')).loading[tab.id])).toBe(true)
  await cli('select-window', { client: client.id, window: second.id })
  await cli('stop', { tab: tab.id }); await pending
  let config = path.join(directory, 'config.yaml')
  let statusBar = chrome.getByRole('contentinfo', { name: 'Browser status' })
  await fs.writeFile(config, 'statusBar: bottom\nkeyboard:\n  prefix: Ctrl+X\n  shortcuts:\n    Cmd+R: null\n')
  await expect.poll(async () => (await cli('state')).keyboard.prefix).toBe('Ctrl+X')
  await expect.poll(async () => (await statusBar.boundingBox())!.y).toBeGreaterThan((await chrome.locator('main').boundingBox())!.y)
  expect((await cli('state')).statusBar).toBe('bottom')
  expect((await cli('state')).keyboard.shortcuts['Cmd+R']).toBeUndefined()
  await application.evaluate(({ webContents }) => webContents.getAllWebContents().find(page => page.getURL().endsWith('/renderer/index.html'))!.focus())
  await nativeKeys([{ keyCode: 'x', modifiers: ['control'] }, { keyCode: '?', modifiers: ['shift'] }])
  await expect(chrome.getByRole('dialog', { name: 'Help' })).toBeVisible()
  await expect(chrome.getByText('Ctrl+X then ?', { exact: true })).toBeVisible()
  await chrome.keyboard.press('Escape')
  await cli('select-window', { client: client.id, window: first.id })
  await cli('select-window', { client: client.id, window: second.id })
  let selectedWindow = async () => (await cli('state')).model.clients.find((item: { id: string }) => item.id === client.id).windowId
  await nativeKeys([{ keyCode: ',', modifiers: ['meta'] }])
  await expect.poll(selectedWindow).toBe(first.id)
  await nativeKeys([{ keyCode: '.', modifiers: ['meta'] }])
  await expect.poll(selectedWindow).toBe(second.id)
  await nativeKeys([{ keyCode: ',', modifiers: ['meta', 'shift'] }])
  await expect(chrome.getByRole('dialog', { name: 'Settings' })).toBeVisible()
  await chrome.getByRole('tab', { name: 'Memory' }).click()
  await expect(chrome.getByRole('checkbox', { name: 'Load inactive sessions on demand' })).toBeChecked()
  let help = chrome.locator('[data-help*="use Keep Page Loaded for important windows"]')
  await help.hover()
  await expect(chrome.getByRole('tooltip')).toContainText('use Keep Page Loaded for important windows')
  await help.click()
  await expect(chrome.getByRole('checkbox', { name: 'Load inactive sessions on demand' })).toBeChecked()
  await chrome.getByRole('combobox', { name: 'Unload idle pages' }).selectOption('5')
  await expect.poll(async () => (await cli('state')).memory.idleUnloadMinutes).toBe(5)
  await chrome.getByRole('combobox', { name: 'Unload idle pages' }).selectOption('0')
  await fs.writeFile(config, 'keyboard: [broken')
  await expect.poll(async () => Boolean((await cli('state')).configError)).toBe(true)
  expect((await cli('state')).keyboard.prefix).toBe('Ctrl+X')
  await fs.writeFile(config, 'statusBar: top\nkeyboard: {}\n')
  await expect.poll(async () => (await cli('state')).configError).toBeNull()
  await expect.poll(async () => (await statusBar.boundingBox())!.y - (await chrome.locator('main').boundingBox())!.y).toBeLessThan(0)
  await cli('detach-client', { client: client.id })
  for (let response of heldResponses) response.end()
})

test('CLI page navigation keys scroll an unselected pane without moving selection', async () => {
  let session = await cli('new-session', { name: 'agent-scroll' })
  let pane = session.windows[0].panes[0]
  let client = await cli('attach-session', { session: session.id })
  await cli('navigate', { pane: pane.id, url: `${url}/agent-scroll` })
  await cli('wait', { pane: pane.id, selector: 'body' })
  await cli('eval', { pane: pane.id, expression: "document.body.style.minHeight = '6000px'" })
  let other = await cli('split-window', { pane: pane.id, url: `${url}/human-page` })
  await cli('select-pane', { client: client.id, pane: other.id })
  let scroll = () => cli('eval', { pane: pane.id, expression: 'scrollY' }) as Promise<number>
  await cli('key', { pane: pane.id, key: 'PageDown' })
  await expect.poll(scroll).toBeGreaterThan(100)
  await expect.poll(async () => {
    let before = await scroll()
    await new Promise(resolve => setTimeout(resolve, 100))
    return Math.abs((await scroll()) - before)
  }).toBe(0)
  await cli('key', { pane: pane.id, key: 'PageUp' })
  // Wait for each animation to finish before sending the opposite scroll command.
  await expect.poll(scroll).toBe(0)
  let bottom = await cli('eval', { pane: pane.id, expression: 'document.scrollingElement.scrollHeight - innerHeight' })
  expect(bottom).toBeGreaterThan(4000)
  await cli('key', { pane: pane.id, key: 'End' })
  await expect.poll(scroll).toBe(bottom)
  await cli('key', { pane: pane.id, key: 'Home' })
  await expect.poll(scroll).toBe(0)
  expect((await cli('state')).model.clients.find((item: { id: string }) => item.id === client.id).paneId).toBe(other.id)
  await cli('detach-client', { client: client.id })
})

test('configured Vim page keys scroll, reload, and open find outside text fields', async () => {
  let config = path.join(directory, 'config.yaml'), previous = await fs.readFile(config, 'utf8')
  await fs.writeFile(config, 'accessibility: true\nkeyboard:\n  shortcuts:\n    Shift+H: { action: back, when: pane-not-editing }\n    Shift+L: { action: forward, when: pane-not-editing }\n    j: { action: scroll-down, when: pane-not-editing }\n    k: { action: scroll-up, when: pane-not-editing }\n    d: { action: scroll-half-down, when: pane-not-editing }\n    u: { action: scroll-half-up, when: pane-not-editing }\n    Shift+G: { action: scroll-bottom, when: pane-not-editing }\n    r: { action: reload, when: pane-not-editing }\n    Shift+R: { action: hard-reload, when: pane-not-editing }\n    /: { action: find, when: pane-not-editing }\n  sequences:\n    gg: { action: scroll-top, when: pane-not-editing }\n')
  await cli('settings.reload')
  let session = await cli('new-session', { name: 'vim-page-keys' })
  let tab = session.windows[0].panes[0].id
  let client = await cli('attach-session', { session: session.id })
  let chrome = await rendererForClient(client.id)
  await ui(chrome, 'navigate', { tab, url: `${url}/vim-page-keys` })
  let page = application.context().pages().find(page => page.url() === `${url}/vim-page-keys`)!
  await page.locator('#inc').click()
  let press = async (keyCode: string, modifiers: Electron.KeyboardInputEvent['modifiers'] = []) => {
    await cli('activate-client', { client: client.id })
    await cli('focus-page', { client: client.id })
    await sendNativeKeys(application, [{ keyCode, modifiers }])
  }
  let scroll = () => ui(chrome, 'eval', { tab, expression: 'scrollY' }) as Promise<number>
  await page.evaluate(() => {
    let wrapper = document.createElement('div')
    wrapper.id = 'page-focus-wrapper'
    wrapper.tabIndex = -1
    wrapper.innerHTML = '<p id="wrapper-content">Page content</p>'
    document.body.prepend(wrapper)
  })
  await page.locator('#wrapper-content').click()
  await expect(page.locator('#page-focus-wrapper')).toBeFocused()
  await page.mouse.wheel(0, 200)
  // Finish each wheel movement before resetting the viewport for the next key.
  await expect.poll(scroll).toBe(200)
  let wheelPosition = await scroll()
  await press('j')
  await expect.poll(scroll).toBe(wheelPosition + 100)
  // Reset through the keyboard motion controller so it cancels the prior animation.
  await press('g'); await press('g')
  await expect.poll(scroll).toBe(0)
  await press('j')
  await expect.poll(scroll).toBe(100)
  await press('k')
  await expect.poll(scroll).toBe(0)
  await press('d')
  await expect.poll(scroll).toBeGreaterThan(200)
  await press('u')
  await expect.poll(scroll).toBeLessThan(200)
  await press('g'); await press('g')
  await expect.poll(scroll).toBe(0)
  await press('g', ['shift'])
  await expect.poll(async () => (await ui(chrome, 'eval', { tab, expression: 'scrollY + innerHeight >= document.documentElement.scrollHeight - 2' }))).toBe(true)
  await press('g'); await press('g')
  await expect.poll(scroll).toBe(0)
  let identity = await ui(chrome, 'eval', { tab, expression: 'window.identity' })
  await press('r')
  await expect.poll(() => ui(chrome, 'eval', { tab, expression: 'window.identity' })).not.toBe(identity)
  identity = await ui(chrome, 'eval', { tab, expression: 'window.identity' })
  await press('r', ['shift'])
  await expect.poll(() => ui(chrome, 'eval', { tab, expression: 'window.identity' })).not.toBe(identity)
  await press('/')
  await expect(chrome.getByRole('textbox', { name: 'Find in page' })).toBeFocused()
  await chrome.keyboard.press('Escape')
  await cli('focus-page', { client: client.id })
  let loadedIdentity = await ui(chrome, 'eval', { tab, expression: 'window.identity' })
  let keys = ['H', 'L', 'j', 'k', 'd', 'u', 'G', 'r', 'R', '/', 'g', 'g']
  let input = page.locator('#text')
  await input.click()
  for (let key of keys) await input.press(key)
  await expect(input).toHaveValue(keys.join(''))
  expect(await scroll()).toBe(0)
  expect(page.url()).toBe(`${url}/vim-page-keys`)
  expect(await ui(chrome, 'eval', { tab, expression: 'window.identity' })).toBe(loadedIdentity)
  await expect(chrome.getByRole('textbox', { name: 'Find in page' })).toHaveCount(0)
  await chrome.getByRole('button', { name: 'Address', exact: true }).click()
  let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
  await address.fill('')
  await expect(address).toHaveAttribute('data-vim-mode', 'INSERT')
  for (let key of keys) await address.press(key)
  await expect(address).toHaveValue(keys.join(''))
  expect(page.url()).toBe(`${url}/vim-page-keys`)
  expect(await ui(chrome, 'eval', { tab, expression: 'window.identity' })).toBe(loadedIdentity)
  await chrome.getByRole('button', { name: 'Close URL search', exact: true }).click()
  await cli('detach-client', { client: client.id })
  await fs.writeFile(config, previous)
  await cli('settings.reload')
})

test('native click mode activates with Option taps and performs each click action', async () => {
  let config = path.join(directory, 'config.yaml'), previous = await fs.readFile(config, 'utf8')
  await fs.writeFile(config, 'clickMode:\n  enabled: true\n  doubleTapModifier: Option\nkeyboard: {}\n')
  await cli('settings.reload')
  let session = await cli('new-session', { name: 'click-mode' })
  let tab = session.windows[0].panes[0].id
  let client = await cli('attach-session', { session: session.id })
  let chrome = await rendererForClient(client.id)
  await ui(chrome, 'navigate', { tab, url: `${url}/click-mode` })
  let page = application.context().pages().find(page => page.url() === `${url}/click-mode`)!
  await page.evaluate(() => {
    let fixture = document.createElement('div')
    fixture.style.cssText = 'position:fixed;left:420px;top:90px;width:500px;z-index:2'
    fixture.innerHTML = Array.from({ length: 30 }, (_, index) => `<button data-extra="${index}">Extra ${index}</button>`).join('')
    document.body.append(fixture)
    ;(window as any).rightClicks = 0; (window as any).commandClicks = 0; (window as any).doubleClicks = 0
    let button = document.querySelector('#inc')!
    button.addEventListener('contextmenu', event => { event.preventDefault(); (window as any).rightClicks++ })
    button.addEventListener('click', event => { if ((event as MouseEvent).metaKey) (window as any).commandClicks++ })
    button.addEventListener('dblclick', () => { (window as any).doubleClicks++ })
  })
  let activate = async () => {
    await cli('activate-client', { client: client.id }); await cli('focus-page', { client: client.id })
    expect((await cli('click-mode', { client: client.id })).active).toBe(true)
    await expect(page.locator('[data-bmux-click-mode]')).toHaveCount(1)
    await expect(chrome.locator('[data-bmux-click-mode]')).toHaveCount(0)
    let actions = chrome.getByRole('group', { name: 'Click mode actions' })
    await expect(actions).toHaveCount(1)
    await expect(actions.getByRole('button')).toHaveCount(0)
    let bar = actions.locator('..')
    await expect(bar.getByRole('button')).toHaveCount(1)
    await expect(bar.getByRole('button')).toHaveAccessibleName('Last agent')
    expect(await bar.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  }
  let keys = async (...keyCodes: string[]) => sendNativeKeys(application, keyCodes.map(keyCode => ({ keyCode })))
  try {
    await cli('activate-client', { client: client.id }); await cli('focus-page', { client: client.id })
    await sendNativeKeys(application, [{ keyCode: 'Alt', modifiers: ['alt'] }, { keyCode: 'Alt', modifiers: ['alt'] }])
    await expect(page.locator('[data-bmux-click-mode]')).toHaveCount(1)
    await keys('a', '1', 'Backspace', 'a', 's')
    await expect.poll(() => ui(chrome, 'eval', { tab, expression: 'window.count' })).toBe(1)
    await expect(page.locator('[data-bmux-click-mode]')).toHaveCount(0)

    await activate(); await keys('r', 'a', 's')
    await expect.poll(() => ui(chrome, 'eval', { tab, expression: 'window.rightClicks' })).toBe(1)

    await activate(); await keys('c', 'a', 's')
    await expect.poll(() => ui(chrome, 'eval', { tab, expression: 'window.commandClicks' })).toBe(1)

    await activate(); await keys('d', 'a', 's')
    await expect.poll(() => ui(chrome, 'eval', { tab, expression: 'window.doubleClicks' })).toBe(1)

    await page.evaluate(() => { document.body.innerHTML = '<button>Not a link</button><a href="/click-mode-pane-target">Pane target</a>' })
    let sourcePaneId = session.windows[0].panes[0].id, windowId = session.windows[0].id
    let openLinkPane = async (action: 'f' | 'h' | 'l') => {
      await activate()
      await keys(action)
      let selected = { f: 'float', h: 'split-left', l: 'split-right' }[action]
      let overlay = page.locator('[data-bmux-click-mode]')
      await expect(overlay).not.toHaveAttribute('data-bmux-click-icons', /.+/)
      await expect(chrome.locator(`[data-click-action="${selected}"]`)).toHaveAttribute('data-selected', 'true')
      await keys('s')
      await expect.poll(async () => {
        let current = await cli('state')
        return current.model.sessions.find((item: { id: string }) => item.id === session.id).windows.find((item: { id: string }) => item.id === windowId).panes.length
      }).toBe(2)
      let current = await cli('state')
      let window = current.model.sessions.find((item: { id: string }) => item.id === session.id).windows.find((item: { id: string }) => item.id === windowId)
      let created = window.panes.find((item: { id: string }) => item.id !== sourcePaneId)
      expect(created.url).toBe(`${url}/click-mode-pane-target`)
      // The model has the target URL before the new page commits its navigation.
      await ui(chrome, 'wait', { tab: created.id, selector: '#inc' })
      await cli('select-pane', { client: client.id, pane: sourcePaneId })
      await expect.poll(() => application.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())).toBe(page.url())
      return { created, window }
    }
    let closeLinkPane = async (pane: string) => {
      expect(await cli('kill-pane', { pane, confirm: true })).toEqual({ closed: pane })
    }

    let floating = await openLinkPane('f')
    expect(floating.window.floating.some((item: { paneId: string }) => item.paneId === floating.created.id)).toBe(true)
    await closeLinkPane(floating.created.id)

    let left = await openLinkPane('h')
    expect(left.window.layout).toMatchObject({ axis: 'horizontal', first: { paneId: left.created.id }, second: { paneId: sourcePaneId } })
    await closeLinkPane(left.created.id)

    let right = await openLinkPane('l')
    expect(right.window.layout).toMatchObject({ axis: 'horizontal', first: { paneId: sourcePaneId }, second: { paneId: right.created.id } })
    await closeLinkPane(right.created.id)

    await page.evaluate(() => {
      document.body.replaceChildren()
      let host = document.createElement('div'), shadow = host.attachShadow({ mode: 'open' }), button = document.createElement('button')
      button.textContent = 'Shadow action'; button.addEventListener('click', () => { (window as any).shadowClicks = ((window as any).shadowClicks || 0) + 1 })
      shadow.append(button); document.body.append(host)
    })
    await activate(); await keys('a')
    await expect.poll(() => ui(chrome, 'eval', { tab, expression: 'window.shadowClicks' })).toBe(1)

    let frameUrl = `${url.replace('127.0.0.1', 'localhost')}/click-frame`
    await page.evaluate(frameUrl => {
      let frame = document.createElement('iframe'); frame.src = frameUrl; frame.style.cssText = 'width:800px;height:500px;border:0'
      document.body.replaceChildren(frame)
    }, frameUrl)
    await expect.poll(() => page.frames().some(frame => frame.url() === frameUrl)).toBe(true)
    let child = page.frames().find(frame => frame.url() === frameUrl)!
    await child.locator('#inc').waitFor()
    await activate(); await keys('s')
    await expect.poll(() => child.evaluate(() => (window as any).count)).toBe(1)

    await activate(); await keys('Escape')
    await expect(page.locator('[data-bmux-click-mode]')).toHaveCount(0)

    await fs.writeFile(config, 'clickMode:\n  enabled: false\nkeyboard: {}\n')
    await expect.poll(async () => (await cli('state')).clickMode.enabled).toBe(false)
    expect((await cli('click-mode', { client: client.id })).active).toBe(false)
    await expect(page.locator('[data-bmux-click-mode]')).toHaveCount(0)
  } finally {
    await page.evaluate(() => document.body.replaceChildren()).catch(() => undefined)
    await cli('detach-client', { client: client.id })
    await fs.writeFile(config, previous)
    await cli('settings.reload')
  }
})

test('reopen closed internal windows and panes', async () => {
  let session = await cli('new-session', { name: 'reopen-shortcut' })
  let client = await cli('attach-session', { session: session.id })
  let first = session.windows[0]
  let pane = first.panes[0]
  let second = await cli('new-window', { session: session.id, client: client.id, url })
  await cli('wait', { tab: second.panes[0].id, selector: '#text' })
  await cli('kill-window', { window: second.id, confirm: true })
  await expect.poll(async () => (await cli('list-windows', { session: session.id })).length).toBe(1)
  await cli('reopen-closed', { client: client.id })
  await expect.poll(async () => (await cli('list-windows', { session: session.id })).map((window: { id: string }) => window.id)).toEqual([first.id, second.id])
  expect((await cli('list-clients'))[0].windowId).toBe(second.id)
  await cli('wait', { tab: second.panes[0].id, selector: '#text' })
  let extra = await cli('split-window', { pane: pane.id, url })
  await cli('wait', { pane: extra.id, selector: '#text' })
  await cli('kill-pane', { pane: extra.id })
  expect((await cli('list-panes', { window: first.id })).map((item: { id: string }) => item.id)).not.toContain(extra.id)
  await cli('reopen-closed', { client: client.id })
  expect((await cli('list-panes', { window: first.id })).map((item: { id: string }) => item.id)).toContain(extra.id)
  await cli('wait', { pane: extra.id, selector: '#text' })
  let onlyPane = second.panes[0]
  await cli('kill-pane', { pane: onlyPane.id })
  expect((await cli('list-windows', { session: session.id })).map((item: { id: string }) => item.id)).not.toContain(second.id)
  await cli('reopen-closed', { client: client.id })
  expect((await cli('list-windows', { session: session.id })).map((item: { id: string }) => item.id)).toContain(second.id)
  await cli('wait', { pane: onlyPane.id, selector: '#text' })
  await cli('detach-client', { client: client.id })
})

test('reuses a closed numeric pane ID and remaps the reopened pane', async () => {
  let session = await cli('new-session', { name: 'numeric-pane-ids' })
  let window = session.windows[0]
  let first = window.panes[0]
  let closed = await cli('split-window', { pane: first.id })
  expect(first.id).toMatch(/^%[1-9]\d*$/)
  expect(closed.id).toMatch(/^%[1-9]\d*$/)
  await cli('wait', { pane: closed.id, expression: 'document.readyState === "complete"' })
  expect(await cli('kill-pane', { pane: closed.id })).toEqual({ closed: closed.id })
  expect((await cli('list-panes', { window: window.id })).map((pane: { id: string }) => pane.id)).not.toContain(closed.id)
  let reused = await cli('split-window', { pane: first.id })
  expect(reused.id).toBe(closed.id)
  let reopened = await cli('reopen-closed')
  expect(reopened.id).toMatch(/^%[1-9]\d*$/)
  expect(reopened.id).not.toBe(reused.id)
  expect((await cli('list-panes', { window: window.id })).map((pane: { id: string }) => pane.id)).toEqual([first.id, reopened.id, reused.id])
  await cli('kill-session', { session: session.id, confirm: true })
})

test('window switching restores each window’s zoomed pane', async () => {
  let session = await cli('new-session', { name: 'window-zoom' })
  let otherSession = await cli('new-session', { name: 'window-zoom-other' })
  let first = session.windows[0]
  await cli('rename-window', { window: first.id, name: 'zoom-first' })
  await cli('navigate', { pane: first.panes[0].id, url: `${url}/window-zoom/first` })
  let firstSplit = await cli('split-window', { pane: first.panes[0].id, url: `${url}/window-zoom/first-split` })
  let second = await cli('new-window', { session: session.id, name: 'zoom-second', url: `${url}/window-zoom/second` })
  let secondSplit = await cli('split-window', { pane: second.panes[0].id, url: `${url}/window-zoom/second-split` })
  let client = await cli('attach-session', { session: session.id })
  let chrome = await rendererForClient(client.id)
  let expectSelection = async (windowId: string, paneIds: string[], zoomedPaneId: string | null) => {
    await expect.poll(async () => (await cli('list-clients')).find((item: { id: string }) => item.id === client.id)).toMatchObject({ windowId, zoomedPaneId, ...(zoomedPaneId ? { paneId: zoomedPaneId } : {}) })
    await expect(chrome.locator('[data-pane-id]')).toHaveCount(paneIds.length)
    for (let id of paneIds) await expect(chrome.locator(`[data-pane-id="${id}"]`)).toBeVisible()
    let panes = await cli('list-panes', { window: windowId })
    let urls = panes.filter((pane: { id: string }) => paneIds.includes(pane.id)).map((pane: { url: string }) => pane.url).sort()
    await expect.poll(() => application.evaluate(({ BaseWindow }, prefix) => BaseWindow.getAllWindows().filter(window => window.isVisible()).flatMap(window => window.contentView.children).flatMap(view => {
      let contents = (view as Electron.WebContentsView).webContents, bounds = view.getBounds()
      return contents?.getURL().startsWith(prefix) && bounds.width > 0 && bounds.height > 0 ? [contents.getURL()] : []
    }).sort(), `${url}/window-zoom/`)).toEqual(urls)
  }
  try {
    for (let pane of [first.panes[0], firstSplit, second.panes[0], secondSplit]) await cli('wait', { pane: pane.id, selector: '#text' })
    await cli('activate-client', { client: client.id })
    await cli('select-pane', { client: client.id, pane: firstSplit.id })
    await cli('toggle-pane-zoom', { client: client.id })
    await expectSelection(first.id, [firstSplit.id], firstSplit.id)
    await cli('cycle-pane', { client: client.id })
    await expectSelection(first.id, [first.panes[0].id], first.panes[0].id)

    await cli('new-window', { session: session.id, client: client.id, name: 'zoom-third', url })
    await chrome.getByRole('button', { name: '1:zoom-first', exact: true }).click()
    await expectSelection(first.id, [first.panes[0].id], first.panes[0].id)

    await cli('cycle-window', { client: client.id, direction: 1 })
    await expectSelection(second.id, [second.panes[0].id, secondSplit.id], null)
    await cli('select-pane', { client: client.id, pane: secondSplit.id })
    await cli('toggle-pane-zoom', { client: client.id })
    await cli('cycle-window', { client: client.id, direction: -1 })
    await expectSelection(first.id, [first.panes[0].id], first.panes[0].id)
    await cli('select-window', { client: client.id, window: second.id })
    await expectSelection(second.id, [secondSplit.id], secondSplit.id)

    await cli('switch-client', { client: client.id, session: otherSession.id })
    await cli('switch-client', { client: client.id, session: session.id })
    await expectSelection(second.id, [secondSplit.id], secondSplit.id)
    await cli('toggle-pane-zoom', { client: client.id })
    await cli('select-window', { client: client.id, window: first.id })
    await cli('select-window', { client: client.id, window: second.id })
    await expectSelection(second.id, [second.panes[0].id, secondSplit.id], null)
  } finally {
    await cli('detach-client', { client: client.id })
    for (let item of [session, otherSession]) await cli('kill-session', { session: item.id, confirm: true })
  }
})

test('switching sessions restores each client’s last selected window', async () => {
  let alpha = await cli('new-session', { name: 'remember-alpha' })
  let beta = await cli('new-session', { name: 'remember-beta' })
  let client = await cli('attach-session', { session: alpha.id })
  let alphaLast = await cli('new-window', { session: alpha.id, name: 'alpha-last' })
  let betaLast = await cli('new-window', { session: beta.id, name: 'beta-last' })

  await cli('select-window', { client: client.id, window: alphaLast.id })
  expect(await cli('switch-client', { client: client.id, session: beta.id })).toMatchObject({ sessionId: beta.id, windowId: beta.windows[0].id })
  await cli('select-window', { client: client.id, window: betaLast.id })
  expect(await cli('switch-client', { client: client.id, session: alpha.id })).toMatchObject({ sessionId: alpha.id, windowId: alphaLast.id, paneId: alphaLast.panes[0].id })
  expect(await cli('switch-client', { client: client.id, session: beta.id })).toMatchObject({ sessionId: beta.id, windowId: betaLast.id, paneId: betaLast.panes[0].id })
  expect(await cli('switch-client', { client: client.id, session: beta.id })).toMatchObject({ sessionId: beta.id, windowId: betaLast.id })

  await cli('switch-client', { client: client.id, session: alpha.id })
  await cli('kill-window', { window: betaLast.id, confirm: true })
  expect(await cli('switch-client', { client: client.id, session: beta.id })).toMatchObject({ sessionId: beta.id, windowId: beta.windows[0].id, paneId: beta.windows[0].panes[0].id })
  await cli('detach-client', { client: client.id })
  await cli('kill-session', { session: alpha.id, confirm: true })
  await cli('kill-session', { session: beta.id, confirm: true })
})

test('window management shortcuts and keyboard session selection', async () => {
  let alpha = await cli('new-session', { name: 'keyboard-alpha' })
  let beta = await cli('new-session', { name: 'keyboard-beta' })
  let gamma = await cli('new-session', { name: 'keyboard-gamma' })
  let client = await cli('attach-session', { session: alpha.id })
  let chrome = await rendererForClient(client.id)
  let first = alpha.windows[0]
  await ui(chrome, 'navigate', { tab: first.panes[0].id, url })
  let temporary = await ui(chrome, 'new-window', { session: alpha.id, client: client.id, name: 'temporary', url })
  await ui(chrome, 'wait', { tab: temporary.panes[0].id, selector: '#text' })
  let shortcut = async (keyCode: string, modifiers: Electron.KeyboardInputEvent['modifiers'] = [], prefix = true) => {
    await cli('activate-client', { client: client.id })
    await cli('focus-page', { client: client.id })
    let events: Omit<Electron.KeyboardInputEvent, 'type'>[] = [{ keyCode, modifiers }]
    if (prefix) events.unshift({ keyCode: 'b', modifiers: ['control'] })
    await sendNativeKeys(application, events)
  }
  await cli('select-window', { client: client.id, window: first.id })
  await shortcut('Tab', [], false)
  await expect.poll(async () => (await cli('list-clients')).find((item: { id: string }) => item.id === client.id)?.windowId).toBe(temporary.id)
  await shortcut('Tab', ['shift'], false)
  await expect.poll(async () => (await cli('list-clients')).find((item: { id: string }) => item.id === client.id)?.windowId).toBe(first.id)
  await shortcut('t', ['meta'], false)
  await expect.poll(async () => (await cli('list-windows', { session: alpha.id })).length).toBe(3)
  let windowsAfterCmdT = await cli('list-windows', { session: alpha.id })
  let createdByCmdT = windowsAfterCmdT.find((window: { id: string }) => ![first.id, temporary.id].includes(window.id))
  expect(createdByCmdT).toBeTruthy()
  await expect.poll(async () => (await cli('list-clients')).find((item: { id: string }) => item.id === client.id)?.windowId).toBe(createdByCmdT.id)
  expect(await ui(chrome, 'eval', { tab: first.panes[0].id, expression: 'document.title' })).toBe('bmux fixture')
  await cli('kill-window', { window: createdByCmdT.id, confirm: true })
  await cli('select-window', { client: client.id, window: temporary.id })
  await shortcut('1')
  await expect.poll(async () => (await cli('list-clients'))[0].windowId).toBe(first.id)
  await shortcut('2', ['meta'], false)
  await expect.poll(async () => (await cli('list-clients'))[0].windowId).toBe(temporary.id)
  await shortcut(',')
  let rename = chrome.getByRole('textbox', { name: 'Rename window', exact: true })
  await expect(rename).toHaveValue('temporary')
  await rename.fill('cancelled'); await rename.press('Escape')
  await expect(rename).toHaveCount(0)
  expect((await cli('list-windows', { session: alpha.id }))[1].name).toBe('temporary')
  await shortcut(',')
  await rename.fill('research "notes"'); await rename.press('Enter')
  await expect(chrome.getByRole('button', { name: '2:research "notes"*', exact: true })).toBeVisible()
  let confirmationWindow = await cli('new-window', { session: alpha.id, client: client.id, name: 'confirmation' })
  await cli('split-window', { pane: confirmationWindow.panes[0].id, client: client.id })
  await shortcut('&', ['shift'])
  let confirm = chrome.getByRole('textbox', { name: 'Close window confirmation' })
  await expect(confirm).toBeFocused()
  await confirm.press('n')
  expect((await cli('list-windows', { session: alpha.id })).length).toBe(3)
  await shortcut('&', ['shift'])
  await confirm.press('y')
  await expect.poll(async () => (await cli('list-windows', { session: alpha.id })).length).toBe(2)
  await cli('select-window', { client: client.id, window: temporary.id })
  await shortcut('&', ['shift'])
  await expect.poll(async () => (await cli('list-windows', { session: alpha.id })).map((window: { id: string }) => window.id)).toEqual([first.id])
  expect(await ui(chrome, 'eval', { tab: first.panes[0].id, expression: 'document.title' })).toBe('bmux fixture')
  // Closing the last internal window removes its session and selects the next one.
  await shortcut('&', ['shift'])
  await expect.poll(async () => (await cli('list-sessions')).some((session: { id: string }) => session.id === alpha.id)).toBe(false)
  await expect.poll(async () => (await cli('list-clients'))[0].sessionId).toBe(beta.id)
  await shortcut('$', ['shift'])
  let sessionName = chrome.getByRole('textbox', { name: 'Rename session', exact: true })
  await sessionName.fill('keyboard-renamed'); await sessionName.press('Enter')
  await expect(chrome.getByRole('button', { name: 'Sessions', exact: true })).toHaveText('keyboard-renamed')
  let picker = chrome.getByRole('dialog', { name: 'Sessions', exact: true })
  await shortcut('w', ['meta', 'control', 'alt', 'shift'], false)
  let sessionSearch = picker.getByRole('textbox', { name: 'Search sessions', exact: true })
  await expect(sessionSearch).toBeFocused()
  await expect(picker.locator('[data-session-mode]')).toHaveText('INSERT>')
  await chrome.keyboard.press('j')
  await expect(sessionSearch).toHaveValue('j')
  await chrome.keyboard.press('Backspace')
  await chrome.keyboard.press('Escape')
  await expect(picker.locator('[data-session-mode]')).toHaveText('NORMAL>')
  await chrome.keyboard.press('Escape')
  await expect(picker).toHaveCount(0)
  await shortcut('s')
  await expect(picker.locator(`button[data-window-row="${beta.windows[0].id}"]`)).toBeFocused()
  await chrome.keyboard.press('ArrowUp')
  await expect(picker.getByRole('button', { name: 'keyboard-renamed', exact: true })).toBeFocused()
  await chrome.keyboard.press('ArrowDown')
  await expect(picker.locator(`button[data-window-row="${beta.windows[0].id}"]`)).toBeFocused()
  await chrome.keyboard.press('ArrowUp')
  await expect(picker.getByRole('button', { name: 'keyboard-renamed', exact: true })).toBeFocused()
  await chrome.keyboard.press('End')
  await expect(picker.getByRole('button', { name: 'new private session', exact: true })).toBeFocused()
  await chrome.keyboard.press('ArrowUp')
  await expect(picker.getByRole('button', { name: 'new session', exact: true })).toBeFocused()
  await chrome.keyboard.press('Enter')
  await expect(picker).toHaveCount(0)
  await shortcut('s')
  await picker.getByRole('button', { name: 'keyboard-gamma', exact: true }).click()
  await expect(picker).toHaveCount(0)
  expect((await cli('list-clients'))[0].sessionId).toBe(gamma.id)
  await shortcut('s'); await chrome.keyboard.press('ArrowUp'); await chrome.keyboard.press('Escape')
  await expect(picker).toHaveCount(0)
  expect((await cli('list-clients'))[0].sessionId).toBe(gamma.id)
  await shortcut('(', ['shift'])
  await expect.poll(async () => (await cli('list-clients'))[0].sessionId).toBe(beta.id)
  await shortcut(')', ['shift'])
  await expect.poll(async () => (await cli('list-clients'))[0].sessionId).toBe(gamma.id)
  await shortcut('w', ['meta', 'shift'], false)
  await expect.poll(async () => (await cli('list-clients')).length).toBe(0)
  expect((await cli('list-sessions')).some((session: { id: string }) => session.id === gamma.id)).toBe(true)
})

test('right clicking a background window tab opens actions for that window', async () => {
  let session = await cli('new-session', { name: 'tab-menu' })
  let client = await cli('attach-session', { session: session.id })
  let first = session.windows[0]
  let second = await cli('new-window', { session: session.id, client: client.id, name: 'second' })
  let chrome = await rendererForClient(client.id)
  await application.evaluate(({ Menu }) => {
    let build = Menu.buildFromTemplate
    ;(globalThis as any).restoreTabMenu = () => { Menu.buildFromTemplate = build }
    Menu.buildFromTemplate = template => {
      let menu = build(template)
      if (template.some(item => item.label === 'Duplicate Window')) {
        ;(globalThis as any).tabMenu = menu
        menu.popup = () => undefined
      }
      return menu
    }
  })
  try {
    await chrome.locator(`[data-window-id="${first.id}"]`).click({ button: 'right' })
    await expect.poll(() => application.evaluate(() => (globalThis as any).tabMenu?.items.map((item: any) => item.label))).toContain('Close Window')
    expect((await cli('list-clients')).find((item: { id: string }) => item.id === client.id).windowId).toBe(second.id)
    await application.evaluate(() => (globalThis as any).tabMenu.items.find((item: any) => item.label === 'Duplicate Window').click())
    await expect.poll(async () => (await cli('list-windows', { session: session.id })).map((item: { name: string }) => item.name)).toEqual([first.name, `${first.name} copy`, second.name])
    let copy = (await cli('list-windows', { session: session.id }))[1]
    expect(copy.panes[0].id).not.toBe(first.panes[0].id)
    await chrome.locator(`[data-window-id="${first.id}"]`).click({ button: 'right' })
    await application.evaluate(() => (globalThis as any).tabMenu.items.find((item: any) => item.label === 'Close Window').click())
    await expect.poll(async () => (await cli('list-windows', { session: session.id })).map((item: { id: string }) => item.id)).toEqual([copy.id, second.id])
  } finally {
    await application.evaluate(() => (globalThis as any).restoreTabMenu())
    await cli('detach-client', { client: client.id })
  }
})

test('pinned status windows use icons, stay on the left and toggle from menus and shortcuts', async ({}, info) => {
  let session = await cli('new-session', { name: 'pinned-windows' })
  let first = session.windows[0]
  let client = await cli('attach-session', { session: session.id })
  let second = await cli('new-window', { session: session.id, client: client.id })
  let third = await cli('new-window', { session: session.id, name: 'regular' })
  let chrome = await rendererForClient(client.id)
  let previousConfig = await fs.readFile(path.join(directory, 'config.yaml'), 'utf8')
  let tab = (id: string) => chrome.locator(`[data-window-id="${id}"]`)
  let button = (id: string) => tab(id).locator('button[data-active]')
  let order = () => chrome.locator('[data-window-id]').evaluateAll(tabs => tabs.map(tab => tab.getAttribute('data-window-id')))
  let selected = async () => (await cli('list-clients')).find((item: { id: string }) => item.id === client.id).windowId
  await application.evaluate(({ Menu }) => {
    let build = Menu.buildFromTemplate
    ;(globalThis as any).restorePinMenu = () => { Menu.buildFromTemplate = build }
    Menu.buildFromTemplate = template => {
      let menu = build(template)
      if (template.some(item => item.label === 'Duplicate Window')) {
        ;(globalThis as any).pinMenu = menu
        menu.popup = () => undefined
      }
      return menu
    }
  })
  let menuAction = async (id: string, label: string) => {
    await application.evaluate(() => { (globalThis as any).pinMenu = undefined })
    await tab(id).click({ button: 'right' })
    await expect.poll(() => application.evaluate(() => (globalThis as any).pinMenu?.items.map((item: Electron.MenuItem) => item.label))).toContain(label)
    await application.evaluate((_, label) => (globalThis as any).pinMenu.items.find((item: Electron.MenuItem) => item.label === label).click(), label)
  }
  try {
    let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
    await chrome.getByRole('button', { name: 'Address', exact: true }).or(address).click()
    await expect(address).toHaveAttribute('data-vim-mode', 'INSERT')
    await address.pressSequentially(`${url}/cached-favicon/pinned`)
    await address.press('Enter')
    await ui(chrome, 'wait', { pane: second.panes[0].id, selector: '#text' })
    await expect(tab(second.id).locator('img')).toBeVisible()
    await expect.poll(() => application.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())).toBe(`${url}/cached-favicon/pinned`)
    await sendNativeKeys(application, [{ keyCode: '.', modifiers: ['meta', 'shift'] }])
    await expect(tab(second.id)).toHaveAttribute('data-pinned', 'true')
    await expect.poll(order).toEqual([second.id, first.id, third.id])
    await expect(button(second.id)).toHaveText('')
    await expect(button(second.id)).toHaveAccessibleName('bmux fixture')
    await expect(tab(second.id).locator('img')).toBeVisible()
    await menuAction(first.id, 'Pin Window')
    await expect(tab(first.id)).toHaveAttribute('data-pinned', 'true')
    await expect(button(first.id).locator('svg')).toBeVisible()
    expect(await selected()).toBe(second.id)
    await button(third.id).dragTo(button(second.id), { targetPosition: { x: 2, y: 8 } })
    await expect.poll(order).toEqual([second.id, first.id, third.id])
    await expect(chrome.locator('[data-window-list]')).not.toHaveAttribute('data-dragging')
    let bounds = (await button(third.id).boundingBox())!
    await button(second.id).dragTo(button(third.id), { targetPosition: { x: bounds.width - 2, y: 8 } })
    await expect.poll(order).toEqual([first.id, second.id, third.id])
    expect(await selected()).toBe(second.id)
    for (let position of ['top', 'bottom']) {
      await fs.writeFile(path.join(directory, 'config.yaml'), `statusBar: ${position}\nshowTabCloseButtons: true\nkeyboard: {}\n`)
      await expect(chrome.locator('[data-status-bar]')).toHaveAttribute('data-status-bar', position)
      await expect(tab(second.id).locator('button')).toHaveCount(1)
      await expect.poll(async () => (await tab(second.id).boundingBox())!.width).toBe(28)
    }
    await menuAction(first.id, 'Unpin Window')
    await expect(tab(first.id)).toHaveAttribute('data-pinned', 'false')
    await expect(button(first.id).locator('span').last()).toHaveText(`${first.number}:${first.name}`)
    await chrome.evaluate(() => (window as any).bmux.command({ method: 'focus-ui' }))
    await button(second.id).focus()
    await sendNativeKeys(application, [{ keyCode: '.', modifiers: ['meta', 'shift'] }])
    await expect(tab(second.id)).toHaveAttribute('data-pinned', 'false')
    await expect(button(second.id).locator('span').last()).toHaveText(`${second.number}:bmux fixture*`)
    await sendNativeKeys(application, [{ keyCode: '.', modifiers: ['meta', 'shift'] }])
    await expect(tab(second.id)).toHaveAttribute('data-pinned', 'true')
    await cli('kill-window', { window: second.id, confirm: true })
    await cli('reopen-closed', { client: client.id })
    await expect(tab(second.id)).toHaveAttribute('data-pinned', 'true')
    await expect.poll(order).toEqual([second.id, first.id, third.id])
    await expect.poll(async () => {
      let saved = JSON.parse(await fs.readFile(path.join(directory, 'state.json'), 'utf8'))
      return saved.sessions.find((item: { id: string }) => item.id === session.id).windows[0].pinned
    }).toBe(true)
    await chrome.screenshot({ path: info.outputPath('pinned-windows.png') })
  } finally {
    await application.evaluate(() => (globalThis as any).restorePinMenu())
    await fs.writeFile(path.join(directory, 'config.yaml'), previousConfig)
    await cli('detach-client', { client: client.id })
  }
})

test('accessibility preferences and custom window and pane shortcuts reload and survive restart', async ({ desktop }) => {
  let config = path.join(directory, 'config.yaml')
  await fs.writeFile(config, 'accessibility: true\nkeyboard:\n  prefix: Ctrl+2\n  shortcuts:\n    "Cmd+[": previous-window\n    "Cmd+]": next-window\n    Cmd+ShiftRight: move-window-right\n    Cmd+ShiftLeft: move-window-left\n    "Cmd+H": pane-left\n    "Cmd+J": pane-down\n    "Cmd+K": pane-up\n    "Cmd+L": pane-right\n    "Cmd+\\\\": split-right\n    "Cmd+Shift+\\\\": split-down\n')
  await expect.poll(async () => (await cli('state')).keyboard.prefix).toBe('Ctrl+2')
  await expect.poll(async () => (await cli('diagnostics')).accessibilityFeatures).toContain('nativeAPIs')
  await closeTestApplication(application); await launch(desktop)
  expect(await application.evaluate(({ app }) => app.isAccessibilitySupportEnabled())).toBe(true)
  let session = await cli('new-session', { name: 'custom-shortcuts' })
  let second = await cli('new-window', { session: session.id })
  let third = await cli('new-window', { session: session.id })
  let client = await cli('attach-session', { session: session.id })
  let chrome = application.context().pages().find(page => page.url().endsWith('/renderer/index.html'))!
  let key = async (keyCode: string, modifiers: Electron.KeyboardInputEvent['modifiers'] = ['meta']) => {
    await cli('activate-client', { client: client.id })
    await cli('focus-page', { client: client.id })
    await sendNativeKeys(application, [{ keyCode, modifiers }])
  }
  let modifierKey = async (code: 'ShiftLeft' | 'ShiftRight', cancel = false, statusBar = false) => {
    await cli('activate-client', { client: client.id })
    if (statusBar) await chrome.locator(`[data-window-id="${third.id}"] button`).focus()
    else await cli('focus-page', { client: client.id })
    await application.evaluate(({ webContents }, { code, cancel }) => {
      let contents = webContents.getFocusedWebContents()!
      let emit = (input: Record<string, unknown>) => (contents as any).emit('before-input-event', { preventDefault: () => undefined }, input)
      emit({ type: 'keyDown', key: 'Shift', code, meta: true, control: false, alt: false, shift: true })
      if (cancel) emit({ type: 'keyDown', key: 'x', code: 'KeyX', meta: true, control: false, alt: false, shift: true })
      emit({ type: 'keyUp', key: 'Shift', code, meta: true, control: false, alt: false, shift: false })
    }, { code, cancel })
  }
  await cli('select-window', { client: client.id, window: third.id })
  await modifierKey('ShiftRight', false, true)
  await expect.poll(async () => (await cli('list-windows', { session: session.id })).map((window: { id: string }) => window.id)).toEqual([third.id, session.windows[0].id, second.id])
  await modifierKey('ShiftRight', false, true)
  await expect.poll(async () => (await cli('list-windows', { session: session.id })).map((window: { id: string }) => window.id)).toEqual([session.windows[0].id, third.id, second.id])
  await modifierKey('ShiftRight', false, true)
  await expect.poll(async () => (await cli('list-windows', { session: session.id })).map((window: { id: string }) => window.id)).toEqual([session.windows[0].id, second.id, third.id])
  await modifierKey('ShiftRight', true, true)
  expect((await cli('list-windows', { session: session.id })).map((window: { id: string }) => window.id)).toEqual([session.windows[0].id, second.id, third.id])
  await modifierKey('ShiftLeft', false, true)
  await expect.poll(async () => (await cli('list-windows', { session: session.id })).map((window: { id: string }) => window.id)).toEqual([session.windows[0].id, third.id, second.id])
  await modifierKey('ShiftLeft', false, true)
  await expect.poll(async () => (await cli('list-windows', { session: session.id })).map((window: { id: string }) => window.id)).toEqual([third.id, session.windows[0].id, second.id])
  await modifierKey('ShiftLeft', false, true)
  await expect.poll(async () => (await cli('list-windows', { session: session.id })).map((window: { id: string }) => window.id)).toEqual([session.windows[0].id, second.id, third.id])
  await cli('select-window', { client: client.id, window: session.windows[0].id })
  let historyTabs = [session.windows[0].panes[0].id, second.panes[0].id]
  for (let tab of historyTabs) {
    await cli('navigate', { tab, url: `${url}/shortcut-history-one` })
    await cli('navigate', { tab, url: `${url}/shortcut-history-two` })
    await cli('navigate', { tab, url: `${url}/shortcut-history-three` })
    await cli('back', { tab })
    await expect.poll(() => cli('eval', { tab, expression: 'location.pathname' })).toBe('/shortcut-history-two')
  }
  await key(']')
  await expect.poll(async () => (await cli('list-clients'))[0].windowId).toBe(second.id)
  await key('[')
  await expect.poll(async () => (await cli('list-clients'))[0].windowId).toBe(session.windows[0].id)
  for (let tab of historyTabs) expect(await cli('eval', { tab, expression: 'location.pathname' })).toBe('/shortcut-history-two')
  let firstPane = session.windows[0].panes[0].id
  await key('\\')
  await expect.poll(async () => (await cli('list-panes', { window: session.windows[0].id })).length).toBe(2)
  let rightPane = (await cli('list-panes', { window: session.windows[0].id }))[1].id
  expect((await cli('list-clients'))[0].paneId).toBe(rightPane)
  await key('\\', ['meta', 'shift'])
  await expect.poll(async () => (await cli('list-panes', { window: session.windows[0].id })).length).toBe(3)
  let lowerPane = (await cli('list-panes', { window: session.windows[0].id }))[2].id
  await key('k'); expect((await cli('list-clients'))[0].paneId).toBe(rightPane)
  await key('h'); expect((await cli('list-clients'))[0].paneId).toBe(firstPane)
  await key('l'); expect((await cli('list-clients'))[0].paneId).toBe(rightPane)
  await key('j'); expect((await cli('list-clients'))[0].paneId).toBe(lowerPane)
  await fs.writeFile(config, 'accessibility: broken\nkeyboard: {}\n')
  await expect.poll(async () => Boolean((await cli('state')).configError)).toBe(true)
  expect(await application.evaluate(({ app }) => app.isAccessibilitySupportEnabled())).toBe(true)
  await fs.writeFile(config, 'accessibility: false\nkeyboard: {}\n')
  await expect.poll(async () => (await cli('state')).accessibility).toBe(false)
  await cli('detach-client', { client: client.id })
})

test('permission notice leaves the native page interactive and reopens for new requests', async () => {
  let profile = await cli('profile.create', { name: 'permission-popup', background: true })
  let session = await cli('new-session', { name: 'permission-popup', profile: profile.id })
  let tab = session.windows[0].panes[0]
  let client = await cli('attach-session', { session: session.id })
  let chrome = await rendererForClient(client.id)
  await ui(chrome, 'navigate', { tab: tab.id, url: `${url}/permission-popup` })
  await ui(chrome, 'wait', { tab: tab.id, selector: '#text' })
  await ui(chrome, 'eval', { tab: tab.id, expression: 'Notification.requestPermission(); true' })
  await expect.poll(async () => (await cli('permission.list')).length).toBe(1)
  let popup = chrome.getByLabel('Notifications').getByRole('status').filter({ hasText: /requests (notifications|geolocation)/ })
  await expect(popup).toBeVisible()
  await expect(popup).toContainText('notifications')
  await expect(popup).toContainText('This pane')
  await expect(popup.getByRole('button', { name: 'Go to pane', exact: true })).toHaveCount(0)
  let placement = await application.evaluate(({ BaseWindow }, fixtureUrl) => {
    let window = BaseWindow.getAllWindows().find(window => window.isFocused())!
    let views = window.contentView.children as Electron.WebContentsView[]
    return { pageAttached: views.some(view => view.webContents.getURL() === fixtureUrl && view.getBounds().height > 0) }
  }, `${url}/permission-popup`)
  expect(placement.pageAttached).toBe(true)
  await chrome.screenshot({ path: path.join(root, 'artifacts/permission-notice.png') })
  let website = application.context().pages().find(page => page.url() === `${url}/permission-popup`)!
  await website.locator('#text').click()
  await website.locator('#text').fill('Keep browsing')
  await website.locator('#inc').click()
  await expect(website.locator('#count')).toHaveText('1')
  await expect(popup).toBeVisible()
  await popup.getByRole('button', { name: 'Dismiss notification', exact: true }).click()
  await expect(popup).toBeHidden()
  await chrome.getByRole('button', { name: 'Activity', exact: true }).click()
  let activity = chrome.getByRole('dialog', { name: 'Activity', exact: true })
  await activity.getByRole('button', { name: 'Deny', exact: true }).click()
  await expect.poll(async () => (await cli('permission.list')).length).toBe(0)
  await activity.getByRole('button', { name: 'Close', exact: true }).click()
  await cli('focus-page', { client: client.id })
  await ui(chrome, 'eval', { tab: tab.id, expression: 'navigator.geolocation.getCurrentPosition(()=>{},()=>{}); true' })
  await expect(popup).toBeVisible()
  await expect(popup).toContainText('geolocation')
  expect(await application.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())).toBe(`${url}/permission-popup`)
  await expect(website.locator('#text')).toHaveValue('Keep browsing')
  await popup.getByRole('button', { name: 'Deny', exact: true }).click()
  await expect(popup).toBeHidden()
  await expect.poll(async () => (await cli('permission.list')).length).toBe(0)
  await cli('detach-client', { client: client.id })
})

test('redirect history keeps the original domain and final destination without intermediate hops or private visits', async () => {
  let profile = await cli('profile.create', { name: 'redirect-history' })
  let session = await cli('new-session', { name: 'Redirect history', profile: profile.id })
  let pane = session.windows[0].panes[0]
  let original = `${url}/history-redirect`, destination = url.replace('127.0.0.1', 'localhost') + '/history-redirect-final'
  let history = async () => (await cli('state')).model.profiles.find((item: { id: string }) => item.id === profile.id).history ?? []
  await cli('navigate', { tab: pane.id, url: original })
  await cli('wait', { tab: pane.id, selector: '#text' })
  await expect.poll(async () => (await history()).map((entry: { url: string }) => entry.url)).toEqual([destination, original])
  await cli('navigate', { tab: pane.id, url: original })
  await expect.poll(async () => (await history()).map((entry: { url: string }) => entry.url)).toEqual([destination, original])
  await cli('history.remove', { profile: profile.id, url: original })
  await cli('history.remove', { profile: profile.id, url: destination })
  let privateSession = await cli('new-session', { name: 'Private redirect', private: true, profile: profile.id })
  await cli('navigate', { tab: privateSession.windows[0].panes[0].id, url: original })
  await cli('wait', { tab: privateSession.windows[0].panes[0].id, selector: '#text' })
  expect(await history()).toEqual([])
})

test('address suggestions complete URLs and keep history scoped to the pane profile', async () => {
  let session = await cli('new-session', { name: 'History suggestions' })
  let pane = session.windows[0].panes[0]
  let client = await cli('attach-session', { session: session.id })
  await cli('activate-client', { client: client.id })
  await cli('navigate', { tab: pane.id, url: `${url}/history-suggestion` })
  await cli('eval', { tab: pane.id, expression: "document.title = 'Long term metrics - Dashboards - Grafana'" })
  await expect.poll(async () => {
    let state = await cli('state')
    return state.model.profiles.find((profile: { id: string }) => profile.id === pane.profileId)?.history?.find((entry: { url: string }) => entry.url === `${url}/history-suggestion`)?.title
  }).toBe('Long term metrics - Dashboards - Grafana')
  let chrome = await rendererForClient(client.id)
  let created = await cli('split-window', { pane: pane.id, client: client.id })
  let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
  await expect(address).toBeFocused()
  await expect(chrome.getByRole('listbox', { name: 'Address suggestions' })).toHaveCount(0)
  await address.fill('127')
  await expect(address).toHaveValue('127')
  await expect(chrome.getByRole('option').first()).toHaveAttribute('data-kind', 'search')
  await expect(chrome.getByRole('option').first()).toHaveAttribute('aria-selected', 'true')
  await address.press('Backspace')
  await expect(address).toHaveValue('12')
  await expect(address).toBeFocused()
  await expect(address).toHaveAttribute('data-vim-mode', 'INSERT')
  await expect(chrome.getByRole('listbox', { name: 'Address suggestions' })).toBeVisible()
  await expect(chrome.getByRole('option').first()).toHaveAttribute('data-kind', 'search')
  await expect(chrome.getByRole('option', { selected: true })).toHaveCount(0)
  await address.pressSequentially('0')
  await expect(chrome.getByRole('listbox', { name: 'Address suggestions' })).toBeVisible()
  await address.fill('long term metrics')
  await expect(chrome.getByRole('option').filter({ hasText: `${url}/history-suggestion` })).toBeVisible()
  await address.fill('history suggestion')
  await expect(chrome.getByRole('option').filter({ hasText: `${url}/history-suggestion` })).toBeVisible()
  await address.fill('suggestion history')
  await expect(chrome.getByRole('option').filter({ hasText: `${url}/history-suggestion` })).toBeVisible()
  await address.fill('hstry sggstn')
  await expect(chrome.getByRole('option').filter({ hasText: `${url}/history-suggestion` })).toBeVisible()
  await address.fill('long-term care')
  await expect(chrome.getByRole('option')).toHaveCount(1)
  await expect(chrome.getByRole('option').first()).toHaveAttribute('data-kind', 'search')
  await cli('focus-page', { client: client.id })
  await application.evaluate(({ webContents }) => {
    let page = webContents.getFocusedWebContents()!
    page.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
    page.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
  })
  await expect(address).toHaveValue('long-term care')
  await expect(address).toBeFocused()
  await chrome.getByRole('button', { name: 'Close URL search', exact: true }).click()
  await expect(address).toHaveCount(0)
  await chrome.locator(`[data-pane-id="${created.id}"]`).getByRole('button', { name: 'Address', exact: true }).click()
  await expect(address).toHaveValue('')
  await expect(chrome.getByRole('listbox', { name: 'Address suggestions' })).toHaveCount(0)
  await address.fill('history-suggestion')
  await expect(chrome.getByRole('option').filter({ hasText: `${url}/history-suggestion` })).toHaveCount(1)
  await address.press('ArrowDown')
  await address.press('Enter')
  await expect(address).toHaveCount(0)
  await expect.poll(async () => (await cli('tab.list', { pane: created.id }))[0].url).toBe(`${url}/history-suggestion`)
  await expect.poll(async () => {
    let saved = JSON.parse(await fs.readFile(path.join(directory, 'state.json'), 'utf8'))
    return saved.profiles.find((profile: { id: string }) => profile.id === pane.profileId)?.history?.some((entry: { url: string }) => entry.url === `${url}/history-suggestion`) ?? false
  }).toBe(true)
  await cli('kill-pane', { pane: created.id, confirm: true })
  await expect(chrome.locator(`[data-pane-id="${created.id}"]`)).toHaveCount(0)
  let isolated = await cli('split-window', { pane: pane.id, profile: 'bot', client: client.id })
  await expect(address).toBeFocused()
  await address.fill('history-suggestion')
  await expect(chrome.getByRole('option').filter({ hasText: `${url}/history-suggestion` })).toHaveCount(0)
  await address.fill(`${url}/typed-history-url`)
  await address.press('Enter')
  await expect.poll(async () => (await cli('tab.list', { pane: isolated.id }))[0].url).toBe(`${url}/typed-history-url`)
  await cli('detach-client', { client: client.id })
})

test('address suggestions prefer base URLs over saved paths and page state', async () => {
  let session = await cli('new-session', { name: 'Base URL suggestions' })
  let pane = session.windows[0].panes[0]
  let client = await cli('attach-session', { session: session.id })
  await cli('activate-client', { client: client.id })
  let savedUrl = `${url}/maps/place/previous?text=old#saved`
  await cli('navigate', { tab: pane.id, url: savedUrl })
  await expect.poll(async () => {
    let state = await cli('state')
    return state.model.profiles.find((profile: { id: string }) => profile.id === pane.profileId)?.history?.some((entry: { url: string }) => entry.url === savedUrl)
  }).toBe(true)
  let chrome = await rendererForClient(client.id, { sessionId: session.id, windowId: session.windows[0].id, paneId: pane.id })
  let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
  let displayed = chrome.locator(`[data-pane-id="${pane.id}"]`).getByRole('button', { name: 'Address', exact: true })
  let website = application.context().pages().find(page => page.url() === savedUrl)!
  await displayed.click()
  await expect(address).toBeFocused()
  await address.fill(url.replace(/^http:\/\//, ''))
  await expect(address).toHaveValue(url.replace(/^http:\/\//, ''))
  await expect(chrome.getByRole('option').first()).toHaveAttribute('data-value', `${url}/`)
  await expect(chrome.getByRole('option').first()).toHaveAttribute('aria-selected', 'true')
  await address.press('Enter')
  await expect(website).toHaveURL(`${url}/`)
  await expect(website.locator('header')).toHaveText('Fixture top')
  await displayed.click()
  await expect(address).toBeFocused()
  await address.fill(`${url}/ma`)
  await expect(address).toHaveValue(`${url}/maps`)
  await expect(chrome.getByRole('option').first()).toHaveAttribute('data-value', `${url}/maps`)
  await address.press('Enter')
  await expect(website).toHaveURL(`${url}/maps`)
  await expect(website.locator('header')).toBeVisible()
  await displayed.click()
  await expect(address).toBeFocused()
  await address.fill('')
  await address.fill(`${url}/maps`)
  await expect(chrome.getByRole('option').first()).toHaveAttribute('data-kind', 'history')
  await expect(chrome.locator(`[role="option"][data-value="${url}/maps"]`).locator('..').getByRole('button', { name: 'Remove bmux fixture from history', exact: true })).toBeVisible()
  await address.press('ArrowDown')
  await expect(address).toHaveValue(savedUrl)
  await address.press('Enter')
  await expect(website).toHaveURL(savedUrl)
  await cli('detach-client', { client: client.id })
})

for (let { query, rootPath } of [{ query: 'google maps', rootPath: '/google/maps' }, { query: 'github bmux', rootPath: '/github/acme/bmux' }, { query: 'long-term', rootPath: '/d/dashboard/long-term-metrics' }]) for (let source of ['history', 'bookmark']) test(`address suggestions offer search before the clean root for ${query} from ${source}`, async () => {
  let profile = await cli('profile.create', { name: `clean-${source}-${query.replaceAll(' ', '-')}` })
  let session = await cli('new-session', { name: `Clean ${source} ${query}`, profile: profile.id })
  let pane = session.windows[0].panes[0]
  let client = await cli('attach-session', { session: session.id })
  await cli('activate-client', { client: client.id })
  let savedUrl = `${url}${rootPath}${query === 'long-term' ? '' : `/saved/${source}`}?entry=old#saved`
  await cli('navigate', { tab: pane.id, url: savedUrl })
  await cli('wait', { tab: pane.id, selector: '#text' })
  await expect.poll(async () => {
    let state = await cli('state')
    return state.model.profiles.find((profile: { id: string }) => profile.id === pane.profileId)?.history?.some((entry: { url: string }) => entry.url === savedUrl)
  }).toBe(true)
  let bookmark = source === 'bookmark' ? await cli('bookmark.add', { tab: pane.id, title: `Saved page - ${query}` }) : undefined
  if (bookmark) await cli('history.remove', { profile: pane.profileId, url: savedUrl })
  let chrome = await rendererForClient(client.id, { sessionId: session.id, windowId: session.windows[0].id, paneId: pane.id })
  let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
  let displayed = chrome.locator(`[data-pane-id="${pane.id}"]`).getByRole('button', { name: 'Address', exact: true })
  let website = application.context().pages().find(page => page.url() === savedUrl)!
  try {
    await displayed.click()
    await expect(address).toBeFocused()
    await address.fill(query)
    await expect(address).toHaveValue(query)
    await expect(chrome.getByRole('option').first()).toHaveAttribute('data-kind', 'search')
    await expect(chrome.getByRole('option').first()).toHaveAttribute('aria-selected', 'true')
    await expect(chrome.getByRole('option').nth(1)).toHaveAttribute('data-value', `${url}${rootPath}`)
    await expect(chrome.getByRole('option').nth(1).locator('span').last()).toHaveText(`${url}${rootPath}`)
    await expect.poll(async () => {
      let root = await chrome.getByRole('option').nth(1).locator('span').last().boundingBox()
      let saved = await chrome.locator(`[role="option"][data-value="${savedUrl}"]`).locator('span').last().boundingBox()
      return root && saved ? Math.abs(root.x - saved.x) : undefined
    }).toBeLessThan(1)
    await expect(chrome.getByRole('option').nth(1).locator('strong')).toHaveText(query === 'long-term' ? source === 'bookmark' ? `Saved page - ${query}` : 'bmux fixture' : `${url.replace(/^http:\/\//, '')}${rootPath}`)
    await expect(chrome.getByRole('option').first()).toHaveAttribute('aria-selected', 'true')
    await expect(address).toHaveAttribute('aria-activedescendant', 'address-suggestion-0')
    await address.press('Backspace')
    await expect(address).toHaveValue(query.slice(0, -1))
    await expect(chrome.getByRole('option', { selected: true })).toHaveCount(0)
    await expect(address).toHaveAttribute('data-vim-mode', 'INSERT')
    await address.press(query.at(-1)!)
    await expect(address).toHaveValue(query)
    await expect(chrome.getByRole('option').first()).toHaveAttribute('aria-selected', 'true')
    await expect(chrome.locator(`[role="option"][data-value="${savedUrl}"]`)).toHaveAttribute('data-kind', source)
    await address.press('ArrowDown')
    await address.press('Enter')
    await expect(website).toHaveURL(`${url}${rootPath}`)
    await expect(website.locator('header')).toHaveText('Fixture top')
    await displayed.click()
    await expect(address).toBeFocused()
    await address.fill(query)
    await address.press('ArrowDown')
    if (query !== 'long-term' || source !== 'history') await address.press('ArrowDown')
    let retainedUrl = query === 'long-term' && source === 'history' ? `${url}${rootPath}` : savedUrl
    await expect(address).toHaveValue(retainedUrl)
    await address.press('Enter')
    await expect(website).toHaveURL(retainedUrl)
  } finally {
    if (bookmark) await cli('bookmark.remove', { profile: pane.profileId, bookmark: bookmark.bookmark.id })
    await cli('history.remove', { profile: pane.profileId, url: savedUrl })
    await cli('detach-client', { client: client.id })
  }
})

test('address suggestions deduplicate titled pages and tracking variants before counting more matches', async () => {
  let profile = await cli('profile.create', { name: 'duplicate-address-results' })
  let session = await cli('new-session', { name: 'Duplicate address results', profile: profile.id })
  let pane = session.windows[0].panes[0]
  let client = await cli('attach-session', { session: session.id })
  await cli('activate-client', { client: client.id })
  let entries = [
    { url: `${url}/duplicate-results/saved?utm_source=bookmark`, title: 'Saved destination' },
    { url: `${url}/duplicate-results/saved?utm_source=history`, title: 'Old saved title' },
    { url: `${url}/duplicate-results/resort-one`, title: 'City Resort' },
    { url: `${url}/duplicate-results/resort-two`, title: 'City Resort' },
    { url: `${url}/duplicate-results/park`, title: 'City Park' },
  ]
  let savedBookmark: string | undefined
  try {
    for (let [index, entry] of entries.entries()) {
      await cli('navigate', { tab: pane.id, url: entry.url })
      await cli('eval', { tab: pane.id, expression: `document.title = ${JSON.stringify(entry.title)}` })
      await expect.poll(async () => {
        let state = await cli('state')
        return state.model.profiles.find((item: { id: string }) => item.id === profile.id)?.history?.find((item: { url: string }) => item.url === entry.url)?.title
      }).toBe(entry.title)
      if (index === 0) savedBookmark = (await cli('bookmark.add', { tab: pane.id })).bookmark.id
    }
    let chrome = await rendererForClient(client.id, { sessionId: session.id, windowId: session.windows[0].id, paneId: pane.id })
    let displayed = chrome.locator(`[data-pane-id="${pane.id}"]`).getByRole('button', { name: 'Address', exact: true })
    let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
    await displayed.click()
    await expect(address).toBeFocused()
    await address.fill('duplicate-results')
    let options = chrome.getByRole('listbox', { name: 'Address suggestions' }).getByRole('option')
    await expect(options).toHaveCount(5)
    await expect(options.first()).toHaveAttribute('data-kind', 'search')
    await expect(options.nth(1)).toHaveAttribute('data-value', `${url}/duplicate-results`)
    await expect(options.filter({ hasText: 'Saved destination' })).toHaveCount(1)
    await expect(options.filter({ hasText: 'Old saved title' })).toHaveCount(0)
    await expect(options.filter({ hasText: 'City Resort' })).toHaveCount(1)
    await expect(options.filter({ hasText: 'City Park' })).toHaveCount(1)
    await expect(options.filter({ hasText: 'Show ' })).toHaveCount(0)
    await options.filter({ hasText: 'City Resort' }).click()
    await expect.poll(async () => (await cli('tab.list', { pane: pane.id }))[0].url).toBe(entries[3].url)
    await cli('wait', { tab: pane.id, selector: '#text' })
    let state = await cli('state')
    expect(state.model.profiles.find((item: { id: string }) => item.id === profile.id).history.some((item: { url: string }) => item.url === entries[2].url)).toBe(true)
  } finally {
    if (savedBookmark) await cli('bookmark.remove', { profile: profile.id, bookmark: savedBookmark })
    await cli('detach-client', { client: client.id })
  }
})

test('address suggestions reveal older matching history', async () => {
  let session = await cli('new-session', { name: 'More history suggestions' })
  let pane = session.windows[0].panes[0]
  let client = await cli('attach-session', { session: session.id })
  await cli('activate-client', { client: client.id })
  await cli('navigate', { tab: pane.id, url: `${url}/github/bmux` })
  await expect.poll(async () => {
    let state = await cli('state')
    return state.model.profiles.find((profile: { id: string }) => profile.id === pane.profileId)?.history?.some((entry: { url: string }) => entry.url === `${url}/github/bmux`)
  }).toBe(true)
  for (let index = 0; index < 2; index++) await cli('navigate', { tab: pane.id, url: `${url}/g-i-t-h-u-b/b-m-u-x-${index}` })
  for (let index = 0; index < 12; index++) {
    await cli('navigate', { tab: pane.id, url: `${url}/older-history-${index}` })
    await cli('eval', { tab: pane.id, expression: `document.title = 'Older history ${index}'` })
  }
  await expect.poll(async () => {
    let state = await cli('state')
    return state.model.profiles.find((profile: { id: string }) => profile.id === pane.profileId)?.history?.filter((entry: { url: string; title: string }) => entry.url.includes('/older-history-') && entry.title === `Older history ${entry.url.split('/older-history-')[1]}`).length
  }).toBe(12)
  let chrome = application.context().pages().find(page => page.url().endsWith('index.html'))!
  await chrome.locator(`[data-pane-id="${pane.id}"]`).getByRole('button', { name: 'Address', exact: true }).click()
  let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
  await address.fill('older-history-')
  await expect(chrome.locator('[data-kind="history"]')).toHaveCount(10)
  await expect(chrome.getByRole('option', { name: /Show 2 more history matches/ })).toBeVisible()
  let oldest = chrome.locator(`[data-kind="history"][data-value="${url}/older-history-0"]`)
  await expect(oldest).toHaveCount(0)
  await chrome.getByRole('option', { name: /Show 2 more history matches/ }).click()
  await oldest.click()
  await expect.poll(async () => (await cli('tab.list', { pane: pane.id }))[0].url).toBe(`${url}/older-history-0`)
  await chrome.locator(`[data-pane-id="${pane.id}"]`).getByRole('button', { name: 'Address', exact: true }).click()
  await address.fill('github bmux')
  await expect(chrome.locator('[data-kind="history"]')).toHaveCount(1)
  await expect(chrome.locator('[data-kind="history"]').first()).toHaveAttribute('data-value', `${url}/github/bmux`)
  await cli('detach-client', { client: client.id })
})

for (let editing of [false, true]) test(`URL selection reaches the start or end when dragging outside the ${editing ? 'editable' : 'displayed'} address field`, async ({}, info) => {
  let session = await cli('new-session', { name: `Vertical address selection ${editing}` })
  let pane = session.windows[0].panes[0]
  let target = `${url}/select-the-middle-of-this-url-without-jumping-to-either-end`
  let client = await cli('attach-session', { session: session.id })
  let chrome = await rendererForClient(client.id)
  await cli('activate-client', { client: client.id })
  await cli('navigate', { pane: pane.id, url: target })
  await cli('wait', { pane: pane.id, selector: '#text' })
  let displayed = chrome.getByRole('button', { name: 'Address', exact: true })
  let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
  let input = editing ? address : displayed
  let selected = () => input.evaluate(input => ({ start: (input as HTMLInputElement).selectionStart!, end: (input as HTMLInputElement).selectionEnd!, direction: (input as HTMLInputElement).selectionDirection }))
  try {
    for (let vertical of [-60, 60]) {
      if (editing) { await displayed.click(); await expect(address).toBeFocused(); await address.press('ArrowRight') }
      let bounds = (await input.boundingBox())!
      let x = bounds.x + 210, y = bounds.y + bounds.height / 2
      await chrome.mouse.move(x, y)
      await chrome.mouse.down()
      try {
        await expect(input).toHaveCSS('outline-style', 'none')
        await expect(input.locator('xpath=ancestor::div[contains(@class, "urlBar")]')).toHaveCSS('outline-offset', '-1px')
        let anchor = (await selected()).start
        expect(anchor).toBeGreaterThan(0)
        let length = (await input.inputValue()).length
        let outsideSelection = vertical < 0 ? { start: 0, end: anchor, direction: 'backward' } : { start: anchor, end: length, direction: 'forward' }
        await chrome.mouse.move(x, y + vertical, { steps: 3 })
        await expect.poll(selected).toEqual(outsideSelection)
        await chrome.mouse.move(x - 70, y + vertical, { steps: 5 })
        await expect.poll(selected).toEqual({ start: 0, end: anchor, direction: 'backward' })
        await chrome.mouse.move(x + 70, y + vertical, { steps: 5 })
        await expect.poll(selected).toEqual({ start: anchor, end: length, direction: 'forward' })
        await chrome.mouse.move(x - 70, y, { steps: 5 })
        await expect.poll(async () => (await selected()).start).toBeLessThan(anchor)
        expect(await selected()).toMatchObject({ end: anchor, direction: 'backward' })
        expect((await selected()).start).toBeGreaterThan(0)
        await chrome.mouse.move(x + 70, y, { steps: 5 })
        await expect.poll(async () => (await selected()).end).toBeGreaterThan(anchor)
        expect(await selected()).toMatchObject({ start: anchor, direction: 'forward' })
        expect((await selected()).end).toBeLessThan(target.length)
        // Release below and left of the anchor, still horizontally inside the input.
        await chrome.mouse.move(x - 70, y + 60, { steps: 3 })
        await expect.poll(selected).toEqual({ start: 0, end: anchor, direction: 'backward' })
      } finally { await chrome.mouse.up() }
      await expect(address).toBeFocused()
      expect(await address.evaluate(input => ({ start: (input as HTMLInputElement).selectionStart, direction: (input as HTMLInputElement).selectionDirection }))).toEqual({ start: 0, direction: 'backward' })
      await chrome.getByRole('group', { name: 'Pane address', exact: true }).screenshot({ path: info.outputPath(`address-focus-${vertical}.png`) })
      await chrome.getByRole('button', { name: 'Close URL search', exact: true }).click()
    }
  } finally { await cli('detach-client', { client: client.id }) }
})

test('long URL selection scrolls horizontally and retains native word and shift selection', async () => {
  let session = await cli('new-session', { name: 'Long address selection' })
  let client = await cli('attach-session', { session: session.id })
  let chrome = await rendererForClient(client.id)
  await cli('activate-client', { client: client.id })
  let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
  try {
    await chrome.getByRole('button', { name: 'Address', exact: true }).click()
    await expect(address).toBeFocused()
    let target = `${url}/${'long-address-selection/'.repeat(12)}`
    await address.fill(target)
    await address.press('Home')
    let bounds = (await address.boundingBox())!, y = bounds.y + bounds.height / 2
    await chrome.mouse.move(bounds.x + 210, y)
    await chrome.mouse.down()
    let anchor = await address.evaluate(input => (input as HTMLInputElement).selectionStart!)
    try {
      await chrome.mouse.move(bounds.x + bounds.width + 80, y, { steps: 5 })
      await expect.poll(() => address.evaluate(input => (input as HTMLInputElement).selectionEnd)).toBe(target.length)
      await chrome.mouse.move(bounds.x - 80, y, { steps: 5 })
      await expect.poll(() => address.evaluate(input => (input as HTMLInputElement).selectionStart)).toBe(0)
      expect(await address.evaluate(input => (input as HTMLInputElement).selectionEnd)).toBe(anchor)
      await chrome.mouse.move(bounds.x + 210, y + 60, { steps: 5 })
      await expect.poll(() => address.evaluate(input => ({ start: (input as HTMLInputElement).selectionStart, end: (input as HTMLInputElement).selectionEnd }))).toEqual({ start: anchor, end: target.length })
      await chrome.mouse.move(bounds.x + 210, bounds.y - 10, { steps: 5 })
      await expect.poll(() => address.evaluate(input => ({ start: (input as HTMLInputElement).selectionStart, end: (input as HTMLInputElement).selectionEnd }))).toEqual({ start: 0, end: anchor })
    } finally { await chrome.mouse.up() }
    await address.fill('alpha bravo charlie delta')
    await address.dblclick({ position: { x: 65, y: bounds.height / 2 } })
    expect(await address.evaluate(input => (input as HTMLInputElement).value.slice((input as HTMLInputElement).selectionStart!, (input as HTMLInputElement).selectionEnd!))).toBe('bravo')
    await address.press('Home')
    await address.click({ position: { x: 140, y: bounds.height / 2 }, modifiers: ['Shift'] })
    expect(await address.evaluate(input => ({ start: (input as HTMLInputElement).selectionStart, end: (input as HTMLInputElement).selectionEnd }))).toEqual({ start: 0, end: 19 })
  } finally { await cli('detach-client', { client: client.id }) }
})

for (let editing of [false, true]) test(`dragging over the ${editing ? 'editable' : 'displayed'} URL preserves native focus when released over the page`, async ({}, info) => {
  let session = await cli('new-session', { name: `Address selection ${editing}` })
  let first = session.windows[0].panes[0]
  let pane = await cli('split-window', { pane: first.id, url: `${url}/select-the-right-side-of-this-url` })
  let client = await cli('attach-session', { session: session.id })
  let chrome = await rendererForClient(client.id)
  await cli('activate-client', { client: client.id })
  let displayed = chrome.locator(`[data-pane-id="${pane.id}"]`).getByRole('button', { name: 'Address', exact: true })
  let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
  await expect(chrome.locator(`[data-pane-id="${pane.id}"] [data-pane-title]`)).toHaveText('bmux fixture')
  if (editing) {
    let left = (await displayed.boundingBox())!.x
    await displayed.click(); await expect(address).toBeFocused()
    let mode = chrome.getByLabel('URL editing mode', { exact: true })
    await expect(mode).toBeVisible()
    expect((await mode.boundingBox())!.x).toBe(left)
    expect((await address.boundingBox())!.x).toBeGreaterThan(left)
  }
  let input = editing ? address : displayed
  let originalSelection = editing ? await input.evaluate(input => ({ start: (input as HTMLInputElement).selectionStart, end: (input as HTMLInputElement).selectionEnd })) : undefined
  await chrome.locator(`[data-pane-id="${pane.id}"]`).getByRole('group', { name: 'Pane address' }).screenshot({ path: info.outputPath(`split-address-${editing ? 'editing' : 'idle'}.png`) })
  let bounds = (await input.boundingBox())!
  expect(bounds.width).toBeGreaterThan(40)
  let start = Math.min(70, Math.floor(bounds.width / 2))
  let origin = await application.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().find(window => window.isFocused())!.getContentBounds())
  let mouse = async (events: { type: number; x: number; y: number }[]) => {
    // Hold mouse-down long enough for macOS to begin dragging already-selected text.
    let script = `ObjC.import('CoreGraphics'); let events = ${JSON.stringify(events)}; events.forEach(e => { let mouse = $.CGEventCreateMouseEvent(null, e.type, $.CGPointMake(e.x, e.y), 0); $.CGEventSetIntegerValueField(mouse, 1, 1); $.CGEventPost(0, mouse); delay(e.type === 1 ? 0.3 : 0.08); });`
    await exec('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script])
  }
  let x = origin.x + bounds.x, y = origin.y + bounds.y + bounds.height / 2
  let released = false
  let selected: { start: number | null; end: number | null }
  try {
    await mouse([{ type: 5, x: x + start, y }, { type: 1, x: x + start, y }, { type: 6, x: x + 210, y }])
    if (!editing) await expect.poll(() => input.evaluate(input => (input as HTMLInputElement).selectionEnd! - (input as HTMLInputElement).selectionStart!)).toBeGreaterThan(0)
    let inField = await input.evaluate(input => ({ start: (input as HTMLInputElement).selectionStart, end: (input as HTMLInputElement).selectionEnd }))
    await mouse([{ type: 6, x: x + 210, y: y + 60 }])
    if (!editing) {
      let toEnd = { start: inField.start, end: (await input.inputValue()).length }
      await expect.poll(() => input.evaluate(input => ({ start: (input as HTMLInputElement).selectionStart, end: (input as HTMLInputElement).selectionEnd }))).toEqual(toEnd)
      await mouse([{ type: 6, x: x + start / 2, y: y + 60 }])
      await expect.poll(() => input.evaluate(input => ({ start: (input as HTMLInputElement).selectionStart, end: (input as HTMLInputElement).selectionEnd }))).toEqual({ start: 0, end: inField.start })
    }
    selected = originalSelection && originalSelection.start !== originalSelection.end ? originalSelection : await input.evaluate(input => ({ start: (input as HTMLInputElement).selectionStart, end: (input as HTMLInputElement).selectionEnd }))
    await mouse([{ type: 2, x: x + (editing ? 210 : start / 2), y: y + 60 }])
    released = true
  } finally {
    if (!released) await mouse([{ type: 2, x: x + 210, y: y + 60 }])
  }
  await expect(address).toBeFocused()
  await expect.poll(() => address.evaluate(input => ({ start: (input as HTMLInputElement).selectionStart, end: (input as HTMLInputElement).selectionEnd }))).toEqual(selected!)
  await expect.poll(() => application.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())).toBe(chrome.url())
  await application.evaluate(({ webContents }) => {
    let focused = webContents.getFocusedWebContents()!
    focused.sendInputEvent({ type: 'keyDown', keyCode: 'Delete' })
    focused.sendInputEvent({ type: 'keyUp', keyCode: 'Delete' })
  })
  let target = `${url}/select-the-right-side-of-this-url`
  await expect(address).toHaveValue(target.slice(0, selected!.start!) + target.slice(selected!.end!))
  await chrome.getByRole('button', { name: 'Close URL search', exact: true }).click()
  await cli('detach-client', { client: client.id })
})

for (let loseCapture of [false, true]) test(`fast displayed URL release ${loseCapture ? 'after losing pointer capture' : 'over the page'} stays editable`, async () => {
  let config = path.join(directory, 'config.yaml'), previous = await fs.readFile(config, 'utf8')
  let configured = parseDocument(previous)
  configured.setIn(['keyboard', 'shortcuts', 'j'], { action: 'scroll-down', when: 'pane-not-editing' })
  await fs.writeFile(config, configured.toString())
  await cli('settings.reload')
  let session = await cli('new-session', { name: `Fast address selection ${loseCapture}` })
  let pane = session.windows[0].panes[0]
  let target = `${url}/fast-address-selection-with-a-long-enough-path`
  let client = await cli('attach-session', { session: session.id })
  let chrome = await rendererForClient(client.id)
  await cli('activate-client', { client: client.id })
  await ui(chrome, 'navigate', { pane: pane.id, url: target })
  await ui(chrome, 'wait', { pane: pane.id, selector: '#text' })
  let displayed = chrome.getByRole('button', { name: 'Address', exact: true })
  let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
  let mouse = async (events: { type: number; x: number; y: number }[]) => {
    await exec('/usr/bin/osascript', ['-l', 'JavaScript', '-e', `ObjC.import('CoreGraphics'); let events = ${JSON.stringify(events)}; events.forEach(e => { let mouse = $.CGEventCreateMouseEvent(null, e.type, $.CGPointMake(e.x, e.y), 0); $.CGEventSetIntegerValueField(mouse, 1, 1); $.CGEventPost(0, mouse); delay(0.005); });`])
  }
  let bounds = (await displayed.boundingBox())!
  let origin = await application.evaluate(({ BaseWindow }) => BaseWindow.getFocusedWindow()!.getContentBounds())
  let x = origin.x + bounds.x + 210, y = origin.y + bounds.y + bounds.height / 2
  try {
    await mouse([{ type: 5, x, y }, { type: 1, x, y }, { type: 6, x: x + 140, y }])
    await expect.poll(() => displayed.evaluate(input => (input as HTMLInputElement).selectionEnd! - (input as HTMLInputElement).selectionStart!)).toBeGreaterThan(0)
    let selected = await displayed.evaluate(input => ({ start: (input as HTMLInputElement).selectionStart!, end: (input as HTMLInputElement).selectionEnd! }))
    if (loseCapture) {
      // Model capture being lost at the boundary between native browser views.
      await displayed.evaluate(input => { if (!input.hasPointerCapture(1)) throw new Error('Address did not capture the pointer'); input.releasePointerCapture(1) })
    }
    // No inspector round trip between leaving the address bar and releasing.
    await mouse([{ type: 6, x: x + 140, y: y + 160 }, { type: 2, x: x + 140, y: y + 160 }])
    await expect(address).toBeFocused()
    if (loseCapture) await expect.poll(() => address.evaluate(input => ({ start: (input as HTMLInputElement).selectionStart!, end: (input as HTMLInputElement).selectionEnd! }))).toEqual(selected)
    selected = await address.evaluate(input => ({ start: (input as HTMLInputElement).selectionStart!, end: (input as HTMLInputElement).selectionEnd! }))
    expect(selected.end).toBeGreaterThan(selected.start)
    await sendNativeKeys(application, [{ keyCode: 'Delete' }])
    await expect(address).toHaveValue(target.slice(0, selected.start) + target.slice(selected.end))
    let draft = await address.inputValue()
    await sendNativeKeys(application, [{ keyCode: 'Escape' }])
    await expect(address).toHaveValue(draft)
    await expect(address).toBeFocused()
    await chrome.getByRole('button', { name: 'Close URL search', exact: true }).click()
    await expect(address).toHaveCount(0)
    await expect.poll(() => application.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())).toBe(target)
    await sendNativeKeys(application, [{ keyCode: 'j' }])
    await expect.poll(() => ui(chrome, 'eval', { pane: pane.id, expression: 'scrollY' })).toBeGreaterThan(0)
  } finally {
    await mouse([{ type: 2, x: x + 140, y: y + 160 }])
    await cli('detach-client', { client: client.id })
    await fs.writeFile(config, previous); await cli('settings.reload')
  }
})

test('address suggestions preserve a mouse selection across browser state updates', async () => {
  let session = await cli('new-session', { name: 'Completion mouse selection' })
  let pane = session.windows[0].panes[0]
  let target = `${url}/completion-mouse-selection`
  let client = await cli('attach-session', { session: session.id })
  let chrome = await rendererForClient(client.id)
  await cli('activate-client', { client: client.id })
  let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
  try {
    await chrome.getByRole('button', { name: 'Address', exact: true }).click()
    await address.fill(target); await address.press('Enter')
    await cli('wait', { tab: pane.id, selector: '#text' })
    await chrome.getByRole('button', { name: 'Address', exact: true }).click()
    await address.fill('completion-mouse-selection'); await address.press('ArrowDown')
    await expect(address).toHaveValue(target)
    await address.press('ArrowRight')
    let bounds = (await address.boundingBox())!
    await chrome.mouse.move(bounds.x + 70, bounds.y + bounds.height / 2)
    await chrome.mouse.down()
    await chrome.mouse.move(bounds.x + 140, bounds.y + bounds.height / 2, { steps: 5 })
    await chrome.mouse.up()
    let selected = await address.evaluate(input => ({ start: (input as HTMLInputElement).selectionStart, end: (input as HTMLInputElement).selectionEnd }))
    expect(selected.start).toBeGreaterThan(0)
    expect(selected.end).toBeGreaterThan(selected.start!)
    await cli('rename-window', { window: session.windows[0].id, name: 'Selection update' })
    await expect(chrome.getByRole('button', { name: '1:Selection update*', exact: true })).toBeVisible()
    expect(await address.evaluate(input => ({ start: (input as HTMLInputElement).selectionStart, end: (input as HTMLInputElement).selectionEnd }))).toEqual(selected)
    await expect(address).toBeFocused()
    await sendNativeKeys(application, [{ keyCode: 'Delete' }])
    await expect(address).toHaveValue(target.slice(0, selected.start!) + target.slice(selected.end!))
  } finally {
    await cli('detach-client', { client: client.id })
  }
})

for (let mobile of [false, true]) test(`address suggestions dismiss when clicking outside the ${mobile ? 'mobile device' : 'desktop page'}`, async () => {
  let session = await cli('new-session', { name: `Dismiss address suggestions ${mobile}` })
  let pane = session.windows[0].panes[0]
  let client = await cli('attach-session', { session: session.id })
  let chrome = await rendererForClient(client.id)
  await cli('activate-client', { client: client.id })
  let displayed = chrome.getByRole('button', { name: 'Address', exact: true })
  let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
  let suggestions = chrome.getByRole('listbox', { name: 'Address suggestions' })
  try {
    if (mobile) await chrome.evaluate(args => (window as any).bmux.command({ method: 'profile.device.set', args }), { pane: pane.id, profile: pane.profileId, device: { preset: 'iphone-15-pro', orientation: 'portrait', locale: 'en-US', timezone: 'UTC' } })
    await displayed.click()
    await address.fill(`${url}/dismiss-suggestions`); await address.press('Enter')
    await ui(chrome, 'wait', { tab: pane.id, selector: '#text' })
    await displayed.click(); await address.fill('dismiss-suggestions')
    await expect(suggestions).toBeVisible()
    await chrome.locator('[data-pane-content]').click({ position: { x: 8, y: 200 } })
    await expect(suggestions).toHaveCount(0)
    await expect(address).toHaveCount(0)
    await expect.poll(() => application.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())).toBe(`${url}/dismiss-suggestions`)
    await displayed.click(); await address.fill('dismiss-suggestions')
    await expect(suggestions).toBeVisible()
    await chrome.getByRole('contentinfo', { name: 'Browser status' }).getByRole('button', { name: 'Help', exact: true }).click()
    await expect(suggestions).toHaveCount(0)
    await expect(chrome.getByRole('dialog', { name: 'Help', exact: true })).toBeVisible()
  } finally {
    await cli('detach-client', { client: client.id })
  }
})

test('dragging over a floating pane URL keeps its address input focused', async () => {
  let session = await cli('new-session', { name: 'Floating address selection' })
  let client = await cli('attach-session', { session: session.id })
  await cli('activate-client', { client: client.id })
  let chrome = await rendererForClient(client.id)
  let pane = await ui(chrome, 'new-pane', { pane: session.windows[0].panes[0].id, client: client.id, background: true, url: `${url}/select-the-right-side-of-this-floating-url` })
  await expect.poll(() => application.context().pages().find(page => page.url().endsWith(`#float=${pane.id}`))?.url()).toContain(`#float=${pane.id}`)
  let floating = application.context().pages().find(page => page.url().endsWith(`#float=${pane.id}`))!
  await ui(chrome, 'wait', { pane: pane.id, selector: '#text' })
  await cli('select-pane', { pane: pane.id, client: client.id, focus: false })
  await floating.evaluate(args => (window as any).bmux.command({ method: 'focus-ui', args }), { client: client.id, pane: pane.id })
  await expect.poll(() => application.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())).toBe(floating.url())
  let address = floating.getByRole('textbox', { name: 'Address', exact: true })
  let bounds = (await address.boundingBox())!
  await floating.mouse.move(bounds.x + 70, bounds.y + bounds.height / 2)
  await floating.mouse.down()
  await floating.mouse.move(bounds.x + 210, bounds.y + bounds.height / 2, { steps: 5 })
  let selected = await address.evaluate(input => ({ start: (input as HTMLInputElement).selectionStart, end: (input as HTMLInputElement).selectionEnd }))
  expect(selected.start).toBeGreaterThan(0)
  expect(selected.end).toBeGreaterThan(selected.start!)
  await expect(address).toHaveCSS('outline-style', 'none')
  let toEnd = { start: selected.start, end: (await address.inputValue()).length }
  await floating.mouse.move(bounds.x + 210, bounds.y + bounds.height + 60, { steps: 3 })
  await expect.poll(() => address.evaluate(input => ({ start: (input as HTMLInputElement).selectionStart, end: (input as HTMLInputElement).selectionEnd }))).toEqual(toEnd)
  await floating.mouse.move(bounds.x + 35, bounds.y + bounds.height + 60, { steps: 5 })
  await expect.poll(() => address.evaluate(input => ({ start: (input as HTMLInputElement).selectionStart, end: (input as HTMLInputElement).selectionEnd }))).toEqual({ start: 0, end: selected.start })
  await floating.mouse.move(bounds.x + 210, bounds.y + bounds.height + 60, { steps: 5 })
  await expect.poll(() => address.evaluate(input => ({ start: (input as HTMLInputElement).selectionStart, end: (input as HTMLInputElement).selectionEnd }))).toEqual(toEnd)
  await floating.mouse.up()
  await expect(address).toBeFocused()
  await expect.poll(() => application.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())).toBe(floating.url())
  await application.evaluate(({ webContents }) => {
    let focused = webContents.getFocusedWebContents()!
    focused.sendInputEvent({ type: 'keyDown', keyCode: 'Delete' })
    focused.sendInputEvent({ type: 'keyUp', keyCode: 'Delete' })
  })
  await expect(address).not.toHaveValue(`${url}/select-the-right-side-of-this-floating-url`)
  await cli('detach-client', { client: client.id })
})

test('status keeps full session and manual names while shortening website titles', async () => {
  let sessionName = 'A session with a long descriptive name'
  let session = await cli('new-session', { name: sessionName })
  let window = session.windows[0], pane = window.panes[0]
  let client = await cli('attach-session', { session: session.id })
  let chrome = await rendererForClient(client.id)
  let status = chrome.getByRole('contentinfo', { name: 'Browser status' })
  let sessionButton = status.getByRole('button', { name: 'Sessions', exact: true })
  let windowButton = status.locator(`[data-window-id="${window.id}"] > button`).first()
  let longTitle = 'A website title that is much longer than the default limit'
  let manualName = 'A manually renamed window with a long descriptive name'
  try {
    await chrome.getByRole('button', { name: 'Address', exact: true }).click()
    let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
    await address.fill(`${url}/status-names`); await address.press('Enter')
    await cli('wait', { pane: pane.id, selector: '#text' })
    await cli('eval', { pane: pane.id, expression: `document.title = ${JSON.stringify(longTitle)}` })
    await expect(windowButton.locator('span').last()).toHaveText(`1:${longTitle.slice(0, 17)}…*`)
    await expect(windowButton).toHaveAttribute('title', longTitle)
    expect((await cli('list-windows', { session: session.id }))[0].name).toBe(longTitle)
    await cli('rename-window', { window: window.id, name: manualName })
    for (let index = 0; index < 5; index++) await cli('new-window', { session: session.id, name: `Another long manual window name ${index}` })
    await cli('select-window', { client: client.id, window: window.id })
    await application.evaluate(({ BaseWindow }) => BaseWindow.getFocusedWindow()?.setBounds({ x: 90, y: 90, width: 640, height: 700 }))
    await cli('eval', { pane: pane.id, expression: "document.title = 'Changed website title'" })
    await expect(windowButton.locator('span').last()).toHaveText(`1:${manualName}*`)
    await expect(sessionButton).toHaveText(sessionName)
    await expect.poll(() => windowButton.locator('span').last().evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true)
    expect(await sessionButton.evaluate(element => ({ fits: element.scrollWidth <= element.clientWidth, maxWidth: getComputedStyle(element).maxWidth, shrink: getComputedStyle(element).flexShrink }))).toEqual({ fits: true, maxWidth: 'none', shrink: '0' })
  } finally { await cli('detach-client', { client: client.id }) }
})

test('status window list uses available room and hides its native scrollbar', async () => {
  let session = await cli('new-session', { name: 'status-window-list' })
  let client = await cli('attach-session', { session: session.id })
  for (let index = 1; index <= 3; index++) await cli('new-window', { session: session.id, client: client.id, name: `descriptive-window-${index}` })
  let chrome = application.context().pages().filter(page => page.url().endsWith('index.html')).at(-1)!
  let status = chrome.getByRole('contentinfo', { name: 'Browser status' })
  let list = status.locator('[data-window-list]')
  await expect(status.getByRole('button', { name: '4:descriptive-window-3*', exact: true })).toBeVisible()
  let roomy = await list.evaluate(element => ({ clientWidth: element.clientWidth, scrollWidth: element.scrollWidth }))
  expect(roomy.scrollWidth).toBe(roomy.clientWidth)
  await application.evaluate(({ BaseWindow }, clientId) => {
    let window = BaseWindow.getAllWindows().find(window => window.getTitle().includes(clientId)) ?? BaseWindow.getFocusedWindow()
    window?.setBounds({ x: 90, y: 90, width: 480, height: 700 })
  }, client.id)
  let tab = list.locator('[data-window-id]').last()
  let newTab = status.getByRole('button', { name: 'New tab', exact: true })
  await expect.poll(() => tab.locator('span').last().evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  let profile = status.getByRole('button', { name: 'Command prompt', exact: true })
  let help = status.getByRole('button', { name: 'Help', exact: true })
  await expect.poll(async () => {
    let last = (await tab.boundingBox())!, plus = (await newTab.boundingBox())!, avatar = (await profile.boundingBox())!, question = (await help.boundingBox())!, bar = (await status.boundingBox())!
    return { tabGap: Math.round(plus.x - last.x - last.width), controlsGap: Math.round(avatar.x - plus.x - plus.width), helpFits: question.x + question.width <= bar.x + bar.width - 8 }
  }).toEqual({ tabGap: 4, controlsGap: 10, helpFits: true })
  for (let index = 4; index <= 12; index++) await cli('new-window', { session: session.id, client: client.id, name: `descriptive-window-${index}` })
  await expect.poll(() => list.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true)
  await expect.poll(() => list.locator('[data-window-id]').last().locator('span').last().evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  await expect.poll(async () => {
    let question = (await help.boundingBox())!, bar = (await status.boundingBox())!
    return question.width > 0 && question.x + question.width <= bar.x + bar.width - 8
  }).toBe(true)
  await chrome.screenshot({ path: 'artifacts/status-overflow.png' })
  await expect.poll(() => list.evaluate(element => {
    let active = element.querySelector('[data-active="true"]')!.getBoundingClientRect(), bounds = element.getBoundingClientRect()
    return { scrollbar: (element as HTMLElement).offsetHeight - element.clientHeight, activeVisible: active.left >= bounds.left && active.right <= bounds.right }
  })).toEqual({ scrollbar: 0, activeVisible: true })
  await cli('detach-client', { client: client.id })
})

test('status plus button opens and selects a new tab with a focused URL prompt', async () => {
  let config = await fs.readFile(path.join(directory, 'config.yaml'), 'utf8')
  let session = await cli('new-session', { name: 'mouse-new-tab' })
  let client = await cli('attach-session', { session: session.id })
  let chrome = await rendererForClient(client.id)
  try {
    await cli('activate-client', { client: client.id })
    await expect.poll(async () => (await cli('state')).focusedClientId).toBe(client.id)
    let list = chrome.locator('[data-window-list]')
    let button = chrome.getByRole('button', { name: 'New tab', exact: true })
    await expect(button).toBeVisible()
    let bounds = (await button.boundingBox())!, tabs = (await list.boundingBox())!
    expect(bounds.x).toBeGreaterThanOrEqual(tabs.x + tabs.width)
    await button.click()
    await expect(list.locator('[data-window-id]')).toHaveCount(2)
    await expect(list.locator('[data-window-id]').last()).toHaveAttribute('data-selected', 'true')
    let prompt = chrome.getByRole('textbox', { name: 'URL or search' })
    await expect(prompt).toBeFocused()
    await prompt.fill(url)
    await prompt.press('Enter')
    await expect(chrome.getByRole('button', { name: 'Address', exact: true })).toHaveValue(`${url}/`)
    await expect(list.locator('[data-window-id]').last()).toHaveAttribute('title', 'bmux fixture')
    let state = await cli('state')
    let selected = state.model.clients.find((item: { id: string }) => item.id === client.id)
    expect(selected.windowId).not.toBe(session.windows[0].id)
    await cli('wait', { pane: selected.paneId, selector: '#text' })
    for (let position of ['top', 'bottom', 'top']) {
      await fs.writeFile(path.join(directory, 'config.yaml'), `statusBar: ${position}\nshowTabCloseButtons: true\nkeyboard: {}\n`)
      await expect(chrome.locator('[data-status-bar]')).toHaveAttribute('data-status-bar', position)
      let close = list.locator('button[aria-label^="Close "] svg').last()
      await expect(close).toBeVisible()
      await expect.poll(async () => {
        let plusBounds = (await button.locator('svg').boundingBox())!, closeBounds = (await close.boundingBox())!
        return Math.abs(plusBounds.y + plusBounds.height / 2 - closeBounds.y - closeBounds.height / 2)
      }).toBeLessThan(0.01)
      let buttonBounds = (await button.boundingBox())!, listBounds = (await list.boundingBox())!
      expect(buttonBounds.x - listBounds.x - listBounds.width).toBeCloseTo(3.6, 1)
    }
    await chrome.screenshot({ path: 'artifacts/status-new-tab.png' })
  } finally {
    await fs.writeFile(path.join(directory, 'config.yaml'), config)
    await cli('detach-client', { client: client.id })
    await cli('kill-session', { session: session.id, confirm: true })
  }
})

test('status shares constrained space equally between automatic tabs and proportionally with renamed tabs', async () => {
  let session = await cli('new-session', { name: 'tab-widths' })
  let client = await cli('attach-session', { session: session.id })
  let chrome = await rendererForClient(client.id)
  await cli('activate-client', { client: client.id })
  let nativeId = (await cli('diagnostics')).windows.find((window: { id: string }) => window.id === client.id).nativeId
  await application.evaluate(({ BaseWindow }, id) => BaseWindow.fromId(id)?.setBounds({ x: 90, y: 90, width: 1280, height: 700 }), nativeId)
  let windows = [session.windows[0]]
  try {
    await cli('navigate', { pane: windows[0].panes[0].id, url })
    for (let index = 0; index < 3; index++) windows.push(await cli('new-window', { session: session.id, client: client.id, url }))
    for (let [index, window] of windows.entries()) {
      await cli('wait', { pane: window.panes[0].id, selector: '#text' })
      await cli('eval', { pane: window.panes[0].id, expression: `document.title = ${JSON.stringify(['A', 'Medium title', 'A much longer website title', 'Manual'][index])}` })
    }
    await cli('rename-window', { window: windows[3].id, name: 'A manually renamed tab with a longer title' })
    let list = chrome.locator('[data-window-list]')
    await expect(list.locator('[data-automatic="true"]')).toHaveCount(3)
    let widths = () => list.locator('[data-window-id]').evaluateAll(tabs => tabs.map(tab => tab.getBoundingClientRect().width))
    await expect(list.locator('[data-window-id]').last().locator('button[data-active]')).toHaveAttribute('title', 'A manually renamed tab with a longer title')
    await chrome.evaluate(() => document.fonts.ready.then(() => undefined))
    let contentWidth = await application.evaluate(({ BaseWindow }, id) => BaseWindow.fromId(id)!.getContentBounds().width, nativeId)
    await expect.poll(() => chrome.evaluate(() => innerWidth)).toBe(contentWidth)
    let roomy = await widths()
    await application.evaluate(({ BaseWindow }, id) => BaseWindow.fromId(id)?.setBounds({ x: 90, y: 90, width: 900, height: 700 }), nativeId)
    await expect(list).toHaveAttribute('data-compressed', 'true')
    await expect.poll(async () => {
      let sizes = await widths()
      return Math.max(...sizes.slice(0, 3)) - Math.min(...sizes.slice(0, 3))
    }).toBeLessThan(1)
    let compact = await widths()
    expect(compact[3]).toBeGreaterThan(compact[0])
    expect(compact[3]).toBeCloseTo(roomy[3], 0)
    let selected = list.locator(`[data-window-id="${windows[3].id}"]`)
    await expect.poll(() => selected.locator('span').last().evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    await cli('select-window', { client: client.id, window: windows[2].id })
    selected = list.locator(`[data-window-id="${windows[2].id}"]`)
    await expect.poll(() => selected.locator('span').last().evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    await expect.poll(async () => {
      let sizes = await widths()
      return Math.abs(sizes[0] - sizes[1])
    }).toBeLessThan(1)
    let short = list.locator(`[data-window-id="${windows[1].id}"]`)
    await short.locator('button[data-active]').hover()
    await expect(short).toHaveAttribute('title', 'Medium title')
    await expect(short.locator('button[data-active]')).toHaveAttribute('title', 'Medium title')
    await expect(selected).toHaveAttribute('title', 'A much longer website title')
    await chrome.screenshot({ path: 'artifacts/status-equal-widths.png' })
    await fs.writeFile(path.join(directory, 'config.yaml'), 'showTabCloseButtons: true\nkeyboard: {}\n')
    await expect.poll(async () => (await cli('state')).showTabCloseButtons).toBe(true)
    for (let index = 0; index < 8; index++) await cli('new-window', { session: session.id, client: client.id })
    let activeClose = list.locator('[data-selected="true"]').getByRole('button', { name: /^Close / })
    await expect.poll(async () => {
      // The button is hidden again when the selection moves on before it is measured.
      let button = await activeClose.boundingBox(), bounds = (await list.boundingBox())!
      return !!button && button.width === 14 && button.x >= bounds.x && button.x + button.width <= bounds.x + bounds.width
    }).toBe(true)
    await cli('select-window', { client: client.id, window: windows[0].id })
    let first = list.locator(`[data-window-id="${windows[0].id}"]`)
    await expect.poll(() => first.locator('span').last().evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
    let close = first.getByRole('button', { name: 'Close A', exact: true })
    await expect.poll(async () => {
      let button = (await close.boundingBox())!, tab = (await first.boundingBox())!, bounds = (await list.boundingBox())!
      return button.width === 14 && button.x >= bounds.x && button.x + button.width <= Math.min(tab.x + tab.width, bounds.x + bounds.width)
    }).toBe(true)
    await close.click()
    await expect(first).toHaveCount(0)
  } finally {
    await fs.writeFile(path.join(directory, 'config.yaml'), 'showTabCloseButtons: false\nkeyboard: {}\n')
    await expect.poll(async () => (await cli('state')).showTabCloseButtons).toBe(false)
    await cli('detach-client', { client: client.id })
  }
})

test('status compacts crowded tabs, marks hidden ones and shows a tab opened in the background', async () => {
  let session = await cli('new-session', { name: 'crowded-tabs' })
  let client = await cli('attach-session', { session: session.id })
  let chrome = await rendererForClient(client.id)
  try {
    let nativeId = (await cli('diagnostics')).windows.find((window: { id: string }) => window.id === client.id).nativeId
    let resize = (width: number) => application.evaluate(({ BaseWindow }, { id, width }) => BaseWindow.fromId(id)?.setBounds({ x: 90, y: 90, width, height: 700 }), { id: nativeId, width })
    await resize(1280)
    let list = chrome.locator('[data-window-list]'), tabs = list.locator('[data-window-id]')
    let left = chrome.getByRole('button', { name: /more tabs? to the left$/ }), right = chrome.getByRole('button', { name: /more tabs? to the right$/ })
    let inView = (id: string) => list.locator(`[data-window-id="${id}"]`).evaluate(element => {
      let tab = element.getBoundingClientRect(), bounds = element.parentElement!.getBoundingClientRect()
      return tab.left >= bounds.left && tab.right <= bounds.right
    })
    await cli('new-window', { session: session.id, client: client.id, name: 'second-window' })
    await expect(tabs).toHaveCount(2)
    await expect(list).toHaveAttribute('data-compact', 'false')
    await expect(left).toHaveCount(0)
    await expect(right).toHaveCount(0)
    for (let index = 3; index <= 40; index++) await cli('new-window', { session: session.id, name: `crowded-window-${index}` })
    await expect(tabs).toHaveCount(40)
    await expect(list).toHaveAttribute('data-compact', 'true')
    await cli('select-window', { client: client.id, window: session.windows[0].id })
    await expect.poll(() => inView(session.windows[0].id)).toBe(true)
    await expect(left).toHaveCount(0)
    await expect(right).toBeVisible()

    let added = await cli('new-window', { session: session.id, name: 'opened-behind' })
    let tab = list.locator(`[data-window-id="${added.id}"]`)
    await expect(tab).toHaveAttribute('data-opened', 'true')
    await expect(tabs.last()).toHaveAttribute('data-window-id', added.id)
    await expect(tab).toHaveAttribute('data-selected', 'false')
    await expect.poll(() => inView(added.id)).toBe(true)
    await expect(right).toHaveCount(0)
    await expect(left).toBeVisible()
    await chrome.screenshot({ path: 'artifacts/status-crowded-tabs.png' })
    await expect(tab).not.toHaveAttribute('data-opened')

    await list.hover()
    await chrome.mouse.wheel(0, -10000)
    await expect(left).toHaveCount(0)
    await expect(right).toBeVisible()
    // Page updates must not pull the list back after it was scrolled by hand.
    await cli('rename-window', { window: added.id, name: 'renamed-behind' })
    await expect(tab).toHaveAttribute('title', 'renamed-behind')
    expect(await list.evaluate(element => element.scrollLeft)).toBe(0)
    await right.click()
    await expect.poll(() => list.evaluate(element => element.scrollLeft)).toBeGreaterThan(0)
    await expect(left).toBeVisible()

    await fs.writeFile(path.join(directory, 'config.yaml'), 'showTabCloseButtons: true\nkeyboard: {}\n')
    await expect.poll(async () => (await cli('state')).showTabCloseButtons).toBe(true)
    await list.hover()
    await chrome.mouse.wheel(0, 10000)
    await expect(right).toHaveCount(0)
    let close = tab.locator('button[aria-label^="Close "]')
    await expect(close).toHaveCount(1)
    await expect(close).toBeHidden()
    let width = (await tab.boundingBox())!.width
    await tab.hover()
    await expect(close).toBeVisible()
    let item = (await tab.boundingBox())!, button = (await close.boundingBox())!, icon = (await tab.locator('button[data-active] > *').first().boundingBox())!
    expect(item.width).toBe(width)
    expect(button.x).toBeGreaterThanOrEqual(icon.x + icon.width)
    expect(button.x + button.width).toBeLessThanOrEqual(item.x + item.width)
    await chrome.screenshot({ path: 'artifacts/status-crowded-close.png' })
    await close.click()
    await expect(tab).toHaveCount(0)
    await expect(tabs).toHaveCount(40)
  } finally {
    await fs.writeFile(path.join(directory, 'config.yaml'), 'showTabCloseButtons: false\nkeyboard: {}\n')
    await expect.poll(async () => (await cli('state')).showTabCloseButtons).toBe(false)
    await cli('detach-client', { client: client.id })
    await cli('kill-session', { session: session.id, confirm: true })
  }
})

test('status title tooltips are visible above native pages at the top and bottom', async ({}, info) => {
  let previousConfig = await fs.readFile(path.join(directory, 'config.yaml'), 'utf8')
  let session = await cli('new-session', { name: 'tooltip' })
  let client = await cli('attach-session', { session: session.id })
  let chrome = await rendererForClient(client.id)
  let pane = session.windows[0].panes[0].id
  let title = 'A longer website title for compact tabs'
  let expected = title
  let failed = true
  await chrome.evaluate(() => {
    let events: unknown[] = []
    let record = (event: Event) => {
      let element = event.target instanceof Element ? event.target : undefined
      if (!element?.closest('[data-window-list]')) return
      let list = document.querySelector('[data-window-list]')!
      events.push({ type: event.type, at: performance.now(), tab: element.closest('[data-window-id]')?.getAttribute('data-window-id'), scroll: list.scrollLeft, active: list.querySelector('[data-selected="true"]')?.getAttribute('data-window-id') })
      if (events.length > 100) events.shift()
    }
    for (let type of ['mouseover', 'mouseout', 'scroll']) document.addEventListener(type, record, true)
    ;(window as any).tooltipDiagnostics = () => {
      for (let type of ['mouseover', 'mouseout', 'scroll']) document.removeEventListener(type, record, true)
      return { events, hovered: document.querySelector('[data-window-id]:hover')?.getAttribute('data-window-id') }
    }
  })
  let nativeId = (await cli('diagnostics')).windows.find((window: { id: string }) => window.id === client.id).nativeId
  let tooltipState = () => application.evaluate(async ({ BaseWindow }, nativeId) => {
    let window = BaseWindow.fromId(nativeId)!
    let view = window.contentView.children.find(view => 'webContents' in view && (view as Electron.WebContentsView).webContents.getURL().endsWith('#tab-tooltip'))! as Electron.WebContentsView
    return { visible: view.getVisible(), topmost: window.contentView.children.at(-1) === view, text: await view.webContents.executeJavaScript('document.querySelector("[role=tooltip]")?.textContent'), bounds: view.getBounds() }
  }, nativeId)
  let waitForPageBounds = async (width: number) => {
    await expect.poll(async () => {
      if (await chrome.evaluate(() => innerWidth) !== width) return false
      let bounds = await chrome.locator('[data-browser-content]').boundingBox()
      let native = await application.evaluate(({ BaseWindow }, { nativeId, url }) => BaseWindow.fromId(nativeId)!.contentView.children.find(view => 'webContents' in view && (view as Electron.WebContentsView).webContents.getURL() === url)?.getBounds(), { nativeId, url: `${url}/` })
      return !!bounds && !!native && (['x', 'y', 'width', 'height'] as const).every(key => Math.abs(bounds[key] - native[key]) <= 1)
    }).toBe(true)
  }
  try {
    await cli('navigate', { pane, url })
    await cli('wait', { pane, selector: '#text' })
    await cli('eval', { pane, expression: `document.title = ${JSON.stringify(title)}` })
    for (let index = 0; index < 5; index++) {
      let window = await cli('new-window', { session: session.id, client: client.id, name: `Another descriptive tab ${index}`, url })
      await cli('wait', { pane: window.panes[0].id, selector: '#text' })
    }
    await cli('select-window', { client: client.id, window: session.windows[0].id })
    await cli('activate-client', { client: client.id })
    await application.evaluate(({ BaseWindow }, nativeId) => BaseWindow.fromId(nativeId)!.setBounds({ x: 90, y: 90, width: 640, height: 700 }), nativeId)
    let tab = chrome.locator(`[data-window-id="${session.windows[0].id}"] button[data-active]`)
    for (let position of ['top', 'bottom']) {
      await fs.writeFile(path.join(directory, 'config.yaml'), `statusBar: ${position}\nshowTabCloseButtons: true\nkeyboard: {}\n`)
      await expect(chrome.locator('[data-status-bar]')).toHaveAttribute('data-status-bar', position)
      await waitForPageBounds(640)
      await expect(tab).toHaveAttribute('aria-pressed', 'true')
      // A retained pointer position is not a new mouseenter after layout changes.
      await chrome.getByRole('button', { name: 'Help', exact: true }).hover()
      await expect.poll(async () => (await tooltipState()).visible).toBe(false)
      await tab.hover()
      await expect.poll(async () => {
        let state = await tooltipState()
        return { visible: state.visible, topmost: state.topmost, text: state.text }
      }).toEqual({ visible: true, topmost: true, text: expected })
      let state = await tooltipState(), bounds = (await tab.boundingBox())!
      expect(state.bounds.x).toBeGreaterThanOrEqual(8)
      expect(state.bounds.x + state.bounds.width).toBeLessThanOrEqual(632)
      if (position === 'top') expect(state.bounds.y).toBeGreaterThanOrEqual(bounds.y + bounds.height)
      else expect(state.bounds.y + state.bounds.height).toBeLessThanOrEqual(bounds.y)
      let windowInfo = JSON.parse((await exec('/usr/bin/osascript', ['-l', 'JavaScript', '-e', `ObjC.import('CoreGraphics'); JSON.stringify(ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1, 0))).find(window => window.kCGWindowOwnerPID === ${application.process().pid} && window.kCGWindowLayer === 0));`])).stdout)
      await exec('/usr/sbin/screencapture', ['-x', '-o', '-l', String(windowInfo.kCGWindowNumber), info.outputPath(`tab-tooltip-${position}.png`)])
      await chrome.getByRole('button', { name: 'Help', exact: true }).hover()
      await expect.poll(async () => (await tooltipState()).visible).toBe(false)
      await cli('select-window', { client: client.id, window: session.windows[0].id })
      await cli('wait', { pane, selector: '#text' })
    }
    let last = (await cli('list-windows', { session: session.id })).at(-1)
    let longTitle = 'A long descriptive website title '.repeat(12).trim()
    await cli('rename-window', { window: last.id, name: longTitle })
    await cli('select-window', { client: client.id, window: last.id })
    await cli('wait', { pane: last.panes[0].id, selector: '#text' })
    let lastTab = chrome.locator(`[data-window-id="${last.id}"] button[data-active]`)
    await expect(lastTab).toHaveAttribute('aria-pressed', 'true')
    for (let windowWidth of [1100, 640]) {
      await application.evaluate(({ BaseWindow }, { nativeId, width }) => BaseWindow.fromId(nativeId)!.setBounds({ x: 90, y: 90, width, height: 700 }), { nativeId, width: windowWidth })
      await waitForPageBounds(windowWidth)
      await chrome.getByRole('button', { name: 'Help', exact: true }).hover()
      await expect.poll(async () => (await tooltipState()).visible).toBe(false)
      await lastTab.hover()
      await expect.poll(async () => {
        let state = await tooltipState()
        return { visible: state.visible, text: state.text, width: state.bounds.width }
      }).toEqual({ visible: true, text: longTitle, width: Math.min(800, windowWidth - 16) })
      let state = await tooltipState()
      expect(state.bounds.x).toBeGreaterThanOrEqual(8)
      expect(state.bounds.x + state.bounds.width).toBeLessThanOrEqual(windowWidth - 8)
    }
    failed = false
  } finally {
    let diagnostics = await Promise.race([
      chrome.evaluate(() => (window as any).tooltipDiagnostics()),
      new Promise(resolve => { setTimeout(() => resolve({ error: 'Tooltip pointer capture timed out' }), 3000).unref() }),
    ]).catch(() => ({ error: 'Tooltip renderer unavailable' }))
    if (failed) await info.attach('tooltip-pointer', { body: JSON.stringify(diagnostics), contentType: 'application/json' })
    await fs.writeFile(path.join(directory, 'config.yaml'), previousConfig)
    await cli('detach-client', { client: client.id })
  }
})

test('status windows can be dragged into a new order without switching the active window', async () => {
  let session = await cli('new-session', { name: 'drag-windows' })
  let first = session.windows[0]
  let second = await cli('new-window', { session: session.id, name: 'second' })
  let third = await cli('new-window', { session: session.id, name: 'third' })
  let client = await cli('attach-session', { session: session.id })
  let chrome = application.context().pages().filter(page => page.url().endsWith('index.html')).at(-1)!
  let tab = (id: string) => chrome.locator(`[data-window-id="${id}"] button[draggable="true"]`)
  let list = chrome.locator('[data-window-list]')
  let order = () => list.locator('[data-window-id]').evaluateAll(elements => elements.map(element => (element as HTMLElement).dataset.windowId))
  await expect.poll(order).toEqual([first.id, second.id, third.id])
  // Inspect the preview before release, then cancel without changing the stored order.
  let transfer = await chrome.evaluateHandle(() => new DataTransfer())
  let firstBounds = (await list.locator(`[data-window-id="${first.id}"]`).boundingBox())!
  await tab(second.id).dispatchEvent('dragstart', { dataTransfer: transfer })
  await tab(first.id).dispatchEvent('dragover', { dataTransfer: transfer, clientX: firstBounds.x + firstBounds.width * .65 })
  let offset = (id: string) => list.locator(`[data-window-id="${id}"]`).evaluate(element => new DOMMatrixReadOnly(getComputedStyle(element).transform).m41)
  await expect.poll(() => offset(second.id)).toBeLessThan(-1)
  await expect.poll(() => offset(first.id)).toBeGreaterThan(1)
  await expect(list.locator(`[data-window-id="${first.id}"]`)).toHaveCSS('transition-duration', '0.16s')
  expect(await list.locator('[data-window-id]').evaluateAll(elements => elements.every(element => getComputedStyle(element, '::before').content === 'none' && getComputedStyle(element, '::after').content === 'none'))).toBe(true)
  await expect.poll(order).toEqual([first.id, second.id, third.id])
  expect((await cli('list-windows', { session: session.id })).map((window: { id: string }) => window.id)).toEqual([first.id, second.id, third.id])
  await tab(second.id).dispatchEvent('dragend', { dataTransfer: transfer })
  await expect(list).not.toHaveAttribute('data-dragging')
  await expect(list.locator(`[data-window-id="${first.id}"]`)).toHaveCSS('transform', 'none')
  let thirdSlot = (await list.locator(`[data-window-id="${third.id}"]`).boundingBox())!
  let sourceSlot = (await list.locator(`[data-window-id="${second.id}"]`).boundingBox())!
  await tab(second.id).dispatchEvent('dragstart', { dataTransfer: transfer, clientX: sourceSlot.x + sourceSlot.width / 2 })
  await tab(third.id).dispatchEvent('dragover', { dataTransfer: transfer, clientX: thirdSlot.x + thirdSlot.width * .35 })
  await expect.poll(() => offset(second.id)).toBeGreaterThan(1)
  await expect.poll(() => offset(third.id)).toBeLessThan(-1)
  await expect.poll(() => list.evaluate(element => element.getAnimations({ subtree: true }).length)).toBe(0)
  // Sample every rendered frame across drop and the saved order arriving.
  await list.evaluate(element => {
    let list = element as HTMLElement & { dropFrames?: Promise<number[][]> }
    list.dropFrames = new Promise(resolve => {
      let frames: number[][] = [], settled = 0
      let sample = () => {
        let tabs = Array.from(list.querySelectorAll<HTMLElement>('[data-window-id]')).sort((a, b) => a.dataset.windowId!.localeCompare(b.dataset.windowId!))
        frames.push(tabs.map(tab => tab.getBoundingClientRect().left))
        settled = !list.dataset.dragging && list.getAnimations({ subtree: true }).length === 0 ? settled + 1 : 0
        if (settled >= 3 || frames.length >= 120) resolve(frames)
        else requestAnimationFrame(sample)
      }
      sample()
    })
  })
  await tab(third.id).dispatchEvent('drop', { dataTransfer: transfer, clientX: thirdSlot.x + thirdSlot.width * .35 })
  await tab(second.id).dispatchEvent('dragend', { dataTransfer: transfer })
  await expect.poll(order).toEqual([first.id, third.id, second.id])
  await expect(list).not.toHaveAttribute('data-dragging')
  let frames = await list.evaluate(element => (element as HTMLElement & { dropFrames: Promise<number[][]> }).dropFrames)
  for (let index = 0; index < 3; index++) {
    let positions = frames.map(frame => frame[index])
    if ([first.id, second.id, third.id].sort()[index] !== second.id) expect(Math.max(...positions) - Math.min(...positions)).toBeLessThan(2)
  }

  // Consecutive releases start at the pointer, including a drop that keeps the same order.
  for (let targetId of [first.id, third.id, second.id]) {
    let source = list.locator(`[data-window-id="${second.id}"]`)
    let sourceBounds = (await source.boundingBox())!
    let targetBounds = (await list.locator(`[data-window-id="${targetId}"]`).boundingBox())!
    let startX = Math.round(sourceBounds.x + sourceBounds.width / 2)
    let pointer = Math.round(targetBounds.x + targetBounds.width * (targetId === second.id ? .8 : targetId === first.id ? .65 : .35))
    let release = pointer - (startX - sourceBounds.x)
    await source.evaluate(element => {
      let tab = element as HTMLElement
      delete tab.dataset.releaseOffset
      let animate = tab.animate.bind(tab)
      tab.animate = (frames, options) => {
        let first = (frames as Keyframe[])[0]
        tab.dataset.releaseOffset = String(new DOMMatrixReadOnly(String(first.transform)).m41)
        tab.animate = animate
        return animate(frames, options)
      }
    })
    await tab(second.id).dispatchEvent('dragstart', { dataTransfer: transfer, clientX: startX })
    await tab(targetId).dispatchEvent('dragover', { dataTransfer: transfer, clientX: pointer })
    await expect.poll(() => list.evaluate(element => element.getAnimations({ subtree: true }).length)).toBe(0)
    await tab(targetId).dispatchEvent('drop', { dataTransfer: transfer, clientX: pointer })
    await tab(second.id).dispatchEvent('dragend', { dataTransfer: transfer })
    await expect(source).toHaveAttribute('data-release-offset', /.+/)
    await expect(list).not.toHaveAttribute('data-dragging')
    await expect.poll(() => source.evaluate(element => element.getAnimations().length)).toBe(0)
    let final = (await source.boundingBox())!
    let releaseOffset = Number(await source.getAttribute('data-release-offset'))
    expect(Math.abs(releaseOffset)).toBeGreaterThan(1)
    expect(final.x + releaseOffset).toBeCloseTo(release, 0)
  }
  await transfer.dispose()
  await cli('reorder-window', { client: client.id, window: second.id, target: third.id, position: 'before' })
  await expect.poll(order).toEqual([first.id, second.id, third.id])
  await tab(second.id).dragTo(tab(first.id), { targetPosition: { x: 2, y: 8 } })
  await expect.poll(order).toEqual([second.id, first.id, third.id])
  expect((await cli('list-clients')).find((item: { id: string }) => item.id === client.id).windowId).toBe(first.id)
  let thirdBounds = (await tab(third.id).boundingBox())!
  await tab(second.id).dragTo(tab(third.id), { targetPosition: { x: thirdBounds.width - 2, y: 8 } })
  await expect.poll(order).toEqual([first.id, third.id, second.id])
  expect((await cli('list-windows', { session: session.id })).map((window: { id: string }) => window.id)).toEqual([first.id, third.id, second.id])
  await tab(third.id).click()
  await expect.poll(async () => (await cli('list-clients')).find((item: { id: string }) => item.id === client.id).windowId).toBe(third.id)
  await cli('detach-client', { client: client.id })
})

test('status tabs show loading and favicon, with optional close control', async () => {
  let session = await cli('new-session', { name: 'status-tab-controls' })
  let client = await cli('attach-session', { session: session.id })
  let chrome = application.context().pages().filter(page => page.url().endsWith('index.html')).at(-1)!
  let tab = chrome.locator(`[data-window-id="${session.windows[0].id}"]`)
  let label = tab.locator('button[data-active]')
  await expect(tab).toHaveAttribute('data-selected', 'true')
  await expect(label).toHaveAttribute('aria-pressed', 'true')
  let labelColor = await label.evaluate(element => getComputedStyle(element).color)
  await label.hover()
  await expect(label).toHaveCSS('color', labelColor)
  await expect(tab.locator('button[aria-label^="Close "]')).toHaveCount(0)
  await chrome.getByRole('button', { name: 'Address', exact: true }).click()
  let address = chrome.getByRole('textbox', { name: 'URL or search' })
  await address.fill(`${url}/pending-tab`)
  await address.press('Enter')
  await expect.poll(() => pendingPages.size).toBe(1)
  await expect(tab.locator('[data-tab-loading]')).toBeVisible()
  await expect(tab.locator('img')).toHaveCount(0)
  for (let response of pendingPages) {
    response.writeHead(200, { 'Content-Type': 'text/html' })
    response.end('<!doctype html><html><head><title>Tab icon</title><link rel="icon" href="/tab-icon.svg" type="image/svg+xml"></head><body>Ready</body></html>')
  }
  await expect(tab.locator('img')).toHaveAttribute('src', /^data:image\/svg\+xml;base64,/)
  await expect(tab.locator('[data-tab-loading]')).toHaveCount(0)
  await cli('detach-client', { client: client.id })
  client = await cli('attach-session', { session: session.id })
  chrome = application.context().pages().filter(page => page.url().endsWith('index.html')).at(-1)!
  tab = chrome.locator(`[data-window-id="${session.windows[0].id}"]`)
  await expect(tab.locator('img')).toHaveAttribute('src', /^data:image\/svg\+xml;base64,/)
  await fs.writeFile(path.join(directory, 'config.yaml'), 'showTabCloseButtons: true\nkeyboard: {}\n')
  await expect.poll(async () => (await cli('state')).showTabCloseButtons).toBe(true)
  await expect(tab.locator('button[aria-label^="Close "]')).toBeVisible()
  let keep = await cli('new-window', { session: session.id, client: client.id, name: 'keep' })
  let selectedTab = chrome.locator(`[data-window-id="${keep.id}"]`)
  await expect(selectedTab).toHaveAttribute('data-selected', 'true')
  await expect(tab).toHaveAttribute('data-selected', 'false')
  let selectedBackground = await selectedTab.evaluate(element => getComputedStyle(element).backgroundColor)
  expect(await tab.evaluate(element => getComputedStyle(element).backgroundColor)).not.toBe(selectedBackground)
  label = tab.locator('button[data-active]')
  labelColor = await label.evaluate(element => getComputedStyle(element).color)
  let idleBackground = await tab.evaluate(element => getComputedStyle(element).backgroundColor)
  await label.hover()
  await expect(label).toHaveCSS('color', labelColor)
  await expect.poll(() => tab.evaluate(element => getComputedStyle(element).backgroundColor)).not.toBe(idleBackground)
  let hoverBackground = await tab.evaluate(element => getComputedStyle(element).backgroundColor)
  let closeButton = tab.locator('button[aria-label^="Close "]')
  await expect(closeButton).toHaveCSS('background-color', hoverBackground)
  let closeBackground = await closeButton.evaluate(element => getComputedStyle(element).backgroundColor)
  await closeButton.hover()
  await expect.poll(() => closeButton.evaluate(element => getComputedStyle(element).backgroundColor)).not.toBe(closeBackground)
  await fs.mkdir(path.join(root, 'artifacts'), { recursive: true })
  await chrome.screenshot({ path: path.join(root, 'artifacts/status-tabs.png') })
  await tab.locator('button[aria-label^="Close "]').click()
  await expect.poll(async () => (await cli('list-windows', { session: session.id })).map((window: { id: string }) => window.id)).toEqual([keep.id])
  await cli('detach-client', { client: client.id })
})

test('restores cached favicons for inactive windows and sessions without loading their pages', async ({ desktop }) => {
  let session = await cli('new-session', { name: 'cached-favicons', profile: 'default' })
  let active = session.windows[0].panes[0]
  await cli('navigate', { pane: active.id, url: `${url}/cached-favicon/active` })
  let inactiveWindow = await cli('new-window', { session: session.id })
  let inactive = inactiveWindow.panes[0]
  await cli('navigate', { pane: inactive.id, url: `${url}/cached-favicon/inactive` })
  let dormantSession = await cli('new-session', { name: 'cached-favicons-dormant', profile: 'default' })
  let dormant = dormantSession.windows[0].panes[0]
  await cli('navigate', { pane: dormant.id, url: `${url}/cached-favicon/dormant` })
  let paneIds = [active.id, inactive.id, dormant.id]
  await expect.poll(async () => {
    let state = await cli('state')
    return paneIds.every(id => /^data:image\/svg\+xml;base64,/.test(state.favicons[id] ?? ''))
  }).toBe(true)
  let icon = (await cli('state')).favicons[inactive.id]
  await closeTestApplication(application)
  let cached = JSON.parse(await fs.readFile(path.join(directory, 'favicons.json'), 'utf8'))
  expect(cached).toContainEqual([`${inactive.profileId}\n${url}`, icon])
  await launch(desktop)

  let restored = await cli('state')
  for (let id of paneIds) expect(restored.favicons[id]).toBe(icon)
  let memory = (await cli('memory')).current.panes
  for (let id of paneIds) expect(memory.find((pane: { paneId: string }) => pane.paneId === id).webContentsId).toBeNull()

  let client = await cli('attach-session', { session: session.id })
  let chrome = await rendererForClient(client.id, { sessionId: session.id, windowId: session.windows[0].id, paneId: active.id })
  let tab = chrome.locator(`[data-window-id="${inactiveWindow.id}"]`)
  await expect(tab).toHaveAttribute('data-selected', 'false')
  await expect(tab.locator('img')).toHaveAttribute('src', icon)
  await expect.poll(() => tab.locator('img').evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  expect((await cli('list-panes', { window: inactiveWindow.id }))[0].runtimeState).toBe('unloaded')
  expect((await cli('list-panes', { window: dormantSession.windows[0].id }))[0].runtimeState).toBe('unloaded')
  expect((await cli('list-clients')).find((item: { id: string }) => item.id === client.id).windowId).toBe(session.windows[0].id)

  await cli('kill-window', { window: inactiveWindow.id })
  expect((await cli('state')).favicons[inactive.id]).toBeUndefined()
  await cli('detach-client', { client: client.id })
})

test('window activity ignores viewing while visits and real input stay separate', async ({ desktop }) => {
  await closeTestApplication(application)
  let oldVisit = Date.now() - 2 * 86400000, legacyVisit = oldVisit - 2 * 86400000, recentAction = Date.now() - 13 * 60000
  let model = initialModel(), session = model.sessions[0], window = session.windows[0]
  let secondPane = newPane(window.panes[0].profileId)
  window.panes.push(secondPane)
  window.layout = { kind: 'split', id: 'visit-split', axis: 'horizontal', ratio: .5, first: window.layout!, second: { kind: 'pane', paneId: secondPane.id } }
  window.lastVisitedAt = oldVisit
  window.panes.forEach((pane, index) => { pane.url = `${url}/visits-${index}`; pane.lastActivityAt = recentAction })
  let legacy = newWindow('Legacy visit', window.panes[0].profileId)
  legacy.panes[0].url = `${url}/visits-legacy`; legacy.panes[0].lastActivityAt = legacyVisit
  session.windows.push(legacy)
  await fs.writeFile(path.join(directory, 'state.json'), JSON.stringify(model))
  await fs.writeFile(path.join(directory, 'config.yaml'), 'keyboard: {}\nbrowser:\n  autoUpdateFilters: false\nmemory:\n  lazyRestore: false\n')
  let savedWindow = async (id = window.id) => (await cli('list-windows', { session: session.id })).find((item: { id: string }) => item.id === id)
  await launch(desktop)
  expect((await cli('state')).configError).toBeNull()
  await expect.poll(() => application.evaluate(({ webContents }, target) => webContents.getAllWebContents().some(contents => contents.getURL() === target), secondPane.url)).toBe(true)
  await cli('wait', { tab: secondPane.id, selector: '#inc' })
  await cli('wait', { tab: legacy.panes[0].id, selector: '#inc' })
  expect((await savedWindow()).lastVisitedAt).toBe(oldVisit)
  expect((await savedWindow(legacy.id)).panes[0].lastActivityAt).toBe(legacyVisit)
  let client = await cli('attach-session', { session: session.id })
  let chrome = await rendererForClient(client.id)
  await cli('activate-client', { client: client.id })
  await cli('dom', { tab: secondPane.id })
  await cli('eval', { tab: secondPane.id, expression: 'document.title' })
  await cli('screenshot', { tab: legacy.panes[0].id, output: test.info().outputPath('inspection.png') })
  expect((await savedWindow()).lastVisitedAt).toBe(oldVisit)
  expect((await savedWindow(legacy.id)).panes[0].lastActivityAt).toBe(legacyVisit)
  let status = chrome.locator('[data-window-list]')
  let statusAge = (id: string) => status.locator(`[data-window-id="${id}"] time`)
  await expect(statusAge(window.id)).toHaveText('13m')
  await expect(statusAge(legacy.id)).toHaveText('4d')
  await expect(statusAge(window.id)).toHaveAttribute('data-age', 'recent')
  await expect(statusAge(window.id)).toHaveCSS('color', 'rgb(167, 200, 141)')
  for (let position of ['bottom', 'top']) {
    await fs.writeFile(path.join(directory, 'config.yaml'), `statusBar: ${position}\nkeyboard: {}\nbrowser:\n  autoUpdateFilters: false\nmemory:\n  lazyRestore: false\n`)
    await expect(chrome.locator('[data-status-bar]')).toHaveAttribute('data-status-bar', position)
    await expect(statusAge(window.id)).toBeVisible()
  }
  await status.screenshot({ path: test.info().outputPath('compact-window-ages.png') })
  let openSessions = async () => {
    await chrome.getByRole('button', { name: 'Command prompt', exact: true }).click()
    let command = chrome.getByRole('combobox', { name: 'Command', exact: true })
    await command.fill('sessions'); await command.press('Enter')
    return chrome.getByRole('group', { name: 'Choose session', exact: true })
  }
  let picker = await openSessions()
  await expect(picker.locator(`[data-window-row="${window.id}"] time`)).toHaveCount(1)
  await expect(picker.locator(`[data-window-row="${window.id}"] time`)).toHaveText('2d ago')
  await expect(picker.locator(`[data-window-row="${legacy.id}"] time`)).toHaveText('4d ago')
  await chrome.getByRole('dialog', { name: 'Sessions', exact: true }).screenshot({ path: test.info().outputPath('window-last-visits.png') })
  await picker.locator(`[data-window-row="${legacy.id}"]`).click()
  await expect(picker).toHaveCount(0)
  await expect.poll(async () => (await savedWindow(legacy.id)).lastVisitedAt).toBeGreaterThan(oldVisit)
  await expect(statusAge(legacy.id)).toHaveText('4d')
  expect((await savedWindow(legacy.id)).panes[0].lastActivityAt).toBe(legacyVisit)
  let input = async (type: 'mouseMove' | 'mouseDown' | 'mouseWheel') => application.evaluate(({ webContents }, { target, type }) => {
    let page = webContents.getAllWebContents().find(contents => contents.getURL() === target)!
    if (type === 'mouseWheel') page.sendInputEvent({ type, x: 200, y: 200, deltaY: 40, deltaX: 0 })
    else page.sendInputEvent({ type, x: 200, y: 200, movementX: type === 'mouseMove' ? 10 : 0, movementY: 0, button: 'left' })
    if (type === 'mouseDown') page.sendInputEvent({ type: 'mouseUp', x: 200, y: 200, button: 'left' })
  }, { target: legacy.panes[0].url, type })
  for (let type of ['mouseMove', 'mouseDown', 'mouseWheel'] as const) {
    let previous = (await savedWindow(legacy.id)).panes[0].lastActivityAt
    await expect.poll(async () => { await input(type); return (await savedWindow(legacy.id)).panes[0].lastActivityAt }, { message: `${type} refreshes the activity timestamp` }).toBeGreaterThan(previous)
    await expect(statusAge(legacy.id)).toHaveText('jn')
  }
  await cli('navigate', { tab: secondPane.id, url: `${url}/visits-background` })
  await cli('wait', { tab: secondPane.id, selector: '#inc' })
  await cli('click', { pane: secondPane.id, selector: '#inc', agentId: 'timestamp-agent' })
  await expect.poll(async () => (await savedWindow()).panes[1].lastActivityAt).toBeGreaterThan(recentAction)
  await expect(statusAge(window.id)).toHaveText('jn')
  expect((await savedWindow()).lastVisitedAt).toBe(oldVisit)
  let agentActionAt = (await savedWindow()).panes[1].lastActivityAt
  await cli('dom', { tab: secondPane.id })
  await cli('eval', { tab: secondPane.id, expression: 'document.title' })
  expect((await savedWindow()).panes[1].lastActivityAt).toBe(agentActionAt)
  await cli('select-window', { client: client.id, window: window.id })
  await cli('focus-page', { client: client.id })
  let page = application.context().pages().find(page => page.url() === window.panes[0].url)!
  await page.getByRole('button', { name: 'Increment', exact: true }).click()
  await expect.poll(async () => (await savedWindow()).lastVisitedAt).toBeGreaterThan(oldVisit)
  let visited = (await savedWindow()).lastVisitedAt
  await closeTestApplication(application); await launch(desktop)
  await cli('wait', { tab: secondPane.id, selector: '#inc' })
  expect((await savedWindow()).lastVisitedAt).toBe(visited)
})

test('session picker toggles sound for background sessions and windows in tree and recent views', async () => {
  let session = await cli('new-session', { name: 'session-audio' })
  let client = await cli('attach-session', { session: session.id })
  let window = session.windows[0]
  let chrome = await rendererForClient(client.id)
  let media = await cli('split-window', { pane: window.panes[0].id, url: pathToFileURL(path.join(root, 'tests/fixtures/local-media.html')).href })
  let background = await cli('new-window', { session: session.id, name: 'Silent window' })
  let other = await cli('new-window', { session: session.id, name: 'Other audio', url: pathToFileURL(path.join(root, 'tests/fixtures/local-media.html')).href })
  let foreground = await cli('new-session', { name: 'session-audio-foreground' })
  try {
    await cli('switch-client', { client: client.id, session: foreground.id })
    await chrome.evaluate(() => localStorage.removeItem('session-sort-recent'))
    await chrome.getByRole('button', { name: 'Command prompt', exact: true }).click()
    let command = chrome.getByRole('combobox', { name: 'Command', exact: true })
    await command.fill('sessions'); await command.press('Enter')
    let picker = chrome.getByRole('group', { name: 'Choose session', exact: true })
    let tree = picker.locator(`[data-session-tree="${session.id}"]`)
    let sessionRow = tree.locator('[data-session-row]').locator('..')
    let windowRow = picker.locator(`[data-window-row="${window.id}"]`).locator('..')
    let otherRow = picker.locator(`[data-window-row="${other.id}"]`).locator('..')
    let audio = (row: typeof windowRow) => row.locator('button[data-muted]')
    let unchangedSelection = async () => {
      await expect(picker).toBeVisible()
      let current = (await cli('list-clients')).find((item: { id: string }) => item.id === client.id)
      expect(current.sessionId).toBe(foreground.id)
      expect(current.windowId).toBe(foreground.windows[0].id)
    }
    let clickAudio = async (row: typeof windowRow) => {
      let button = audio(row)
      await button.hover({ position: { x: 2, y: 2 } })
      await expect(button).toHaveCSS('background-color', 'rgb(48, 57, 68)')
      await expect(button).toHaveCSS('cursor', 'pointer')
      let bounds = await button.boundingBox(), rowBounds = await row.boundingBox()
      expect(bounds!.width).toBe(30)
      expect(bounds!.height).toBe(rowBounds!.height)
      await button.click({ position: { x: 2, y: 2 } })
      await unchangedSelection()
    }
    let alignedAudio = async () => {
      let bounds = await audio(windowRow).boundingBox()
      let label = await picker.locator(`[data-window-row="${background.id}"]`).boundingBox()
      expect(bounds!.x).toBe(label!.x + label!.width)
      if (await sessionRow.count()) expect((await audio(sessionRow).boundingBox())!.x).toBe(bounds!.x)
      if (await audio(otherRow).count()) expect((await audio(otherRow).boundingBox())!.x).toBe(bounds!.x)
    }
    await expect(audio(tree)).toHaveCount(0)
    await cli('eval', { tab: media.id, expression: 'document.querySelector("video").loop = true; document.querySelector("video").play()' })
    await expect(audio(windowRow)).toHaveAttribute('data-muted', 'false')
    await expect(audio(windowRow)).toHaveAccessibleName(/^Mute window /)
    await expect(audio(sessionRow)).toHaveAttribute('data-muted', 'false')
    await expect(audio(sessionRow)).toHaveAccessibleName('Mute session session-audio')
    await expect(audio(picker.locator(`[data-window-row="${background.id}"]`).locator('..'))).toHaveCount(0)
    await alignedAudio()
    await tree.getByRole('button', { name: 'Collapse windows in session-audio', exact: true }).click()
    await expect(windowRow).toHaveCount(0)
    await clickAudio(sessionRow)
    await expect.poll(async () => (await cli('state')).audio[media.id]?.muted).toBe(true)
    await expect(audio(sessionRow)).toHaveAttribute('data-muted', 'true')
    await unchangedSelection()
    await clickAudio(sessionRow)
    await expect.poll(async () => (await cli('state')).audio[media.id]?.muted).toBe(false)
    await tree.getByRole('button', { name: 'Expand windows in session-audio', exact: true }).click()
    await expect(audio(windowRow)).toHaveAttribute('data-muted', 'false')
    await cli('eval', { tab: other.panes[0].id, expression: 'document.querySelector("video").loop = true; document.querySelector("video").play()' })
    await expect(audio(otherRow)).toHaveAttribute('data-muted', 'false')
    await alignedAudio()
    await clickAudio(windowRow)
    await expect(audio(windowRow)).toHaveAttribute('data-muted', 'true')
    await expect(audio(windowRow)).toHaveAccessibleName(/^Unmute window /)
    await expect(audio(otherRow)).toHaveAttribute('data-muted', 'false')
    await expect.poll(async () => (await cli('state')).audio[other.panes[0].id]?.muted).toBe(false)
    await expect(audio(sessionRow)).toHaveAttribute('data-muted', 'false')
    await clickAudio(sessionRow)
    await expect.poll(async () => (await cli('state')).audio[other.panes[0].id]?.muted).toBe(true)
    await expect(audio(sessionRow)).toHaveAttribute('data-muted', 'true')
    await clickAudio(sessionRow)
    await expect(audio(windowRow)).toHaveAttribute('data-muted', 'false')
    await expect(audio(otherRow)).toHaveAttribute('data-muted', 'false')
    await picker.getByRole('button', { name: 'Sort by recently visited', exact: true }).click()
    await alignedAudio()
    await clickAudio(windowRow)
    await expect.poll(async () => (await cli('state')).audio[media.id]?.muted).toBe(true)
    await expect(audio(otherRow)).toHaveAttribute('data-muted', 'false')
    await clickAudio(windowRow)
    await expect.poll(async () => (await cli('state')).audio[media.id]?.muted).toBe(false)
    await unchangedSelection()
    await cli('eval', { tab: media.id, expression: 'document.querySelector("video").pause()' })
    await expect(audio(windowRow)).toHaveCount(0)
    await cli('eval', { tab: other.panes[0].id, expression: 'document.querySelector("video").pause()' })
    await picker.getByRole('button', { name: 'Sort by recently visited', exact: true }).click()
    await expect(audio(sessionRow)).toHaveCount(0)
    await unchangedSelection()
  } finally {
    await chrome.evaluate(() => localStorage.removeItem('session-sort-recent'))
    await cli('detach-client', { client: client.id })
    await cli('kill-session', { session: session.id, confirm: true })
    await cli('kill-session', { session: foreground.id, confirm: true })
  }
})

for (let pinned of [false, true]) test(`${pinned ? 'pinned ' : ''}window audio control mutes only its own window during playback`, async ({}, info) => {
  let session = await cli('new-session', { name: 'window-audio' })
  let client = await cli('attach-session', { session: session.id })
  let window = session.windows[0], tab = window.panes[0].id
  let chrome = await rendererForClient(client.id)
  let controls = chrome.locator(`[data-window-id="${window.id}"]`)
  try {
    await cli('select-window', { client: client.id, window: window.id })
    if (pinned) await cli('toggle-window-pin', { window: window.id })
    await expect(controls.locator('button[data-muted]')).toHaveCount(0)
    let mediaUrl = pathToFileURL(path.join(root, 'tests/fixtures/local-media.html')).href
    await cli('navigate', { tab, url: mediaUrl })
    let split = await cli('split-window', { pane: tab, url: mediaUrl })
    let other = await cli('new-window', { session: session.id, name: 'Other audio', url: mediaUrl })
    let otherTab = other.panes[0].id
    expect(other.panes[0].profileId).toBe(window.panes[0].profileId)
    let otherControls = chrome.locator(`[data-window-id="${other.id}"]`)
    let panes = [tab, split.id, otherTab]
    for (let pane of panes) await cli('eval', { tab: pane, expression: 'document.querySelector("video").loop = true; document.querySelector("video").play()' })
    await expect(controls.getByRole('button', { name: 'Mute window Local media fixture', exact: true })).toBeVisible()
    await expect(otherControls.getByRole('button', { name: 'Mute window Other audio', exact: true })).toBeVisible()
    await expect.poll(async () => {
      let state = await cli('state')
      return panes.map(pane => state.audio[pane]?.playing)
    }).toEqual([true, true, true])
    let diagnostics = await cli('diagnostics')
    let contentsIds = panes.map(pane => diagnostics.capture.panes.find((item: { pane: string }) => item.pane === pane).contentsId)
    let muted = () => application.evaluate(({ webContents }, ids) => ids.map(id => webContents.fromId(id)!.isAudioMuted()), contentsIds)
    let unchangedSelection = async () => {
      await expect(controls).toHaveAttribute('data-selected', 'true')
      expect((await cli('list-clients')).find((item: { id: string }) => item.id === client.id).windowId).toBe(window.id)
    }
    if (pinned) {
      await expect(controls).toHaveAttribute('data-pinned', 'true')
      await expect.poll(async () => (await controls.boundingBox())!.width).toBe(46)
      let select = (await controls.locator('button[data-active]').boundingBox())!
      let audio = (await controls.locator('button[data-muted]').boundingBox())!
      expect(select.width).toBe(26)
      expect(audio.x).toBeGreaterThanOrEqual(select.x + select.width)
    }
    await controls.getByRole('button', { name: 'Mute window Local media fixture', exact: true }).click()
    await expect.poll(muted).toEqual([true, true, false])
    await unchangedSelection()
    await chrome.screenshot({ path: info.outputPath('window-audio.png') })
    await otherControls.getByRole('button', { name: 'Mute window Other audio', exact: true }).click()
    await expect.poll(muted).toEqual([true, true, true])
    await unchangedSelection()
    await controls.getByRole('button', { name: 'Unmute window Local media fixture', exact: true }).click()
    await expect.poll(muted).toEqual([false, false, true])
    await otherControls.getByRole('button', { name: 'Unmute window Other audio', exact: true }).click()
    await expect.poll(muted).toEqual([false, false, false])
    await unchangedSelection()
    await controls.getByRole('button', { name: 'Mute window Local media fixture', exact: true }).click()
    for (let pane of [tab, split.id]) await cli('eval', { tab: pane, expression: 'document.querySelector("video").pause()' })
    await expect(controls.locator('button[data-muted]')).toHaveCount(0)
    if (pinned) await expect.poll(async () => (await controls.boundingBox())!.width).toBe(28)
    await cli('eval', { tab, expression: 'document.querySelector("video").play()' })
    await expect(controls.getByRole('button', { name: 'Unmute window Local media fixture', exact: true })).toBeVisible()
    await controls.getByRole('button', { name: 'Unmute window Local media fixture', exact: true }).click()
    await expect.poll(muted).toEqual([false, false, false])
    await cli('eval', { tab, expression: 'document.querySelector("video").pause()' })
    await expect(controls.locator('button[data-muted]')).toHaveCount(0)
  } finally {
    await cli('detach-client', { client: client.id })
    await cli('kill-session', { session: session.id, confirm: true })
  }
})

test('open command renders a local HTML file given relative to home', async () => {
  let local = path.join(directory, 'local page.html')
  await fs.writeFile(local, '<!doctype html><title>Local file fixture</title><h1>Loaded local file</h1>')
  let session = await cli('new-session', { name: 'local-file-command' })
  let client = await cli('attach-session', { session: session.id })
  let tab = session.windows[0].panes[0].id
  await cli('command-line', { client: client.id, line: `open "${path.relative(os.homedir(), local)}"` })
  await expect.poll(() => cli('eval', { tab, expression: 'document.querySelector("h1")?.textContent' })).toBe('Loaded local file')
  expect((await cli('list-windows', { session: session.id }))[0].panes[0].url).toBe(pathToFileURL(local).href)
})

test('local HTML plays an MP4 outside temporary storage', async () => {
  let session = await cli('new-session', { name: 'local-media' })
  let client = await cli('attach-session', { session: session.id })
  let tab = session.windows[0].panes[0].id
  await cli('navigate', { tab, url: pathToFileURL(path.join(root, 'tests/fixtures/local-media.html')).href })
  await expect.poll(() => cli('eval', { tab, expression: 'document.querySelector("video")?.videoWidth' })).toBe(32)
  expect(await cli('eval', { tab, expression: 'document.querySelector("video")?.error?.message ?? null' })).toBeNull()
  await cli('eval', { tab, expression: 'document.querySelector("video").muted = true; document.querySelector("video").play()' })
  await expect.poll(() => cli('eval', { tab, expression: 'document.querySelector("video")?.currentTime' })).toBeGreaterThan(0.2)
  await cli('detach-client', { client: client.id })
})

test('external web links open new internal windows without replacing the current page or history', async () => {
  let session = await cli('new-session', { name: 'external-web-links' })
  let client = await cli('attach-session', { session: session.id })
  let original = session.windows[0]
  let originalTab = original.panes[0].id
  await cli('navigate', { tab: originalTab, url: `${url}/original-first` })
  await cli('navigate', { tab: originalTab, url: `${url}/original-second` })
  let before = await cli('list-windows', { session: session.id })
  await application.evaluate(({ app }) => {
    app.emit('open-url', { preventDefault() {} }, 'javascript:alert(1)')
    app.emit('open-url', { preventDefault() {} }, 'file:///etc/passwd')
  })
  expect((await cli('list-windows', { session: session.id })).length).toBe(before.length)
  await application.evaluate(({ app }, link) => {
    app.emit('open-url', { preventDefault() {} }, link)
  }, `${url}/external-link`)
  await expect.poll(async () => (await cli('list-windows', { session: session.id })).length).toBe(before.length + 1)
  let after = await cli('list-windows', { session: session.id })
  let created = after.find((window: { id: string }) => !before.some((existing: { id: string }) => existing.id === window.id))
  expect(created.panes[0].url).toBe(`${url}/external-link`)
  expect((await cli('list-clients')).find((item: { id: string }) => item.id === client.id).windowId).toBe(created.id)
  expect(after.find((window: { id: string }) => window.id === original.id).panes.map((pane: { id: string }) => pane.id)).toEqual([originalTab])
  expect(await cli('eval', { tab: originalTab, expression: 'location.pathname' })).toBe('/original-second')
  await cli('back', { tab: originalTab })
  await expect.poll(() => cli('eval', { tab: originalTab, expression: 'location.pathname' })).toBe('/original-first')
})

for (let secondInstance of [false, true]) test(`external HTML files open in new selected internal windows${secondInstance ? ' through a second process' : ''}`, async () => {
  test.skip(secondInstance && process.env.BMUX_TEST_PACKAGED !== '1', 'Requires a packaged macOS application')
  let file = path.join(await fs.realpath(directory), `external file #${secondInstance ? 2 : 1}.html`)
  await fs.writeFile(file, '<!doctype html><title>External file</title><h1>External file</h1>')
  let session = await cli('new-session', { name: `external-file-${secondInstance}` })
  let client = await cli('attach-session', { session: session.id })
  await expect.poll(async () => (await cli('state')).focusedClientId).toBe(client.id)
  await application.evaluate(({ app }) => app.hide())
  await expect.poll(async () => (await cli('state')).focusedClientId).toBeNull()
  let before = await cli('list-windows', { session: client.sessionId })
  let clientsBefore = await cli('list-clients')
  if (process.env.BMUX_TEST_PACKAGED === '1') {
    await exec('/usr/bin/open', [...(secondInstance ? ['-n'] : []), '-a', path.join(root, 'build/bmux.app'), '--env', `BMUX_DATA_DIR=${directory}`, '--env', `BMUX_CONFIG=${path.join(directory, 'config.yaml')}`, file])
  } else {
    await application.evaluate(({ app }, filePath) => {
      app.emit('open-file', { preventDefault() {} }, filePath)
    }, file)
  }
  await expect.poll(async () => (await cli('list-windows', { session: client.sessionId })).length).toBe(before.length + 1)
  let created = (await cli('list-windows', { session: client.sessionId })).find((window: { id: string }) => !before.some((existing: { id: string }) => existing.id === window.id))
  expect(created.panes[0].url).toBe(pathToFileURL(file).href)
  expect((await cli('list-clients')).find((item: { id: string }) => item.id === client.id).windowId).toBe(created.id)
  expect((await cli('list-clients')).map((item: { id: string }) => item.id)).toEqual(clientsBefore.map((item: { id: string }) => item.id))
  await cli('wait', { tab: created.panes[0].id, selector: 'h1' })
  expect(await cli('eval', { tab: created.panes[0].id, expression: 'document.querySelector("h1").textContent' })).toBe('External file')
  let nativeId = (await cli('diagnostics')).windows.find((window: { id: string }) => window.id === client.id).nativeId
  await expect.poll(() => application.evaluate(({ BaseWindow }, { nativeId, fileUrl }) => {
    let window = BaseWindow.fromId(nativeId)
    return window?.isVisible() && window.contentView.children.some(view => 'webContents' in view && (view as Electron.WebContentsView).webContents.getURL() === fileUrl && view.getBounds().height > 0)
  }, { nativeId, fileUrl: pathToFileURL(file).href })).toBe(true)
  await cli('detach-client', { client: client.id })
})

test('external relaunch without a document reuses the existing application window', async () => {
  test.skip(process.env.BMUX_TEST_PACKAGED !== '1', 'Requires a packaged macOS application')
  let client = (await cli('list-clients'))[0] ?? await cli('attach-session', { session: (await cli('list-sessions'))[0].id })
  await cli('activate-client', { client: client.id })
  let before = await cli('list-clients')
  await application.evaluate(({ app }) => app.hide())
  await expect.poll(async () => (await cli('state')).focusedClientId).toBeNull()
  await exec('/usr/bin/open', ['-n', '-a', path.join(root, 'build/bmux.app'), '--env', `BMUX_DATA_DIR=${directory}`, '--env', `BMUX_CONFIG=${path.join(directory, 'config.yaml')}`])
  await expect.poll(async () => (await cli('state')).focusedClientId).toBe(client.id)
  expect(await cli('list-clients')).toEqual(before)
})

test('restored inactive pages wake when addressed by an agent', async ({ desktop }) => {
  let session = (await cli('list-sessions'))[0]
  let pane = session.windows[0].panes[0]
  let inactiveWindow = await cli('new-window', { session: session.id, url: `${url}/lazy-restore` })
  let inactive = inactiveWindow.panes[0]
  let protectedWindow = await cli('new-window', { session: session.id })
  let protectedPane = protectedWindow.panes[0]
  let kept = await exec(process.execPath, [path.join(root, 'bin/bmux.mjs'), 'pane', 'keep-alive', '-t', protectedPane.id, '--enabled'], { env: { ...process.env, BMUX_AGENT_ID: 'test-agent', BMUX_DATA_DIR: directory } })
  expect(JSON.parse(kept.stdout).result).toEqual({ pane: protectedPane.id, enabled: true })
  let bot = await cli('split-window', { pane: pane.id, profile: 'bot', url: `${url}/bot-restore` })
  await cli('wait', { pane: inactive.id, selector: '#text' })
  await cli('wait', { pane: bot.id, selector: '#text' })
  await closeTestApplication(application)
  await launch(desktop)
  let before = (await cli('memory')).current.panes
  expect(before.find((item: { paneId: string }) => item.paneId === inactive.id).webContentsId).toBeNull()
  expect(before.find((item: { paneId: string }) => item.paneId === protectedPane.id).webContentsId).not.toBeNull()
  expect(before.find((item: { paneId: string }) => item.paneId === bot.id).webContentsId).not.toBeNull()
  expect((await cli('list-panes', { window: inactiveWindow.id }))[0].runtimeState).toBe('unloaded')
  expect((await cli('dom', { pane: inactive.id })).content).toContain('Fixture top')
  expect((await cli('memory')).current.panes.find((item: { paneId: string }) => item.paneId === inactive.id).webContentsId).not.toBeNull()
})

test('idle unloading keeps protected panes and wakes safe panes on demand', async () => {
  test.setTimeout(120000)
  let configFile = path.join(directory, 'config.yaml')
  let config = await fs.readFile(configFile, 'utf8')
  let document = parseDocument(config)
  document.setIn(['memory', 'idleUnloadMinutes'], 1)
  await fs.writeFile(configFile, document.toString())
  await cli('settings.reload')
  let profile = await cli('profile.create', { name: 'Idle unload fixture' })
  let session = await cli('new-session', { name: 'Idle unload fixture', profile: profile.id })
  let pane = session.windows[0].panes[0]
  let safeWindow = await cli('new-window', { session: session.id })
  let safe = safeWindow.panes[0]
  let protectedWindow = await cli('new-window', { session: session.id })
  let protectedPane = protectedWindow.panes[0]
  await cli('pane.keep-alive', { pane: protectedPane.id, enabled: true })
  let bot = await cli('split-window', { pane: pane.id, profile: 'bot' })
  await expect.poll(async () => (await cli('memory')).current.panes.find((item: { paneId: string }) => item.paneId === safe.id).webContentsId, { timeout: 105000, intervals: [5000] }).toBeNull()
  let panes = (await cli('memory')).current.panes
  expect(panes.find((item: { paneId: string }) => item.paneId === protectedPane.id).webContentsId).not.toBeNull()
  expect(panes.find((item: { paneId: string }) => item.paneId === bot.id).webContentsId).not.toBeNull()
  expect(await cli('eval', { pane: safe.id, expression: 'document.URL' })).toBe('about:blank')
  expect((await cli('list-panes', { window: safeWindow.id }))[0].runtimeState).toBe('live')
})
