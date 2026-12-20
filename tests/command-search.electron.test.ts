import { test, expect, _electron as electron } from '@playwright/test'
import { closeTestApplication } from './electron-fixture'
import { observeNativeFocus, recordNativeFocus, sendNativeKeys } from './native-focus'
import type { ElectronApplication, Page } from '@playwright/test'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import http from 'node:http'
import { parse, stringify } from 'yaml'
import { Server as ProxyServer } from 'proxy-chain'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

let directory: string, application: ElectronApplication, chrome: Page, page: Page, url: string, server: http.Server, proxy: ProxyServer, proxyRequests = 0
let identityRequests = new Map<string, http.IncomingHttpHeaders>()
let holdProxyTest = false, pendingProxyTest: (() => void) | undefined
let rpc = (method: string, args: Record<string, unknown> = {}) => chrome.evaluate(({ method, args }) => (window as any).bmux.command({ method, args }), { method, args })
let state = () => chrome.evaluate(() => (window as any).bmux.state())
let activate = async () => { let current = await state(); await expect.poll(async () => { await rpc('activate-client', { client: current.clientId }); return (await state()).focusedClientId }).toBe(current.clientId) }
let prompt = () => chrome.getByRole('combobox', { name: 'Command', exact: true })
let open = async () => { await activate(); await chrome.getByRole('button', { name: 'Command prompt', exact: true }).click(); await expect(prompt()).toBeFocused() }
let openProfilePanel = async (profile: string) => test.step(`Open ${profile} profile details`, async () => {
  await activate()
  let current = await state(), client = current.model.clients.find((item: { id: string }) => item.id === current.clientId)!
  // A command can finish before React accepts the restored window/pane selection.
  await expect(chrome.locator(`[data-pane-id="${client.paneId}"]`)).toHaveAttribute('data-focused-pane', 'true')
  let panel = chrome.getByRole('dialog', { name: 'Profile', exact: true })
  let details = panel.getByRole('region', { name: `${profile} profile details`, exact: true })
  if (!await details.isVisible()) {
    if (await panel.isVisible()) {
      await panel.getByRole('button', { name: 'Close', exact: true }).click()
      await expect(panel).toHaveCount(0)
    }
    let pane = chrome.locator(`[data-pane-id="${client.paneId}"]`)
    // A blank pane can finish initializing between locating and clicking the
    // button. Match either label and follow the UI that the click actually opens.
    let button = pane.getByRole('button', { name: `Profile: ${profile}`, exact: true })
      .or(pane.getByRole('button', { name: `Choose pane profile: ${profile}`, exact: true }))
    await button.click()
    let picker = pane.getByRole('combobox', { name: 'Pane profile', exact: true })
    await expect(details.or(picker).first()).toBeVisible()
    if (!await details.isVisible()) {
      // The picker autofocuses its select after mounting. Let that focus change
      // finish before sending the next mouse gesture to a different control.
      await expect(picker).toBeFocused()
      await pane.getByRole('button', { name: 'Profile settings', exact: true }).click()
    }
  }
  await expect(details).toBeVisible()
  return panel
})
let nativeVisible = () => application.evaluate(({ BaseWindow }, url) => BaseWindow.getAllWindows().filter(window => window.isVisible()).some(window => window.contentView.children.some(view => 'webContents' in view && (view as any).webContents.getURL() === url && view.getBounds().height > 300)), url)
let closeShortcut = async (key: string) => {
  await activate()
  await rpc('focus-page', { client: (await state()).clientId })
  await application.evaluate(async ({ webContents }, key) => {
    for (let event of [{ keyCode: 'x', modifiers: ['control'] }, { keyCode: key, modifiers: key === 'Q' ? ['shift'] : [] }]) {
      let contents = webContents.getFocusedWebContents()!
      contents.sendInputEvent({ type: 'keyDown', ...event } as Electron.KeyboardInputEvent)
      contents.sendInputEvent({ type: 'keyUp', ...event } as Electron.KeyboardInputEvent)
      await new Promise(resolve => setTimeout(resolve, 30))
    }
  }, key)
}

test.beforeAll(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bmux-command-search-'))
  await fs.mkdir(path.join(directory, 'plugins/fixture'), { recursive: true })
  await fs.writeFile(path.join(directory, 'plugins/fixture/plugin.yaml'), stringify({ schema_version: 1, id: 'fixture', name: 'Fixture plugin', version: '1', actions: [{ id: 'greet', title: 'Fixture greeting', command: ['node', '-e', 'process.exit(0)'], capabilities: [] }] }))
  await fs.writeFile(path.join(directory, 'config.yaml'), stringify({ keyboard: { prefix: 'Ctrl+X', shortcuts: { 'Cmd+Alt+D': 'browser-tools', 'Cmd+Alt+P': 'plugin:fixture/greet' }, prefixBindings: { q: 'close-pane', Q: 'close-window' } }, browser: { autoUpdateFilters: false }, plugins: { fixture: { enabled: true }, 'bmux.nordvpn': { enabled: true } } }))
  server = http.createServer((request, response) => {
    if (request.url?.includes('/safe-area-trusted')) {
      response.writeHead(200, { 'Content-Type': 'text/html', 'Content-Security-Policy': "require-trusted-types-for 'script'; trusted-types 'none'" })
      response.end(`<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="theme-color" content="#888"><title>Trusted mobile app fixture</title><style>
        html,body{margin:0;background:#eee;color:#111}body{padding:0}header,footer{position:fixed;left:0;width:100%;height:48px;background:white;transition:top .225s,bottom .225s}header{top:0;z-index:2}header input{width:90%;height:32px;background:#ddd}#filters{position:fixed;top:48px;left:0;width:100%;height:48px;background:white;z-index:2;transition:all .225s}footer{bottom:0;z-index:2}main{padding-top:96px;height:2200px;background:white}#sticky{position:sticky;top:0;margin-top:180px;height:40px;background:white}#nested{position:fixed;top:0;left:0;height:10px;width:20px}
      </style><header><input aria-label="Search"><span id="nested">Logo</span></header><div id="filters">Filters</div><main><div id="sticky">Sticky section</div><p>Scrolling content</p></main><footer>Navigation</footer>`)
      return
    }
    if (request.url?.includes('/safe-area')) {
      response.writeHead(200, { 'Content-Type': 'text/html' })
      response.end(`<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1${request.url.includes('cover') ? ', viewport-fit=cover' : ''}"><meta name="theme-color" content="#234567"><title>Safe area fixture</title><style>html,body{margin:0;background:#234567;color:white}main{height:1800px;background:linear-gradient(#234567,#abcdef)}#end{height:20px}${request.url.includes('cover') && !request.url.includes('fixed') ? 'body{padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)}' : ''}</style><main>First line below the camera</main><div id="end">Last line above home indicator</div>`)
      return
    }
    let deviceIndex = request.url?.indexOf('/device-') ?? -1
    if (request.url && deviceIndex >= 0) {
      identityRequests.set(request.url.slice(deviceIndex), request.headers)
      response.writeHead(200, { 'Content-Type': 'text/html' }); response.end('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>Device fixture</title><style>html{background:#234567}</style><h1>Device fixture</h1><a href="/device-popup" target="_blank">Open device popup</a>')
      return
    }
    if (request.url === '/ip') {
      let respond = () => { response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ ip: '203.0.113.9', city: 'Amsterdam', region: 'North Holland', country: 'Netherlands' })) }
      if (holdProxyTest) pendingProxyTest = respond
      else respond()
      return
    }
    if (request.url?.includes('/profile-split-')) {
      response.writeHead(200, { 'Content-Type': 'text/html' })
      response.end('<!doctype html><title>Split page fixture</title><style>html{background:#234567;scrollbar-width:none}body{height:2400px}aside{position:fixed;inset:0 0 0 auto;width:20px;background:#60c080}</style><h1>Split page fixture</h1><aside></aside>')
      return
    }
    if (request.url?.includes('/shortcut-follow-up')) {
      response.writeHead(200, { 'Content-Type': 'text/html' })
      response.end('<!doctype html><title>Shortcut fixture</title><input aria-label="Typing test">')
      return
    }
    response.writeHead(200, { 'Content-Type': 'text/html' }); response.end('<!doctype html><title>Command search fixture</title><style>body{background:#e8eef8;color:#173353;font:24px sans-serif;padding:32px}</style><h1>Command search fixture</h1><p>A visible native page behind the command finder.</p>')
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve)); url = `http://127.0.0.1:${(server.address() as any).port}/fixture`
  proxy = new ProxyServer({ host: '127.0.0.1', port: 0, prepareRequestFunction: request => { proxyRequests++; return { requestAuthentication: request.username !== 'fixture-user' || request.password !== 'fixture-password' } } })
  proxy.on('requestFailed', () => undefined); await proxy.listen()
  let installed = process.env.BMUX_TEST_INSTALLED === '1'
  application = await electron.launch({ ...(installed ? { executablePath: path.resolve(process.env.BMUX_OUTPUT_DIR || 'build', 'bmux.app/Contents/MacOS/bmux') } : {}), args: installed ? [] : [process.cwd()], env: { ...process.env, BMUX_AGENT_ID: 'test-agent', BMUX_DATA_DIR: directory, BMUX_CONFIG: path.join(directory, 'config.yaml'), BMUX_BACKGROUND: '0', BMUX_PROXY_TEST_URL: `http://127.0.0.1:${(server.address() as any).port}/ip` } })
  await observeNativeFocus(application)
  await expect.poll(() => application.context().pages().some(page => page.url().endsWith('/renderer/index.html'))).toBe(true)
  chrome = application.context().pages().find(page => page.url().endsWith('/renderer/index.html'))!
  await activate(); await chrome.getByRole('button', { name: 'Address', exact: true }).click()
  let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true }); await address.fill(url); await address.press('Enter')
  await expect.poll(() => application.context().pages().some(page => page.url() === url)).toBe(true)
  page = application.context().pages().find(page => page.url() === url)!
  await expect(page.locator('h1')).toBeVisible()
  await fs.mkdir(path.resolve('artifacts'), { recursive: true })
})
test.beforeEach(async () => {
  if (process.env.BMUX_TEST_TRACE === '1') await application.context().tracing.start({ screenshots: true, snapshots: true })
  await chrome.keyboard.press('Escape'); await chrome.keyboard.press('Escape')
  let current = await state(); await rpc('select-window', { client: current.clientId, window: current.model.sessions[0].windows[0].id }); await activate()
})
test.afterEach(async ({}, info) => {
  await recordNativeFocus(application, info)
  if (process.env.BMUX_TEST_TRACE !== '1') return
  let trace = info.status === info.expectedStatus ? undefined : info.outputPath('trace.zip')
  await application.context().tracing.stop({ path: trace })
  if (trace) await info.attach('trace', { path: trace, contentType: 'application/zip' })
})
test.afterAll(async () => { await closeTestApplication(application); await proxy?.close(true); if (server) await new Promise<void>(resolve => server.close(() => resolve())); if (directory) await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) })

test('command finder accepts fuzzy selection and restores the native page', async () => {
  await expect.poll(nativeVisible).toBe(true)
  let assertCommandOverlay = async () => {
    let finder = chrome.getByRole('region', { name: 'Command finder', exact: true })
    let status = chrome.getByRole('contentinfo', { name: 'Browser status' })
    await expect(status.getByRole('button', { name: 'Command prompt', exact: true })).toBeVisible()
    await expect(status.locator('[data-window-id]')).not.toHaveCount(0)
    await expect.poll(async () => {
      let address = (await chrome.locator('[data-focused-pane="true"]').getByRole('group', { name: 'Pane address', exact: true }).boundingBox())!
      let bounds = (await finder.boundingBox())!, input = (await prompt().boundingBox())!, bar = (await status.boundingBox())!
      return bounds.y >= address.y + address.height && input.y >= bounds.y && input.y + input.height <= bounds.y + bounds.height && (bounds.y >= bar.y + bar.height || bounds.y + bounds.height <= bar.y)
    }).toBe(true)
  }
  await open()
  await chrome.getByRole('button', { name: 'Command prompt', exact: true }).click()
  await expect(prompt()).toHaveCount(0)
  await expect.poll(nativeVisible).toBe(true)
  await expect.poll(() => application.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())).toBe(url)
  await open()
  let content = chrome.locator('[data-focused-pane="true"] [data-pane-content]')
  await content.click({ position: { x: 8, y: (await content.boundingBox())!.height - 8 } })
  await expect(prompt()).toHaveCount(0)
  await expect.poll(nativeVisible).toBe(true)
  await open()
  await assertCommandOverlay()
  await expect(chrome.getByRole('listbox', { name: 'Commands', exact: true })).toBeVisible()
  await prompt().fill('plgns')
  let selected = chrome.getByRole('option', { selected: true })
  await expect(selected).toContainText('plugins'); await expect(selected).toContainText('Cmd+Alt+D')
  await chrome.screenshot({ path: path.resolve('artifacts/command-finder.png') })
  await prompt().press('Enter')
  await expect(chrome.getByRole('dialog', { name: 'Plugins', exact: true })).toBeVisible()
  await chrome.getByRole('button', { name: 'Close', exact: true }).click(); await activate()
  await expect.poll(nativeVisible).toBe(true)
  await expect(page.locator('h1')).toHaveText('Command search fixture')
  let config = path.join(directory, 'config.yaml')
  await fs.writeFile(config, 'statusBar: bottom\n' + await fs.readFile(config, 'utf8'))
  await expect.poll(async () => (await state()).statusBar).toBe('bottom')
  await open(); await prompt().fill('plgns')
  await assertCommandOverlay()
  await chrome.screenshot({ path: path.resolve('artifacts/command-finder-bottom.png') })
  await prompt().press('Escape'); await expect.poll(nativeVisible).toBe(true)
  await expect.poll(() => application.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())).toBe(url)
})

test('primary platform shortcut opens find in the current page', async () => {
  await activate(); await rpc('focus-page', { client: (await state()).clientId })
  await application.evaluate(({ webContents }) => {
    let contents = webContents.getFocusedWebContents()!
    contents.sendInputEvent({ type: 'keyDown', keyCode: 'f', modifiers: ['meta'] })
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'f', modifiers: ['meta'] })
  })
  let find = chrome.getByRole('textbox', { name: 'Find in page', exact: true })
  await expect(find).toBeFocused()
  let bar = chrome.locator('form').filter({ has: find })
  let help = bar.getByText('?', { exact: true })
  await expect(bar).toHaveText(/^\/\s*\?$/)
  await expect(find).not.toHaveAttribute('placeholder')
  await expect(help).toHaveAttribute('title', /Enter.*n next.*N previous.*Esc/)
  await expect(bar.getByRole('button')).toHaveCount(0)
  await chrome.screenshot({ path: path.resolve('artifacts/find-empty.png') })
  await find.fill('visible native page')
  await expect(help).toHaveCount(0)
  await expect(bar.getByRole('status', { name: 'Find results', exact: true })).toHaveText('1 / 1', { timeout: 1000 })
  await expect(bar.getByRole('button')).toHaveCount(3)
  await find.clear()
  await expect(help).toBeVisible()
  await expect(bar.getByRole('status')).toHaveCount(0)
  await expect(bar.getByRole('button')).toHaveCount(0)
  await find.press('Escape')
  await expect(find).toHaveCount(0)
  await expect.poll(nativeVisible).toBe(true)
})

test('find stays in its pane while the command finder spans the window', async () => {
  let current = await state(), client = current.clientId
  let original = current.model.clients.find((item: { id: string }) => item.id === client).paneId
  let second = await rpc('split-window', { client, pane: original, axis: 'horizontal', url: `${url}/second` })
  let left = chrome.locator(`[data-pane-id="${original}"]`), right = chrome.locator(`[data-pane-id="${second.id}"]`)
  let status = chrome.getByRole('contentinfo', { name: 'Browser status' })
  let search = async (controls: Page) => {
    await rpc('select-pane', { client, pane: second.id })
    await rpc('focus-page', { client })
    await expect.poll(() => application.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())).toBe(`${url}/second`)
    await sendNativeKeys(application, [{ keyCode: 'f', modifiers: ['meta'] }])
    let input = controls.getByRole('textbox', { name: 'Find in page', exact: true })
    await expect(input).toBeFocused()
    await expect(status.getByRole('button', { name: 'Command prompt', exact: true })).toBeVisible()
    await expect(left.getByRole('group', { name: 'Pane address' })).toBeVisible()
    await input.fill('visible native page')
    await expect(controls.getByRole('status', { name: 'Find results' })).toHaveText('1 / 1')
    return input
  }
  try {
    await rpc('wait', { pane: second.id, selector: 'h1' })
    await expect(right).toBeVisible()
    let before = await right.locator('[data-pane-content]').boundingBox()
    await search(chrome)
    await expect(right.getByRole('textbox', { name: 'Find in page' })).toBeVisible()
    expect(await right.locator('[data-pane-content]').boundingBox()).toEqual(before)
    await chrome.screenshot({ path: path.resolve('artifacts/find-split.png') })
    await right.getByRole('button', { name: 'Close find' }).click()
    await expect(right.getByRole('group', { name: 'Pane address' })).toBeVisible()

    await open()
    let finder = chrome.getByRole('region', { name: 'Command finder', exact: true })
    await expect(finder).toHaveCount(1)
    let bounds = (await finder.boundingBox())!, workspace = (await chrome.getByRole('main').boundingBox())!
    expect(bounds.x).toBe(workspace.x)
    expect(bounds.width).toBe(workspace.width)
    await chrome.screenshot({ path: path.resolve('artifacts/command-split.png') })
    await prompt().press('Escape')
    await expect(finder).toHaveCount(0)

    await rpc('break-pane', { client, pane: second.id, floating: true })
    let frame = () => application.context().pages().find(page => page.url().endsWith(`#float=${second.id}`))
    await expect.poll(() => !!frame()).toBe(true)
    let floating = frame()!
    await expect(floating.getByRole('textbox', { name: 'Address', exact: true })).toBeVisible()
    let input = await search(floating)
    await input.press('Control+Enter')
    await expect.poll(() => application.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())).toBe(`${url}/second`)
    await sendNativeKeys(application, [{ keyCode: 'Escape' }])
    await expect(input).toHaveCount(0)
    await expect(floating.getByRole('textbox', { name: 'Address', exact: true })).toBeVisible()
  } finally {
    await rpc('kill-pane', { pane: second.id, confirm: true })
    await rpc('select-pane', { client, pane: original })
  }
})

test('command arguments, completion, history, and keyboard result selection work together', async () => {
  await open(); await prompt().fill('new-window -n "two words"'); await prompt().press('Enter')
  await expect(chrome.getByRole('button', { name: '2:two words*', exact: true })).toBeVisible()
  await open(); await prompt().press('Control+r'); await expect(prompt()).toHaveValue('new-window -n "two words"')
  await prompt().press('Control+s'); await expect(prompt()).toHaveValue('')
  await prompt().fill('movep -t unfinished'); await prompt().press('Escape')
  await open(); await prompt().press('Control+r'); await expect(prompt()).toHaveValue('movep -t unfinished')
  await prompt().fill('new-session'); await prompt().press('Tab'); await expect(prompt()).toHaveValue('new-session')
  await prompt().press('Control+s'); await expect(prompt()).toHaveValue('new-session')
  await prompt().press('Control+r'); await prompt().press('Control+s'); await expect(prompt()).toHaveValue('new-session')
  expect((await state()).model.sessions).toHaveLength(1)
  await prompt().fill('dark')
  let first = await prompt().getAttribute('aria-activedescendant')
  await prompt().press('Control+n'); expect(await prompt().getAttribute('aria-activedescendant')).not.toBe(first)
  await prompt().press('Control+p'); await expect(prompt()).toHaveAttribute('aria-activedescendant', first!)
  await prompt().press('ArrowDown'); await prompt().press('Tab'); await expect(prompt()).toHaveValue('dark on')
  await prompt().fill('dark mode'); await expect(chrome.getByRole('option', { selected: true })).toContainText('Toggle dark mode')
  await prompt().fill('plgns'); await prompt().press('Shift+Enter'); await expect(chrome.getByRole('status')).toContainText('Unknown command')
  await prompt().fill('zzzzunmatched'); await expect(chrome.getByText('No matching commands. Enter runs the text you typed.', { exact: true })).toBeVisible()
  await prompt().press('Enter'); await expect(chrome.getByRole('status')).toContainText('Unknown command')
  await prompt().press('Escape'); await expect(prompt()).toHaveCount(0)
})

test('kill-session is discoverable, completes targets, and requires confirmation before closing', async () => {
  let original = await state(), clientId = original.clientId
  let originalSession = original.model.clients.find((client: any) => client.id === clientId).sessionId
  let target = await rpc('new-session', { name: 'close session fixture' })
  try {
    await open(); await prompt().fill('kill-session')
    await expect(chrome.getByRole('option', { selected: true })).toContainText('kill-session [-t SESSION] --confirm')
    await prompt().press('Enter'); await expect(prompt()).toHaveValue('kill-session ')
    expect((await state()).model.sessions.some((session: any) => session.id === target.id)).toBe(true)
    await prompt().fill('kill-session -t "close session')
    await expect(chrome.getByRole('listbox', { name: 'Targets', exact: true })).toBeVisible()
    await expect(chrome.getByRole('option', { selected: true })).toContainText(target.name)
    await prompt().press('Tab'); await expect(prompt()).toHaveValue(`kill-session -t ${target.id}`)
    await prompt().press('Enter')
    await expect(chrome.getByRole('status')).toContainText('Closing a session requires confirmation')
    expect((await state()).model.sessions.some((session: any) => session.id === target.id)).toBe(true)
    await prompt().fill(`kill-session -t ${target.id} --confirm`); await prompt().press('Enter')
    await expect(prompt()).toHaveCount(0)
    await expect.poll(async () => (await state()).model.sessions.some((session: any) => session.id === target.id)).toBe(false)
    expect((await state()).model.clients.find((client: any) => client.id === clientId).sessionId).toBe(originalSession)

    target = await rpc('new-session', { name: 'close current fixture', client: clientId })
    await open(); await prompt().fill('kill-session --confirm'); await prompt().press('Enter')
    await expect(prompt()).toHaveCount(0)
    await expect.poll(async () => (await state()).model.sessions.some((session: any) => session.id === target.id)).toBe(false)
    expect((await state()).model.clients.find((client: any) => client.id === clientId).sessionId).toBe(originalSession)
  } finally {
    await chrome.keyboard.press('Escape')
    if ((await state()).model.sessions.some((session: any) => session.id === target.id)) await rpc('kill-session', { session: target.id, confirm: true })
    await rpc('switch-client', { client: clientId, session: originalSession })
  }
})

test('prefix quote selects persistent window indices and preserves selection on cancel or error', async () => {
  let current = await state(), client = current.model.clients.find((item: any) => item.id === current.clientId)!
  let session = await rpc('new-session', { name: 'window-index-fixture' })
  let first = session.windows[0], target = first
  for (let index = 2; index <= 12; index++) target = await rpc('new-window', { session: session.id, name: `window-${index}`, ...(index === 12 ? { url } : {}) })
  let selected = async () => (await state()).model.clients.find((item: any) => item.id === client.id).windowId
  let indexPrompt = chrome.getByRole('textbox', { name: 'Select window by index', exact: true })
  let show = async () => { await closeShortcut("'"); await expect(indexPrompt).toBeFocused(); await expect(indexPrompt).toHaveValue('') }
  try {
    await rpc('switch-client', { client: client.id, session: session.id })
    await rpc('move-window', { window: target.id, position: 'first' })
    await rpc('select-window', { client: client.id, window: first.id })
    await show()
    await indexPrompt.fill('12'); await indexPrompt.press('Escape')
    await expect(indexPrompt).toHaveCount(0)
    expect(await selected()).toBe(first.id)

    await show()
    await indexPrompt.fill('999'); await indexPrompt.press('Enter')
    await expect(chrome.getByRole('status').filter({ hasText: "Window '999' not found" })).toBeVisible()
    await expect(indexPrompt).toBeFocused()
    expect(await selected()).toBe(first.id)
    await indexPrompt.fill('12'); await indexPrompt.press('Enter')
    await expect(indexPrompt).toHaveCount(0)
    await expect.poll(selected).toBe(target.id)
    await expect.poll(nativeVisible).toBe(true)
    await expect.poll(() => application.evaluate(({ webContents }, url) => webContents.getFocusedWebContents()?.getURL() === url, url)).toBe(true)

    await open(); await prompt().fill('select-window'); await prompt().press('Enter')
    await expect(indexPrompt).toBeFocused()
    await indexPrompt.fill('1'); await indexPrompt.press('Enter')
    await expect(indexPrompt).toHaveCount(0)
    await expect.poll(selected).toBe(first.id)
  } finally {
    await chrome.keyboard.press('Escape')
    await rpc('switch-client', { client: client.id, session: client.sessionId })
    await rpc('select-window', { client: client.id, window: client.windowId })
    await rpc('kill-session', { session: session.id, confirm: true })
  }
})

test('movew opens the index prompt and reorders windows from the finder and CLI', async () => {
  let current = await state(), client = current.model.clients.find((item: { id: string }) => item.id === current.clientId)!
  let originalWindowId = client.windowId
  let source = await rpc('new-window', { session: client.sessionId, url, name: 'movew fixture' })
  let windows = async () => (await state()).model.sessions.find((item: { id: string }) => item.id === client.sessionId).windows
  let originalOrder = (await windows()).map((window: { id: string }) => window.id)
  try {
    await rpc('select-window', { client: client.id, window: source.id })
    await expect(chrome.locator(`[data-pane-id="${source.panes[0].id}"]`)).toHaveAttribute('data-focused-pane', 'true')
    await open(); await prompt().fill('movew')
    await expect(chrome.getByRole('option', { selected: true })).toContainText('movew -t INDEX')
    await prompt().press('Enter')
    let position = chrome.getByRole('textbox', { name: 'Move window to index', exact: true })
    await expect(position).toBeFocused()
    await position.fill('1'); await position.press('Enter')
    await expect(position).toHaveCount(0)
    await expect.poll(async () => (await windows()).map((window: { id: string }) => window.id)).toEqual([source.id, ...originalOrder.filter((id: string) => id !== source.id)])

    await open(); await prompt().fill('movew -t 2'); await prompt().press('Enter')
    await expect(prompt()).toHaveCount(0)
    await expect.poll(async () => (await windows())[1].id).toBe(source.id)
    for (let [command, index] of [['movew', '1'], ['move-window', '2']]) {
      let { stdout } = await promisify(execFile)(process.execPath, ['bin/bmux.mjs', command, '-c', client.id, '-t', index], { env: { ...process.env, BMUX_AGENT_ID: 'test-agent', BMUX_DATA_DIR: directory }, timeout: 20_000 })
      expect(JSON.parse(stdout)).toMatchObject({ ok: true, result: { id: source.id } })
      await expect.poll(async () => (await windows())[Number(index) - 1].id).toBe(source.id)
    }
    expect((await windows()).find((window: { id: string }) => window.id === source.id).number).toBe(source.number)
    await expect(chrome.locator(`[data-window-id="${source.id}"]`)).toContainText(`${source.number}:`)
    await rpc('command-line', { client: client.id, line: `select-window -t ${source.number}` })
    expect((await state()).model.clients.find((item: { id: string }) => item.id === client.id).windowId).toBe(source.id)
    await rpc('move-window', { client: client.id, window: source.id, position: 'first' })
    expect((await windows())[0].number).toBe(source.number)
    await activate()
    await rpc('focus-page', { client: client.id })
    await sendNativeKeys(application, [{ keyCode: 'x', modifiers: ['control'] }, { keyCode: 'E', modifiers: ['shift'] }])
    await expect.poll(async () => (await windows()).map((window: { number: number }) => window.number)).toEqual((await windows()).map((_: unknown, index: number) => index + 1))
    await rpc('command-line', { client: client.id, line: 'movew -r' })
    expect((await state()).model.clients.find((item: { id: string }) => item.id === client.id)).toMatchObject({ sessionId: client.sessionId, windowId: source.id, paneId: source.panes[0].id })
    await expect.poll(nativeVisible).toBe(true)
  } finally {
    await chrome.keyboard.press('Escape')
    await rpc('select-window', { client: client.id, window: originalWindowId })
    await rpc('kill-window', { window: source.id, confirm: true })
  }
})

test('enabled plugin actions appear in fuzzy command results and execute', async () => {
  await open(); await prompt().fill('fixture greeting')
  await expect(chrome.getByRole('option', { selected: true })).toContainText('plugin run fixture/greet')
  await expect(chrome.getByRole('option', { selected: true })).toContainText('Cmd+Alt+P')
  await prompt().press('Enter')
  await expect.poll(async () => (await rpc('plugin.runs')).find((run: any) => run.pluginId === 'fixture')?.status).toBe('completed')
})

test('pane move command popup completes sessions and windows before moving the pane', async () => {
  let current = await state(), client = current.model.clients.find((item: { id: string }) => item.id === current.clientId)!
  let originalWindowId = client.windowId
  let source = await rpc('new-window', { session: client.sessionId, url })
  let target = await rpc('new-session', { name: 'bmux-marketing' })
  try {
    await rpc('select-window', { client: client.id, window: source.id })
    await expect(chrome.locator(`[data-pane-id="${source.panes[0].id}"]`)).toHaveAttribute('data-focused-pane', 'true')
    await open(); await prompt().fill('movep -t bmux-mar')
    let targets = chrome.getByRole('listbox', { name: 'Targets', exact: true })
    await expect(targets).toBeVisible()
    let session = targets.getByRole('option').filter({ hasText: 'Join selected window in session' })
    await expect(session).toHaveCount(1); await expect(session).toContainText('bmux-marketing:')
    await expect(targets.getByRole('option').filter({ hasText: 'Join window' })).toHaveCount(1)
    await chrome.screenshot({ path: path.resolve('artifacts/pane-move-targets.png') })
    await session.click()
    await expect(prompt()).toHaveValue('movep -t bmux-marketing:')
    expect((await state()).model.sessions.find((item: { id: string }) => item.id === target.id).windows).toHaveLength(1)
    await prompt().press('Enter'); await expect(prompt()).toHaveCount(0)
    await expect.poll(async () => (await state()).model.clients.find((item: { id: string }) => item.id === client.id).sessionId).toBe(target.id)
    let moved = (await state()).model.sessions.find((item: { id: string }) => item.id === target.id)
    expect(moved.windows).toHaveLength(1)
    expect(moved.windows[0].id).toBe(target.windows[0].id)
    expect(moved.windows[0].panes).toHaveLength(2)
    expect(moved.windows[0].panes.find((pane: { id: string }) => pane.id === source.panes[0].id)).toMatchObject({ id: source.panes[0].id, profileId: source.panes[0].profileId })
    await expect.poll(nativeVisible).toBe(true)

    await open(); await prompt().fill(`breakp -s ${source.panes[0].id} -t bmux-marketing:`)
    await prompt().press('Enter'); await expect(prompt()).toHaveCount(0)
    await expect.poll(async () => (await state()).model.sessions.find((item: { id: string }) => item.id === target.id).windows.length).toBe(2)
    await expect(chrome.locator(`[data-pane-id="${source.panes[0].id}"]`)).toHaveAttribute('data-focused-pane', 'true')

    await open(); await prompt().fill('movep -t :1.0')
    await expect(targets.getByRole('option')).toHaveCount(1)
    await prompt().press('Control+n'); await prompt().press('Enter')
    await expect(prompt()).toHaveValue('movep -t :1.0')
    expect((await state()).model.sessions.find((item: { id: string }) => item.id === target.id).windows).toHaveLength(2)
    await prompt().press('Tab'); await prompt().press('Enter'); await expect(prompt()).toHaveCount(0)
    let joined = (await state()).model.sessions.find((item: { id: string }) => item.id === target.id)
    expect(joined.windows).toHaveLength(1)
    expect(joined.windows[0].panes.map((pane: { id: string }) => pane.id)).toContain(source.panes[0].id)
    await expect.poll(nativeVisible).toBe(true)
  } finally {
    await chrome.keyboard.press('Escape')
    await rpc('switch-client', { client: client.id, session: client.sessionId })
    await rpc('select-window', { client: client.id, window: originalWindowId })
    await rpc('kill-session', { session: target.id, confirm: true })
    if ((await state()).model.sessions.some((session: any) => session.windows.some((window: any) => window.id === source.id))) await rpc('kill-window', { window: source.id, confirm: true })
  }
})

test('pane join commands keep omitted session targets and completions in the current session', async () => {
  let current = await state(), client = current.model.clients.find((item: { id: string }) => item.id === current.clientId)!
  let target = await rpc('new-session', { name: 'join-local' }), destination = target.windows[0]
  await rpc('rename-window', { window: destination.id, name: 'main' })
  let otherWindows = async () => (await state()).model.sessions.filter((session: any) => session.id !== target.id).map((session: any) => ({ id: session.id, windows: session.windows.map((window: any) => ({ id: window.id, panes: window.panes.map((pane: any) => pane.id) })) }))
  let before = await otherWindows()
  try {
    await rpc('switch-client', { client: client.id, session: target.id })
    for (let command of ['joinp -t :1', 'movep -t :main']) {
      let source = await rpc('new-window', { session: target.id, name: 'join source', url })
      await rpc('select-window', { client: client.id, window: source.id })
      await expect(chrome.locator(`[data-pane-id="${source.panes[0].id}"]`)).toHaveAttribute('data-focused-pane', 'true')
      await open(); await prompt().fill(command)
      let targets = chrome.getByRole('listbox', { name: 'Targets', exact: true })
      await expect(targets.getByRole('option')).toHaveCount(1)
      await expect(targets.getByRole('option')).toContainText(':1 main')
      await prompt().press('Enter'); await expect(prompt()).toHaveCount(0)
      await expect.poll(async () => (await state()).model.clients.find((item: { id: string }) => item.id === client.id)).toMatchObject({ sessionId: target.id, windowId: destination.id, paneId: source.panes[0].id })
      let joined = (await state()).model.sessions.find((session: any) => session.id === target.id)
      expect(joined.windows).toHaveLength(1)
      expect(joined.windows[0].panes.map((pane: any) => pane.id)).toContain(source.panes[0].id)
      expect(await otherWindows()).toEqual(before)
      await expect.poll(nativeVisible).toBe(true)
    }
  } finally {
    await chrome.keyboard.press('Escape')
    await rpc('switch-client', { client: client.id, session: client.sessionId })
    await rpc('select-window', { client: client.id, window: client.windowId })
    await rpc('kill-session', { session: target.id, confirm: true })
  }
})

test('pane movement commands preserve live pages through same-window joins, swaps, rotation and breaks', async () => {
  let current = await state(), client = current.model.clients.find((item: any) => item.id === current.clientId)!
  let local = await rpc('new-session', { name: 'movement-local' }), other = await rpc('new-session', { name: 'movement-other' })
  let first = local.windows[0], a = first.panes[0]
  let cli = async (...args: string[]) => {
    let { stdout } = await promisify(execFile)(process.execPath, ['bin/bmux.mjs', ...args, '-c', client.id], { env: { ...process.env, BMUX_AGENT_ID: 'test-agent', BMUX_DATA_DIR: directory }, timeout: 20_000 })
    let result = JSON.parse(stdout); expect(result.ok, stdout).toBe(true); return result.result
  }
  let window = async () => (await state()).model.sessions.find((session: any) => session.id === local.id).windows.find((window: any) => window.id === first.id)
  let ids = (node: any): string[] => !node ? [] : node.kind === 'pane' ? [node.paneId] : [...ids(node.first), ...ids(node.second)]
  try {
    await rpc('switch-client', { client: client.id, session: local.id })
    await rpc('select-window', { client: client.id, window: first.id })
    await rpc('navigate', { pane: a.id, url })
    let b = await rpc('split-window', { client: client.id, pane: a.id, profile: 'bot', url })
    let c = await rpc('split-window', { client: client.id, pane: a.id, url, axis: 'vertical' })
    for (let pane of [a, b, c]) { await rpc('wait', { pane: pane.id, selector: 'h1' }); await rpc('eval', { pane: pane.id, expression: `window.bmuxMovement = ${JSON.stringify(pane.id)}` }) }
    await rpc('select-pane', { client: client.id, pane: c.id })
    await expect.poll(() => application.evaluate(({ webContents }, url) => {
      let focused = webContents.getFocusedWebContents()
      return focused?.getURL() === url ? focused.executeJavaScript('window.bmuxMovement') : undefined
    }, url)).toBe(c.id)
    await expect(chrome.locator(`[data-pane-id="${c.id}"]`)).toHaveAttribute('data-focused-pane', 'true')
    await cli('movep', '-s', b.id, '-t', ':1.0', '-bdh')
    expect(ids((await window()).layout)).toEqual([b.id, a.id, c.id])
    expect((await state()).model.clients.find((item: any) => item.id === client.id)).toMatchObject({ sessionId: local.id, windowId: first.id, paneId: c.id })

    await open(); await prompt().fill('swapp -s :1.0 -t :1.1')
    await expect(chrome.getByRole('listbox', { name: 'Targets', exact: true }).getByRole('option')).toHaveCount(1)
    await prompt().press('Enter'); await expect(prompt()).toHaveCount(0)
    expect(ids((await window()).layout)).toEqual([a.id, b.id, c.id])
    await cli('rotatew', '-U', '-t', ':1')
    expect(ids((await window()).layout)).toEqual([b.id, c.id, a.id])

    await cli('breakp', '-s', ':1.0', '-t', 'movement-other:2', '-n', 'moved pane', '-d')
    let broken = (await state()).model.sessions.find((session: any) => session.id === other.id).windows[1]
    expect(broken).toMatchObject({ name: 'moved pane', automaticName: false, panes: [{ id: b.id, profileId: b.profileId }] })
    expect(ids((await window()).layout)).toEqual([c.id, a.id])
    expect((await state()).model.clients.find((item: any) => item.id === client.id)).toMatchObject({ sessionId: local.id, windowId: first.id })
    await cli('movep', '-s', 'movement-other:2.0', '-t', ':1.0', '-v', '-d')
    expect((await state()).model.sessions.find((session: any) => session.id === other.id).windows).toHaveLength(1)
    let beforeFloat = ids((await window()).layout)
    await cli('breakp', '-s', b.id, '-W', '-d')
    expect((await window()).floating.map((item: any) => item.paneId)).toContain(b.id)
    await cli('joinp', '-s', b.id, '-t', b.id, '-d')
    expect(ids((await window()).layout)).toEqual(beforeFloat)
    expect((await window()).floating).toHaveLength(0)
    for (let pane of [a, b, c]) expect(await rpc('eval', { pane: pane.id, expression: 'window.bmuxMovement' })).toBe(pane.id)
    expect((await window()).panes.find((pane: any) => pane.id === b.id).profileId).toBe(b.profileId)
    await rpc('select-pane', { client: client.id, pane: a.id })
    await expect.poll(() => application.evaluate(async ({ BaseWindow }, url) => {
      let panes: string[] = []
      for (let window of BaseWindow.getAllWindows().filter(window => window.isVisible())) for (let view of window.contentView.children) {
        let contents = (view as any).webContents, bounds = view.getBounds()
        if (contents?.getURL() === url && bounds.width > 100 && bounds.height > 100) panes.push(await contents.executeJavaScript('window.bmuxMovement'))
      }
      return panes.sort()
    }, url)).toEqual([a.id, b.id, c.id].sort())
  } finally {
    await chrome.keyboard.press('Escape')
    await rpc('switch-client', { client: client.id, session: client.sessionId })
    await rpc('select-window', { client: client.id, window: client.windowId })
    for (let session of [local, other]) if ((await state()).model.sessions.some((item: any) => item.id === session.id)) await rpc('kill-session', { session: session.id, confirm: true })
  }
})

test('window movement commands transfer and exchange explicit windows across sessions without losing pages', async () => {
  let current = await state(), client = current.model.clients.find((item: any) => item.id === current.clientId)!
  let local = await rpc('new-session', { name: 'windows-local' }), other = await rpc('new-session', { name: 'windows-other' })
  let a = local.windows[0], b = await rpc('new-window', { session: local.id, name: 'b' }), c = await rpc('new-window', { session: local.id, name: 'c', url })
  let cli = async (...args: string[]) => {
    let { stdout } = await promisify(execFile)(process.execPath, ['bin/bmux.mjs', ...args, '-c', client.id], { env: { ...process.env, BMUX_AGENT_ID: 'test-agent', BMUX_DATA_DIR: directory }, timeout: 20_000 })
    let result = JSON.parse(stdout); expect(result.ok, stdout).toBe(true); return result.result
  }
  let windows = async (session: string) => (await state()).model.sessions.find((item: any) => item.id === session).windows.map((window: any) => window.id)
  try {
    await rpc('switch-client', { client: client.id, session: local.id })
    await rpc('select-window', { client: client.id, window: a.id })
    await rpc('wait', { pane: c.panes[0].id, selector: 'h1' })
    await rpc('eval', { pane: c.panes[0].id, expression: 'window.bmuxMovement = "window stays live"' })
    await rpc('select-window', { client: client.id, window: c.id })
    await rpc('toggle-pane-zoom', { client: client.id })
    await cli('movew', '-s', ':3', '-t', ':1')
    expect(await windows(local.id)).toEqual([c.id, a.id, b.id])
    expect((await state()).model.clients.find((item: any) => item.id === client.id)).toMatchObject({ windowId: c.id, zoomedPaneId: c.panes[0].id })
    // Source selectors retain their numbers when their visual positions change.
    await cli('movew', '-s', ':3', '-t', ':3')
    expect(await windows(local.id)).toEqual([a.id, b.id, c.id])
    await rpc('select-window', { client: client.id, window: a.id })
    await cli('swapw', '-s', ':1', '-t', ':3', '-d')
    expect(await windows(local.id)).toEqual([c.id, b.id, a.id])
    expect((await state()).model.clients.find((item: any) => item.id === client.id)).toMatchObject({ sessionId: local.id, windowId: c.id, paneId: c.panes[0].id })
    await cli('movew', '-s', ':2', '-t', 'windows-other:2', '-d')
    expect(await windows(local.id)).toEqual([c.id, a.id])
    expect(await windows(other.id)).toEqual([other.windows[0].id, b.id])
    expect((await state()).model.clients.find((item: any) => item.id === client.id).windowId).toBe(c.id)
    await cli('swapw', '-s', ':1', '-t', 'windows-other:2', '-d')
    expect(await windows(local.id)).toEqual([c.id, b.id])
    expect(await windows(other.id)).toEqual([other.windows[0].id, a.id])
    await cli('movew', '-s', 'windows-other:2', '-t', ':2', '-b')
    expect(await windows(local.id)).toEqual([c.id, a.id, b.id])
    expect(await windows(other.id)).toEqual([other.windows[0].id])
    expect((await state()).model.clients.find((item: any) => item.id === client.id)).toMatchObject({ sessionId: local.id, windowId: a.id })
    await cli('movew', '-r', '-t', 'windows-local:')
    expect(await windows(local.id)).toEqual([c.id, a.id, b.id])
    await open(); await prompt().fill('selectw -t windows-other:1'); await prompt().press('Enter'); await expect(prompt()).toHaveCount(0)
    expect((await state()).model.clients.find((item: any) => item.id === client.id).sessionId).toBe(other.id)
    await open(); await prompt().fill('selectp -t windows-local:1.0'); await prompt().press('Enter'); await expect(prompt()).toHaveCount(0)
    expect((await state()).model.clients.find((item: any) => item.id === client.id)).toMatchObject({ sessionId: local.id, windowId: c.id, paneId: c.panes[0].id })
    expect(await rpc('eval', { pane: c.panes[0].id, expression: 'window.bmuxMovement' })).toBe('window stays live')
    await expect.poll(nativeVisible).toBe(true)
  } finally {
    await chrome.keyboard.press('Escape')
    await rpc('switch-client', { client: client.id, session: client.sessionId })
    await rpc('select-window', { client: client.id, window: client.windowId })
    for (let session of [local, other]) if ((await state()).model.sessions.some((item: any) => item.id === session.id)) await rpc('kill-session', { session: session.id, confirm: true })
  }
})

test('close-pane shortcut immediately removes the selected pane', async () => {
  let current = await state(), window = current.model.sessions[0].windows[0], original = window.panes[0]
  let paneUrl = `${url}/close-pane`
  let pane = await rpc('split-window', { pane: original.id, client: current.clientId, url: paneUrl })
  await rpc('wait', { pane: pane.id, selector: 'h1' })
  await activate()
  await rpc('select-pane', { pane: pane.id, client: current.clientId })
  await expect(chrome.locator(`[data-pane-id="${pane.id}"]`)).toHaveAttribute('data-focused-pane', 'true')
  await rpc('focus-page', { client: current.clientId })
  await expect.poll(() => application.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())).toBe(paneUrl)
  await sendNativeKeys(application, [{ keyCode: 'x', modifiers: ['control'] }, { keyCode: 'q' }])
  await expect(chrome.getByRole('textbox', { name: 'Close pane confirmation', exact: true })).toHaveCount(0)
  await expect.poll(async () => (await state()).model.sessions[0].windows[0].panes.some((item: { id: string }) => item.id === pane.id)).toBe(false)
})

test('close commands confirm only when an internal window contains multiple pages', async () => {
  let current = await state(), session = current.model.sessions[0]
  for (let window of session.windows.slice(1)) await rpc('kill-window', { window: window.id, confirm: true })
  let create = async () => {
    let window = await rpc('new-window', { session: session.id, client: current.clientId })
    // Pane IDs can be reused after cleanup; wait for this window's renderer update.
    await expect(chrome.locator(`[data-window-id="${window.id}"]`)).toHaveAttribute('data-selected', 'true')
    let pane = chrome.locator(`[data-pane-id="${window.panes[0].id}"]`)
    await expect(pane).toHaveAttribute('data-focused-pane', 'true')
    return window
  }
  let window = await create()
  await open(); await prompt().fill('close-window'); await prompt().press('Enter')
  await expect.poll(async () => (await state()).model.sessions[0].windows.some((item: any) => item.id === window.id)).toBe(false)
  await expect(chrome.getByRole('textbox', { name: 'Close window confirmation', exact: true })).toHaveCount(0)
  await create(); await rpc('split-window', { pane: (await state()).model.sessions[0].windows[1].panes[0].id, client: current.clientId })
  await closeShortcut('Q')
  let confirmation = chrome.getByRole('textbox', { name: 'Close window confirmation', exact: true })
  await expect(confirmation).toBeFocused()
  expect((await state()).model.sessions[0].windows.length).toBe(2)
  await confirmation.press('n')
  expect((await state()).model.sessions[0].windows.length).toBe(2)
  await open(); await prompt().fill('close-window'); await prompt().press('Enter')
  await confirmation.press('y')
  await expect.poll(async () => (await state()).model.sessions[0].windows.length).toBe(1)
})

test('locked windows protect tabs and sessions through menus, commands and close shortcuts', async ({}, info) => {
  let current = await state(), client = current.model.clients.find((item: any) => item.id === current.clientId)!
  let session = await rpc('new-session', { name: 'locked-windows' }), window = session.windows[0]
  await rpc('rename-window', { window: window.id, name: 'locked-window' })
  let second = await rpc('new-window', { session: session.id, name: 'background' })
  let previousConfig = await fs.readFile(path.join(directory, 'config.yaml'), 'utf8')
  let tab = chrome.locator(`[data-window-id="${window.id}"]`)
  let close = tab.getByRole('button', { name: 'Close locked-window', exact: true })
  let windows = async () => (await state()).model.sessions.find((item: any) => item.id === session.id).windows
  let runCommand = async (line: string) => { await open(); await prompt().fill(line); await prompt().press('Enter') }
  await application.evaluate(({ Menu }) => {
    let build = Menu.buildFromTemplate
    ;(globalThis as any).restoreLockMenu = () => { Menu.buildFromTemplate = build }
    Menu.buildFromTemplate = template => {
      let menu = build(template)
      if (template.some(item => item.label === 'Duplicate Window')) {
        ;(globalThis as any).lockMenu = menu
        menu.popup = () => undefined
      }
      return menu
    }
  })
  let openMenu = async (label: string) => {
    await tab.click({ button: 'right' })
    await expect.poll(() => application.evaluate(() => (globalThis as any).lockMenu?.items.map((item: any) => item.label))).toContain(label)
  }
  let menuAction = async (label: string) => { await openMenu(label); await application.evaluate((_electron, label) => (globalThis as any).lockMenu.items.find((item: any) => item.label === label).click(), label) }
  try {
    await fs.writeFile(path.join(directory, 'config.yaml'), stringify({ ...parse(previousConfig), showTabCloseButtons: true }))
    await expect.poll(async () => (await state()).showTabCloseButtons).toBe(true)
    await rpc('switch-client', { client: client.id, session: session.id })
    await rpc('select-window', { client: client.id, window: second.id })
    await expect(chrome.locator(`[data-window-id="${second.id}"]`)).toHaveAttribute('data-selected', 'true')
    await menuAction('Lock Window')
    await expect(tab).toHaveAttribute('data-locked', 'true')
    await expect(close).toBeDisabled()
    expect((await state()).model.clients.find((item: any) => item.id === client.id).windowId).toBe(second.id)
    await openMenu('Unlock Window')
    expect(await application.evaluate(() => (globalThis as any).lockMenu.items.find((item: any) => item.label === 'Close Window').enabled)).toBe(false)
    await menuAction('Unlock Window')
    await expect(close).toBeEnabled()
    await rpc('select-window', { client: client.id, window: window.id })
    await expect(tab).toHaveAttribute('data-selected', 'true')
    await runCommand('lock-window')
    await expect(prompt()).toHaveCount(0)
    await expect(tab).toHaveAttribute('data-locked', 'true')
    let lock = tab.getByRole('img', { name: 'Locked', exact: true })
    await expect(lock).toBeVisible()
    let labelBounds = (await tab.getByText(/locked-window/).boundingBox())!, lockBounds = (await lock.boundingBox())!
    expect(lockBounds.x).toBeGreaterThanOrEqual(labelBounds.x + labelBounds.width)
    await chrome.screenshot({ path: info.outputPath('window-lock-after-title.png') })
    await expect(close).toBeDisabled()
    await expect(rpc('kill-window', { window: window.id, confirm: true })).rejects.toThrow('Window is locked')
    await expect(rpc('kill-pane', { pane: window.panes[0].id, confirm: true })).rejects.toThrow('Window is locked')
    await expect(rpc('kill-session', { session: session.id, confirm: true })).rejects.toThrow('Session contains a locked window')
    await closeShortcut('Q')
    await closeShortcut('q')
    await sendNativeKeys(application, [{ keyCode: 'w', modifiers: ['meta'] }])
    await expect(chrome.getByRole('textbox', { name: 'Close window confirmation', exact: true })).toHaveCount(0)
    expect((await windows()).map((item: any) => item.id)).toEqual([window.id, second.id])
    let split = await rpc('split-window', { pane: window.panes[0].id, client: client.id })
    await expect(chrome.locator(`[data-pane-id="${split.id}"]`)).toHaveAttribute('data-focused-pane', 'true')
    await closeShortcut('Q')
    await expect(chrome.getByRole('textbox', { name: 'Close window confirmation', exact: true })).toHaveCount(0)
    expect((await windows())[0].panes).toHaveLength(2)
    await closeShortcut('q')
    await expect.poll(async () => (await windows())[0].panes.map((item: any) => item.id)).toEqual([window.panes[0].id])
    await runCommand('close-window')
    await expect(prompt()).toBeVisible()
    await expect(chrome.getByRole('status').filter({ hasText: 'Window is locked' })).toBeVisible()
    await prompt().press('Escape')
    await chrome.getByRole('button', { name: 'Sessions', exact: true }).click()
    let picker = chrome.getByRole('dialog', { name: 'Sessions', exact: true })
    await expect(picker.getByRole('button', { name: 'Close session locked-windows', exact: true })).toBeDisabled()
    await expect(picker.getByRole('button', { name: 'Close window locked-window', exact: true })).toBeDisabled()
    await chrome.screenshot({ path: info.outputPath('locked-windows.png') })
    await picker.getByRole('button', { name: 'Close', exact: true }).click()
    await expect.poll(async () => {
      let saved = JSON.parse(await fs.readFile(path.join(directory, 'state.json'), 'utf8'))
      return saved.sessions.find((item: any) => item.id === session.id).windows[0].locked
    }).toBe(true)
    await runCommand('unlock-window')
    await expect(prompt()).toHaveCount(0)
    await expect(close).toBeEnabled()
    await close.click()
    await expect(tab).toHaveCount(0)
    expect((await windows()).map((item: any) => item.id)).toEqual([second.id])
  } finally {
    await application.evaluate(() => (globalThis as any).restoreLockMenu())
    await chrome.keyboard.press('Escape')
    await rpc('unlock-window', { window: window.id }).catch(() => undefined)
    await rpc('switch-client', { client: client.id, session: client.sessionId })
    await rpc('select-window', { client: client.id, window: client.windowId })
    await rpc('kill-session', { session: session.id, confirm: true })
    await fs.writeFile(path.join(directory, 'config.yaml'), previousConfig)
  }
})

test('slash searches help commands and active shortcuts; Escape clears before closing', async () => {
  await chrome.getByRole('button', { name: 'Help', exact: true }).click()
  let help = chrome.getByRole('dialog', { name: 'Help', exact: true })
  await expect(help).toBeVisible(); await help.getByRole('button', { name: 'Close', exact: true }).focus(); await chrome.keyboard.press('/')
  let search = help.getByRole('textbox', { name: 'Search help', exact: true }); await expect(search).toBeFocused()
  await search.fill('plugins')
  await expect(help.getByText('Cmd+Alt+D', { exact: true })).toBeVisible()
  await expect(help.getByText('plugins', { exact: true }).first()).toBeVisible()
  await expect(help.getByText('reload', { exact: true })).toHaveCount(0)
  await chrome.screenshot({ path: path.resolve('artifacts/help-search.png') })
  await search.fill('Ctrl X'); await expect(help.getByText('Ctrl+X then ?', { exact: true })).toBeVisible()
  await search.fill('zzzzunmatched'); await expect(help.getByText('No matching help entries.', { exact: true })).toBeVisible()
  await search.press('Escape'); await expect(help).toBeVisible(); await expect(search).toHaveValue('')
  await chrome.keyboard.press('/'); await expect(search).toBeFocused(); await expect(search).toHaveValue('')
  await search.press('Escape'); await chrome.keyboard.press('Escape'); await expect(help).toHaveCount(0)
  await activate(); await expect.poll(nativeVisible).toBe(true)
})

test('profile icon has no visible label and opens details for the selected pane', async () => {
  let current = await state(), client = current.model.clients.find((item: { id: string }) => item.id === current.clientId)!
  let session = current.model.sessions.find((item: { id: string }) => item.id === client.sessionId)!
  let window = session.windows.find((item: { id: string }) => item.id === client.windowId)!
  let pane = window.panes.find((item: { id: string }) => item.id === client.paneId)!
  let profile = current.model.profiles.find((item: { id: string }) => item.id === pane.profileId)!
  let button = chrome.getByRole('button', { name: `Profile: ${profile.name}`, exact: true })
  await expect(button.locator('span')).toHaveCount(0)
  let panel = await openProfilePanel(profile.name)
  await panel.getByRole('tab', { name: 'Overview', exact: true }).click()
  await expect(panel.getByRole('region', { name: `${profile.name} profile details`, exact: true })).toBeVisible()
  await expect(panel.getByRole('heading', { name: 'Current pane', exact: true })).toHaveCount(0)
  expect((await panel.boundingBox())!.width).toBeGreaterThan(800)
  await expect(panel.locator('[data-profile-tab-icon]')).toHaveCount(4)
  await expect(panel.getByRole('heading')).toHaveText(['Profiles'])
  await chrome.screenshot({ path: path.resolve('artifacts/profile-overview-sections.png') })
  await panel.getByRole('tab', { name: 'Fingerprint', exact: true }).click()
  await panel.getByRole('tab', { name: 'Proxy' }).click()
  await expect(panel.getByRole('heading')).toHaveText(['Current pane connection', 'Proxy for new panes'])
  await chrome.screenshot({ path: path.resolve('artifacts/profile-connection-sections.png') })
  await expect(panel.getByRole('button', { name: 'Connection details', exact: true })).toHaveCount(0)
  let host = panel.getByRole('textbox', { name: 'Host', exact: true })
  let originalHost = await host.inputValue()
  await host.fill('unfinished.proxy.example')
  await panel.getByRole('tab', { name: 'Overview', exact: true }).click()
  await panel.getByRole('tab', { name: 'Fingerprint', exact: true }).click()
  await panel.getByRole('tab', { name: 'Proxy', exact: true }).click()
  await expect(host).toHaveValue('unfinished.proxy.example')
  await panel.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(panel).toHaveCount(0)
  panel = await openProfilePanel(profile.name)
  await expect(panel.getByRole('tab', { name: 'Proxy', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(host).toHaveValue('unfinished.proxy.example')
  await host.fill(originalHost)
  await panel.getByRole('tab', { name: 'Fingerprint', exact: true }).click()
  await panel.getByRole('tab', { name: 'Device' }).click()
  await expect(panel.getByRole('heading')).toHaveText(['Device emulation', 'Screen', 'Language and location', 'New panes', 'Emulation details'])
  await chrome.screenshot({ path: path.resolve('artifacts/profile-device-sections.png') })
})

test('profile Pane settings keeps only the selected pane loaded and reflects saved changes', async () => {
  let current = await state(), client = current.model.clients.find((item: { id: string }) => item.id === current.clientId)!
  let window = current.model.sessions.flatMap((item: any) => item.windows).find((item: any) => item.id === client.windowId)!
  let pane = window.panes.find((item: any) => item.id === client.paneId)!
  let profile = current.model.profiles.find((item: any) => item.id === pane.profileId)!
  let sibling = await rpc('split-window', { pane: pane.id, client: client.id, profile: profile.id, url }) as { id: string }
  let keepAlive = async (paneId: string) => (await state()).model.sessions.flatMap((item: any) => item.windows).flatMap((item: any) => item.panes).find((item: any) => item.id === paneId).keepAlive === true
  try {
    await rpc('wait', { pane: sibling.id, selector: 'h1' })
    await expect.poll(() => application.evaluate(({ BaseWindow }, url) => {
      let window = BaseWindow.getAllWindows().find(window => window.isVisible())!
      return window.contentView.children.filter(view => 'webContents' in view && (view as Electron.WebContentsView).webContents.getURL() === url && view.getBounds().width < window.getContentBounds().width * 0.6 && view.getBounds().height > 300).length
    }, url)).toBe(2)
    await rpc('select-pane', { pane: pane.id, client: client.id })
    await rpc('focus-page', { client: client.id })
    await expect.poll(() => application.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())).toBe(url)
    let panel = await openProfilePanel(profile.name)
    await panel.getByRole('tab', { name: 'Pane', exact: true }).click()
    let toggle = panel.getByRole('tabpanel', { name: 'Pane settings' }).getByRole('switch', { name: 'Keep Page Loaded', exact: true })
    await expect(toggle).not.toBeChecked()
    await toggle.check()
    await expect.poll(() => keepAlive(pane.id)).toBe(true)
    expect(await keepAlive(sibling.id)).toBe(false)
    await chrome.screenshot({ path: path.resolve('artifacts/profile-pane-settings.png') })
    await panel.getByRole('button', { name: 'Close', exact: true }).click()
    panel = await openProfilePanel(profile.name)
    await panel.getByRole('tab', { name: 'Pane', exact: true }).click()
    await expect(toggle).toBeChecked()
    await rpc('pane.keep-alive', { pane: pane.id, enabled: false })
    await expect(toggle).not.toBeChecked()
    await toggle.check()
    await expect.poll(() => keepAlive(pane.id)).toBe(true)
    await panel.getByRole('button', { name: 'Close', exact: true }).click()
    await rpc('select-pane', { pane: sibling.id, client: client.id })
    panel = await openProfilePanel(profile.name)
    await panel.getByRole('tab', { name: 'Pane', exact: true }).click()
    await expect(toggle).not.toBeChecked()
    await toggle.check()
    await expect.poll(() => keepAlive(sibling.id)).toBe(true)
    expect(await keepAlive(pane.id)).toBe(true)
    await toggle.uncheck()
    await expect.poll(() => keepAlive(sibling.id)).toBe(false)
    expect(await keepAlive(pane.id)).toBe(true)
  } finally {
    await chrome.keyboard.press('Escape')
    await rpc('pane.keep-alive', { pane: pane.id, enabled: false })
    await rpc('kill-pane', { pane: sibling.id, confirm: true })
  }
})

test('profile settings keep split pages attached without changing their viewports', async () => {
  let current = await state(), client = current.model.clients.find((item: any) => item.id === current.clientId)!
  let original = client.paneId, siblings: string[] = []
  let nativeBounds = () => application.evaluate(({ BaseWindow }, url) => BaseWindow.getAllWindows().filter(window => window.isVisible()).flatMap(window => window.contentView.children.flatMap(view => 'webContents' in view && (view as Electron.WebContentsView).webContents.getURL().startsWith(`${url}/profile-split`) ? [view.getBounds()] : [])), url)
  let paneBounds = () => chrome.locator('[data-pane-content]').evaluateAll(elements => elements.map(element => { let { x, y, width, height } = element.getBoundingClientRect(); return { x, y, width, height } }))
  try {
    await rpc('navigate', { pane: original, url: `${url}/profile-split-0` })
    let right = await rpc('split-window', { pane: original, client: client.id, url: `${url}/profile-split-2` }) as { id: string }
    siblings.push(right.id)
    for (let [pane, suffix] of [[original, '1'], [right.id, '3']]) {
      let sibling = await rpc('split-window', { pane, client: client.id, url: `${url}/profile-split-${suffix}` }) as { id: string }
      siblings.push(sibling.id)
    }
    await rpc('select-pane', { pane: original, client: client.id })
    await expect.poll(async () => (await nativeBounds()).length).toBe(4)
    let before = await paneBounds()
    await expect.poll(async () => (await nativeBounds()).map(bounds => bounds.width)).toEqual(before.map(bounds => Math.round(bounds.width)))
    for (let pane of [original, ...siblings]) {
      await rpc('eval', { pane, expression: 'window.scrollTo(0, 180)' })
      await rpc('wait', { pane, expression: 'scrollY === 180', timeout: 5000 })
    }
    let viewports = await Promise.all([original, ...siblings].map(pane => rpc('eval', { pane, expression: '({ width: innerWidth, height: innerHeight, scrollX, scrollY })' })))
    let profile = current.model.profiles.find((item: any) => item.id === current.model.sessions.flatMap((session: any) => session.windows).flatMap((window: any) => window.panes).find((pane: any) => pane.id === original).profileId)!
    let panel = await openProfilePanel(profile.name)
    await expect.poll(async () => (await nativeBounds()).map(bounds => bounds.width)).toEqual(before.map(bounds => Math.round(bounds.width)))
    await expect.poll(paneBounds).toEqual(before)
    let windowInfo = JSON.parse((await promisify(execFile)('/usr/bin/osascript', ['-l', 'JavaScript', '-e', `ObjC.import('CoreGraphics'); JSON.stringify(ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1, 0))).find(window => window.kCGWindowOwnerPID === ${application.process().pid} && window.kCGWindowLayer === 0));`])).stdout)
    let screenshotPath = test.info().outputPath('profile-split-pages.png')
    await expect(async () => {
      await promisify(execFile)('/usr/sbin/screencapture', ['-x', '-o', '-l', String(windowInfo.kCGWindowNumber), screenshotPath])
      let colors = await application.evaluate(({ BaseWindow, nativeImage }, { screenshotPath, before, windowBounds }) => {
        let image = nativeImage.createFromPath(screenshotPath), size = image.getSize(), pixels = image.toBitmap(), scale = size.width / windowBounds.Width
        let origin = BaseWindow.getAllWindows().find(window => window.isVisible())!.getContentBounds()
        return before.map(bounds => [8, bounds.width - 8].map(x => {
          let offset = (Math.floor((origin.y + bounds.y + bounds.height - 8 - windowBounds.Y) * scale) * size.width + Math.floor((origin.x + bounds.x + x - windowBounds.X) * scale)) * 4
          return [pixels[offset + 2], pixels[offset + 1], pixels[offset]]
        }))
      }, { screenshotPath, before, windowBounds: windowInfo.kCGWindowBounds })
      // The dialog shade dims both the full-width page and its fixed right edge.
      for (let [left, right] of colors) {
        for (let [channel, expected] of [18, 31, 46].entries()) expect(Math.abs(left[channel] - expected)).toBeLessThanOrEqual(2)
        for (let [channel, expected] of [39, 73, 54].entries()) expect(Math.abs(right[channel] - expected)).toBeLessThanOrEqual(2)
      }
    }).toPass({ timeout: 10000 })
    await expect(panel.getByRole('tab', { name: 'Overview', exact: true })).toBeVisible()
    await panel.getByRole('tab', { name: 'Pane', exact: true }).click()
    await expect(panel.getByRole('switch', { name: 'Keep Page Loaded', exact: true })).toBeVisible()
    expect(await Promise.all([original, ...siblings].map(pane => rpc('eval', { pane, expression: '({ width: innerWidth, height: innerHeight, scrollX, scrollY })' })))).toEqual(viewports)
    await panel.getByRole('button', { name: 'Close', exact: true }).click()
    await expect.poll(async () => (await nativeBounds()).map(bounds => bounds.width)).toEqual(before.map(bounds => Math.round(bounds.width)))
    await expect.poll(paneBounds).toEqual(before)
  } finally {
    await chrome.keyboard.press('Escape')
    for (let pane of siblings.reverse()) await rpc('kill-pane', { pane, confirm: true })
    await rpc('select-pane', { pane: original, client: client.id })
    await rpc('navigate', { pane: original, url })
  }
})

test('prefix split shortcuts reveal new panes while the current pane is zoomed', async () => {
  let current = await state(), client = current.model.clients.find((item: any) => item.id === current.clientId)!
  let originalConfig = await fs.readFile(path.join(directory, 'config.yaml'), 'utf8'), config = parse(originalConfig)
  let original = client.paneId, created: string[] = []
  let selected = async () => (await state()).model.clients.find((item: any) => item.id === client.id)!
  try {
    config.keyboard.prefixBindings = { ...config.keyboard.prefixBindings, v: 'split-right', s: 'split-down' }
    await fs.writeFile(path.join(directory, 'config.yaml'), stringify(config))
    await expect.poll(async () => (await state()).keyboard.prefixBindings.v).toBe('split-right')
    for (let [key, axis] of [['v', 'horizontal'], ['s', 'vertical']]) {
      await rpc('select-pane', { pane: original, client: client.id })
      await rpc('toggle-pane-zoom', { client: client.id })
      await expect(chrome.locator('[data-pane-id]')).toHaveCount(1)
      await activate(); await rpc('focus-page', { client: client.id })
      await sendNativeKeys(application, [{ keyCode: 'x', modifiers: ['control'] }, { keyCode: key }])
      await expect.poll(async () => (await selected()).paneId).not.toBe(original)
      let pane = (await selected()).paneId
      created.push(pane)
      await expect(chrome.locator(`[data-pane-id="${pane}"]`)).toBeVisible()
      await expect(chrome.locator('[data-pane-id]')).toHaveCount(created.length + 1)
      expect((await selected()).zoomedPaneId).toBeNull()
      let layout = (await state()).model.sessions.flatMap((session: any) => session.windows).find((window: any) => window.id === client.windowId).layout
      let split = key === 'v' ? layout : layout.first
      expect(split).toMatchObject({ kind: 'split', axis })
      let address = chrome.locator(`[data-pane-id="${pane}"]`).getByRole('textbox', { name: 'URL or search', exact: true })
      await expect(address).toBeFocused()
      await address.fill(`${url}/shortcut-${key}`); await address.press('Enter')
      await expect.poll(() => application.context().pages().some(page => page.url() === `${url}/shortcut-${key}`)).toBe(true)
      await expect(application.context().pages().find(page => page.url() === `${url}/shortcut-${key}`)!.locator('h1')).toBeVisible()
    }
  } finally {
    await fs.writeFile(path.join(directory, 'config.yaml'), originalConfig)
    await expect.poll(async () => (await state()).keyboard.prefixBindings.v).toBeUndefined()
    await chrome.keyboard.press('Escape')
    for (let pane of created.reverse()) await rpc('kill-pane', { pane, confirm: true })
    await rpc('select-pane', { pane: original, client: client.id })
    if ((await selected()).zoomedPaneId) await rpc('toggle-pane-zoom', { client: client.id })
  }
})

test('profile settings create and manage profiles beside the selector', async () => {
  let current = await state(), client = current.model.clients.find((item: { id: string }) => item.id === current.clientId)!
  let session = current.model.sessions.find((item: { id: string }) => item.id === client.sessionId)!
  let pane = session.windows.flatMap((item: { panes: { id: string; profileId: string }[] }) => item.panes).find((item: { id: string }) => item.id === client.paneId)!
  let profile = current.model.profiles.find((item: { id: string }) => item.id === pane.profileId)!
  let panel = await openProfilePanel(profile.name)
  await panel.getByRole('tab', { name: 'Overview', exact: true }).click()
  let select = panel.getByRole('combobox', { name: 'Default profile for this session' })
  await expect(panel.getByRole('button', { name: 'New profile', exact: true })).toHaveCount(0)
  let manage = panel.getByRole('button', { name: 'Manage profiles', exact: true })
  await expect(manage.locator('svg')).toHaveAttribute('viewBox', '0 0 24 24')
  await expect(manage.locator('circle')).toHaveCount(1)
  let selectBounds = (await select.boundingBox())!, buttonBounds = (await manage.boundingBox())!, iconBounds = (await manage.locator('svg').boundingBox())!
  let paneSelectBounds = (await panel.getByRole('combobox', { name: 'Profile for this pane', exact: true }).boundingBox())!
  expect(Math.abs(paneSelectBounds.width - selectBounds.width)).toBeLessThan(0.5)
  expect(Math.abs(paneSelectBounds.x - selectBounds.x)).toBeLessThan(0.5)
  expect(paneSelectBounds.y - selectBounds.y - selectBounds.height).toBeGreaterThanOrEqual(24)
  expect(buttonBounds.x + buttonBounds.width - selectBounds.x).toBeLessThanOrEqual(440)
  expect(Math.abs(iconBounds.x + iconBounds.width / 2 - buttonBounds.x - buttonBounds.width / 2)).toBeLessThan(0.5)
  expect(Math.abs(iconBounds.y + iconBounds.height / 2 - buttonBounds.y - buttonBounds.height / 2)).toBeLessThan(0.5)
  expect(await select.evaluate(element => Number.parseFloat(getComputedStyle(element).paddingRight))).toBeGreaterThanOrEqual(32)
  await manage.click()
  let manager = panel.getByRole('group', { name: 'Manage profiles', exact: true })
  await manager.getByRole('button', { name: 'New profile', exact: true }).click()
  let form = panel.getByRole('form', { name: 'Create profile' })
  await expect(form.getByRole('textbox')).toBeFocused()
  expect((await form.getByRole('textbox').boundingBox())!.width).toBeLessThanOrEqual(440)
  await form.getByRole('textbox').fill('   ')
  await expect(form.getByRole('button', { name: 'Create profile', exact: true })).toBeDisabled()
  await form.getByRole('textbox').fill(profile.name)
  await form.getByRole('button', { name: 'Create profile', exact: true }).click()
  await expect(chrome.getByText('Profile name already exists', { exact: true })).toBeVisible()
  await form.getByRole('textbox').fill('Settings-created profile')
  await form.getByRole('button', { name: 'Create profile', exact: true }).click()
  await expect(form).toHaveCount(0)
  await expect(chrome.getByText('Profile name already exists', { exact: true })).toHaveCount(0)
  let created = (await state()).model.profiles.find((item: { name: string }) => item.name === 'Settings-created profile')!
  await expect(select).toHaveValue(created.id)
  await expect(manage).toHaveAttribute('aria-expanded', 'true')
  await expect(manager.getByRole('button', { name: 'Delete profile default', exact: true })).toBeDisabled()
  await expect(manager.getByRole('button', { name: `Delete profile ${profile.name}`, exact: true })).toBeDisabled()
  await manager.getByRole('button', { name: 'Delete profile Settings-created profile', exact: true }).click()
  let confirm = manager.getByRole('alertdialog', { name: 'Delete profile Settings-created profile?' })
  await confirm.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(select.getByRole('option', { name: 'Settings-created profile', exact: true })).toHaveCount(1)
  await manager.getByRole('button', { name: 'Delete profile Settings-created profile', exact: true }).click()
  await confirm.getByRole('button', { name: 'Delete profile', exact: true }).click()
  await expect(select.getByRole('option', { name: 'Settings-created profile', exact: true })).toHaveCount(0)
  await expect(select).toHaveValue('profile_default')
  await expect.poll(async () => JSON.parse(await fs.readFile(path.join(directory, 'state.json'), 'utf8')).profiles.some((item: { id: string }) => item.id === created.id)).toBe(false)
  await chrome.screenshot({ path: path.resolve('artifacts/profile-management.png') })
  await manage.click()
  await expect(manager).toHaveCount(0)
  await expect(panel.getByRole('button', { name: 'New profile', exact: true })).toHaveCount(0)
  await select.selectOption(session.defaultProfileId)
  let originalBounds = await application.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().find(window => window.isVisible())!.getBounds())
  try {
    await application.evaluate(({ BaseWindow }, bounds) => BaseWindow.getAllWindows().find(window => window.isVisible())!.setBounds({ ...bounds, width: 640, height: 800 }), originalBounds)
    await expect.poll(() => chrome.evaluate(() => innerWidth)).toBe(640)
    await expect(manage).toBeVisible()
    let narrowPanel = (await panel.boundingBox())!, narrowButton = (await manage.boundingBox())!, narrowSelect = (await select.boundingBox())!
    expect(narrowSelect.x).toBeGreaterThan(narrowPanel.x)
    expect(narrowButton.x + narrowButton.width).toBeLessThan(narrowPanel.x + narrowPanel.width)
    await chrome.screenshot({ path: path.resolve('artifacts/profile-overview-narrow.png') })
  } finally {
    await application.evaluate(({ BaseWindow }, bounds) => BaseWindow.getAllWindows().find(window => window.isVisible())!.setBounds(bounds), originalBounds)
    await expect.poll(() => chrome.evaluate(() => innerWidth)).toBe(originalBounds.width)
  }
  await panel.getByRole('button', { name: 'Close', exact: true }).click()
})

test('profile popup renames default and custom profiles without changing pane identity', async () => {
  let current = await state(), client = current.model.clients.find((item: { id: string }) => item.id === current.clientId)!
  let session = current.model.sessions.find((item: { id: string }) => item.id === client.sessionId)!
  let window = session.windows.find((item: { id: string }) => item.id === client.windowId)!
  let pane = window.panes.find((item: { id: string }) => item.id === client.paneId)!
  let profile = current.model.profiles.find((item: { id: string }) => item.id === pane.profileId)!
  let other = current.model.profiles.find((item: { id: string }) => item.id !== profile.id)!
  let customPane: { id: string } | undefined
  try {
    for (let [index, selected] of [profile, other].entries()) {
      if (index) customPane = await rpc('split-window', { pane: pane.id, profile: selected.id, client: client.id, url }) as { id: string }
      let selectedPane = customPane ?? pane
      let identity = await rpc('eval', { pane: selectedPane.id, expression: 'window.profileRenameIdentity ??= Math.random()' })
      let panel = await openProfilePanel(selected.name)
      await panel.getByRole('tab', { name: 'Overview', exact: true }).click()
      let rename = panel.getByRole('button', { name: 'Edit profile name', exact: true })
      let input = panel.getByRole('textbox', { name: 'Profile name', exact: true })
      await expect(panel.getByRole('button', { name: 'Rename', exact: true })).toHaveCount(0)
      await expect(rename).toHaveText(selected.name)
      await rename.hover(); await expect(rename).toHaveCSS('cursor', 'text')
      await rename.click(); await expect(input).toBeFocused(); await expect(input).toHaveValue(selected.name)
      await input.fill('discarded'); await input.press('Escape')
      await expect(panel).toBeVisible(); await expect(input).toHaveCount(0); await expect(rename).toBeFocused()
      await rename.click(); await input.fill('also discarded'); await panel.getByRole('button', { name: 'Cancel', exact: true }).click()
      await expect(input).toHaveCount(0)
      await rename.click(); await input.fill('   '); await expect(panel.getByRole('button', { name: 'Save', exact: true })).toBeDisabled()
      await input.press('Enter'); await expect(input).toBeVisible()
      await input.fill(index ? profile.name : other.name); await input.press('Enter')
      await expect(chrome.getByText('Profile name already exists', { exact: true })).toBeVisible()
      await expect(input).toBeEnabled(); await expect(input).toBeVisible()
      let name = `Renamed ${selected.name}`
      await input.fill(`  ${name}  `)
      await chrome.screenshot({ path: path.resolve(`artifacts/profile-rename-editor-${index}.png`) })
      if (index) await panel.getByRole('button', { name: 'Save', exact: true }).click()
      else await input.press('Enter')
      await expect(input).toHaveCount(0)
      await expect(panel.getByRole('region', { name: `${name} profile details`, exact: true })).toBeVisible()
      await expect(panel.getByRole('combobox', { name: 'Default profile for this session' }).getByRole('option', { name, exact: true })).toHaveAttribute('value', selected.id)
      await expect.poll(async () => JSON.parse(await fs.readFile(path.join(directory, 'state.json'), 'utf8')).profiles.find((item: { id: string }) => item.id === selected.id)?.name).toBe(name)
      await chrome.screenshot({ path: path.resolve(`artifacts/profile-renamed-${index}.png`) })
      await panel.getByRole('button', { name: 'Close', exact: true }).click()
      await expect(chrome.locator(`[data-pane-id="${selectedPane.id}"]`).getByRole('button', { name: `Profile: ${name}`, exact: true })).toBeVisible()
      expect(await rpc('eval', { pane: selectedPane.id, expression: 'window.profileRenameIdentity' })).toBe(identity)
      await expect.poll(async () => (await rpc('list-panes', { window: window.id }) as { id: string; profileId: string }[]).find(item => item.id === selectedPane.id)?.profileId).toBe(selected.id)
      panel = await openProfilePanel(name)
      await rename.press('Enter'); await expect(input).toHaveValue(name)
      await input.press('Escape'); await panel.getByRole('button', { name: 'Close', exact: true }).click()
      await rpc('profile.rename', { profile: selected.id, name: selected.name })
    }
  } finally {
    await chrome.keyboard.press('Escape')
    await rpc('profile.rename', { profile: profile.id, name: profile.name })
    await rpc('profile.rename', { profile: other.id, name: other.name })
    if (customPane) await rpc('kill-pane', { pane: customPane.id, confirm: true })
  }
})

test('pane address shows profile controls for both default and custom profiles', async () => {
  let current = await state(), client = current.model.clients.find((item: { id: string }) => item.id === current.clientId)!
  let session = current.model.sessions.find((item: { id: string }) => item.id === client.sessionId)!
  let defaultProfile = current.model.profiles.find((item: { id: string }) => item.id === session.defaultProfileId)!
  await expect(chrome.locator(`[data-pane-id="${client.paneId}"]`).getByRole('button', { name: `Profile: ${defaultProfile.name}`, exact: true })).toBeVisible()
  await expect(chrome.getByRole('contentinfo', { name: 'Browser status' }).getByRole('button', { name: /^Profile:/ })).toHaveCount(0)
  let customProfile = current.model.profiles.find((item: { id: string }) => item.id !== session.defaultProfileId)!
  let pane = await rpc('split-window', { pane: client.paneId, profile: customProfile.id, client: client.id, url })
  let route = chrome.getByRole('button', { name: `Profile: ${customProfile.name}`, exact: true })
  try {
    await expect(route).toBeVisible()
    await expect(route.locator(':scope > svg')).toHaveCount(1)
    await expect(route.locator('[data-profile-avatar]')).toHaveCount(1)
    await expect(route.locator('[data-profile-route-icon]')).toHaveCount(0)
    await rpc('profile.device.set', { pane: (pane as { id: string }).id, profile: customProfile.id, device: { preset: 'iphone-15-pro', orientation: 'portrait', locale: 'en-US', timezone: 'UTC' } })
    await expect(route.locator('[data-profile-route-icon="device"]')).toHaveCount(1)
  } finally {
    await rpc('kill-pane', { pane: (pane as { id: string }).id, confirm: true })
  }
})

test('proxy host picker filters SOCKS5 providers by location', async () => {
  let current = await state(), profile = current.model.profiles[0]
  let panel = await openProfilePanel(profile.name)
  await panel.getByRole('tab', { name: 'Fingerprint', exact: true }).click()
  await panel.getByRole('tab', { name: 'Proxy' }).click()
  await panel.getByLabel('Protocol', { exact: true }).selectOption('socks5')
  await panel.getByLabel('Host', { exact: true }).click()
  let picker = panel.getByRole('dialog', { name: 'Proxy providers', exact: true })
  await expect(picker).toBeVisible()
  await picker.locator('header').getByRole('button', { name: 'Back to proxy settings' }).click()
  await expect(picker).toHaveCount(0)
  await expect(panel.getByRole('tab', { name: 'Proxy' })).toHaveAttribute('aria-selected', 'true')
  await expect(panel.getByLabel('Protocol', { exact: true })).toHaveValue('socks5')
  await panel.getByLabel('Host', { exact: true }).click()
  await picker.getByLabel('Host provider').selectOption('bmux.nordvpn/nordvpn')
  await expect(picker.getByRole('region', { name: 'Europe', exact: true })).toBeVisible()
  await expect(picker.getByRole('region', { name: 'North America', exact: true })).toBeVisible()
  await chrome.screenshot({ path: path.resolve('artifacts/proxy-provider-picker.png') })
  await picker.getByLabel('Search proxy locations').fill('amsterdam')
  await expect(picker.getByRole('region', { name: 'North America', exact: true })).toHaveCount(0)
  await picker.getByRole('button', { name: /Amsterdam, Netherlands/ }).click()
  await expect(picker).toHaveCount(0)
  await expect(panel.getByLabel('Region', { exact: true })).toHaveValue('amsterdam.nl.socks.nordhold.net')
  await expect(panel).toContainText('Uses SOCKS5 proxy on port 1080')
})

test('saved proxy settings and credentials are shared across panes and profiles', async () => {
  let current = await state(), client = current.model.clients.find((item: { id: string }) => item.id === current.clientId)
  // Other proxy cases deliberately retain unfinished provider drafts.
  let profile = await rpc('profile.create', { name: 'Saved proxy fixture' }) as { id: string; name: string }
  await rpc('profile.proxy.set', { profile: profile.id, protocol: 'http', host: '127.0.0.1', port: proxy.port, authenticated: true, username: 'fixture-user', password: 'fixture-password' })
  let other = await rpc('profile.create', { name: 'Shared proxy fixture' }) as { id: string; name: string }
  let pane = await rpc('split-window', { pane: client.paneId, profile: profile.id, client: client.id }) as { id: string }
  try {
    await rpc('select-pane', { pane: pane.id, client: client.id, focus: false })
    let panel = await openProfilePanel(profile.name)
    await panel.getByRole('tab', { name: 'Fingerprint', exact: true }).click()
    await panel.getByRole('tab', { name: 'Proxy' }).click()
    await expect(panel.getByLabel('Host', { exact: true })).toHaveValue('127.0.0.1')
    await expect(panel.getByLabel('Username', { exact: true })).toHaveValue('fixture-user')
    await panel.getByRole('button', { name: 'Close', exact: true }).click()
    await rpc('pane.profile.set', { pane: pane.id, profile: other.id })
    await rpc('navigate', { pane: pane.id, url })
    await chrome.getByRole('button', { name: `Profile: ${other.name}`, exact: true }).click()
    await expect(panel.getByRole('region', { name: `${other.name} profile details`, exact: true })).toBeVisible()
    await panel.getByRole('tab', { name: 'Fingerprint', exact: true }).click()
    await panel.getByRole('tab', { name: 'Proxy' }).click()
    await panel.getByLabel('Saved proxies', { exact: true }).selectOption((await state()).model.profiles.find((item: { id: string }) => item.id === profile.id).connectionId)
    await expect(panel.getByLabel('Host', { exact: true })).toHaveValue('127.0.0.1')
    await expect(panel.getByLabel('Username', { exact: true })).toHaveValue('fixture-user')
    await expect(panel.getByLabel('Password', { exact: true })).toHaveValue('')
    await panel.getByLabel('Username', { exact: true }).fill('')
    await panel.getByRole('switch', { name: 'Use for new panes', exact: true }).click()
    await expect(panel.getByRole('switch', { name: 'Use for new panes', exact: true })).toBeChecked()
    await expect(panel.getByLabel('Username', { exact: true })).toHaveValue('')
    await expect(panel.getByLabel('Saved proxies', { exact: true }).locator('option').filter({ hasText: `http://127.0.0.1:${proxy.port}` })).toHaveCount(1)
    await panel.getByRole('button', { name: 'Test connection', exact: true }).click()
    await expect(panel.getByRole('status')).toHaveText('Exit IP203.0.113.9')
    await expect.poll(async () => (await state()).model.profiles.find((item: { id: string }) => item.id === other.id)?.proxy?.host).toBe('127.0.0.1')
    await panel.getByRole('button', { name: 'Close', exact: true }).click()
    let before = proxyRequests
    let next = await rpc('split-window', { pane: pane.id, profile: other.id, url }) as { id: string }
    await rpc('wait', { pane: next.id, expression: "document.querySelector('h1')?.textContent === 'Command search fixture'" })
    await expect.poll(() => proxyRequests).toBeGreaterThan(before)
    await rpc('kill-pane', { pane: next.id, confirm: true })
    let result = await rpc('profile.proxy.test', { profile: other.id }) as { ip: string }
    expect(result.ip).toBe('203.0.113.9')
  } finally {
    await rpc('profile.proxy.clear', { profile: profile.id })
    await rpc('profile.proxy.clear', { profile: other.id })
    await rpc('kill-pane', { pane: pane.id, confirm: true })
  }
})

test('changing the current pane connection leaves the default and other panes unchanged', async ({}, info) => {
  let current = await state(), client = current.model.clients.find((item: { id: string }) => item.id === current.clientId)!
  let profile = await rpc('profile.create', { name: 'Current pane proxy fixture' }) as { id: string; name: string }
  let pane = await rpc('split-window', { pane: client.paneId, profile: profile.id, client: client.id, url }) as { id: string }
  let sibling = await rpc('split-window', { pane: pane.id, profile: profile.id, client: client.id, url }) as { id: string }
  try {
    await rpc('wait', { pane: pane.id, expression: "document.querySelector('h1')?.textContent === 'Command search fixture'" })
    await rpc('wait', { pane: sibling.id, expression: "document.querySelector('h1')?.textContent === 'Command search fixture'" })
    await rpc('eval', { pane: pane.id, expression: "document.cookie = 'pane_connection=retained; path=/'" })
    await rpc('select-pane', { pane: pane.id, client: client.id, focus: true })
    await expect.poll(async () => (await state()).model.clients.find((item: any) => item.id === client.id)?.paneId).toBe(pane.id)
    let panel = await openProfilePanel(profile.name)
    await panel.getByRole('tab', { name: 'Fingerprint', exact: true }).click()
    await panel.getByRole('tab', { name: 'Proxy' }).click()
    await panel.getByLabel('Protocol', { exact: true }).selectOption('http')
    await panel.getByLabel('Host', { exact: true }).fill('127.0.0.1')
    await panel.getByLabel('Port', { exact: true }).fill(String(proxy.port))
    await panel.getByLabel('Username', { exact: true }).fill('fixture-user')
    await panel.getByLabel('Password', { exact: true }).fill('fixture-password')
    expect((await state()).model.clients.find((item: any) => item.id === client.id)?.paneId).toBe(pane.id)
    await panel.getByRole('button', { name: 'Change current pane connection', exact: true }).click()
    await expect.poll(async () => (await state()).model.sessions.flatMap((item: any) => item.windows.flatMap((window: any) => window.panes)).find((item: any) => item.id === pane.id)?.connectionId).toBeTruthy()
    await rpc('wait', { pane: pane.id, expression: "document.querySelector('h1')?.textContent === 'Command search fixture'" })
    expect(await rpc('eval', { pane: pane.id, expression: "document.cookie.includes('pane_connection=retained')" })).toBe(true)
    let updated = await state(), saved = updated.model.profiles.find((item: any) => item.id === profile.id)
    expect(saved.proxy).toBeUndefined()
    expect(saved.connectionId).toBeUndefined()
    expect(updated.model.sessions.flatMap((item: any) => item.windows.flatMap((window: any) => window.panes)).find((item: any) => item.id === sibling.id).connectionId).toBeUndefined()
    await expect(panel.getByRole('switch', { name: 'Use for new panes', exact: true })).not.toBeChecked()
    await expect(panel).toContainText(`http://127.0.0.1:${proxy.port}`)
    await chrome.screenshot({ path: path.resolve('artifacts/current-pane-proxy.png') })
  } catch (error) {
    let current = await state()
    await info.attach('proxy-switch-state', { body: JSON.stringify({ client: current.model.clients.find((item: any) => item.id === client.id), panes: current.model.sessions.flatMap((item: any) => item.windows.flatMap((window: any) => window.panes)).filter((item: any) => [pane.id, sibling.id].includes(item.id)), status: await chrome.getByRole('status').allTextContents() }), contentType: 'application/json' })
    await info.attach('proxy-switch-ui', { body: await chrome.screenshot(), contentType: 'image/png' })
    throw error
  } finally {
    await rpc('kill-pane', { pane: sibling.id, confirm: true })
    await rpc('kill-pane', { pane: pane.id, confirm: true })
  }
})

test('proxy toggle keeps testing available after errors and while changing the default', async () => {
  let current = await state(), client = current.model.clients.find((item: { id: string }) => item.id === current.clientId)!
  let profile = await rpc('profile.create', { name: 'Proxy toggle fixture' }) as { id: string; name: string }
  let pane = await rpc('split-window', { pane: client.paneId, profile: profile.id, client: client.id }) as { id: string }
  try {
    await rpc('select-pane', { pane: pane.id, client: client.id, focus: false })
    let panel = await openProfilePanel(profile.name)
    await panel.getByRole('tab', { name: 'Fingerprint', exact: true }).click()
    await panel.getByRole('tab', { name: 'Proxy' }).click()
    await panel.getByLabel('Protocol', { exact: true }).selectOption('http')
    await panel.getByLabel('Host', { exact: true }).fill('127.0.0.1')
    await panel.getByLabel('Port', { exact: true }).fill(String(proxy.port))
    let toggle = panel.getByRole('switch', { name: 'Use for new panes', exact: true })
    let testConnection = panel.getByRole('button', { name: 'Test connection', exact: true })
    // A rejected save must leave both controls usable.
    await toggle.click()
    await expect(chrome.getByRole('status')).toContainText('Proxy username and password are required')
    await expect(toggle).not.toBeChecked()
    await expect(toggle).toBeEnabled()
    await expect(testConnection).toBeEnabled()
    await panel.getByLabel('Username', { exact: true }).fill('fixture-user')
    await panel.getByLabel('Password', { exact: true }).fill('wrong-password')
    await toggle.click()
    await expect(toggle).toBeChecked()
    await testConnection.click()
    await expect(chrome.getByRole('status')).toContainText('Proxy authentication failed')
    await expect(testConnection).toBeEnabled()
    await panel.getByLabel('Password', { exact: true }).fill('fixture-password')
    await testConnection.click()
    await expect(panel.getByRole('status')).toHaveText('Exit IP203.0.113.9')
    await expect(chrome.getByRole('status').filter({ hasText: 'Proxy authentication failed' })).toHaveCount(0)
    await toggle.click()
    await expect(toggle).toBeChecked()
    await expect(panel.getByLabel('Password', { exact: true })).toHaveValue('')
    await expect(testConnection).toBeEnabled()
    let connectionId = (await state()).model.profiles.find((item: { id: string }) => item.id === profile.id).connectionId
    holdProxyTest = true
    await testConnection.click()
    await expect.poll(() => !!pendingProxyTest).toBe(true)
    await expect(testConnection).toHaveText('Testing…')
    await expect(toggle).toBeEnabled()
    await toggle.click()
    await expect.poll(async () => (await state()).model.profiles.find((item: { id: string }) => item.id === profile.id).proxy).toBeUndefined()
    await expect(panel.getByLabel('Host', { exact: true })).toHaveValue('127.0.0.1')
    await expect(panel.getByLabel('Username', { exact: true })).toHaveValue('fixture-user')
    holdProxyTest = false; pendingProxyTest!(); pendingProxyTest = undefined
    await expect(testConnection).toBeEnabled()
    await expect(panel.getByRole('status')).toHaveText('Exit IP203.0.113.9')
    await testConnection.click()
    await expect(testConnection).toBeEnabled()
    await expect(panel.getByRole('status')).toHaveText('Exit IP203.0.113.9')
    await expect(toggle).not.toBeChecked()
    await toggle.click()
    await expect(toggle).toBeChecked()
    expect((await state()).model.profiles.find((item: { id: string }) => item.id === profile.id).connectionId).toBe(connectionId)
    await chrome.screenshot({ path: path.resolve('artifacts/proxy-toggle.png') })
  } finally {
    holdProxyTest = false; pendingProxyTest?.(); pendingProxyTest = undefined
    await rpc('profile.proxy.clear', { profile: profile.id })
    await rpc('kill-pane', { pane: pane.id, confirm: true })
  }
})

test('profile proxy settings route, test, and restore the selected profile connection', async () => {
  let current = await state(), profile = current.model.profiles[0]
  let panel = await openProfilePanel(profile.name)
  await panel.getByRole('tab', { name: 'Fingerprint', exact: true }).click()
  await panel.getByRole('tab', { name: 'Proxy' }).click()
  await panel.getByLabel('Provider', { exact: true }).selectOption('bmux.nordvpn/nordvpn')
  await expect(panel.getByLabel('Region', { exact: true })).toBeVisible()
  await panel.getByLabel('Region', { exact: true }).selectOption('sg651.proxy.nordvpn.com')
  await expect(panel).toContainText('Uses HTTPS proxy on port 89')
  await panel.getByLabel('Provider', { exact: true }).selectOption('custom')
  await expect(panel.getByLabel('Protocol', { exact: true })).toHaveValue('https')
  await expect(panel.getByLabel('Host', { exact: true })).toHaveValue('sg651.proxy.nordvpn.com')
  await expect(panel.getByLabel('Port', { exact: true })).toHaveValue('89')
  await panel.getByLabel('Provider', { exact: true }).selectOption('bmux.nordvpn/nordvpn')
  await panel.getByLabel('Region', { exact: true }).selectOption('amsterdam.nl.socks.nordhold.net')
  await expect(panel).toContainText('Uses SOCKS5 proxy on port 1080')
  await expect(panel.getByLabel('Host', { exact: true })).toHaveCount(0)
  await panel.getByLabel('Provider', { exact: true }).selectOption('custom')
  await panel.getByLabel('Protocol', { exact: true }).selectOption('http')
  await panel.getByLabel('Host', { exact: true }).fill('127.0.0.1')
  await panel.getByLabel('Port', { exact: true }).fill(String(proxy.port))
  await panel.getByLabel('Username', { exact: true }).fill('fixture-user')
  await panel.getByLabel('Password', { exact: true }).fill('fixture-password')
  await panel.getByRole('button', { name: 'Test connection', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Exit IP203.0.113.9')
  expect((await state()).model.profiles[0].proxy).toBeUndefined()
  let before = proxyRequests
  await panel.getByRole('switch', { name: 'Use for new panes', exact: true }).click()
  await expect.poll(async () => (await state()).model.profiles[0].proxy?.host).toBe('127.0.0.1')
  expect(proxyRequests).toBe(before)
  await expect(panel.getByRole('switch', { name: 'Use for new panes', exact: true })).toBeChecked()
  await expect(panel.getByRole('button', { name: 'Test connection', exact: true })).toBeEnabled()
  await expect(chrome.getByRole('button', { name: `Profile ${profile.name}, desktop, proxy connection`, exact: true })).toHaveCount(0)
  await panel.getByRole('button', { name: 'Test connection', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Exit IP203.0.113.9')
  await expect(panel.getByRole('status').locator('svg')).toBeVisible()
  await expect.poll(async () => (await state()).profileProxyTests[(await state()).model.profiles[0].connectionId]?.ip).toBe('203.0.113.9')
  let profileButton = chrome.getByRole('button', { name: `Profile: ${profile.name}`, exact: true })
  await expect(profileButton.locator('[data-proxy-verified="true"]')).toHaveCount(0)
  await panel.evaluate(element => { element.scrollTop = element.scrollHeight })
  await expect.poll(async () => {
    let panelBox = (await panel.boundingBox())!, headerBox = (await panel.locator(':scope > header').boundingBox())!
    return headerBox.y - panelBox.y
  }).toBeLessThanOrEqual(2)
  await expect(panel.getByRole('button', { name: 'Close', exact: true }).locator('svg')).toBeVisible()
  await panel.getByRole('button', { name: 'Close', exact: true }).click()
  let proxyWindow = await rpc('new-window', { session: current.model.clients.find((item: { id: string }) => item.id === current.clientId).sessionId, profile: profile.id, client: current.clientId }) as { id: string }
  let proxyButton = chrome.getByRole('button', { name: `Proxy for ${profile.name}`, exact: true })
  await expect(proxyButton.locator('[data-proxy-verified="true"]')).toBeVisible()
  await expect(proxyButton).toHaveAttribute('title', /Proxy verified · Exit IP: 203\.0\.113\.9/)
  await proxyButton.click()
  let proxyPanel = chrome.getByRole('dialog', { name: 'Proxy', exact: true })
  await expect(proxyPanel.getByRole('region', { name: `${profile.name} proxy settings`, exact: true })).toBeVisible()
  await expect(proxyPanel.getByRole('status')).toContainText('RegionAmsterdam, North Holland, Netherlands')
  let originalBounds = await application.evaluate(({ BaseWindow }) => {
    let window = BaseWindow.getAllWindows().find(item => item.isVisible())!
    let bounds = window.getBounds()
    window.setBounds({ ...bounds, width: 620, height: 440 })
    return bounds
  })
  try {
    for (let scroll of [0, 10000]) {
      await proxyPanel.locator('[class*=proxyFields]').evaluate((element, top) => { element.scrollTop = top }, scroll)
      await expect(proxyPanel.getByRole('switch', { name: 'Use for new panes', exact: true })).toBeInViewport({ ratio: 1 })
      await expect(proxyPanel.getByRole('button', { name: 'Test connection', exact: true })).toBeInViewport({ ratio: 1 })
    }
  } finally {
    await application.evaluate(({ BaseWindow }, bounds) => BaseWindow.getAllWindows().find(item => item.isVisible())!.setBounds(bounds), originalBounds)
  }

  await proxyPanel.locator('..').click({ position: { x: 5, y: 5 } })
  await expect(proxyPanel).toHaveCount(0)
  let otherProfile = current.model.profiles.find((item: { id: string }) => item.id !== profile.id)!
  let verificationSession = await rpc('new-session', { name: 'proxy route verification', profile: otherProfile.id, client: current.clientId }) as { id: string }
  let verificationState = await state(), verificationClient = verificationState.model.clients.find((item: { id: string }) => item.id === current.clientId)!
  let verificationPane = verificationState.model.sessions.find((item: { id: string }) => item.id === verificationSession.id)!.windows[0].panes[0]
  let customPane = await rpc('split-window', { pane: verificationPane.id, profile: profile.id, client: verificationClient.id, url }) as { id: string }
  let route = chrome.getByRole('button', { name: `Profile: ${profile.name}`, exact: true })
  await expect(route).toBeVisible()
  let paneProxyButton = chrome.getByRole('button', { name: `Proxy for ${profile.name}`, exact: true })
  await expect(paneProxyButton.locator('[data-proxy-verified="true"]')).toBeVisible()
  await expect(paneProxyButton).toHaveAttribute('title', /Exit IP: 203\.0\.113\.9/)
  await paneProxyButton.click()
  await expect(chrome.getByRole('dialog', { name: 'Proxy', exact: true }).getByRole('status')).toContainText('North Holland')
  await chrome.getByRole('dialog', { name: 'Proxy', exact: true }).getByRole('button', { name: 'Close', exact: true }).click()
  await rpc('kill-pane', { pane: customPane.id, confirm: true })
  await rpc('kill-session', { session: verificationSession.id, confirm: true })
  await rpc('select-window', { window: proxyWindow.id, client: current.clientId })
  panel = await openProfilePanel(profile.name)
  await panel.getByRole('tab', { name: 'Fingerprint', exact: true }).click()
  await panel.getByRole('tab', { name: 'Proxy' }).click()
  await panel.getByRole('switch', { name: 'Use for new panes', exact: true }).click()
  await expect.poll(async () => (await state()).model.profiles[0].proxy).toBeUndefined()
  await expect(panel.getByLabel('Host', { exact: true })).toHaveValue('127.0.0.1')
  await panel.getByRole('button', { name: 'Test connection', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Exit IP203.0.113.9')
  await expect(panel.getByRole('switch', { name: 'Use for new panes', exact: true })).not.toBeChecked()
  await expect(proxyButton).toBeVisible()
  await rpc('kill-window', { window: proxyWindow.id, confirm: true })
  await expect(proxyButton).toHaveCount(0)
  await expect(chrome.getByRole('button', { name: `Profile: ${profile.name}`, exact: true })).toBeVisible()
  panel = await openProfilePanel(profile.name)
  await panel.getByRole('tab', { name: 'Fingerprint', exact: true }).click()
  await panel.getByRole('tab', { name: 'Proxy' }).click()
  await rpc('plugin.enable', { id: 'bmux.nordvpn', enabled: false })
  await expect.poll(async () => (await state()).plugins.find((plugin: { id: string }) => plugin.id === 'bmux.nordvpn')?.enabled).toBe(false)
  await expect(panel.getByLabel('Provider', { exact: true }).getByRole('option', { name: 'NordVPN', exact: true })).toHaveCount(0)
  await rpc('plugin.enable', { id: 'bmux.nordvpn', enabled: true })
  await expect.poll(async () => (await state()).plugins.find((plugin: { id: string }) => plugin.id === 'bmux.nordvpn')?.enabled).toBe(true)
  await expect(panel.getByLabel('Provider', { exact: true }).getByRole('option', { name: 'NordVPN', exact: true })).toHaveCount(1)
})

test('profile device identity is applied before requests and cache status is public', async () => {
  let current = await state(), profile = current.model.profiles[0]
  let tab = current.model.sessions[0].windows[0].panes[0].id
  let other = await rpc('new-window', { session: current.model.sessions[0].id, url }) as { panes: { id: string }[] }
  let otherTab = other.panes[0].id
  await expect.poll(() => rpc('eval', { tab: otherTab, expression: 'document.title' })).toBe('Command search fixture')
  await rpc('eval', { tab: otherTab, expression: 'window.deviceReloadMarker = true' })
  let panel = await openProfilePanel(profile.name)
  await panel.getByRole('tab', { name: 'Fingerprint', exact: true }).click()
  await panel.getByRole('tab', { name: 'Device' }).click()
  let mobile = panel.getByRole('switch', { name: 'Mobile device', exact: true })
  await expect(mobile).not.toBeChecked()
  await expect(panel.getByRole('button', { name: 'Apply device', exact: true })).toHaveCount(0)
  await expect(panel.getByRole('button', { name: 'Use desktop', exact: true })).toHaveCount(0)
  await expect(panel.getByText(/device active.*for this pane/)).toHaveCount(0)
  let details = panel.locator('details').filter({ hasText: 'Emulation details' })
  await expect(details).toHaveJSProperty('open', false)
  await panel.getByLabel('Device', { exact: true }).selectOption('pixel-8')
  await panel.getByLabel('Locale', { exact: true }).fill('fr-FR')
  await panel.getByLabel('Timezone', { exact: true }).fill('Europe/Paris')
  await mobile.check()
  await expect(mobile).toBeChecked()
  await expect.poll(async () => (await state()).model.sessions[0].windows[0].panes[0].device?.preset).toBe('pixel-8')
  await expect(mobile).toBeEnabled()
  expect(await rpc('eval', { tab: otherTab, expression: 'window.deviceReloadMarker' })).toBe(true)
  expect((await state()).model.sessions[0].device).toBeUndefined()
  await expect(chrome.getByRole('button', { name: `Profile ${profile.name}, Pixel 8, system connection`, exact: true })).toHaveCount(0)
  current = await state()
  await rpc('navigate', { tab, url: `${url}/device-android` })
  await expect.poll(() => identityRequests.get('/device-android')?.['user-agent']).toContain('Android 10')
  expect(identityRequests.get('/device-android')?.['accept-language']).toContain('fr-FR')
  await details.locator('summary').click()
  await expect(details).toHaveJSProperty('open', true)
  await expect(details).toContainText('412 × 915 CSS px')
  await expect(details).toContainText('Sec-CH-UA-Mobile: ?1')
  await expect(details).toContainText(identityRequests.get('/device-android')!['user-agent'] as string)
  await expect(details).toContainText('Top 40 · right 0 · bottom 24 · left 0 CSS px')
  await chrome.screenshot({ path: path.resolve('artifacts/profile-device-details.png') })
  await expect.poll(() => rpc('eval', { tab, expression: '({width:innerWidth,height:innerHeight,dpr:devicePixelRatio,touch:navigator.maxTouchPoints,cores:navigator.hardwareConcurrency,memory:navigator.deviceMemory,locale:Intl.DateTimeFormat().resolvedOptions().locale,timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,uaPlatform:navigator.userAgentData?.platform,uaMobile:navigator.userAgentData?.mobile})' })).toEqual({ width: 412, height: 915, dpr: 2.625, touch: 5, cores: 8, memory: 8, locale: 'fr-FR', timezone: 'Europe/Paris', uaPlatform: 'Android', uaMobile: true })
  await panel.getByRole('button', { name: 'Close', exact: true }).click()
  let androidFrame = chrome.locator(`[data-pane-id="${tab}"] [data-platform="android"]`)
  await expect(androidFrame).toHaveAttribute('data-preset', 'pixel-8')
  await expect(androidFrame.locator('img')).toHaveAttribute('src', /pixel-8/)
  let androidFrameBounds = (await androidFrame.boundingBox())!
  let androidScreenBounds = (await androidFrame.locator('[data-browser-content]').boundingBox())!
  expect(androidFrameBounds.width).toBeGreaterThan(androidScreenBounds.width)
  expect(androidFrameBounds.height).toBeGreaterThan(androidScreenBounds.height)
  expect(Math.abs(androidFrameBounds.x + androidFrameBounds.width / 2 - androidScreenBounds.x - androidScreenBounds.width / 2)).toBeLessThanOrEqual(1)
  expect(androidScreenBounds.y - androidFrameBounds.y).toBeGreaterThan(0)
  expect(androidScreenBounds.y - androidFrameBounds.y).toBeLessThan(20)
  await chrome.screenshot({ path: path.resolve('artifacts/device-pixel-portrait-frame.png') })
  panel = await openProfilePanel(profile.name)
  await expect.poll(async () => (await state()).profileCaches[profile.id]?.limit).toBe(256 * 1024 * 1024)
  await panel.getByRole('tab', { name: 'Fingerprint', exact: true }).click()
  await panel.getByRole('tab', { name: 'HTTP cache', exact: true }).click()
  await expect(panel.getByText(/MiB of 256 MiB/)).toBeVisible()
  await panel.getByRole('button', { name: 'Clear HTTP cache', exact: true }).click()

  await panel.getByRole('tab', { name: 'Fingerprint', exact: true }).click()
  await panel.getByRole('tab', { name: 'Device' }).click()
  await expect.poll(async () => (await state()).profileCaches[profile.id]?.bytes).toBe(0)

  await panel.getByRole('switch', { name: 'Mobile device', exact: true }).uncheck()
  await expect.poll(async () => (await state()).model.sessions[0].windows[0].panes[0].device).toBeUndefined()
  await panel.getByLabel('Device', { exact: true }).selectOption('custom')
  await panel.getByLabel('Platform', { exact: true }).selectOption('android')
  await panel.getByLabel('Orientation', { exact: true }).selectOption('landscape')
  await panel.getByLabel('Width', { exact: true }).fill('400')
  await panel.getByLabel('Height', { exact: true }).fill('800')
  await panel.getByLabel('DPR', { exact: true }).fill('2')
  await panel.getByText('Set geolocation', { exact: true }).click()
  await panel.getByLabel('Latitude', { exact: true }).fill('48.8566')
  await panel.getByLabel('Longitude', { exact: true }).fill('2.3522')
  await panel.getByLabel('Accuracy', { exact: true }).fill('12')
  await panel.getByLabel('Enable for all new panes').check()
  await panel.getByRole('tabpanel', { name: 'Device settings' }).evaluate(element => element.scrollIntoView({ block: 'start' }))
  await chrome.screenshot({ path: path.resolve('artifacts/profile-device-controls.png') })
  await panel.evaluate(element => { element.scrollTop = 0 })
  await panel.getByRole('switch', { name: 'Mobile device', exact: true }).check()
  await expect.poll(async () => (await state()).model.sessions[0].windows[0].panes[0].device?.orientation).toBe('landscape')
  expect((await state()).model.sessions[0].device?.orientation).toBe('landscape')
  let future = await rpc('new-window', { session: current.model.sessions[0].id }) as { panes: { device?: { orientation: string } }[] }
  expect(future.panes[0].device?.orientation).toBe('landscape')
  expect((await state()).model.sessions[0].windows[0].panes[0].device?.platform).toBe('android')
  await expect.poll(async () => JSON.parse(await fs.readFile(path.join(directory, 'state.json'), 'utf8')).sessions[0].windows[0].panes[0].device?.geolocation).toEqual({ latitude: 48.8566, longitude: 2.3522, accuracy: 12 })
  await panel.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(androidFrame).toBeVisible()
  await expect(chrome.locator(`[data-pane-id="${tab}"] img[alt="Page preview"]`)).toHaveCount(0)
  androidFrameBounds = (await androidFrame.boundingBox())!
  androidScreenBounds = (await androidFrame.locator('[data-browser-content]').boundingBox())!
  expect(androidFrameBounds.width).toBeGreaterThan(androidScreenBounds.width)
  expect(androidFrameBounds.height).toBeGreaterThan(androidScreenBounds.height)
  expect(Math.abs(androidFrameBounds.y + androidFrameBounds.height / 2 - androidScreenBounds.y - androidScreenBounds.height / 2)).toBeLessThanOrEqual(1)
  expect(androidScreenBounds.x - androidFrameBounds.x).toBeGreaterThan(20)
  await chrome.screenshot({ path: path.resolve('artifacts/device-android-frame.png') })
  await expect.poll(async () => {
    let contentBounds = await chrome.locator(`[data-browser-content][data-content-pane-id="${tab}"]`).boundingBox()
    let nativeBounds = await application.evaluate(({ BaseWindow }, path) => {
      for (let window of BaseWindow.getAllWindows()) for (let view of window.contentView.children) if ('webContents' in view && (view as any).webContents.getURL().includes(path)) return view.getBounds()
    }, '/device-android')
    // Closing the settings overlay reattaches the native page asynchronously.
    if (!nativeBounds || !contentBounds) return Infinity
    return Math.max(Math.abs(nativeBounds.x + nativeBounds.width / 2 - (contentBounds.x + contentBounds.width / 2)), Math.abs(nativeBounds.y + nativeBounds.height / 2 - (contentBounds.y + contentBounds.height / 2)), Math.abs(nativeBounds.width - contentBounds.width), Math.abs(nativeBounds.height - contentBounds.height))
  }).toBeLessThanOrEqual(1)
  let geolocation = rpc('eval', { tab, expression: 'new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(position => resolve({latitude:position.coords.latitude,longitude:position.coords.longitude,accuracy:position.coords.accuracy}), error => reject(new Error(error.message))))' })
  let permission: any
  await expect.poll(async () => { permission = (await rpc('permission.list') as any[]).find(item => item.permission === 'geolocation'); return !!permission }).toBe(true)
  await rpc('permission.respond', { id: permission.id, allow: true })
  expect(await geolocation).toEqual({ latitude: 48.8566, longitude: 2.3522, accuracy: 12 })
  panel = await openProfilePanel(profile.name)
  await panel.getByRole('tab', { name: 'Fingerprint', exact: true }).click()
  await panel.getByRole('tab', { name: 'Device' }).click()
  await panel.getByLabel('Device', { exact: true }).selectOption('galaxy-s24')
  await panel.getByLabel('Orientation', { exact: true }).selectOption('portrait')
  await expect(panel.getByRole('switch', { name: 'Mobile device', exact: true })).toBeChecked()
  await expect.poll(async () => (await state()).model.sessions[0].windows[0].panes[0].device?.preset).toBe('galaxy-s24')
  await panel.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(androidFrame).toHaveAttribute('data-preset', 'galaxy-s24')
  await expect(androidFrame.locator('img')).toHaveAttribute('src', /galaxy-s24/)
  androidFrameBounds = (await androidFrame.boundingBox())!
  androidScreenBounds = (await androidFrame.locator('[data-browser-content]').boundingBox())!
  expect(Math.abs(androidFrameBounds.x + androidFrameBounds.width / 2 - androidScreenBounds.x - androidScreenBounds.width / 2)).toBeLessThanOrEqual(1)
  await chrome.screenshot({ path: path.resolve('artifacts/device-galaxy-portrait-frame.png') })
  panel = await openProfilePanel(profile.name)
  await panel.getByRole('tab', { name: 'Fingerprint', exact: true }).click()
  await panel.getByRole('tab', { name: 'Device' }).click()
  await panel.getByLabel('Device', { exact: true }).selectOption('iphone-15-pro')
  await panel.getByLabel('Orientation', { exact: true }).selectOption('landscape')
  await expect(panel.getByRole('switch', { name: 'Mobile device', exact: true })).toBeChecked()
  await expect.poll(async () => (await state()).model.sessions[0].windows[0].panes[0].device?.preset).toBe('iphone-15-pro')
  await expect.poll(async () => (await state()).model.sessions[0].windows[0].panes[0].device?.orientation).toBe('landscape')
  await expect.poll(() => identityRequests.get('/device-android')?.['user-agent']).toContain('CPU iPhone OS 18_6_2')
  // The request arrives before the device save finishes reloading this pane.
  await expect(panel.getByRole('switch', { name: 'Mobile device', exact: true })).toBeEnabled()
  await rpc('navigate', { tab, url: `${url}/device-ios` })
  await expect.poll(() => identityRequests.get('/device-ios')?.['user-agent']).toContain('CPU iPhone OS 18_6_2')
  expect(identityRequests.get('/device-ios')?.['user-agent']).toContain('Version/27.0')
  expect(identityRequests.get('/device-ios')?.['sec-ch-ua']).toBeUndefined()
  expect(await rpc('eval', { tab, expression: '({cores:navigator.hardwareConcurrency,hasMemory:"deviceMemory" in navigator,memory:navigator.deviceMemory})' })).toEqual({ cores: 6, hasMemory: false })
  await panel.getByRole('button', { name: 'Close', exact: true }).click()
  let iosFrame = chrome.locator(`[data-pane-id="${tab}"] [data-platform="ios"]`)
  await expect(iosFrame).toBeVisible()
  await expect(iosFrame.locator('img')).toHaveAttribute('src', /iphone-15-pro/)
  let iosFrameBounds = (await iosFrame.boundingBox())!
  let iosScreenBounds = (await iosFrame.locator('[data-browser-content]').boundingBox())!
  expect(iosFrameBounds.width).toBeGreaterThan(iosScreenBounds.width)
  expect(iosFrameBounds.height).toBeGreaterThan(iosScreenBounds.height)
  expect(Math.abs(iosFrameBounds.y + iosFrameBounds.height / 2 - iosScreenBounds.y - iosScreenBounds.height / 2)).toBeLessThanOrEqual(1)
  await chrome.screenshot({ path: path.resolve('artifacts/device-ios-frame.png') })
  panel = await openProfilePanel(profile.name)
  await panel.getByRole('tab', { name: 'Fingerprint', exact: true }).click()
  await panel.getByRole('tab', { name: 'Device' }).click()
  await panel.getByLabel('Orientation', { exact: true }).selectOption('portrait')
  await expect(panel.getByRole('switch', { name: 'Mobile device', exact: true })).toBeChecked()
  await expect.poll(async () => (await state()).model.sessions[0].windows[0].panes[0].device?.orientation).toBe('portrait')
  await panel.getByRole('button', { name: 'Close', exact: true }).click()
  iosFrameBounds = (await iosFrame.boundingBox())!
  iosScreenBounds = (await iosFrame.locator('[data-browser-content]').boundingBox())!
  expect(Math.abs(iosFrameBounds.x + iosFrameBounds.width / 2 - iosScreenBounds.x - iosScreenBounds.width / 2)).toBeLessThanOrEqual(1)
  expect(iosScreenBounds.y - iosFrameBounds.y).toBeGreaterThan(0)
  expect(iosScreenBounds.y - iosFrameBounds.y).toBeLessThan(20)
  await chrome.screenshot({ path: path.resolve('artifacts/device-ios-portrait-frame.png') })
  let windowsBeforePopup = (await state()).model.sessions[0].windows.length
  await rpc('eval', { tab, expression: `window.open(${JSON.stringify(`${url}/device-popup`)}, '_blank'); true` })
  await expect.poll(() => identityRequests.get('/device-popup')?.['user-agent']).toContain('CPU iPhone OS 18_6_2')
  expect(identityRequests.get('/device-popup')?.['sec-ch-ua']).toBeUndefined()
  chrome = application.context().pages().find(candidate => candidate.url().endsWith('/renderer/index.html'))!
  await expect.poll(async () => (await state()).model.sessions[0].windows.length).toBe(windowsBeforePopup + 1)
  panel = await openProfilePanel(profile.name)
  await panel.getByRole('tab', { name: 'Fingerprint', exact: true }).click()
  await panel.getByRole('tab', { name: 'Device' }).click()
  await panel.getByRole('switch', { name: 'Mobile device', exact: true }).uncheck()
  await expect.poll(async () => (await state()).model.sessions[0].windows[0].panes[0].device).toBeUndefined()
})

test('profile device toggle saves edits on close and changes new pane defaults without reloading', async () => {
  let current = await state(), session = current.model.sessions[0], profile = current.model.profiles[0], tab = session.windows[0].panes[0].id
  let panel = await openProfilePanel(profile.name)
  await panel.getByRole('tab', { name: 'Fingerprint', exact: true }).click()
  await panel.getByRole('tab', { name: 'Device' }).click()
  await panel.getByLabel('Device', { exact: true }).selectOption('iphone-15-pro')
  await panel.getByLabel('Locale', { exact: true }).fill('en-US')
  await panel.getByLabel('Timezone', { exact: true }).fill('UTC')
  await panel.getByRole('switch', { name: 'Mobile device', exact: true }).check()
  await expect(panel.getByRole('switch', { name: 'Mobile device', exact: true })).toBeEnabled()
  await rpc('eval', { tab, expression: 'window.deviceSettingsMarker = 42' })
  await panel.getByLabel('Enable for all new panes').check()
  await expect.poll(async () => (await state()).model.sessions[0].device?.preset).toBe('iphone-15-pro')
  await expect(panel.getByRole('switch', { name: 'Mobile device', exact: true })).toBeEnabled()
  expect(await rpc('eval', { tab, expression: 'window.deviceSettingsMarker' })).toBe(42)
  await panel.getByLabel('Enable for all new panes').uncheck()
  await expect.poll(async () => (await state()).model.sessions[0].device).toBeUndefined()
  expect(await rpc('eval', { tab, expression: 'window.deviceSettingsMarker' })).toBe(42)
  await panel.getByLabel('Locale', { exact: true }).fill('de-DE')
  await panel.getByRole('button', { name: 'Close', exact: true }).click()
  await expect.poll(async () => (await state()).model.sessions[0].windows[0].panes[0].device?.locale).toBe('de-DE')
  panel = await openProfilePanel(profile.name)
  await panel.getByRole('tab', { name: 'Fingerprint', exact: true }).click()
  await panel.getByRole('tab', { name: 'Device' }).click()
  await expect(panel.getByRole('switch', { name: 'Mobile device', exact: true })).toBeChecked()
  await expect(panel.getByLabel('Locale', { exact: true })).toHaveValue('de-DE')
  await panel.locator('summary').filter({ hasText: 'Emulation details' }).click()
  await expect(panel.locator('details')).toContainText('Omitted for iOS')
  await expect(panel.locator('details')).toContainText('Top 59 · right 0 · bottom 34 · left 0 CSS px')
  await panel.getByLabel('Timezone', { exact: true }).fill('Invalid/Timezone')
  await expect(panel.locator('details')).toHaveCount(0)
  await panel.getByLabel('Timezone', { exact: true }).press('Tab')
  await expect(panel.getByRole('tab', { name: 'Proxy', exact: true })).toHaveAttribute('aria-selected', 'true')
  await chrome.keyboard.press('Shift+Tab')
  await expect(panel.getByRole('tab', { name: 'Device', exact: true })).toHaveAttribute('aria-selected', 'true')
  let mobile = panel.getByRole('switch', { name: 'Mobile device', exact: true })
  await mobile.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await expect.poll(async () => {
    let toggle = await mobile.boundingBox(), tabs = await panel.getByRole('tablist', { name: 'Profile settings' }).boundingBox()
    return !!toggle && !!tabs && toggle.y > tabs.y + tabs.height
  }).toBe(true)
  await panel.getByRole('switch', { name: 'Mobile device', exact: true }).uncheck()
  await expect.poll(async () => (await state()).model.sessions[0].windows[0].panes[0].device).toBeUndefined()
})

for (let preset of ['pixel-8', 'galaxy-s24', 'iphone-15-pro']) for (let axis of ['horizontal', 'vertical']) test(`mobile splits ${preset} ${axis} clip the screen and preserve the camera cutout`, async () => {
  let current = await state(), session = current.model.sessions[0], tab = session.windows[0].panes[0].id
  await rpc('profile.device.set', { pane: tab, profile: session.windows[0].panes[0].profileId, newPanes: true, device: { preset, orientation: axis === 'horizontal' ? 'portrait' : 'landscape', locale: 'en-US', timezone: 'UTC' } })
  await rpc('navigate', { tab, url: `${url}/device-split-original` })
  await rpc('eval', { tab, expression: 'window.splitMarker = 42' })
  let split = await rpc('split-window', { pane: tab, client: current.clientId, axis }) as { id: string }
  let pane = chrome.locator(`[data-pane-id="${split.id}"]`)
  await expect(pane).toBeVisible()
  let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
  if (!await address.isVisible()) await pane.getByRole('button', { name: 'Address', exact: true }).click()
  await address.fill(`${url}/device-split-new`); await address.press('Enter')
  await expect(address).toHaveCount(0)
  for (let [id, destination] of [[tab, `${url}/device-split-original`], [split.id, `${url}/device-split-new`]]) {
    await rpc('wait', { tab: id, expression: `location.href === ${JSON.stringify(destination)} && document.readyState === 'complete' && document.title === 'Device fixture'`, timeout: 5000 })
    await expect.poll(async () => (await state()).loading[id]).not.toBe(true)
    expect((await state()).crashes[id]).toBeUndefined()
  }
  await expect(async () => expect(await rpc('eval', { tab, expression: 'window.splitMarker' })).toBe(42)).toPass({ timeout: 5000 })
  // Capture the native app window without unrelated guest desktop notifications.
  let windowInfo = JSON.parse((await promisify(execFile)('/usr/bin/osascript', ['-l', 'JavaScript', '-e', `ObjC.import('CoreGraphics'); JSON.stringify(ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1, 0))).find(window => window.kCGWindowOwnerPID === ${application.process().pid} && window.kCGWindowLayer === 0));`])).stdout)
  let painted = async (stage: string) => {
    await expect(async () => {
      let screenshotPath = path.resolve(`artifacts/device-split-${preset}-${axis}-${stage}.png`)
      await promisify(execFile)('/usr/sbin/screencapture', ['-x', '-o', '-l', String(windowInfo.kCGWindowNumber), screenshotPath])
      let colors = await application.evaluate(({ BaseWindow, nativeImage }, { screenshotPath, url, windowBounds }) => {
        let image = nativeImage.createFromPath(screenshotPath), size = image.getSize(), pixels = image.toBitmap()
        let scale = size.width / windowBounds.Width
        return BaseWindow.getAllWindows().filter(window => window.isVisible()).flatMap(window => window.contentView.children.flatMap(view => {
          if (!('webContents' in view) || !(view as Electron.WebContentsView).webContents.getURL().startsWith(`${url}/device-split-`)) return []
          let bounds = view.getBounds(), origin = window.getContentBounds()
          let camera = window.contentView.children[window.contentView.children.indexOf(view) + 1].getBounds()
          camera = { ...camera, x: camera.x - bounds.x, y: camera.y - bounds.y }
          let pixel = (x: number, y: number) => {
            let offset = (Math.floor((origin.y + bounds.y + y - windowBounds.Y) * scale) * size.width + Math.floor((origin.x + bounds.x + x - windowBounds.X) * scale)) * 4
            return [pixels[offset + 2], pixels[offset + 1], pixels[offset]]
          }
          return [{
            page: [pixel(bounds.width / 2, bounds.height * 0.7), pixel(8, bounds.height * 0.8)],
            corners: [[1, 1], [bounds.width - 2, 1], [1, bounds.height - 2], [bounds.width - 2, bounds.height - 2]].map(([x, y]) => pixel(x, y)),
            camera: pixel(camera.x + camera.width / 2, camera.y + camera.height / 2),
            besideCamera: camera.width > camera.height ? pixel(camera.x - 5, camera.y + camera.height / 2) : pixel(camera.x + camera.width / 2, camera.y - 5),
          }]
        }))
      }, { screenshotPath, url, windowBounds: windowInfo.kCGWindowBounds })
      expect(colors).toHaveLength(2)
      for (let screen of colors) {
        for (let pixel of screen.page) for (let [channel, expected] of [0x23, 0x45, 0x67].entries()) expect(Math.abs(pixel[channel] - expected)).toBeLessThanOrEqual(2)
        for (let corner of screen.corners) expect(corner).not.toEqual([0x23, 0x45, 0x67])
        expect(screen.camera).toEqual([8, 8, 8])
        // Translucent system bars can round a composited channel by one.
        for (let [channel, expected] of [0x23, 0x45, 0x67].entries()) expect(Math.abs(screen.besideCamera[channel] - expected)).toBeLessThanOrEqual(2)
      }
    }).toPass({ timeout: 10000 })
  }
  await painted('initial')
  await rpc('reload', { tab })
  await painted('reloaded')
  await rpc('kill-pane', { pane: split.id, confirm: true })
  await rpc('profile.device.clear', { pane: tab, profile: session.windows[0].panes[0].profileId })
})

test('mobile link preview stays at the bottom left of the whole pane', async () => {
  let current = await state(), pane = current.model.sessions[0].windows[0].panes[0]
  await rpc('profile.device.set', { pane: pane.id, profile: pane.profileId, device: { preset: 'iphone-15-pro', orientation: 'portrait', locale: 'en-US', timezone: 'UTC' } })
  await rpc('navigate', { tab: pane.id, url: `${url}/device-link-preview` })
  let content = chrome.locator(`[data-pane-id="${pane.id}"] [data-pane-content]`)
  await expect(content).toBeVisible()
  await application.evaluate(({ webContents }, url) => {
    webContents.getAllWebContents().find(contents => contents.getURL() === `${url}/device-link-preview`)!.emit('update-target-url', {}, `${url}/destination`)
  }, url)
  await expect(async () => {
    let paneBounds = (await content.boundingBox())!
    let preview = await application.evaluate(({ BaseWindow }) => {
      let view = BaseWindow.getAllWindows().filter(window => window.isVisible()).flatMap(window => window.contentView.children).find(view => 'webContents' in view && (view as Electron.WebContentsView).webContents.getURL().endsWith('#link-preview'))!
      return { bounds: view.getBounds(), visible: view.getVisible() }
    })
    expect(preview.visible).toBe(true)
    expect(preview.bounds.x).toBe(Math.round(paneBounds.x))
    expect(preview.bounds.y + preview.bounds.height).toBe(Math.round(paneBounds.y + paneBounds.height))
  }).toPass({ timeout: 5000 })
  await rpc('profile.device.clear', { pane: pane.id, profile: pane.profileId })
})

for (let preset of ['iphone-15-pro', 'galaxy-s24']) test(`mobile safe areas ${preset} tint bars and scroll beneath them`, async () => {
  let current = await state(), pane = current.model.sessions[0].windows[0].panes[0]
  await rpc('profile.device.set', { pane: pane.id, profile: pane.profileId, device: { preset, orientation: 'portrait', locale: 'en-US', timezone: 'UTC' } })
  for (let suffix of ['', '-cover']) {
    await chrome.locator(`[data-pane-id="${pane.id}"]`).getByRole('button', { name: 'Address', exact: true }).click()
    let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
    await address.fill(`${url}/safe-area${suffix}`); await address.press('Enter')
    await rpc('wait', { tab: pane.id, expression: "!!document.querySelector('bmux-device-bars')", timeout: 5000 })
    let inspect = () => rpc('eval', { tab: pane.id, expression: `(() => {
      let bars = document.querySelector('bmux-device-bars'), top = bars.shadowRoot.querySelector('.top'), bottom = bars.shadowRoot.querySelector('.bottom');
      return { start: document.querySelector('main').getBoundingClientRect().top, end: document.querySelector('#end').getBoundingClientRect().bottom, height: innerHeight, top: top.getBoundingClientRect().height, bottom: bottom.getBoundingClientRect().height, tint: getComputedStyle(top).backgroundColor, ink: getComputedStyle(top).color, barY: top.getBoundingClientRect().top };
    })()` }) as Promise<any>
    let initial = await inspect()
    expect(initial.start).toBe(preset === 'iphone-15-pro' ? 59 : 40)
    expect(initial.tint).toBe('color(srgb 0.137255 0.270588 0.403922 / 0.92)')
    expect(initial.ink).toBe('rgb(255, 255, 255)')
    if (!suffix) {
      let windowId = (await promisify(execFile)('/usr/bin/osascript', ['-l', 'JavaScript', '-e', `ObjC.import('CoreGraphics'); String(ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1, 0))).find(window => window.kCGWindowOwnerPID === ${application.process().pid} && window.kCGWindowLayer === 0).kCGWindowNumber);`])).stdout.trim()
      await promisify(execFile)('/usr/sbin/screencapture', ['-x', '-o', '-l', windowId, path.resolve(`artifacts/safe-area-${preset}.png`)])
    }
    await rpc('eval', { tab: pane.id, expression: 'scrollTo(0, 200)' })
    await expect.poll(async () => (await inspect()).start).toBe(initial.start - 200)
    expect((await inspect()).barY).toBe(0)
    await rpc('eval', { tab: pane.id, expression: 'scrollTo(0, document.documentElement.scrollHeight)' })
    await expect.poll(async () => { let result = await inspect(); return result.height - result.end }).toBe(initial.bottom)
    await rpc('eval', { tab: pane.id, expression: `document.querySelector('meta[name="theme-color"]').content = '#888888'; document.body.style.background = '#eeeeee'` })
    await expect.poll(async () => (await inspect()).tint).toBe('color(srgb 0.933333 0.933333 0.933333 / 0.92)')
    expect((await inspect()).ink).toBe('rgb(17, 17, 17)')
    await rpc('reload', { tab: pane.id })
    await rpc('wait', { tab: pane.id, expression: "!!document.querySelector('bmux-device-bars')", timeout: 5000 })
    expect(await rpc('eval', { tab: pane.id, expression: "document.querySelectorAll('bmux-device-bars').length" })).toBe(1)
  }
  await rpc('profile.device.clear', { pane: pane.id, profile: pane.profileId })
  await rpc('wait', { tab: pane.id, expression: "document.readyState === 'complete' && !document.querySelector('bmux-device-bars')", timeout: 5000 })
})

for (let preset of ['iphone-15-pro', 'galaxy-s24']) test(`mobile safe areas ${preset} protect fixed headers and match painted surfaces`, async ({}, info) => {
  let current = await state(), pane = current.model.sessions[0].windows[0].panes[0]
  await rpc('profile.device.set', { pane: pane.id, profile: pane.profileId, device: { preset, orientation: 'portrait', locale: 'en-US', timezone: 'UTC' } })
  await rpc('navigate', { tab: pane.id, url: `${url}/safe-area-cover-fixed` })
  await rpc('wait', { tab: pane.id, expression: "!!document.querySelector('bmux-device-bars')", timeout: 5000 })
  await rpc('eval', { tab: pane.id, expression: `
    document.querySelector('meta[name="theme-color"]').content = '#888888';
    document.body.innerHTML = '<header style="position:fixed;top:0;left:0;width:100%;height:48px;background:white;color:black">Video logo</header><main style="height:2000px;background:white"></main><footer style="position:fixed;bottom:0;left:0;width:100%;height:48px;background:white">Navigation</footer>';
  ` })
  let inspect = () => rpc('eval', { tab: pane.id, expression: `(() => {
    let bars = document.querySelector('bmux-device-bars').shadowRoot;
    return { top: document.querySelector('header').getBoundingClientRect().top, bottom: innerHeight - document.querySelector('footer').getBoundingClientRect().bottom, tint: getComputedStyle(bars.querySelector('.top')).backgroundColor, bottomTint: getComputedStyle(bars.querySelector('.bottom')).backgroundColor };
  })()` }) as Promise<any>
  await expect.poll(inspect).toEqual({ top: preset === 'iphone-15-pro' ? 59 : 40, bottom: preset === 'iphone-15-pro' ? 34 : 24, tint: 'rgb(255, 255, 255)', bottomTint: 'rgb(255, 255, 255)' })
  await rpc('eval', { tab: pane.id, expression: 'scrollTo(0, 300)' })
  await expect.poll(async () => (await inspect()).top).toBe(preset === 'iphone-15-pro' ? 59 : 40)
  await rpc('eval', { tab: pane.id, expression: `document.querySelector('header').style.top = '0px'` })
  await expect.poll(async () => (await inspect()).top).toBe(preset === 'iphone-15-pro' ? 59 : 40)
  await rpc('eval', { tab: pane.id, expression: `document.querySelector('header').style.top = 'env(safe-area-inset-top)'` })
  await expect.poll(async () => (await inspect()).top).toBe(preset === 'iphone-15-pro' ? 59 : 40)
  let windowId = (await promisify(execFile)('/usr/bin/osascript', ['-l', 'JavaScript', '-e', `ObjC.import('CoreGraphics'); String(ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1, 0))).find(window => window.kCGWindowOwnerPID === ${application.process().pid} && window.kCGWindowLayer === 0).kCGWindowNumber);`])).stdout.trim()
  let screenshotPath = info.outputPath(`safe-area-fixed-${preset}.png`)
  // Device layout can settle before the native compositor presents the new surface.
  await expect(async () => {
    await promisify(execFile)('/usr/sbin/screencapture', ['-x', '-o', '-l', windowId, screenshotPath])
    let samples = await application.evaluate(({ BaseWindow, nativeImage }, { preset, url, screenshotPath }) => {
      let window = BaseWindow.getAllWindows().find(window => window.isVisible())!
      let view = window.contentView.children.find(view => 'webContents' in view && (view as Electron.WebContentsView).webContents.getURL() === `${url}/safe-area-cover-fixed`)!
      let bounds = view.getBounds(), image = nativeImage.createFromPath(screenshotPath), size = image.getSize(), pixels = image.toBitmap()
      let scale = size.width / window.getBounds().width
      let deviceScale = bounds.width / (preset === 'iphone-15-pro' ? 393 : 360)
      let pixel = (x: number, y: number) => {
        // Sample the nearest physical pixel; flooring can hit the antialiased
        // edge of a five-CSS-pixel indicator after the device is scaled down.
        let offset = (Math.round((bounds.y + y * deviceScale) * scale) * size.width + Math.round((bounds.x + x * deviceScale) * scale)) * 4
        return [...pixels.subarray(offset, offset + 3)]
      }
      let width = bounds.width / deviceScale, height = bounds.height / deviceScale
      return { home: pixel(width / 2, height - 10.5), top: pixel(width / 2, (preset === 'iphone-15-pro' ? 59 : 40) - 4), bottom: pixel(width / 4, height - (preset === 'iphone-15-pro' ? 34 : 24) / 2) }
    }, { preset, url, screenshotPath })
    expect(samples.home).toHaveLength(3)
    for (let channel of samples.home) expect(channel).toBeLessThan(40)
    for (let channel of [...samples.top, ...samples.bottom]) expect(channel).toBeGreaterThanOrEqual(254)
  }).toPass({ timeout: 5000 })

  await rpc('eval', { tab: pane.id, expression: `scrollTo(0,0); document.querySelector('header').style.cssText = 'position:sticky;top:0;height:48px;background:white'` })
  await rpc('eval', { tab: pane.id, expression: 'scrollTo(0,300)' })
  await expect.poll(async () => (await inspect()).top).toBe(preset === 'iphone-15-pro' ? 59 : 40)
  await rpc('profile.device.clear', { pane: pane.id, profile: pane.profileId })
})

for (let preset of ['iphone-15-pro-max', 'pixel-8']) test(`mobile safe areas ${preset} support Trusted Types and stable app bars`, async () => {
  let current = await state(), pane = current.model.sessions[0].windows[0].panes[0]
  let inset = preset === 'iphone-15-pro-max' ? 59 : 40, bottom = preset === 'iphone-15-pro-max' ? 34 : 24
  await rpc('profile.device.set', { pane: pane.id, profile: pane.profileId, device: { preset, orientation: 'portrait', locale: 'en-US', timezone: 'UTC' } })
  await rpc('navigate', { tab: pane.id, url: `${url}/safe-area-trusted` })
  await rpc('wait', { tab: pane.id, expression: "!!document.querySelector('bmux-device-bars')", timeout: 5000 })
  let inspect = () => rpc('eval', { tab: pane.id, expression: `(() => {
    let bars = document.querySelector('bmux-device-bars')?.shadowRoot, header = document.querySelector('header'), footer = document.querySelector('footer');
    return { top: header.getBoundingClientRect().top, offset: parseFloat(getComputedStyle(header).top), filters: document.querySelector('#filters').getBoundingClientRect().top, stickyOffset: parseFloat(getComputedStyle(document.querySelector('#sticky')).top), nestedTop: document.querySelector('#nested').getBoundingClientRect().top, bottom: innerHeight - footer.getBoundingClientRect().bottom, tint: bars && getComputedStyle(bars.querySelector('.top')).backgroundColor, bottomTint: bars && getComputedStyle(bars.querySelector('.bottom')).backgroundColor, icons: bars?.querySelector('svg')?.children.length };
  })()` }) as Promise<any>
  await expect.poll(inspect).toEqual({ top: inset, offset: inset, filters: inset + 48, stickyOffset: inset, nestedTop: inset, bottom, tint: 'rgb(255, 255, 255)', bottomTint: 'rgb(255, 255, 255)', icons: 4 })
  // Unrelated site updates during a bar transition must not add interpolated gaps.
  for (let revision of [1, 2, 3, 4]) {
    await rpc('eval', { tab: pane.id, expression: `document.querySelector('main').className = 'revision-${revision}'` })
    await expect.poll(async () => { let result = await inspect(); return { top: result.top, filters: result.filters, bottom: result.bottom } }).toEqual({ top: inset, filters: inset + 48, bottom })
  }
  // A site's reveal/hide transform must not be fed back into the safe offset.
  for (let translate of [12, -20, -48, 0]) {
    await rpc('eval', { tab: pane.id, expression: `document.querySelector('header').style.transform = 'translateY(${translate}px)'; scrollTo(0,${300 + translate})` })
    // A fully covering site header supplies the safe-area paint itself.
    let tint = inset + translate <= 0 && translate + 48 >= 0 ? 'rgba(0, 0, 0, 0)' : 'rgb(255, 255, 255)'
    await expect.poll(async () => { let result = await inspect(); return { top: result.top, nestedTop: result.nestedTop, offset: result.offset, tint: result.tint } }).toEqual({ top: inset + translate, nestedTop: inset + translate, offset: inset, tint })
  }
  await expect.poll(() => rpc('eval', { tab: pane.id, expression: "document.querySelector('#sticky').getBoundingClientRect().top" })).toBe(inset)
  // Native safe padding already reserves space for bottom navigation controls.
  await rpc('eval', { tab: pane.id, expression: "document.querySelector('footer').style.cssText = 'bottom:0;padding-bottom:env(safe-area-inset-bottom);background:rgba(15,15,15,.7);backdrop-filter:blur(24px)'" })
  await expect.poll(async () => (await inspect()).bottom).toBe(0)
  await expect.poll(() => rpc('eval', { tab: pane.id, expression: `(() => {
    let bottom = document.querySelector('bmux-device-bars').shadowRoot.querySelector('.bottom'), footer = document.querySelector('footer');
    return { background: getComputedStyle(bottom).backgroundColor, blur: getComputedStyle(bottom).backdropFilter, siteBlur: getComputedStyle(footer).backdropFilter, home: getComputedStyle(bottom.querySelector('.home')).backgroundColor };
  })()` })).toEqual({ background: 'rgba(0, 0, 0, 0)', blur: 'none', siteBlur: 'blur(24px)', home: 'rgb(255, 255, 255)' })
  // Site DOM cleanup must not permanently remove the emulated system bars.
  await rpc('eval', { tab: pane.id, expression: "document.querySelector('bmux-device-bars').remove()" })
  await expect.poll(async () => (await inspect()).icons).toBe(4)
  await rpc('profile.device.clear', { pane: pane.id, profile: pane.profileId })
})

test('pane layout shortcuts arrange grids, columns and rows and expand one axis', async () => {
  let original = await state(), clientId = original.clientId
  let previous = original.model.clients.find((client: { id: string }) => client.id === clientId)!
  let session = await rpc('new-session', { name: 'pane-layout-shortcuts', profile: original.model.profiles[0].id })
  let first = session.windows[0].panes[0]
  await rpc('switch-client', { client: clientId, session: session.id })
  await rpc('select-window', { client: clientId, window: session.windows[0].id })
  await rpc('select-pane', { client: clientId, pane: first.id })
  await activate()
  await expect(chrome.locator(`[data-pane-id="${first.id}"]`)).toHaveAttribute('data-focused-pane', 'true')
  await rpc('navigate', { pane: first.id, url: `${url}/layout-first` })
  await expect.poll(() => application.context().pages().some(page => page.url() === `${url}/layout-first`)).toBe(true)
  let second = await rpc('split-window', { pane: first.id, url: `${url}/layout-second` })
  await rpc('split-window', { pane: second.id, url: `${url}/layout-third`, axis: 'vertical' })
  await rpc('split-window', { pane: first.id, url: `${url}/layout-fourth` })
  let floating = await rpc('new-pane', { window: session.windows[0].id, url: `${url}/layout-floating` })
  await rpc('switch-client', { client: clientId, session: session.id })
  await rpc('select-window', { client: clientId, window: session.windows[0].id })
  await rpc('select-pane', { client: clientId, pane: first.id })
  let currentWindow = async () => (await state()).model.sessions.find((item: { id: string }) => item.id === session.id)!.windows[0]
  let before = await currentWindow(), paneIds = before.panes.map((pane: { id: string }) => pane.id).filter((id: string) => id !== floating.id)
  let boxes = () => Promise.all(paneIds.map((id: string) => chrome.locator(`[data-pane-id="${id}"]`).boundingBox()))
  let press = async (keyCode: string, modifiers: Electron.KeyboardInputEvent['modifiers'] = []) => {
    await activate()
    await rpc('select-pane', { client: clientId, pane: first.id })
    await rpc('focus-page', { client: clientId })
    await expect.poll(() => application.evaluate(async ({ BaseWindow, webContents }, { expectedUrl, keyCode, modifiers }) => {
      let contents = webContents.getFocusedWebContents(), native = BaseWindow.getFocusedWindow()
      if (contents?.getURL() !== expectedUrl || !native?.contentView.children.some(view => 'webContents' in view && (view as Electron.WebContentsView).webContents === contents)) return false
      for (let [index, event] of [{ keyCode: 'x', modifiers: ['control'] }, { keyCode, modifiers }].entries()) {
        contents.sendInputEvent({ type: 'keyDown', ...event } as Electron.KeyboardInputEvent)
        contents.sendInputEvent({ type: 'keyUp', ...event } as Electron.KeyboardInputEvent)
        if (!index) await new Promise(resolve => setTimeout(resolve, 30))
      }
      return true
    }, { expectedUrl: `${url}/layout-first`, keyCode, modifiers })).toBe(true)
  }
  try {
    await expect(chrome.locator('[data-pane-id]')).toHaveCount(4)
    for (let path of ['first', 'second', 'third', 'fourth', 'floating']) {
      await expect.poll(() => application.context().pages().some(page => page.url() === `${url}/layout-${path}`)).toBe(true)
      await expect(application.context().pages().find(page => page.url() === `${url}/layout-${path}`)!.locator('h1')).toBeVisible()
    }
    await press('1', ['alt'])
    await expect.poll(async () => { let panes = await boxes(); return panes.every(pane => pane && Math.abs(pane.y - panes[0]!.y) < 2 && Math.abs(pane.width - panes[0]!.width) < 2) }).toBe(true)
    await press('|', ['shift'])
    await expect.poll(async () => { let panes = await boxes(); return panes[0]!.width / panes.reduce((sum, pane) => sum + pane!.width, 0) }).toBeGreaterThan(.93)
    await press('2', ['alt'])
    await expect.poll(async () => { let panes = await boxes(); return panes.every(pane => pane && Math.abs(pane.x - panes[0]!.x) < 2 && Math.abs(pane.height - panes[0]!.height) < 2) }).toBe(true)
    await press('_', ['shift'])
    await expect.poll(async () => { let panes = await boxes(); return panes[0]!.height / panes.reduce((sum, pane) => sum + pane!.height, 0) }).toBeGreaterThan(.93)
    await rpc('toggle-pane-zoom', { client: clientId })
    await expect(chrome.locator('[data-pane-id]')).toHaveCount(1)
    await press('=')
    await expect(chrome.locator('[data-pane-id]')).toHaveCount(4)
    await expect.poll(async () => { let panes = await boxes(); return new Set(panes.map(pane => Math.round(pane!.y))).size }).toBe(2)
    let after = await currentWindow()
    expect(after.panes.map((pane: { id: string }) => pane.id)).toEqual(before.panes.map((pane: { id: string }) => pane.id))
    expect(after.floating).toEqual(before.floating)
    expect((await state()).model.clients.find((client: { id: string }) => client.id === clientId).paneId).toBe(first.id)
    let page = application.context().pages().find(page => page.url() === `${url}/layout-first`)!
    await expect(page.locator('h1')).toBeVisible()
    let content = await chrome.locator(`[data-pane-id="${first.id}"] [data-browser-content]`).boundingBox()
    await expect.poll(() => application.evaluate(({ BaseWindow }, expectedUrl) => BaseWindow.getAllWindows().filter(window => window.isVisible()).flatMap(window => window.contentView.children).find(view => 'webContents' in view && (view as Electron.WebContentsView).webContents.getURL() === expectedUrl)?.getBounds(), `${url}/layout-first`)).toEqual({ x: Math.round(content!.x), y: Math.round(content!.y), width: Math.round(content!.width), height: Math.round(content!.height) })
  } finally {
    await rpc('switch-client', { client: clientId, session: previous.sessionId })
    await rpc('select-window', { client: clientId, window: previous.windowId })
  }
})


test('switchc focuses the targeted split within a window and across windows', async () => {
  let current = await state(), client = current.model.clients.find((item: { id: string }) => item.id === current.clientId)
  let firstUrl = `${url}/switchc-first`, secondUrl = `${url}/switchc-second`
  let window = await rpc('new-window', { session: client.sessionId, client: client.id, url: firstUrl })
  let focusedUrl = () => application.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())
  try {
    let first = window.panes[0], second = await rpc('split-window', { pane: first.id, url: secondUrl })
    for (let pane of [first, second]) {
      await rpc('wait', { pane: pane.id, selector: 'h1' })
      await expect(chrome.locator(`[data-pane-id="${pane.id}"] [data-pane-content]`)).toHaveAttribute('data-native-page', 'true')
    }
    await rpc('select-pane', { client: client.id, pane: first.id })
    await rpc('focus-page', { client: client.id })
    await expect.poll(focusedUrl).toBe(firstUrl)
    let switchToSecond = async () => {
      await promisify(execFile)(process.execPath, ['bin/bmux.mjs', 'switchc', '-t', second.id], {
        env: { ...process.env, BMUX_AGENT_ID: 'test-agent', BMUX_DATA_DIR: directory }, timeout: 20_000,
      })
      await expect(chrome.locator(`[data-pane-id="${second.id}"]`)).toHaveAttribute('data-focused-pane', 'true')
      await expect.poll(focusedUrl).toBe(secondUrl)
    }
    await switchToSecond()
    await rpc('select-window', { client: client.id, window: client.windowId })
    await expect(chrome.locator(`[data-pane-id="${client.paneId}"]`)).toHaveAttribute('data-focused-pane', 'true')
    await switchToSecond()
    await rpc('eval', { pane: second.id, expression: "addEventListener('keydown', event => document.title = event.key, { once: true })" })
    await sendNativeKeys(application, [{ keyCode: 'F8' }])
    await expect.poll(() => rpc('eval', { pane: second.id, expression: 'document.title' })).toBe('F8')

    let other = await rpc('attach-session', { session: client.sessionId })
    try {
      await expect.poll(async () => (await state()).focusedClientId).toBe(other.id)
      await rpc('command-line', { line: `switchc -c ${client.id} -t ${first.id}` })
      expect((await state()).focusedClientId).toBe(other.id)
      await activate()
      await expect.poll(focusedUrl).toBe(firstUrl)
    } finally {
      await rpc('detach-client', { client: other.id })
    }
  } finally {
    await rpc('select-window', { client: client.id, window: client.windowId })
    await rpc('kill-window', { window: window.id, confirm: true })
  }
})

test('switchc selects panes across sessions, preserves zoom with -Z and supports client modes', async () => {
  let current = await state(), original = current.model.clients.find((client: any) => client.id === current.clientId)!
  let target = await rpc('new-session', { name: 'switchc-target' })
  let window = target.windows[0], first = window.panes[0]
  let secondUrl = `${url}/switchc-session`
  let second = await rpc('split-window', { pane: first.id, url: secondUrl })
  let selection = async () => (await state()).model.clients.find((client: any) => client.id === original.id)
  let line = (line: string) => rpc('command-line', { client: original.id, line })
  try {
    await open(); await prompt().fill(`switchc -t ${second.id}`); await prompt().press('Enter')
    await expect(prompt()).toHaveCount(0)
    await expect.poll(selection).toMatchObject({ sessionId: target.id, windowId: window.id, paneId: second.id })
    await expect(chrome.locator(`[data-pane-id="${second.id}"]`)).toHaveAttribute('data-focused-pane', 'true')
    await rpc('wait', { pane: second.id, selector: 'h1' })
    await expect.poll(() => application.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())).toBe(secondUrl)
    await line('switchc -l')
    expect(await selection()).toMatchObject({ sessionId: original.sessionId, windowId: original.windowId })
    await line('switchc -l')
    await rpc('toggle-pane-zoom', { client: original.id })
    await line(`switchc -Zt${first.id}`)
    expect(await selection()).toMatchObject({ paneId: first.id, zoomedPaneId: first.id })
    await line(`switch-client -t ${second.id}`)
    expect(await selection()).toMatchObject({ paneId: second.id, zoomedPaneId: null })
    await line('switchc -T prefix')
    await rpc('focus-page', { client: original.id })
    await sendNativeKeys(application, [{ keyCode: ':' }])
    await expect(prompt()).toBeFocused()
    await prompt().fill('switchc -Er'); await prompt().press('Enter')
    await expect.poll(selection).toMatchObject({ readOnly: true, ignoreSize: true })
    await expect(line('reload')).rejects.toThrow('read-only')
    await open(); await prompt().fill('switchc -r'); await prompt().press('Enter')
    await expect.poll(selection).toMatchObject({ readOnly: false, ignoreSize: false })
    await line('switchc -n -O creation')
    expect((await selection()).sessionId).not.toBe(target.id)
  } finally {
    if ((await selection()).readOnly) await line('switchc -r')
    await rpc('switch-client', { client: original.id, session: original.sessionId })
    await rpc('select-window', { client: original.id, window: original.windowId })
    await rpc('kill-session', { session: target.id, confirm: true })
  }
})

test('shortcut follow-ups switch sessions and let other keys reach the page', async () => {
  let current = await state(), client = current.model.clients.find((item: any) => item.id === current.clientId)
  let configFile = path.join(directory, 'config.yaml'), originalConfig = await fs.readFile(configFile, 'utf8'), config = parse(originalConfig)
  let sessions: string[] = []
  let makeSession = async (name: string) => {
    let session = await rpc('new-session', { name })
    sessions.push(session.id)
    return session
  }
  let selectedSession = async () => (await state()).model.clients.find((item: any) => item.id === client.id).sessionId
  let key = (keyCode: string, modifiers: Electron.KeyboardInputEvent['modifiers'] = []) => sendNativeKeys(application, [{ keyCode, modifiers }])
  try {
    let work = await makeSession('follow-up-work'), tasks = await makeSession('follow-up-tasks'), support = await makeSession('follow-up-support')
    let workPane = work.windows[0].panes[0].id
    let workUrl = `${url}/shortcut-follow-up`
    config.keyboard.shortcuts['Cmd+G'] = {
      action: 'switchc -t follow-up-work', timeoutMs: 2000,
      followUp: { t: 'switchc -t follow-up-tasks', s: 'switchc -t follow-up-support' },
    }
    config.keyboard.shortcuts['Cmd+Shift+G'] = {
      action: 'switchc -t missing-follow-up-session', timeoutMs: 2000,
      followUp: { t: 'switchc -t follow-up-tasks' },
    }
    await fs.writeFile(configFile, stringify(config))
    await expect.poll(async () => (await state()).keyboard.shortcuts['Cmd+G']).toMatchObject(config.keyboard.shortcuts['Cmd+G'])
    await rpc('switch-client', { client: client.id, session: work.id })
    await rpc('navigate', { pane: workPane, url: workUrl })
    await expect.poll(() => application.context().pages().some(page => page.url() === workUrl)).toBe(true)
    let workPage = application.context().pages().find(page => page.url() === workUrl)!
    let input = workPage.getByRole('textbox', { name: 'Typing test' })
    await expect(input).toBeVisible()
    await rpc('switch-client', { client: client.id, session: client.sessionId })
    await rpc('focus-page', { client: client.id })

    for (let [letter, destination] of [['t', tasks.id], ['s', support.id]]) {
      await key('g', ['meta'])
      await expect.poll(selectedSession).toBe(work.id)
      await key(letter)
      await expect.poll(selectedSession).toBe(destination)
    }
    await rpc('switch-client', { client: client.id, session: work.id })
    await rpc('focus-page', { client: client.id })
    await input.focus()
    await expect.poll(() => application.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())).toBe(workUrl)
    await key('g', ['meta'])
    await input.press('a')
    await input.press('t')
    await expect(input).toHaveValue('at')

    await key('g', ['meta'])
    // This pause exercises the real expiry deadline.
    await new Promise(resolve => setTimeout(resolve, 2100))
    await input.press('t')
    await expect(input).toHaveValue('att')

    await key('g', ['meta', 'shift'])
    await input.press('t')
    await expect(input).toHaveValue('attt')
    expect(await selectedSession()).toBe(work.id)
  } finally {
    await fs.writeFile(configFile, originalConfig)
    await expect.poll(async () => (await state()).keyboard.shortcuts['Cmd+G']).toBeUndefined()
    await rpc('switch-client', { client: client.id, session: client.sessionId })
    for (let session of sessions) await rpc('kill-session', { session, confirm: true })
  }
})


test('fingerprint profiles restore device and viewport and import across profiles', async () => {
  let initial = await state(), initialClient = initial.model.clients.find((item: any) => item.id === initial.clientId)!
  let source = await rpc('profile.create', { name: 'Fingerprint source' }) as any
  let created = await rpc('new-window', { session: initialClient.sessionId, client: initialClient.id, profile: source.id, url }) as any
  await rpc('select-window', { client: initialClient.id, window: created.id })
  await rpc('select-pane', { client: initialClient.id, pane: created.panes[0].id })
  let current = await state(), client = current.model.clients.find((item: any) => item.id === current.clientId)!
  let window = current.model.sessions.flatMap((item: any) => item.windows).find((item: any) => item.id === client.windowId)!
  let pane = window.panes.find((item: any) => item.id === client.paneId)!, profile = current.model.profiles.find((item: any) => item.id === pane.profileId)!
  await rpc('profile.device.set', { pane: pane.id, profile: profile.id, device: { preset: 'pixel-8', orientation: 'portrait', locale: 'fr-FR', timezone: 'Europe/Paris' } })
  let panel = await openProfilePanel(profile.name)
  await panel.getByRole('tab', { name: 'Fingerprint', exact: true }).click()
  await panel.getByRole('tab', { name: 'Viewport', exact: true }).click()
  await panel.getByLabel('Width', { exact: true }).fill('412')
  await panel.getByLabel('Height', { exact: true }).fill('915')
  await panel.getByRole('button', { name: 'Apply viewport', exact: true }).click()
  await expect.poll(async () => (await state()).model.sessions.flatMap((item: any) => item.windows).find((item: any) => item.id === window.id).lockedViewports[pane.id]).toEqual({ width: 412, height: 915 })
  await panel.getByRole('tab', { name: 'Profiles', exact: true }).click()
  await panel.getByLabel('Profile name', { exact: true }).fill('Paris phone')
  await panel.getByRole('button', { name: 'Save current', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Profile saved')
  let saved = (await state()).model.fingerprints.find((item: any) => item.name === 'Paris phone')
  let exported = await rpc('fingerprint.export', { fingerprint: saved.id }) as any
  expect(exported.device).toMatchObject({ preset: 'pixel-8', locale: 'fr-FR', timezone: 'Europe/Paris' })
  expect(exported.viewport).toEqual({ width: 412, height: 915 })
  let target = await rpc('profile.create', { name: 'Fingerprint target' }) as any
  await panel.getByRole('button', { name: 'Close', exact: true }).click()
  await rpc('profile.device.clear', { pane: pane.id, profile: profile.id })
  await rpc('unlock-viewport', { window: window.id })
  await rpc('pane.profile.set', { pane: pane.id, profile: target.id, reload: true })
  panel = await openProfilePanel(target.name)
  await panel.getByRole('tab', { name: 'Fingerprint', exact: true }).click()
  await panel.locator('summary').filter({ hasText: /^Share profiles$/ }).click()
  await panel.getByLabel('Profile JSON', { exact: true }).fill(JSON.stringify({ ...exported, id: 'fingerprint_imported', name: 'Imported phone' }))
  await panel.getByRole('button', { name: 'Import profile', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Profile imported')
  await panel.getByRole('button', { name: 'Apply to pane', exact: true }).click()
  await expect(panel.getByRole('status')).toHaveText('Profile applied')
  let updated = (await state()).model.sessions.flatMap((item: any) => item.windows).find((item: any) => item.id === window.id)
  expect(updated.panes.find((item: any) => item.id === pane.id)).toMatchObject({ profileId: target.id, device: exported.device })
  expect(updated.lockedViewports[pane.id]).toEqual(exported.viewport)
  await panel.getByRole('button', { name: 'Lock to browser profile', exact: true }).click()
  await expect(panel.getByText('Locked to Imported phone', { exact: true })).toBeVisible()
  let inherited = await rpc('new-window', { session: initialClient.sessionId, profile: target.id }) as any
  expect(inherited.panes[0].device).toEqual(exported.device)
  expect(inherited.lockedViewports[inherited.panes[0].id]).toEqual(exported.viewport)
  await panel.getByRole('button', { name: 'Edit', exact: true }).click()
  await panel.getByRole('tab', { name: 'Viewport', exact: true }).click()
  await panel.getByLabel('Width', { exact: true }).fill('430')
  await panel.getByRole('button', { name: 'Save changes', exact: true }).click()
  await expect(panel.getByRole('alertdialog', { name: 'Update existing panes?' })).toBeVisible()
  await panel.getByRole('button', { name: 'Later', exact: true }).click()
  await expect(panel.getByRole('button', { name: 'Apply and refresh', exact: true })).toBeVisible()
  let latest = await rpc('new-window', { session: initialClient.sessionId, profile: target.id }) as any
  expect(latest.lockedViewports[latest.panes[0].id]).toEqual({ width: 430, height: 915 })
  await panel.getByRole('button', { name: 'Apply and refresh', exact: true }).click()
  await expect.poll(async () => (await state()).model.sessions.flatMap((item: any) => item.windows).find((item: any) => item.id === window.id).lockedViewports[pane.id]).toEqual({ width: 430, height: 915 })
  await panel.screenshot({ path: path.resolve('artifacts/fingerprint-profiles.png') })
  await panel.getByRole('tab', { name: 'Device', exact: true }).click()
  await expect(panel.getByLabel('Device', { exact: true })).toHaveValue('pixel-8')
  await expect(panel.getByLabel('Locale', { exact: true })).toHaveValue('fr-FR')
  await panel.getByRole('tab', { name: 'HTTP cache', exact: true }).click()
  await expect(panel.getByRole('button', { name: 'Clear HTTP cache', exact: true })).toBeVisible()
  await panel.getByRole('tab', { name: 'Viewport', exact: true }).focus()
  await chrome.keyboard.press('ArrowLeft')
  await expect(panel.getByRole('tab', { name: 'Proxy', exact: true })).toBeFocused()
  await expect(panel.getByRole('tabpanel', { name: 'Proxy settings', exact: true })).toBeVisible()
  await panel.screenshot({ path: path.resolve('artifacts/fingerprint-connection.png') })
  await panel.getByRole('button', { name: 'Close', exact: true }).click()
  await rpc('kill-window', { window: created.id, confirm: true })
  await rpc('select-window', { client: initialClient.id, window: initialClient.windowId })
})
