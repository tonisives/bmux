import { test, expect, _electron as electron } from '@playwright/test'
import { closeTestApplication } from './electron-fixture'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { stringify } from 'yaml'

test('pages and their workers see a Chrome user agent without Electron or bmux tokens', async () => {
  let directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bmux-user-agent-'))
  let headers: Record<string, string> = {}
  let server = http.createServer((request, response) => {
    headers[request.url!] = request.headers['user-agent'] ?? ''
    if (request.url === '/worker.js') { response.writeHead(200, { 'Content-Type': 'text/javascript' }); response.end('fetch("/from-worker").then(() => postMessage(navigator.userAgent))'); return }
    if (request.url !== '/page') { response.writeHead(204); response.end(); return }
    response.writeHead(200, { 'Content-Type': 'text/html' })
    response.end('<!doctype html><title>User agent fixture</title><script>new Worker("/worker.js").onmessage = event => { document.body.dataset.worker = event.data }</script><body></body>')
  })
  let application: Awaited<ReturnType<typeof electron.launch>> | undefined
  try {
    await fs.writeFile(path.join(directory, 'config.yaml'), stringify({ browser: { autoUpdateFilters: false } }))
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    let url = `http://127.0.0.1:${(server.address() as { port: number }).port}/page`
    application = await electron.launch({ args: [process.cwd()], env: { ...process.env, BMUX_DATA_DIR: directory, BMUX_CONFIG: path.join(directory, 'config.yaml'), BMUX_BACKGROUND: '0' } })
    await expect.poll(() => application!.context().pages().some(page => page.url().endsWith('/renderer/index.html'))).toBe(true)
    let chrome = application.context().pages().find(page => page.url().endsWith('/renderer/index.html'))!
    let rpc = (method: string, args: Record<string, unknown>) => chrome.evaluate(({ method, args }) => (window as any).bmux.command({ method, args }), { method, args })
    let state = await chrome.evaluate(() => (window as any).bmux.state()), tab = state.model.sessions[0].windows[0].panes[0].id
    await rpc('navigate', { tab, url })
    await expect.poll(() => rpc('eval', { tab, expression: 'document.body?.dataset.worker ?? ""' })).not.toBe('')
    let page = await rpc('eval', { tab, expression: 'navigator.userAgent' })
    expect(page).toMatch(/^Mozilla\/5\.0 \([^)]+\) AppleWebKit\/537\.36 \(KHTML, like Gecko\) Chrome\/[\d.]+ Safari\/537\.36$/)
    expect(await rpc('eval', { tab, expression: 'document.body.dataset.worker' })).toBe(page)
    expect([headers['/page'], headers['/worker.js'], headers['/from-worker']]).toEqual([page, page, page])
  } finally {
    await closeTestApplication(application)
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
    await fs.rm(directory, { recursive: true, force: true })
  }
})
