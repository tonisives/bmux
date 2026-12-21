import { test, expect, _electron as electron } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { closeTestApplication } from './electron-fixture'
import { sendNativeKeys } from './native-focus'

let application: ElectronApplication, chrome: Page, page: Page, directory: string, config: string, server: http.Server, origin: string
let code = Array.from({ length: 60 }, (_, index) => `<tr><td class="number">${index + 1}</td><td class="code">  let value${index} = journal(${index})</td></tr>`).join('')
let fixture = `<!doctype html><title>Page motions fixture</title><link rel="stylesheet" href="/fixture.css">
<main><h1>Review notes</h1>
<p id="wrapped">The journal keeps every payment until the result is known, so a <b>refused</b> send is never repeated by the worker.</p>
<p id="target">second paragraph with a <a href="/next">journal link</a></p>
<input id="comment" placeholder="Leave a comment"><input id="secret" type="password" value="hunter2" placeholder="Token">
<div id="tree" role="treeitem">tree item</div><div id="collapsed">hidden words</div><table>${code}</table></main>
<script src="/fixture.js"></script>`
let script = `window.keys = []; document.addEventListener('keydown', event => window.keys.push(event.key)); document.querySelector('#tree').addEventListener('click', event => { event.currentTarget.textContent = 'opened' })`
let styles = `body { font: 16px/24px monospace; margin: 40px; } main { width: 500px; } input { display: block; width: 300px; height: 30px; } td { white-space: pre; } td.number { user-select: none; } #collapsed { height: 0; overflow: hidden; }`

test.beforeAll(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bmux-page-motions-'))
  config = path.join(directory, 'config.yaml')
  await fs.writeFile(config, 'keyboard:\n  shortcuts:\n    j: { action: scroll-down, when: pane-not-editing }\nbrowser:\n  adblock: false\n  autoUpdateFilters: false\n')
  server = http.createServer((request, response) => {
    response.writeHead(200, { 'Content-Type': request.url === '/fixture.js' ? 'text/javascript' : request.url === '/fixture.css' ? 'text/css' : 'text/html', 'Content-Security-Policy': "default-src 'self'" })
    response.end(request.url === '/fixture.js' ? script : request.url === '/fixture.css' ? styles : request.url === '/next' ? '<!doctype html><title>Next</title><p>next page</p>' : fixture)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  application = await electron.launch({ args: [process.cwd()], env: { ...process.env, BMUX_DATA_DIR: directory, BMUX_CONFIG: config, BMUX_BACKGROUND: '0' } })
  await expect.poll(() => application.context().pages().some(page => page.url().endsWith('/renderer/index.html'))).toBe(true)
  chrome = application.context().pages().find(page => page.url().endsWith('/renderer/index.html'))!
  await chrome.getByRole('button', { name: 'Address', exact: true }).click()
  let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
  await address.pressSequentially(`${origin}/review`); await address.press('Enter')
  await expect.poll(() => application.context().pages().some(page => page.url() === `${origin}/review`)).toBe(true)
  page = application.context().pages().find(page => page.url() === `${origin}/review`)!
  await expect(page.locator('#comment')).toBeVisible()
})
test.afterAll(async () => {
  try { await closeTestApplication(application) }
  finally { server?.close(); if (directory) await fs.rm(directory, { recursive: true, force: true }) }
})

let overlay = () => page.locator('[data-bmux-vim-page]')
let copied = () => application.evaluate(({ clipboard }) => clipboard.readText())
let start = async () => {
  await page.locator('h1').click()
  await page.keyboard.press('Control+e')
  await expect(overlay()).toHaveAttribute('data-mode', 'NORMAL')
  await page.keyboard.press('g'); await page.keyboard.press('g')
  await expect(overlay()).toHaveAttribute('data-line', '0')
}
let find = async (text: string) => {
  await page.keyboard.press('/')
  await expect(overlay().locator('.cm-panels input')).toBeFocused()
  await page.keyboard.type(text); await page.keyboard.press('Enter')
  await expect(overlay().locator('.cm-panels input')).toHaveCount(0)
}

test('page motions stay off until enabled in Labs', async ({}, info) => {
  await page.locator('h1').click(); await page.keyboard.press('Control+e')
  await expect(overlay()).toHaveCount(0)
  await sendNativeKeys(application, [{ keyCode: ',', modifiers: ['meta', 'shift'] }])
  let panel = chrome.getByRole('dialog', { name: 'Settings', exact: true })
  await panel.getByRole('tab', { name: 'Labs', exact: true }).click()
  let toggle = panel.getByRole('checkbox', { name: 'Vim motions on pages', exact: true })
  await expect(toggle).not.toBeChecked(); await toggle.click(); await expect(toggle).toBeChecked()
  await expect.poll(async () => (await fs.readFile(config, 'utf8')).includes('pageMotions: true')).toBe(true)
  await panel.screenshot({ path: info.outputPath('labs.png') })
  await chrome.keyboard.press('Escape'); await expect(panel).toHaveCount(0)
  await chrome.evaluate(async () => (window as any).bmux.command({ method: 'browser.reload-scripts', args: {} }))
  await start()
  await expect(overlay().locator('.number').first()).toHaveText('1')
  await page.screenshot({ path: info.outputPath('page-motions.png') })
  await page.keyboard.press('Escape'); await expect(overlay()).toHaveCount(0)
})

test('page motions move by relative lines, find characters, and copy words and paragraphs', async () => {
  await start()
  await page.keyboard.type('1jfj'); await expect(overlay()).toHaveAttribute('data-line', '1')
  await expect(overlay()).toHaveAttribute('data-column', '4')
  await page.keyboard.type('ye'); await expect.poll(copied).toBe('journal')
  await page.keyboard.type('yip')
  // Soft wraps and inline tags do not reach the clipboard.
  await expect.poll(copied).toBe('The journal keeps every payment until the result is known, so a refused send is never repeated by the worker.\n')
  await find('second'); await page.keyboard.type('vee')
  await expect(overlay()).toHaveAttribute('data-mode', 'VISUAL'); await expect(overlay().locator('.selection')).toHaveCount(1)
  await page.keyboard.type('y'); await expect.poll(copied).toBe('second paragraph')
  await expect(overlay()).toHaveAttribute('data-mode', 'NORMAL')
  // Hidden text has no line, and edits change neither the page nor the clipboard.
  await find('hidden words'); await page.keyboard.type('ddxp')
  await expect(page.locator('#target')).toHaveText('second paragraph with a journal link')
  expect(await copied()).toBe('second paragraph')
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await expect(overlay()).toHaveCount(0)
})

test('star highlights and steps through matches in table code', async ({}, info) => {
  await start()
  await find('value0'); await page.keyboard.type('w'); await page.keyboard.type('w')
  let line = Number(await overlay().getAttribute('data-line'))
  await page.keyboard.type('*')
  await expect(overlay()).toHaveAttribute('data-line', String(line + 1))
  await expect.poll(() => overlay().locator('.match').count()).toBeGreaterThan(5)
  await page.keyboard.type('10n'); await expect(overlay()).toHaveAttribute('data-line', String(line + 11))
  await page.screenshot({ path: info.outputPath('page-matches.png') })
  await page.keyboard.type('yy'); await expect.poll(copied).toContain('let value11 = journal(11)')
  await page.keyboard.press('Escape'); await expect(overlay().locator('.match')).toHaveCount(0)
  await page.keyboard.press('Escape'); await expect(overlay()).toHaveCount(0)
})

test('insert keys edit fields and return to the page, without exposing passwords', async () => {
  await start()
  await find('Leave a comment'); await page.keyboard.type('i')
  let editor = page.locator('[data-bmux-vim]')
  await expect(editor).toHaveAttribute('data-mode', 'INSERT'); await expect(overlay()).toHaveCount(0)
  await page.keyboard.type('looks good'); await page.keyboard.press('Escape'); await page.keyboard.press('Escape')
  await expect(editor).toHaveCount(0); await expect(page.locator('#comment')).toHaveValue('looks good')
  await expect(overlay()).toHaveAttribute('data-mode', 'NORMAL')
  await page.keyboard.type('yy'); await expect.poll(copied).toBe('looks good\n')
  await page.keyboard.type('jyy'); await expect.poll(copied).toBe('Token\n')
  await page.keyboard.type('i'); await expect(page.locator('#secret')).toBeFocused()
  await page.keyboard.press('Escape'); await expect(page.locator('#secret')).not.toBeFocused()
  await expect(overlay()).toHaveAttribute('data-mode', 'NORMAL')
  // The first Escape clears the search highlight, the second leaves the mode.
  await page.keyboard.press('Escape'); await expect(overlay()).toHaveCount(1)
  await page.keyboard.press('Escape'); await expect(overlay()).toHaveCount(0)
})

test('page motions own keys while active and give them back on exit', async () => {
  await page.evaluate(() => { (window as any).keys = []; scrollTo(0, 0) })
  await start()
  // Playwright clicks do not move native focus out of the Settings dialog used above.
  await application.evaluate(({ webContents }, url) => webContents.getAllWebContents().find(contents => contents.getURL() === url)!.focus(), page.url())
  await sendNativeKeys(application, [{ keyCode: 'j' }])
  await expect(overlay()).toHaveAttribute('data-line', '1')
  expect(await page.evaluate(() => scrollY)).toBe(0)
  await page.keyboard.press('Escape'); await expect(overlay()).toHaveCount(0)
  expect(await page.evaluate(() => (window as any).keys.filter((key: string) => key !== 'Control'))).toEqual([])
  await sendNativeKeys(application, [{ keyCode: 'j' }])
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0)
  await start(); await find('tree item'); await page.keyboard.press('Enter')
  await expect(page.locator('#tree')).toHaveText('opened')
  await find('journal link'); await page.keyboard.press('Enter')
  await expect(page).toHaveURL(`${origin}/next`)
})
