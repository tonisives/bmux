import { test, expect, _electron as electron } from '@playwright/test'
import { closeTestApplication, waitForControlStatus } from './electron-fixture'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { pathToFileURL } from 'node:url'
import { stringify } from 'yaml'

for (let protection of ['cooldown', 'warning', 'lease', 'unused']) test(`external links remain manual during automation ${protection}`, async () => {
  let directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bmux-external-links-'))
  let video = await fs.readFile(path.resolve('tests/fixtures/local-media.mp4'))
  let server = http.createServer((request, response) => {
    let range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '')
    let start = range ? Number(range[1]) : 0
    let end = range?.[2] ? Math.min(Number(range[2]), video.length - 1) : video.length - 1
    response.writeHead(range ? 206 : 200, { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, ...(range ? { 'Content-Range': `bytes ${start}-${end}/${video.length}` } : {}) })
    response.end(video.subarray(start, end + 1))
  })
  let application: Awaited<ReturnType<typeof electron.launch>> | undefined
  try {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    let url = `http://one.example.com:${(server.address() as { port: number }).port}/external.mp4`
    let file = path.join(directory, 'external file.html')
    await fs.writeFile(file, '<!doctype html><title>External file</title><main>External file</main>')
    let startedAt = Date.now() - 11 * 60_000
    let ledger = protection === 'cooldown' || protection === 'warning' ? { [JSON.stringify(['profile_default', 'one.example.com'])]: { profileId: 'profile_default', siteHost: 'one.example.com', startedAt, lastUsed: startedAt + 1000, ...(protection === 'cooldown' ? { limitReachedAt: startedAt + 10 * 60_000 } : {}), ...(protection === 'warning' ? { warning: 'account-warning', warningHost: 'one.example.com' } : {}) } } : {}
    let ledgerFile = path.join(directory, 'automation-safety.json')
    await fs.writeFile(ledgerFile, JSON.stringify(ledger))
    await fs.writeFile(path.join(directory, 'config.yaml'), stringify({ keyboard: {}, browser: { adblock: false, autoUpdateFilters: false }, automation: { groups: protection === 'lease' ? { fixture: { profiles: ['profile_default'], hosts: ['one.example.com'], maxConcurrent: 1, hourly: { runs: 1 }, requiredPlugins: { 'one.example.com': 'test' } } } : {} } }))
    application = await electron.launch({ args: [process.cwd(), '--host-resolver-rules=MAP *.example.com 127.0.0.1'], env: { ...process.env, BMUX_AGENT_ID: 'test-agent', BMUX_DATA_DIR: directory, BMUX_CONFIG: path.join(directory, 'config.yaml'), BMUX_BACKGROUND: '0' } })
    await expect.poll(() => application!.context().pages().some(page => page.url().endsWith('/renderer/index.html'))).toBe(true)
    let chrome = application.context().pages().find(page => page.url().endsWith('/renderer/index.html'))!
    let command = (method: string, args: Record<string, unknown> = {}) => chrome.evaluate(({ method, args }) => (window as any).bmux.command({ method, args }), { method, args })
    let state = await chrome.evaluate(() => (window as any).bmux.state())
    expect(state.configError).toBeNull()
    let client = state.model.clients.find((item: { id: string }) => item.id === state.clientId)
    let session = state.model.sessions.find((item: { id: string }) => item.id === client.sessionId)
    await command('wait', { pane: client.paneId, expression: 'document.readyState === "complete"' })
    await expect.poll(async () => (await command('list-windows', { session: session.id }))[0].panes[0].title).toBe('about:blank')
    let original = (await command('list-windows', { session: session.id }))[0]
    let nativeId = (await command('diagnostics')).windows.find((item: { id: string }) => item.id === client.id).nativeId
    let cli = async (...args: string[]) => {
      let result = await promisify(execFile)(process.execPath, [path.resolve('bin/bmux.mjs'), ...args], { env: { ...process.env, BMUX_AGENT_ID: 'test-agent', BMUX_DATA_DIR: directory }, timeout: 20000 }).catch(error => {
        if (error.stdout) return { stdout: error.stdout }
        throw error
      })
      return JSON.parse(result.stdout)
    }
    let openThroughCli = () => cli('rpc', 'new-window', JSON.stringify({ session: session.id, client: client.id, url, 'no-start': true }))
    let expectedError = protection === 'lease' ? 'acquire an automation lease' : protection === 'warning' ? 'Automation paused' : 'Automation session limit reached'
    if (protection !== 'unused') {
      await waitForControlStatus(async (...args) => {
        let response = await cli(...args)
        expect(response.ok).toBe(true)
        return response.result
      })
      expect(await cli('diagnostics', '--no-start')).toMatchObject({ ok: true, result: { pid: application.process().pid } })
      expect(await openThroughCli()).toMatchObject({ ok: false, error: expect.stringContaining(expectedError) })
    }
    for (let route of ['open-url', 'second-instance-argv', 'second-instance-links', 'open-file']) {
      let before = await command('list-windows', { session: session.id })
      await application.evaluate(({ app }, { route, url, file }) => {
        if (route === 'open-url') app.emit('open-url', { preventDefault() {} }, url)
        else if (route === 'open-file') app.emit('open-file', { preventDefault() {} }, file)
        else app.emit('second-instance', {}, route === 'second-instance-argv' ? ['bmux', url] : ['bmux'], '', route === 'second-instance-links' ? { links: [{ url, allowFile: false }] } : {})
      }, { route, url, file })
      await expect.poll(async () => (await command('list-windows', { session: session.id })).length).toBe(before.length + 1)
      let after = await command('list-windows', { session: session.id })
      let created = after.find((window: { id: string }) => !before.some((item: { id: string }) => item.id === window.id))
      let target = route === 'open-file' ? pathToFileURL(file).href : url
      expect(created.panes[0].url).toBe(target)
      expect((await command('list-clients')).find((item: { id: string }) => item.id === client.id).windowId).toBe(created.id)
      expect(after.find((window: { id: string }) => window.id === original.id)).toEqual(original)
      await command('wait', { tab: created.panes[0].id, selector: route === 'open-file' ? 'main' : 'video' }).catch(async error => {
        console.log('EXTERNAL_LINK_FAILURE', await application!.evaluate(async ({ webContents }, target) => Promise.all(webContents.getAllWebContents().filter(contents => contents.getURL() === target).map(async contents => ({ url: contents.getURL(), loading: contents.isLoading(), media: await Promise.race([contents.executeJavaScript('({ type: document.contentType, ready: document.readyState, video: document.querySelector("video") && { width: document.querySelector("video").videoWidth, error: document.querySelector("video").error?.message } })'), new Promise(resolve => setTimeout(() => resolve('inspection timed out'), 2000))]) }))), target))
        throw error
      })
      if (route !== 'open-file') {
        await expect.poll(() => command('eval', { tab: created.panes[0].id, expression: 'document.querySelector("video")?.videoWidth' })).toBe(32)
        await command('eval', { tab: created.panes[0].id, expression: 'document.querySelector("video").muted = true; document.querySelector("video").play()' })
        await expect.poll(() => command('eval', { tab: created.panes[0].id, expression: 'document.querySelector("video").currentTime' })).toBeGreaterThan(0.2)
      }
      expect((await chrome.evaluate(() => (window as any).bmux.state())).crashes[created.panes[0].id]).toBeUndefined()
      await expect.poll(() => application!.evaluate(({ BaseWindow }, { nativeId, target }) => {
        let window = BaseWindow.fromId(nativeId)
        return window?.isVisible() && window.contentView.children.some(view => 'webContents' in view && (view as Electron.WebContentsView).webContents.getURL() === target && view.getBounds().height > 0)
      }, { nativeId, target })).toBe(true)
      expect(JSON.parse(await fs.readFile(ledgerFile, 'utf8'))).toEqual(ledger)
      if (protection !== 'unused') expect(await openThroughCli()).toMatchObject({ ok: false, error: expect.stringContaining(expectedError) })
    }
  } finally {
    await closeTestApplication(application)
    await new Promise<void>(resolve => server.close(() => resolve()))
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
