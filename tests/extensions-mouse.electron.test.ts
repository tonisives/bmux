import { test, expect, _electron as electron } from '@playwright/test'
import { closeTestApplication } from './electron-fixture'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import https from 'node:https'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { stringify } from 'yaml'

let exec = promisify(execFile)
test('unified extensions controls and virtual mouse clicks respect profile protection and social pacing', async () => {
  let directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bmux-extensions-mouse-'))
  let application: Awaited<ReturnType<typeof electron.launch>> | undefined
  let originalPointer: { x: number; y: number } | undefined
  let movePointer = (point: { x: number; y: number }) => exec(process.execPath, ['-e', 'require(process.argv[1]).move(Number(process.argv[2]), Number(process.argv[3]))', path.resolve('out/native/pointer.node'), String(point.x), String(point.y)])
  let recording: Promise<void> | undefined, recordingVideo: ReturnType<typeof exec> | undefined, stopped = false
  let frames: { file: string; at: number }[] = [], chapters: { title: string; at: number }[] = [], pointerCues: { at: number; x: number; y: number }[] = []
  let destination = path.resolve('artifacts/extensions-mouse-demo'), started = 0
  let crop: { x: number; y: number; width: number; height: number } | undefined
  let record = process.env.BMUX_RECORD_DEMO === '1'
  let hold = async (ms = 1400) => { if (record) await new Promise(resolve => setTimeout(resolve, ms)) }
  let chapter = async (title: string) => { console.log(title); chapters.push({ title, at: (Date.now() - started) / 1000 }); await hold(700) }
  let server: https.Server | undefined
  let respond: http.RequestListener = (_request, response) => {
    response.setHeader('Content-Type', 'text/html')
    response.end(`<!doctype html><meta charset="utf-8"><title>Mouse movement demo</title><style>body{background:#171b20;color:#e1e5e9;font:20px system-ui;padding:60px}h1{font-size:32px}nav{display:flex;gap:180px;margin:100px 0}a{color:#bdcdb0;background:#29312a;padding:24px;text-decoration:none}output{color:#b6c6a8}</style><h1>Extensions and virtual mouse</h1><p>Local fixture · automated link clicks</p><nav><a id="first" href="#first">First link</a><a id="second" href="#second">Second link</a></nav><output>No clicks yet</output><input aria-label="Human input" style="margin-left:40px;width:160px"><script>window.events=[];for(let type of ['mousemove','click'])document.addEventListener(type,event=>{window.events.push({type,x:event.clientX,y:event.clientY,trusted:event.isTrusted,at:performance.now(),wall:Date.now()});if(type==='click'){event.preventDefault();document.querySelector('output').textContent=event.target.textContent+' clicked'}})</script>`)
  }
  try {
    await exec('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'fixture.key', '-out', 'fixture.pem', '-days', '1', '-subj', '/CN=x.com'], { cwd: directory })
    server = https.createServer({ key: await fs.readFile(path.join(directory, 'fixture.key')), cert: await fs.readFile(path.join(directory, 'fixture.pem')) }, respond)
    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve))
    let url = `https://x.com:${(server.address() as { port: number }).port}/bmux-demo`
    let plugin = path.join(directory, 'plugins/demo'), extension = path.join(directory, 'extension')
    await fs.mkdir(plugin, { recursive: true }); await fs.mkdir(extension)
    await fs.writeFile(path.join(plugin, 'plugin.yaml'), stringify({ schema_version: 1, id: 'demo', name: 'Demo page tools', version: '1', actions: [{ id: 'click', title: 'Click second link', command: ['node', './click.mjs'], capabilities: ['browser.write'] }, { id: 'read', title: 'Read page', command: ['node', './read.mjs'], capabilities: ['browser.read'] }] }))
    await fs.writeFile(path.join(plugin, 'click.mjs'), `import {execFileSync} from 'node:child_process';execFileSync(process.env.BMUX_CLI,['plugin','host','click','--stdin'],{input:JSON.stringify({selector:'#first'}),stdio:['pipe','pipe','pipe']});`)
    await fs.writeFile(path.join(plugin, 'read.mjs'), `import {execFileSync} from 'node:child_process';execFileSync(process.env.BMUX_CLI,['plugin','host','dom','--stdin'],{input:'{}',stdio:['pipe','pipe','pipe']});`)
    await fs.writeFile(path.join(extension, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Demo extension', version: '1.0', content_scripts: [{ matches: ['https://x.com/*'], js: ['content.js'] }] }))
    await fs.writeFile(path.join(extension, 'content.js'), 'document.documentElement.dataset.demoExtension="enabled"')
    await fs.writeFile(path.join(directory, 'config.yaml'), stringify({ vimEditing: false, browser: { adblock: false, autoUpdateFilters: false }, keyboard: {}, plugins: { demo: { enabled: true } } }))
    application = await electron.launch({ args: [process.cwd(), '--no-proxy-server', '--host-resolver-rules=MAP x.com 127.0.0.1', '--ignore-certificate-errors'], env: { ...process.env, BMUX_AGENT_ID: 'test-agent', BMUX_DATA_DIR: directory, BMUX_CONFIG: path.join(directory, 'config.yaml'), BMUX_BACKGROUND: '0' } })
    await expect.poll(() => application!.context().pages().some(page => page.url().endsWith('/renderer/index.html')), { timeout: 15000 }).toBe(true)
    let chrome = application.context().pages().find(page => page.url().endsWith('/renderer/index.html'))!
    let rpc = (method: string, args: Record<string, unknown> = {}) => chrome.evaluate(({ method, args }) => (window as any).bmux.command({ method, args }), { method, args })
    let state = await chrome.evaluate(() => (window as any).bmux.state()), client = state.model.clients.find((item: any) => item.id === state.clientId), pane = client.paneId
    let cli = async (method: string, args: Record<string, unknown>) => {
      let result = await exec(process.execPath, [path.resolve('bin/bmux.mjs'), 'rpc', method, JSON.stringify(args)], { env: { ...process.env, BMUX_AGENT_ID: 'test-agent', BMUX_DATA_DIR: directory }, timeout: 20000 })
      let value = JSON.parse(result.stdout)
      expect(value.ok, value.error).toBe(true)
      return value.result
    }
    await rpc('activate-client', { client: client.id })
    await application.evaluate(({ BaseWindow, screen }) => { let area = screen.getPrimaryDisplay().workArea; BaseWindow.getFocusedWindow()?.setBounds({ x: area.x + 20, y: area.y + 20, width: Math.min(1280, area.width - 40), height: Math.min(800, area.height - 40) }) })
    if (process.platform === 'darwin') {
      originalPointer = await application.evaluate(({ screen }) => screen.getCursorScreenPoint())
      let parked = await application.evaluate(({ screen }) => { let { x, y } = screen.getPrimaryDisplay().workArea; return { x, y } })
      // An inherited native cursor over the page produces hover events after navigation.
      await movePointer(parked)
      await expect.poll(() => application!.evaluate(({ screen }) => screen.getCursorScreenPoint())).toEqual(parked)
    }
    await rpc('extension.load', { profile: 'profile_default', path: extension })
    await chrome.getByRole('button', { name: 'Address', exact: true }).click()
    let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
    await address.fill(url); await address.press('Enter')
    await expect.poll(() => application!.context().pages().some(page => page.url() === url)).toBe(true)
    let page = application.context().pages().find(page => page.url() === url)!
    await expect(page.locator('h1')).toHaveText('Extensions and virtual mouse')
    await expect(page.locator('html')).toHaveAttribute('data-demo-extension', 'enabled')
    await expect.poll(() => application!.evaluate(({ BaseWindow }, url) => BaseWindow.getAllWindows().some(window => window.isVisible() && window.contentView.children.some((view: any) => view.webContents?.getURL() === url && view.getBounds().height > 100)), url)).toBe(true)
    if (record) {
      await exec('/usr/bin/caffeinate', ['-u', '-t', '1'])
      await fs.mkdir(path.join(destination, 'frames'), { recursive: true })
      crop = await application.evaluate(({ BaseWindow, screen }) => {
        let bounds = BaseWindow.getFocusedWindow()!.getBounds(), scale = screen.getPrimaryDisplay().scaleFactor
        return { x: Math.round(bounds.x * scale), y: Math.round(bounds.y * scale), width: Math.round(bounds.width * scale), height: Math.round(bounds.height * scale) }
      })
      await chrome.exposeFunction('recordDemoClick', (x: number, y: number) => { if (!stopped) pointerCues.push({ at: (Date.now() - started) / 1000, x, y }) })
      await chrome.evaluate(() => document.addEventListener('mousedown', event => { void (window as any).recordDemoClick(event.clientX, event.clientY) }, true))
      started = Date.now()
      let recorder = path.join(directory, 'record-screen'), ready = path.join(destination, 'ready.txt')
      await exec('/usr/bin/swiftc', ['capture/record-screen.swift', '-j4', '-o', recorder])
      started = Date.now()
      recordingVideo = exec(recorder, [path.join(destination, 'screen.mov'), ready, '30'], { timeout: 45000 })
      await expect.poll(async () => (await fs.stat(ready).catch(() => ({ size: 0 }))).size, { timeout: 15000 }).toBeGreaterThan(0)
      started = Math.round(Number(await fs.readFile(ready, 'utf8')) * 1000)
      recording = (async () => {
        while (!stopped) {
          let file = `${String(frames.length).padStart(5, '0')}.jpg`, before = Date.now()
          await exec('/usr/sbin/screencapture', ['-x', '-m', '-tjpg', path.join(destination, 'frames', file)])
          frames.push({ file, at: ((before + Date.now()) / 2 - started) / 1000 })
          await new Promise(resolve => setTimeout(resolve, 60))
        }
      })()
    }
    await chapter('Extensions beside each pane profile')
    let extensions = chrome.getByRole('button', { name: 'Extensions', exact: true })
    expect(await extensions.evaluate(button => !!button.parentElement?.querySelector('button[aria-label*="profile" i]'))).toBe(true)
    await expect(chrome.locator('header').getByRole('button', { name: 'Extensions', exact: true })).toHaveCount(0)
    await extensions.click()
    let panel = chrome.getByRole('dialog', { name: 'Extensions', exact: true }), toggle = panel.getByRole('switch', { name: 'Enable Demo extension', exact: true })
    await panel.getByRole('tab', { name: 'Chrome extensions', exact: true }).click()
    await expect(toggle).toBeChecked(); await hold()
    await toggle.click(); await expect(toggle).not.toBeChecked(); await hold()
    await toggle.click(); await expect(toggle).toBeChecked()
    await chapter('Plugins in the same view')
    await panel.getByRole('tab', { name: 'Plugins', exact: true }).click()
    let pluginToggle = panel.getByRole('switch', { name: 'Enable Demo page tools', exact: true })
    await expect(pluginToggle).toBeChecked(); await hold()
    await pluginToggle.click(); await expect(pluginToggle).not.toBeChecked(); await hold()
    await pluginToggle.click(); await expect(pluginToggle).toBeChecked()
    await panel.getByRole('button', { name: 'Close', exact: true }).click()
    await chapter('Anti-bot mouse movement and three-second delay')
    await chrome.getByRole('button', { name: /^Profile: default/ }).click()
    let profile = chrome.getByRole('dialog', { name: 'Profile', exact: true })
    await profile.getByRole('tab', { name: 'Bot', exact: true }).click()
    let movement = profile.getByRole('switch', { name: 'Simulate mouse movement', exact: true })
    await expect(movement).toBeChecked()
    await expect(profile.getByRole('spinbutton', { name: 'Social site delay (seconds)' })).toHaveValue('3')
    await movement.scrollIntoViewIfNeeded()
    await hold(2400)
    await profile.getByRole('button', { name: 'Close', exact: true }).click()
    await page.evaluate(() => { (window as any).events = [] })
    let pointer = page.locator('#bmux-virtual-mouse')
    let reading = page.locator('#bmux-agent-reading')
    let expectClickPause = async () => {
      let elapsed = await page.evaluate(() => {
        let clickedAt = (window as any).events.filter((event: any) => event.type === 'click').at(-1)?.wall
        return clickedAt === undefined ? undefined : Date.now() - clickedAt
      })
      expect(elapsed).toBeDefined()
      expect(elapsed).toBeGreaterThanOrEqual(800)
    }
    await expect(pointer).toHaveCount(0)
    // Reading pulses the page without inventing a pointer position or hover input.
    let content = await cli('dom', { pane })
    expect(content.content).toContain('Extensions and virtual mouse')
    await expect(reading).toBeVisible()
    await expect(pointer).toHaveCount(0)
    expect(await reading.evaluate(element => getComputedStyle(element).pointerEvents)).toBe('none')
    expect(await page.evaluate(() => (window as any).events)).toHaveLength(0)
    await fs.mkdir('artifacts', { recursive: true })
    await page.screenshot({ path: 'artifacts/agent-reading.png' })
    await expect(reading).toBeHidden()
    let readRun = await rpc('plugin.run', { action: 'demo/read' })
    await expect.poll(async () => (await rpc('plugin.runs')).find((item: any) => item.id === readRun.id)?.status, { timeout: 20000 }).toBe('completed')
    await expect(reading).toBeVisible()
    await expect(pointer).toHaveCount(0)
    // Keep showing the pointer on the destination of an automated navigation.
    await cli('navigate', { pane, url: `${url}?cli-navigation`, waitUntil: 'none' })
    await expect(page).toHaveURL(`${url}?cli-navigation`)
    await expect(pointer).toBeVisible()
    expect(await page.evaluate(() => (window as any).events)).toHaveLength(0)
    await chapter('Virtual pointer moves between automated link clicks')
    await cli('click', { pane, selector: '#first' })
    await expectClickPause()
    await expect(page.locator('output')).toHaveText('First link clicked')
    await expect(pointer).toBeVisible()
    expect(await pointer.evaluate(element => getComputedStyle(element).pointerEvents)).toBe('none')
    // Keep the pointer visible throughout the normal delay between clicks.
    await page.waitForTimeout(2100)
    await expect(pointer).toBeVisible()
    await fs.mkdir('artifacts', { recursive: true })
    await page.screenshot({ path: 'artifacts/virtual-mouse-visible.png' })
    await cli('click', { pane, selector: '#second' })
    await expect(page.locator('output')).toHaveText('Second link clicked')
    await expect(pointer).toBeVisible()
    let target = await page.locator('#second').boundingBox(), position = await pointer.boundingBox()
    expect(position!.x).toBeCloseTo(target!.x + target!.width / 2, 0)
    expect(position!.y).toBeCloseTo(target!.y + target!.height / 2, 0)
    let events = await page.evaluate(() => (window as any).events), clicks = events.filter((event: any) => event.type === 'click')
    expect(events.filter((event: any) => event.type === 'mousemove').length).toBeGreaterThanOrEqual(40)
    let firstMoves = events.filter((event: any) => event.type === 'mousemove' && event.at < clicks[0].at)
    let speeds = firstMoves.slice(1).map((event: any, index: number) => Math.hypot(event.x - firstMoves[index].x, event.y - firstMoves[index].y) / Math.max(1, event.at - firstMoves[index].at))
    expect(Math.max(...speeds)).toBeGreaterThan(Math.min(...speeds) * 2)
    expect(clicks).toHaveLength(2); expect(clicks.every((event: any) => event.trusted)).toBe(true)
    expect(clicks[1].at - clicks[0].at).toBeGreaterThanOrEqual(1900)
    await hold(1700)
    if (record) { stopped = true; await recording; await fs.writeFile(path.join(destination, 'capture.json'), JSON.stringify({ source: 'Native Tart guest recording; disposable profile and local social-site fixture', video: 'screen.mov', crop, frames, chapters, pointerCues, duration: (frames.at(-1)?.at ?? 0) + .1 }, null, 2)) }
    // Plugin clicks and raw CDP clicks share the same animated input path.
    await page.evaluate(() => { (window as any).events = [] })
    let run = await rpc('plugin.run', { action: 'demo/click' })
    await expect.poll(async () => (await rpc('plugin.runs')).find((item: any) => item.id === run.id)?.status, { timeout: 20000 }).toBe('completed')
    await expectClickPause()
    await expect(page.locator('output')).toHaveText('First link clicked')
    expect(await page.evaluate(() => (window as any).events.filter((event: any) => event.type === 'mousemove').length)).toBeGreaterThanOrEqual(20)
    let point = await page.locator('#second').evaluate(element => { let r = element.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })
    await page.evaluate(() => { (window as any).events = [] })
    await cli('cdp', { pane, method: 'Input.dispatchMouseEvent', params: { type: 'mouseMoved', ...point, button: 'none' } })
    let hoverMoves = await page.evaluate(() => (window as any).events.filter((event: any) => event.type === 'mousemove').length)
    expect(hoverMoves).toBeGreaterThanOrEqual(20)
    await cli('cdp', { pane, method: 'Input.dispatchMouseEvent', params: { type: 'mousePressed', ...point, button: 'left', clickCount: 1 } })
    let following = cli('eval', { pane, expression: 'window.afterRawClick = Date.now()' })
    await cli('cdp', { pane, method: 'Input.dispatchMouseEvent', params: { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 } })
    expect(await page.evaluate(() => (window as any).events.filter((event: any) => event.type === 'mousemove').length)).toBe(hoverMoves)
    // Release acknowledges promptly; the following action still observes click pacing.
    await following
    expect(await page.evaluate(() => (window as any).afterRawClick - (window as any).events.filter((event: any) => event.type === 'click').at(-1).wall)).toBeGreaterThanOrEqual(800)
    // The default pointer setting is independent of every Anti-bot exclusion.
    for (let mode of ['profile-off', 'pane-off', 'excluded-site', 'local-address']) {
      await rpc('profile.anti-bot.set', { profile: 'profile_default', enabled: mode !== 'profile-off' })
      await rpc('pane.anti-bot.set', { pane, enabled: mode !== 'pane-off' })
      if (mode === 'excluded-site') await rpc('profile.anti-bot.site.set', { profile: 'profile_default', host: 'x.com', enabled: false })
      if (mode === 'local-address') await rpc('profile.anti-bot.site.remove', { profile: 'profile_default', host: 'x.com' })
      let destinationUrl = `${mode === 'local-address' ? url.replace('x.com', '127.0.0.1') : url}?${mode}`
      // Human navigation clears the old overlay before fresh CLI activity.
      await rpc('navigate', { pane, url: destinationUrl })
      await expect(page).toHaveURL(destinationUrl)
      await expect(pointer).toHaveCount(0)
      await cli('dom', { pane })
      await expect(reading).toBeVisible()
      await expect(pointer).toHaveCount(0)
      await page.evaluate(() => { (window as any).events = [] })
      await cli('click', { pane, selector: '#first' })
      await expectClickPause()
      await cli('click', { pane, selector: '#second' })
      await expect(page.locator('output')).toHaveText('Second link clicked')
      expect(await page.evaluate(() => (window as any).events.filter((event: any) => event.type === 'mousemove').length), mode).toBeGreaterThanOrEqual(40)
    }
    // Native guest input hits the shield while agent CDP input still reaches the page.
    await expect.poll(async () => (await chrome.evaluate(() => (window as any).bmux.state())).lockedAgentPanes).toContain(pane)
    let dock = application.context().pages().find(item => item.url().endsWith('#plugin-overlay'))!
    await expect(dock.getByRole('tab', { name: 'Agent control', exact: true })).toBeVisible()
    await dock.getByRole('tab', { name: 'Agent control', exact: true }).click()
    await expect(dock.getByRole('status')).toHaveText('Agent controlling · input locked')
    await dock.getByRole('button', { name: 'Allow page input (5 min)', exact: true }).click()
    await expect(dock.getByRole('tab', { name: 'Agent control', exact: true })).toHaveAttribute('aria-selected', 'false')
    await expect.poll(async () => (await chrome.evaluate(() => (window as any).bmux.state())).lockedAgentPanes).not.toContain(pane)
    await dock.getByRole('tab', { name: 'Agent control', exact: true }).click()
    await dock.getByRole('button', { name: 'Restore agent lock', exact: true }).click()
    await expect(dock.getByRole('status')).toHaveText('Agent controlling · input locked')
    let nativeClick = async (target = page.locator('input'), typeText = true) => {
      let point = await target.evaluate(element => { let r = element.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })
      let location = await application!.evaluate(({ BaseWindow }, { url, point }) => {
        let window = BaseWindow.getAllWindows().find(window => window.isVisible() && window.contentView.children.some((view: any) => view.webContents?.getURL() === url))!
        let page = window.contentView.children.find((view: any) => view.webContents?.getURL() === url)!
        let origin = window.getContentBounds(), bounds = page.getBounds()
        return { x: origin.x + bounds.x + point.x, y: origin.y + bounds.y + point.y }
      }, { url: page.url(), point })
      await exec('/usr/bin/osascript', ['-l', 'JavaScript', '-e', `ObjC.import('CoreGraphics'); [5,1,2].forEach(type => { $.CGEventPost(0,$.CGEventCreateMouseEvent(null,type,$.CGPointMake(${location.x},${location.y}),0)); delay(.08) }); ${typeText ? '[true,false].forEach(down => { let event=$.CGEventCreateKeyboardEvent(null,0,down); $.CGEventSetFlags(event,0); $.CGEventPost(0,event); delay(.08) });' : ''}`])
    }
    if (process.platform === 'darwin') {
      await page.evaluate(() => { (window as any).events = [] })
      await nativeClick()
      await expect(page.locator('input')).toHaveValue('')
      expect(await page.evaluate(() => (window as any).events)).toHaveLength(0)
      await exec('/usr/sbin/screencapture', ['-x', 'artifacts/agent-input-locked.png'])
      await cli('dom', { pane })
      let lastUsed = (await chrome.evaluate(() => (window as any).bmux.state())).activeAgents.find((actor: any) => actor.paneId === pane).lastUsed
      await dock.getByRole('button', { name: 'Agent information', exact: true }).click()
      let agentDialog = chrome.getByRole('dialog', { name: 'Agent information', exact: true })
      await expect(agentDialog).toContainText('test-agent')
      await chrome.screenshot({ path: 'artifacts/agent-input-lock-information.png' })
      let beforeOverride = Date.now()
      await agentDialog.getByRole('button', { name: 'Override agent lock (5 min)', exact: true }).click()
      await expect.poll(async () => (await chrome.evaluate(() => (window as any).bmux.state())).lockedAgentPanes).not.toContain(pane)
      let expiry = (await chrome.evaluate(() => (window as any).bmux.state())).agentLockOverrides[pane]
      expect(expiry).toBeGreaterThanOrEqual(beforeOverride + 5 * 60_000)
      expect(expiry).toBeLessThanOrEqual(Date.now() + 5 * 60_000)
      await expect(agentDialog).toBeHidden()
      await expect(dock.getByRole('tab', { name: 'Agent control', exact: true })).toHaveAttribute('aria-selected', 'false')
      await chrome.screenshot({ path: 'artifacts/agent-input-lock-override.png' })
      await expect.poll(() => application!.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())).toBe(page.url())
      await nativeClick()
      await expect(page.locator('input')).toHaveValue('a')
      await chrome.locator(`[data-pane-id="${pane}"]`).getByRole('button', { name: 'Active agent', exact: true }).click()
      await agentDialog.getByRole('button', { name: 'Restore agent lock', exact: true }).click()
      await expect.poll(async () => (await chrome.evaluate(() => (window as any).bmux.state())).lockedAgentPanes).toContain(pane)
      let restored = await chrome.evaluate(() => (window as any).bmux.state())
      expect(restored.agentLockOverrides[pane]).toBeUndefined()
      expect(restored.activeAgents.find((actor: any) => actor.paneId === pane).lastUsed).toBe(lastUsed)
      await agentDialog.getByRole('button', { name: 'Close', exact: true }).click()
      await expect.poll(() => application!.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getTitle())).toBe('Agent input lock')
      await nativeClick()
      await expect(page.locator('input')).toHaveValue('a')
      await page.locator('input').evaluate((input: HTMLInputElement) => { input.value = '' })
      await exec('/usr/bin/osascript', ['-l', 'JavaScript', '-e', "ObjC.import('CoreGraphics'); [true,false].forEach(down => { let event=$.CGEventCreateKeyboardEvent(null,37,down); $.CGEventSetFlags(event,1<<20); $.CGEventPost(0,event); delay(.08) });"])
      await expect(address).toBeVisible()
      await address.press('Escape')
      // Wait for the main-process inactivity timeout, independently of the page clock.
      await expect.poll(async () => (await chrome.evaluate(() => (window as any).bmux.state())).lockedAgentPanes, { timeout: 25000 }).not.toContain(pane)
      await expect(pointer).toBeHidden()
      await nativeClick()
      await expect(page.locator('input')).toHaveValue('a')
      expect(await page.evaluate(() => (window as any).events.some((event: any) => event.type === 'click'))).toBe(true)
      let parked = await application.evaluate(({ screen }) => { let { x, y } = screen.getPrimaryDisplay().workArea; return { x, y } })
      await movePointer(parked)
    }
    // Reads linger briefly and never create or renew an inactive pointer.
    await page.clock.install()
    await page.clock.pauseAt(new Date(Date.now() + 1000))
    await cli('dom', { pane })
    await expect(reading).toBeVisible()
    await expect(pointer).toBeHidden()
    await page.clock.fastForward(2399)
    await expect(reading).toBeVisible()
    await page.clock.fastForward(1)
    await expect(reading).toBeHidden()
    await cli('eval', { pane, expression: 'location.hash = "reading"; document.body.innerText' })
    await expect(reading).toBeVisible()
    await page.clock.fastForward(2400)
    await expect(reading).toBeHidden()
    await expect(pointer).toBeHidden()
    await cli('click', { pane, selector: '#first' })
    await expect(pointer).toBeVisible()
    await page.clock.fastForward(19000)
    await expect(pointer).toBeVisible()
    await cli('dom', { pane })
    await expect(reading).toBeVisible()
    await page.clock.fastForward(1001)
    await expect(pointer).toBeHidden()
    await cli('dom', { pane })
    await expect(pointer).toBeHidden()
    await cli('click', { pane, selector: '#first' })
    await expect(pointer).toBeVisible()
    await page.clock.resume()
    await chrome.locator(`[data-pane-id="${pane}"]`).getByRole('button', { name: 'Active agent', exact: true }).click()
    let agent = chrome.getByRole('dialog', { name: 'Agent information', exact: true })
    await expect(agent.getByRole('button', { name: 'Hide agent cursor', exact: true })).toBeVisible()
    await expect(agent.getByRole('status')).toHaveCount(0)
    await expect(agent).not.toContainText('Agent controlling')
    await agent.getByRole('button', { name: 'Hide agent cursor', exact: true }).click()
    await expect(agent).toBeHidden()
    await expect(pointer).toBeHidden()
    await cli('click', { pane, selector: '#first' })
    await expect(page.locator('output')).toHaveText('First link clicked')
    await expect(pointer).toBeHidden()
    await cli('navigate', { pane, url: `${url.replace('x.com', '127.0.0.1')}?cursor-hidden` })
    await expect(page).toHaveURL(/cursor-hidden/)
    await expect(pointer).toBeHidden()
    await chrome.locator(`[data-pane-id="${pane}"]`).getByRole('button', { name: 'Active agent', exact: true }).click()
    await agent.getByRole('button', { name: 'Show agent cursor', exact: true }).click()
    await expect(pointer).toBeVisible()
    await chrome.screenshot({ path: 'artifacts/agent-cursor-controls.png' })
    await agent.getByRole('button', { name: 'Close', exact: true }).click()
    await chrome.getByRole('button', { name: /^Profile: default/ }).click()
    await profile.getByRole('tab', { name: 'Bot', exact: true }).click()
    await movement.click(); await expect(movement).not.toBeChecked()
    await expect.poll(async () => (await chrome.evaluate(() => (window as any).bmux.state())).automationSafety.limits.profileLimits.profile_default.simulateMouseMovement).toBe(false)
    await profile.getByRole('button', { name: 'Close', exact: true }).click()
    await page.evaluate(() => { (window as any).events = [] })
    await cli('click', { pane, selector: '#first' })
    await expectClickPause()
    expect(await page.evaluate(() => (window as any).events.filter((event: any) => event.type === 'mousemove').length)).toBe(0)
    await rpc('navigate', { pane, url: `${url}?movement-off` })
    await expect(page).toHaveURL(`${url}?movement-off`)
    await cli('dom', { pane })
    await expect(pointer).toHaveCount(0)
    await expect(reading).toBeVisible()
    expect((await fs.readFile(path.join(directory, 'config.yaml'), 'utf8'))).toContain('simulateMouseMovement: false')
    let other = await rpc('profile.create', { name: 'Second pane' })
    await rpc('split-window', { pane, profile: other.id })
    await expect(chrome.getByRole('button', { name: 'Extensions', exact: true })).toHaveCount(2)
    await chrome.getByRole('button', { name: 'Profile: default', exact: true }).locator('..').getByRole('button', { name: 'Extensions', exact: true }).click()
    await panel.getByRole('tab', { name: 'Chrome extensions', exact: true }).click()
    await expect(panel).toContainText('Profile: default')
    await expect(toggle).toBeChecked()
    await panel.getByRole('button', { name: 'Close', exact: true }).click()
    await chrome.getByRole('button', { name: 'Choose pane profile: Second pane', exact: true }).locator('..').getByRole('button', { name: 'Extensions', exact: true }).click()
    await expect(panel).toContainText('Profile: Second pane')
    await expect(panel.getByRole('button', { name: /^Enable Demo extension/ })).toBeVisible()

  } finally {
    stopped = true; await recording; await recordingVideo
    if (record && started) await fs.writeFile(path.join(destination, 'capture.json'), JSON.stringify({ source: 'Native Tart guest recording; disposable profile and local social-site fixture', video: 'screen.mov', crop, frames, chapters, pointerCues, duration: (frames.at(-1)?.at ?? 0) + .1 }, null, 2))
    await closeTestApplication(application)
    if (originalPointer) await movePointer(originalPointer)
    if (server) { server.closeAllConnections(); await new Promise<void>(resolve => server!.close(() => resolve())) }
    await fs.rm(directory, { recursive: true, force: true })
  }
})
