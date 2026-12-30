import { test, expect, _electron as electron } from '@playwright/test'
import { closeTestApplication } from './electron-fixture'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { stringify } from 'yaml'

// GitHub pull requests put size containers inside content-visibility: auto rows.
// Electron 44.13.2 and 44.13.3 crash when such a page reads a style:
// https://github.com/electron/electron/issues/56405
let fixture = `<!doctype html><title>loading</title>
<style>.row { container-type: inline-size; display: inline-block; content-visibility: auto; }</style>
<body><script>
let cells = [0, 1, 2].map(() => {
  let row = document.createElement('span'); row.className = 'row'
  let cell = document.createElement('span'); row.append(cell); document.body.append(row)
  return cell
})
let read = () => cells.forEach(cell => getComputedStyle(cell).width)
read()
document.body.style.fontSize = '14px'
read()
document.title = 'survived'
</script></body>`

test('a page reading styles inside skipped size containers does not crash', async () => {
  let directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bmux-page-style-crash-'))
  let server = http.createServer((_request, response) => { response.setHeader('Content-Type', 'text/html'); response.end(fixture) })
  let application: Awaited<ReturnType<typeof electron.launch>> | undefined
  try {
    await fs.writeFile(path.join(directory, 'config.yaml'), stringify({ browser: { autoUpdateFilters: false } }))
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    let url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`
    application = await electron.launch({ args: [process.cwd()], env: { ...process.env, BMUX_DATA_DIR: directory, BMUX_CONFIG: path.join(directory, 'config.yaml'), BMUX_BACKGROUND: '0' } })
    await expect.poll(() => application!.context().pages().some(page => page.url().endsWith('/renderer/index.html'))).toBe(true)
    let chrome = application.context().pages().find(page => page.url().endsWith('/renderer/index.html'))!
    let pane = (await chrome.evaluate(() => (window as any).bmux.state())).model.sessions[0].windows[0].panes[0].id
    // A crash also rejects the navigation. The page state below names the cause.
    await chrome.evaluate(({ pane, url }) => (window as any).bmux.command({ method: 'navigate', args: { tab: pane, url } }).catch(() => undefined), { pane, url })
    await expect.poll(() => application!.evaluate(({ webContents }, url) => {
      if (webContents.getAllWebContents().some(contents => contents.isCrashed())) return 'crashed'
      return webContents.getAllWebContents().find(contents => contents.getURL() === url)?.getTitle()
    }, url), { timeout: 15000 }).toBe('survived')
  } finally {
    await closeTestApplication(application)
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
    await fs.rm(directory, { recursive: true, force: true })
  }
})
