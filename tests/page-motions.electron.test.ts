import { expect } from '@playwright/test'
import { test, type Desktop } from './desktop-fixture'
import { waitForControlStatus } from './electron-fixture'
import type { ElectronApplication, Page } from '@playwright/test'
import fs from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { sendNativeKeys } from './native-focus'

let application: ElectronApplication, chrome: Page, page: Page, config: string, origin: string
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

let files = Array.from({ length: 14 }, (_, index) => `<p>file ${index + 1}</p>`).join(''), paragraphs = Array.from({ length: 20 }, (_, index) => `<p>article ${index + 1}</p>`).join('')
let sections = `<!doctype html><title>Page sections fixture</title><link rel="stylesheet" href="/sections.css">
<header><b>Site</b><button id="open" type="button">Type / to search</button></header><h2>Hidden heading</h2>
<div><nav tabindex="0">${files}</nav><article><h1>Issue</h1><ul><li><input id="task" type="checkbox"><span>write the mark first</span></li></ul>${paragraphs}</article></div>
<dialog><input id="query" role="combobox" aria-label="Search"></dialog><script src="/sections.js"></script>`
let sectionStyles = `body { font: 14px/24px monospace; margin: 24px; width: 460px; } header { display: flex; justify-content: space-between; } h1, p, ul { margin: 0; padding: 0; font-size: 14px; } h2 { position: absolute; clip-path: circle(0); } div { display: flex; } nav { width: 130px; } article { width: 300px; } li { list-style: none; }`
let sectionScript = `let dialog = document.querySelector('dialog'); document.querySelector('#open').addEventListener('click', () => setTimeout(() => { dialog.showModal(); document.querySelector('#query').focus() }, 150))`

let launch = async (desktop: Desktop, enabled: boolean, route = '/review', ready = '#comment') => {
  let directory = desktop.directory
  config = path.join(directory, 'config.yaml')
  await fs.writeFile(config, 'keyboard:\n  shortcuts:\n    j: { action: scroll-down, when: pane-not-editing }\n    Ctrl+H: pane-left\n    Ctrl+L: pane-right\n    Cmd+E: vim-editor\n    Ctrl+E: vim-editor\nbrowser:\n  adblock: false\n  autoUpdateFilters: false\n')
  if (enabled) await fs.appendFile(config, 'labs:\n  pageMotions: true\n')
  origin = await desktop.serve((request, response) => {
    let url = request.url ?? '', bodies: Record<string, string> = { '/fixture.js': script, '/fixture.css': styles, '/sections': sections, '/sections.js': sectionScript, '/sections.css': sectionStyles, '/next': '<!doctype html><title>Next</title><p>next page</p><p>second line</p>' }
    if (url === '/moved') { response.writeHead(301, { Location: '/isolated' }); response.end(); return }
    if (url === '/isolated') response.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    response.writeHead(200, { 'Content-Type': url.endsWith('.js') ? 'text/javascript' : url.endsWith('.css') ? 'text/css' : 'text/html', 'Content-Security-Policy': "default-src 'self'" })
    setTimeout(() => response.end(bodies[url === '/isolated' ? '/next' : url] ?? fixture), /next|isolated/.test(url) ? 400 : 0)
  })
  application = await desktop.launch()
  await expect.poll(() => application.context().pages().some(page => page.url().endsWith('/renderer/index.html'))).toBe(true)
  chrome = application.context().pages().find(page => page.url().endsWith('/renderer/index.html'))!
  await chrome.getByRole('button', { name: 'Address', exact: true }).click()
  let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
  await address.pressSequentially(`${origin}${route}`); await address.press('Enter')
  await expect.poll(() => application.context().pages().some(page => page.url() === `${origin}${route}`)).toBe(true)
  page = application.context().pages().find(page => page.url() === `${origin}${route}`)!
  await expect(page.locator(ready)).toBeVisible()
}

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

test('page motions stay off until enabled in Labs', async ({ desktop }, info) => {
  await launch(desktop, false)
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

test('page motions move by relative lines, find characters, and copy words and paragraphs', async ({ desktop }) => {
  await launch(desktop, true)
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

test('star highlights and steps through matches in table code', async ({ desktop }, info) => {
  await launch(desktop, true)
  await start()
  await find('value0')
  // The search prompt closes before the next frame paints the cursor on the first code row.
  await expect(overlay()).toHaveAttribute('data-line', /^[1-9]\d*$/)
  let line = Number(await overlay().getAttribute('data-line'))
  await page.keyboard.type('ww*')
  await expect(overlay()).toHaveAttribute('data-line', String(line + 1))
  await expect.poll(() => overlay().locator('.match').count()).toBeGreaterThan(5)
  await page.keyboard.type('10n'); await expect(overlay()).toHaveAttribute('data-line', String(line + 11))
  await page.screenshot({ path: info.outputPath('page-matches.png') })
  await page.keyboard.type('yy'); await expect.poll(copied).toContain('let value11 = journal(11)')
  await page.keyboard.press('Escape'); await expect(overlay().locator('.match')).toHaveCount(0)
  await page.keyboard.press('Escape'); await expect(overlay()).toHaveCount(0)
})

test('insert keys edit fields and return to the page, without exposing passwords', async ({ desktop }) => {
  await launch(desktop, true)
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

test('page motions own keys while active and give them back on exit', async ({ desktop }) => {
  await launch(desktop, true)
  await page.evaluate(() => { (window as any).keys = []; scrollTo(0, 0) })
  await start()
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
})

test('Enter on a link asks how to open it, and fields lead back to the page', async ({ desktop }, info) => {
  await launch(desktop, true)
  let focus = () => application.evaluate(({ webContents }, url) => webContents.getAllWebContents().find(contents => contents.getURL() === url)!.focus(), page.url())
  let press = (...keys: string[]) => sendNativeKeys(application, keys.map(keyCode => ({ keyCode })))
  let actions = chrome.getByRole('group', { name: 'Click mode actions' })
  let ask = async () => { await focus(); await press('Enter'); await expect(actions).toHaveCount(1); await expect(page.locator('[data-bmux-click-mode]')).toHaveCount(1) }
  await start(); await find('journal link')
  await ask(); await page.screenshot({ path: info.outputPath('page-link.png') })
  await press('Escape'); await expect(actions).toHaveCount(0); await expect(overlay()).toHaveAttribute('data-mode', 'NORMAL')
  let panes = () => chrome.evaluate(async () => (await (window as any).bmux.state()).model.sessions.flatMap((session: any) => session.windows).flatMap((window: any) => window.panes).length)
  expect(await panes()).toBe(1)
  await ask(); await press('l'); await expect.poll(panes).toBe(2)
  await expect.poll(() => application.context().pages().filter(page => page.url() === `${origin}/next`).length).toBe(1)
  await expect(page).toHaveURL(`${origin}/review`)
  // A field the mouse opened returns to the page like one opened with i.
  let editor = page.locator('[data-bmux-vim]'), comment = page.locator('#comment'), secret = page.locator('#secret')
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await expect(overlay()).toHaveCount(0)
  await comment.click(); await page.keyboard.press('Control+e'); await expect(editor).toHaveAttribute('data-mode', 'NORMAL')
  await page.keyboard.press('Escape'); await expect(editor).toHaveCount(0); await expect(overlay()).toHaveAttribute('data-mode', 'NORMAL')
  await page.keyboard.press('Escape'); await expect(overlay()).toHaveCount(0)
  await comment.click(); await page.keyboard.press('Control+e'); await expect(editor).toHaveCount(1)
  await page.keyboard.press('Control+e'); await expect(editor).toHaveCount(0); await expect(overlay()).toHaveCount(1)
  // Without the editor, Escape and the shortcut leave the field too.
  await page.keyboard.press('Escape'); await expect(overlay()).toHaveCount(0)
  await secret.click(); await page.keyboard.press('Escape'); await expect(secret).not.toBeFocused(); await expect(overlay()).toHaveCount(1)
  await page.keyboard.press('Escape'); await expect(overlay()).toHaveCount(0)
  await secret.click(); await page.keyboard.press('Control+e'); await expect(secret).not.toBeFocused(); await expect(overlay()).toHaveCount(1)
})

// Quartz events follow the first responder, like a real keyboard. Input sent to a page skips that.
let quartz = async (events: ({ key: number; command?: boolean } | { x: number; y: number })[]) => {
  let script = `ObjC.import('CoreGraphics'); let post = event => { $.CGEventPost(0, event); delay(0.05) }
    for (let item of ${JSON.stringify(events)}) {
      if (item.key === undefined) { for (let type of [5, 1, 2]) post($.CGEventCreateMouseEvent(null, type, $.CGPointMake(item.x, item.y), 0)); continue }
      if (item.command) post($.CGEventCreateKeyboardEvent(null, 55, true))
      for (let down of [true, false]) { let event = $.CGEventCreateKeyboardEvent(null, item.key, down); $.CGEventSetFlags(event, item.command ? 0x100000 : 0); post(event) }
      if (item.command) { let event = $.CGEventCreateKeyboardEvent(null, 55, false); $.CGEventSetFlags(event, 0); post(event) }
    }`
  await promisify(execFile)('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script])
}
let codes = { e: 14, f: 3, j: 38, l: 37, enter: 36 }
let docs = 'https://docs.github.com/articles/closing-issues-using-keywords'
for (let setup of ['agent', 'same site', 'hurried', 'crowded']) test(`a floating link takes the keyboard: ${setup}`, async ({ desktop }) => {
  await launch(desktop, true)
  await application.evaluate(({ app, webContents }) => {
    let log: string[] = (globalThis as any).keyLog = [], watch = (contents: Electron.WebContents) => {
      contents.on('before-input-event', (_event, input) => { if (input.type === 'keyDown') log.push(`${contents.id}:${input.key}`) })
      contents.on('focus', () => log.push(`${contents.id}:focus`)); contents.on('blur', () => log.push(`${contents.id}:blur`))
    }
    webContents.getAllWebContents().forEach(watch); app.on('web-contents-created', (_event, contents) => watch(contents))
  })
  let keys = () => application.evaluate(() => (globalThis as any).keyLog.splice(0).join(' '))
  let rpc = (method: string, args: Record<string, unknown> = {}) => chrome.evaluate(({ method, args }) => (window as any).bmux.command({ method, args }), { method, args })
  let state = () => chrome.evaluate(() => (window as any).bmux.state()), client = (await state()).model.clients[0], source = client.paneId
  if (setup === 'agent') {
    let cli = async (...args: string[]) => JSON.parse((await promisify(execFile)(process.execPath, [path.resolve('bin/bmux.mjs'), ...args], { env: { ...process.env, BMUX_DATA_DIR: desktop.directory, BMUX_AGENT_ID: 'motions-fixture' }, timeout: 15000 })).stdout).result
    await waitForControlStatus(cli)
    await cli('dom', '-t', source, '--no-start')
    await expect.poll(async () => (await state()).lockedAgentPanes).toContain(source)
    await expect.poll(async () => (await state()).lockedAgentPanes, { timeout: 40000 }).not.toContain(source)
  }
  if (setup === 'same site') {
    await rpc('navigate', { pane: source, url: 'https://github.com/tonisives/bmux' })
    await expect.poll(() => application.context().pages().some(page => page.url() === 'https://github.com/tonisives/bmux')).toBe(true)
    page = application.context().pages().find(page => page.url() === 'https://github.com/tonisives/bmux')!
    await expect(page.locator('article h1').first()).toBeVisible()
    await page.evaluate(() => { document.querySelector('article h1')!.innerHTML = '<a href="#">journal link</a>'; for (let i = 0; i < 9; i++) document.querySelector('article h1')!.insertAdjacentHTML('afterend', '<p>filler line</p>') })
  }
  if (setup === 'crowded') for (let index = 0; index < 12; index++) await rpc('new-window', { session: client.sessionId, url: `${origin}/next` })
  await page.evaluate(route => { [...document.querySelectorAll('a')].find(link => link.textContent === 'journal link')!.setAttribute('href', route) }, docs)
  let screenPoint = async (target: Page, selector: string) => {
    let box = (await target.locator(selector).first().boundingBox())!
    let view = await application.evaluate(({ BaseWindow }, url) => {
      let window = BaseWindow.getAllWindows().find(window => window.isVisible())!, page = window.contentView.children.find(view => 'webContents' in view && (view as Electron.WebContentsView).webContents.getURL() === url)!
      let origin = window.getContentBounds(), bounds = page.getBounds()
      return { x: origin.x + bounds.x, y: origin.y + bounds.y }
    }, target.url())
    return { x: view.x + box.x + 3, y: view.y + box.y + box.height / 2 }
  }
  let heading = setup === 'same site' ? 'article p' : 'h1'
  await page.locator(heading).first().scrollIntoViewIfNeeded()
  await quartz([await screenPoint(page, heading), { key: codes.e, command: true }])
  await expect(overlay()).toHaveAttribute('data-mode', 'NORMAL')
  await find('journal link'); await page.waitForTimeout(500)
  let before = await overlay().getAttribute('data-line')
  console.log('START', setup, before, await keys())
  await quartz([{ key: codes.enter }]); await expect(chrome.getByRole('group', { name: 'Click mode actions' })).toHaveCount(1)
  await quartz([{ key: codes.f }, ...(setup === 'hurried' ? Array.from({ length: 12 }, () => ({ key: codes.j })) : [])])
  let found = () => application.context().pages().find(page => page.url().includes('docs.github.com/en/'))
  await expect.poll(() => !!found(), { timeout: 20000 }).toBe(true)
  let opened = found()!, motions = opened.locator('[data-bmux-vim-page]'), lines = async () => [await overlay().getAttribute('data-line', { timeout: 500 }).catch(() => 'off'), await motions.getAttribute('data-line', { timeout: 500 }).catch(() => 'off')].join('/')
  let selected = async () => (await state()).model.clients[0].paneId
  await expect(opened.locator('p').first()).toBeVisible()
  await opened.waitForTimeout(2500); console.log('OPENED', setup, await lines(), await selected(), await keys())
  await quartz([{ key: codes.e, command: true }]); await opened.waitForTimeout(1000); console.log('CMD+E', await lines(), await selected(), await keys())
  await quartz([{ key: codes.j }, { key: codes.j }]); await opened.waitForTimeout(700); console.log('JJ', await lines(), await selected(), await keys())
  await opened.waitForTimeout(3000)
  await quartz([{ key: codes.j }, { key: codes.j }]); await opened.waitForTimeout(700); console.log('LATER', await lines(), await selected(), await keys())
  await expect(overlay()).toHaveAttribute('data-line', before!)
  await expect(motions).toHaveCount(1)
})

let section = (index: number) => expect(overlay()).toHaveAttribute('data-section', String(index))
let startSections = async () => {
  await page.locator('h1').click(); await page.keyboard.press('Control+e')
  await section(0)
}
let line = (index: number) => expect(overlay()).toHaveAttribute('data-line', String(index))

test('page sections number one column at a time and keep their own cursor', async ({ desktop }, info) => {
  await launch(desktop, true, '/sections', '#open')
  await startSections()
  // One straight gutter, one number per row.
  await expect.poll(() => overlay().locator('.number').count()).toBeGreaterThan(5)
  // The header has its own gutter, left of the files.
  let gutter = await overlay().locator('.number:not(.current)').evaluateAll(numbers => numbers.map(number => { let box = number.getBoundingClientRect(); return { right: Math.round(box.right), top: Math.round(box.top) } }).slice(1))
  expect(new Set(gutter.map(number => number.right)).size).toBe(1); expect(new Set(gutter.map(number => number.top)).size).toBe(gutter.length)
  // The header and the article are one section of 23 rows, then come 14 files. Both are outlined.
  let current = overlay().locator('.number.current')
  await expect(overlay().locator('.frame')).toHaveCount(2); await expect(overlay().locator('.frame.current')).toHaveCount(1)
  await line(1); await expect(current).toHaveText('2'); await page.keyboard.type('4j0'); await line(5); await expect(current).toHaveText('6')
  await page.keyboard.type('vjey'); await expect.poll(copied).toBe('article 3\narticle'); await line(5)
  await page.keyboard.press('Control+h'); await section(1)
  await page.keyboard.type('G'); await line(36)
  await page.keyboard.type('5j0yy'); await expect.poll(copied).toBe('file 14\n'); await line(36)
  await page.screenshot({ path: info.outputPath('page-sections.png') })
  await page.keyboard.press('Control+l'); await line(5)
  await page.keyboard.press('Control+h'); await line(36)
  // The header is one row above both columns, and the concealed heading below it has no line.
  await page.keyboard.press('Control+k'); await section(0); await line(0)
  await page.keyboard.type('yy'); await expect.poll(copied).toBe('Site Type / to search\n')
  await page.keyboard.type('jk'); await line(0)
  await find('article 9'); await section(0)
  // Clicking a focusable panel moves the cursor without leaving the panel outlined.
  await page.locator('nav p').nth(1).click(); await section(1); await line(24)
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe('BODY')
  // So does clicking the empty space of a section.
  await page.locator('article p').nth(4).click(); await section(0); await line(7)
  let side = (await page.locator('nav').boundingBox())!
  await page.mouse.click(side.x + 20, side.y + side.height - 10); await section(1); await line(36)
})

test('sections share edges, one section has no border, and buttons without text are stops', async ({ desktop }) => {
  await launch(desktop, true, '/sections', '#open')
  await page.evaluate(() => {
    let icon = '<svg width="16" height="16"><rect width="16" height="16"/></svg>'
    document.querySelector('article h1')!.insertAdjacentHTML('beforeend', ` <button id="bold" type="button">${icon}</button><button id="link" type="button">${icon}</button>`)
    // The gear of a heading that is one wide button, with the icon first in the source.
    document.querySelector('nav p')!.innerHTML = `<button id="gear" type="button" style="width:130px;display:flex;flex-direction:row-reverse;justify-content:space-between;border:0;padding:0;font:inherit">${icon}<span>Labels</span></button>`
    for (let button of document.querySelectorAll('button')) button.addEventListener('click', () => { document.title = button.id })
  })
  await startSections()
  let frames = async () => (await overlay().locator('.frame').evaluateAll(paths => paths.map(path => { let box = (path as SVGPathElement).getBBox(); return { current: path.classList.contains('current'), left: box.x, right: box.x + box.width, top: box.y, bottom: box.y + box.height } }))).sort((a, b) => a.left - b.left || a.right - b.right)
  await expect.poll(async () => (await frames()).length).toBe(2)
  let width = await page.evaluate(() => document.documentElement.clientWidth), [side, main] = await frames()
  expect(main).toMatchObject({ current: true, left: 1, right: width - 1 }); expect(side).toMatchObject({ current: false, left: 1 })
  // The article steps around the files along the very line that outlines them.
  let step = await overlay().locator('.frame.current').getAttribute('d')
  for (let corner of [[side.right, side.top], [side.right, side.bottom]]) expect(step).toContain(corner.map(Math.round).join(' '))
  let title = () => page.title()
  await page.keyboard.type('gg'); await find('Issue'); await page.keyboard.type('$'); await page.keyboard.press('Enter'); await expect.poll(title).toBe('link')
  await page.keyboard.type('b'); await page.keyboard.press('Enter'); await expect.poll(title).toBe('bold')
  await page.keyboard.type('yy'); await expect.poll(copied).toBe('Issue\n')
  await page.keyboard.press('Control+h'); await section(1)
  await page.keyboard.type('gg$'); await expect(overlay().locator('.cursor.field')).toHaveCount(1); await page.keyboard.press('Enter'); await expect.poll(title).toBe('gear')
  await page.evaluate(() => document.querySelector('nav')!.remove())
  await expect(overlay().locator('.frame')).toHaveCount(0)
})

test('insert opens a search button, Enter toggles a task, and the cursor is remembered', async ({ desktop }) => {
  await launch(desktop, true, '/sections', '#open')
  await startSections()
  await page.keyboard.type('gg'); await line(0)
  // The dialog opens late; keys typed before it does still reach its field.
  await page.keyboard.type('ifoo')
  await expect(page.locator('#query')).toBeFocused(); await expect(page.locator('#query')).toHaveValue('foo')
  await page.keyboard.type(' bar'); await expect(page.locator('#query')).toHaveValue('foo bar')
  await page.keyboard.press('Escape'); await expect(page.locator('dialog')).not.toBeVisible()
  await expect(overlay()).toHaveAttribute('data-mode', 'NORMAL'); await section(0)
  await find('mark first'); await section(0); await page.keyboard.press('Enter')
  await expect(page.locator('#task')).toBeChecked()
  let resumed = async () => { await expect(overlay()).toHaveAttribute('data-line', '5'); await expect(overlay()).toHaveAttribute('data-column', '8') }
  await page.keyboard.type('3j0w'); await resumed()
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await expect(overlay()).toHaveCount(0)
  await page.keyboard.press('Control+e'); await resumed()
})

test('native Ctrl+L crosses page sections before bmux panes', async ({ desktop }) => {
  await launch(desktop, true, '/sections', '#open')
  let rpc = (method: string, args: Record<string, unknown> = {}) => chrome.evaluate(({ method, args }) => (window as any).bmux.command({ method, args }), { method, args })
  let state = await chrome.evaluate(() => (window as any).bmux.state()), client = state.model.clients[0], left = client.paneId
  let right = await rpc('split-window', { pane: left, url: `${origin}/next` })
  await rpc('wait', { tab: right.id, selector: 'p' })
  await rpc('activate-client', { client: client.id }); await rpc('select-pane', { client: client.id, pane: left })
  let selected = (pane: string) => expect(chrome.locator(`[data-pane-id="${pane}"]`)).toHaveAttribute('data-focused-pane', 'true')
  await selected(left); await rpc('focus-page', { client: client.id })
  await expect.poll(() => application.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())).toBe(`${origin}/sections`)
  await startSections()
  let press = (keyCode: string) => sendNativeKeys(application, [{ keyCode, modifiers: ['control'] }])
  await press('h'); await section(1); await selected(left)
  await press('l'); await section(0); await selected(left)
  await press('l'); await selected(right.id)
  await press('h'); await selected(left); await section(0)
})
