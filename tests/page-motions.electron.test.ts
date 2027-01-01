import { expect } from '@playwright/test'
import { test, type Desktop } from './desktop-fixture'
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

// Like X and Facebook: posts leave the document once they scroll away, tabs stick to the top, one bar is made
// of several fixed boxes, and an unpainted fixed wrapper covers the window around a single button.
let feed = `<!doctype html><title>Page feed fixture</title><link rel="stylesheet" href="/feed.css">
<div id="bar"><a href="/next">Home</a></div><div id="logo"><a href="/next">Logo</a></div><div id="wrapper"><button type="button">Chat</button></div>
<div id="page"><aside>${files}</aside><main><div id="tabs">For you</div><section></section></main></div><script src="/feed.js"></script>`
let feedStyles = `body { font: 14px/20px monospace; margin: 0; } p { margin: 0; } #bar, #logo { position: fixed; top: 0; left: 0; height: 40px; background: #ddd; } #bar { width: 100%; padding-left: 200px; box-sizing: border-box; } #logo { width: 80px; }
#wrapper { position: fixed; inset: 20px; pointer-events: none; display: flex; align-items: end; justify-content: end; } #wrapper button { background: #ccc; width: 60px; height: 40px; }
#page { display: flex; padding-top: 40px; } aside { width: 120px; position: sticky; top: 40px; align-self: flex-start; } main { flex: 1; margin-left: 40px; } #tabs { position: sticky; top: 40px; height: 30px; background: #eee; } section { position: relative; height: 40000px; } article { position: absolute; }`
let feedScript = `let list = document.querySelector('section'), timer, show = () => { let first = Math.max(0, Math.floor((scrollY - 200) / 100)); list.replaceChildren(...Array.from({ length: 14 }, (_, index) => { let post = document.createElement('article'), at = first + index; post.style.top = at * 100 + 'px'; post.innerHTML = '<p>post ' + at + '</p><p>text of post ' + at + '</p>'; return post })) }
show(); addEventListener('scroll', () => { list.replaceChildren(); clearTimeout(timer); timer = setTimeout(show, 300) })`

let launch = async (desktop: Desktop, enabled: boolean, route = '/review', ready = '#comment') => {
  let directory = desktop.directory
  config = path.join(directory, 'config.yaml')
  await fs.writeFile(config, 'keyboard:\n  shortcuts:\n    j: { action: scroll-down, when: pane-not-editing }\n    Ctrl+H: pane-left\n    Ctrl+L: pane-right\n    Ctrl+O: { action: back, when: pane-not-editing }\n    Cmd+E: vim-editor\n    Ctrl+E: vim-editor\nbrowser:\n  adblock: false\n  autoUpdateFilters: false\n')
  if (enabled) await fs.appendFile(config, 'labs:\n  pageMotions: true\n')
  origin = await desktop.serve((request, response) => {
    let url = request.url ?? '', bodies: Record<string, string> = { '/fixture.js': script, '/fixture.css': styles, '/sections': sections, '/sections.js': sectionScript, '/sections.css': sectionStyles, '/feed': feed, '/feed.css': feedStyles, '/feed.js': feedScript, '/next': '<!doctype html><title>Next</title><p>next page</p><p>second line</p>' }
    response.writeHead(200, { 'Content-Type': url.endsWith('.js') ? 'text/javascript' : url.endsWith('.css') ? 'text/css' : 'text/html', 'Content-Security-Policy': "default-src 'self'" })
    setTimeout(() => response.end(bodies[url] ?? fixture), url === '/next' ? 400 : 0)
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
let line = (index: number) => expect(overlay()).toHaveAttribute('data-line', String(index))
let copied = () => application.evaluate(({ clipboard }) => clipboard.readText())
let start = async () => {
  await page.locator('h1').click()
  await page.keyboard.press('Control+e')
  await expect(overlay()).toHaveAttribute('data-mode', 'NORMAL')
  await page.keyboard.press('g'); await page.keyboard.press('g')
  await expect(overlay()).toHaveAttribute('data-line', '0')
}
let findInput = () => chrome.getByRole('textbox', { name: 'Find in page', exact: true })
let find = async (text: string, key = '/') => {
  await page.keyboard.press(key)
  await expect(findInput()).toBeFocused(); await findInput().fill(text)
  await expect(chrome.getByRole('status', { name: 'Find results', exact: true })).toHaveText(/^(\d+ \/ \d+|No matches)$/)
  await findInput().press('Enter'); await expect(findInput()).toHaveCount(0)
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

test('Enter in Find starts the mode on the match, and selecting and n go on from there', async ({ desktop }) => {
  await launch(desktop, true)
  let input = chrome.getByRole('textbox', { name: 'Find in page', exact: true }), counts = chrome.getByRole('status', { name: 'Find results', exact: true })
  let search = async (text: string) => {
    await sendNativeKeys(application, [{ keyCode: 'f', modifiers: ['meta'] }])
    await expect(input).toBeFocused(); await input.fill(text)
    await expect(counts).toHaveText(/^1 \/ \d+$/); await input.press('Enter')
    await expect(input).toHaveCount(0)
    await expect(overlay()).toHaveAttribute('data-mode', 'NORMAL')
  }
  await page.locator('h1').click()
  await search('journal')
  await line(1); await expect(overlay()).toHaveAttribute('data-column', '4')
  await expect.poll(() => overlay().locator('.match').count()).toBeGreaterThan(5)
  await page.keyboard.press('n'); await expect(overlay()).toHaveAttribute('data-column', '24')
  await page.keyboard.type('vey'); await expect.poll(copied).toBe('journal')
  // Leaving and starting again returns to the match.
  await page.keyboard.press('Escape'); await expect(overlay().locator('.match')).toHaveCount(0)
  await page.keyboard.press('Escape'); await expect(overlay()).toHaveCount(0)
  await page.keyboard.press('Control+e'); await expect(overlay()).toHaveAttribute('data-column', '24')
  // Find moves the cursor while the mode is on, and takes its text literally.
  await search('journal(0)'); await expect(overlay().locator('.match')).toHaveCount(1)
  await page.keyboard.type('yw'); await expect.poll(copied).toBe('journal')
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await expect(overlay()).toHaveCount(0)
  await page.locator('#comment').fill('a ledger note'); await page.locator('h1').click()
  await search('ledger'); await expect(overlay()).toHaveAttribute('data-column', '2')
  await expect(overlay().locator('.editable')).toHaveCount(1)
})

test('slash searches in the top bar every time, and finishes selections and copies', async ({ desktop }, info) => {
  await launch(desktop, true); await start()
  let column = (index: number) => expect(overlay()).toHaveAttribute('data-column', String(index))
  await find('journal'); await line(1); await column(4)
  // The next search starts after the cursor, and never opens a prompt in the page.
  await page.keyboard.press('/'); await expect(findInput()).toBeFocused()
  await expect(overlay().locator('.cm-panels input')).toHaveCount(0)
  await chrome.screenshot({ path: info.outputPath('find-again.png') })
  await findInput().press('ArrowUp'); await expect(findInput()).toHaveValue('journal')
  await expect(chrome.getByRole('status', { name: 'Find results', exact: true })).toHaveText(/^2 \/ \d+$/)
  await findInput().press('Enter'); await expect(findInput()).toHaveCount(0); await column(24)
  // A match above the cursor wraps around, and ? goes back to the one before it.
  await find('review'); await line(0); await column(0)
  await find('journal', '?'); await expect(overlay()).toHaveAttribute('data-line', /^[1-9]\d$/)
  await find('second', '?'); await line(4); await column(0)
  await page.keyboard.type('v'); await find('with'); await expect(overlay()).toHaveAttribute('data-mode', 'VISUAL')
  await page.keyboard.type('y'); await expect.poll(copied).toBe('second paragraph w')
  await page.keyboard.type('0y'); await find('with'); await expect.poll(copied).toBe('second paragraph ')
  // Closing Find drops the operator and keeps the mode.
  await page.keyboard.type('y'); await page.keyboard.press('/'); await expect(findInput()).toBeFocused()
  await findInput().press('Escape'); await expect(findInput()).toHaveCount(0)
  await page.keyboard.type('j'); await line(5); await expect(overlay()).toHaveAttribute('data-mode', 'NORMAL')
  expect(await copied()).toBe('second paragraph ')
})

test('insert keys edit fields and return to the page, without exposing passwords', async ({ desktop }) => {
  await launch(desktop, true)
  await start()
  await find('Leave a comment'); await page.keyboard.type('i')
  await expect(page.locator('#comment')).toBeFocused(); await expect(overlay()).toHaveCount(0)
  await page.keyboard.type('looks good'); await page.keyboard.press('Escape')
  await expect(page.locator('[data-bmux-vim]')).toHaveCount(0); await expect(page.locator('#comment')).toHaveValue('looks good')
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

let focus = () => application.evaluate(({ webContents }, url) => webContents.getAllWebContents().find(contents => contents.getURL() === url)!.focus(), page.url())
let press = (...keys: string[]) => sendNativeKeys(application, keys.map(key => key.startsWith('Ctrl+') ? { keyCode: key.slice(5), modifiers: ['control'] } : { keyCode: key }))
let menu = () => page.locator('[data-bmux-click-mode]')
// The menu is in a closed shadow root, out of the page's reach.
let menuBox = () => application.evaluate(async ({ webContents }, url) => {
  let contents = webContents.getAllWebContents().find(contents => contents.getURL() === url)!, { frameTree } = await contents.debugger.sendCommand('Page.getFrameTree')
  let { executionContextId } = await contents.debugger.sendCommand('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: 'bmux:click-mode' })
  let { result } = await contents.debugger.sendCommand('Runtime.evaluate', { contextId: executionContextId, returnByValue: true, expression: `(() => { let menu = globalThis.__bmuxClickMode?.shadow.querySelector('div'), box = menu?.getBoundingClientRect(); return box && { x: box.x, y: box.y, text: menu.innerText } })()` })
  return result.value as { x: number; y: number; text: string } | undefined
}, page.url())

test('Shift+Enter on a link asks beside it how to open it, and fields lead back to the page', async ({ desktop }, info) => {
  await launch(desktop, true)
  let ask = async () => { await focus(); await page.keyboard.press('Shift+Enter'); await expect(menu()).toHaveAttribute('data-action', 'command') }
  await start(); await find('journal link')
  await ask()
  let link = (await page.locator('#target a').boundingBox())!, box = (await menuBox())!
  expect(Math.abs(box.x - link.x)).toBeLessThan(8); expect(box.y - link.y - link.height).toBeGreaterThan(0); expect(box.y - link.y - link.height).toBeLessThan(12)
  expect(box.text.split('\n').slice(0, 4).map(row => row.slice(1).trim())).toEqual(['Cmd click', 'Right pane', 'Left pane', 'Floating pane'])
  await page.screenshot({ path: info.outputPath('page-link.png') })
  await press('j'); await expect(menu()).toHaveAttribute('data-action', 'split-right')
  await press('Escape'); await expect(menu()).toHaveCount(0); await expect(overlay()).toHaveAttribute('data-mode', 'NORMAL')
  let panes = () => chrome.evaluate(async () => (await (window as any).bmux.state()).model.sessions.flatMap((session: any) => session.windows).flatMap((window: any) => window.panes).length)
  expect(await panes()).toBe(1)
  await ask(); await press('j', 'Enter'); await expect.poll(panes).toBe(2)
  await expect.poll(() => application.context().pages().filter(page => page.url() === `${origin}/next`).length).toBe(1)
  await expect(page).toHaveURL(`${origin}/review`)
  // A field the mouse opened returns to the page like one opened with i.
  let comment = page.locator('#comment'), secret = page.locator('#secret')
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await expect(overlay()).toHaveCount(0)
  await comment.click(); await page.keyboard.press('Control+e'); await expect(overlay()).toHaveAttribute('data-mode', 'NORMAL'); await expect(comment).not.toBeFocused()
  await page.keyboard.press('Escape'); await expect(overlay()).toHaveCount(0)
  // The shortcut goes back and forth between typing and Normal mode.
  await comment.click(); await page.keyboard.press('Control+e'); await expect(overlay()).toHaveCount(1)
  await page.keyboard.press('Control+e'); await expect(overlay()).toHaveCount(0); await expect(comment).toBeFocused()
  await secret.click(); await page.keyboard.press('Control+e'); await expect(secret).not.toBeFocused(); await expect(overlay()).toHaveCount(1)
  // Once on, Escape comes back from a field the mouse opened.
  await secret.click(); await expect(overlay()).toHaveCount(0); await page.keyboard.press('Escape'); await expect(secret).not.toBeFocused(); await expect(overlay()).toHaveCount(1)
})

test('writing in a field and pressing Escape does not start the mode', async ({ desktop }) => {
  await launch(desktop, true)
  let comment = page.locator('#comment')
  await comment.fill('one two'); await comment.dblclick(); await page.keyboard.type('three')
  await page.keyboard.press('Escape'); await page.waitForTimeout(500)
  await expect(overlay()).toHaveCount(0); await expect(comment).toBeFocused()
  await page.keyboard.press('Control+e'); await expect(overlay()).toHaveAttribute('data-mode', 'NORMAL'); await expect(comment).not.toBeFocused()
  // Leaving the mode with the shortcut turns it off for Escape as well.
  await page.keyboard.press('Control+e'); await expect(comment).toBeFocused()
  await page.keyboard.press('Escape'); await page.waitForTimeout(500)
  await expect(overlay()).toHaveCount(0); await expect(comment).toBeFocused()
})

// Quartz events follow the first responder, like a real keyboard. Input sent to a page skips that.
let quartz = async (events: ({ key: number; command?: boolean; shift?: boolean } | { x: number; y: number })[]) => {
  let script = `ObjC.import('CoreGraphics'); let post = event => { $.CGEventPost(0, event); delay(0.05) }
    for (let item of ${JSON.stringify(events)}) {
      if (item.key === undefined) { for (let type of [5, 1, 2]) post($.CGEventCreateMouseEvent(null, type, $.CGPointMake(item.x, item.y), 0)); continue }
      if (item.command) post($.CGEventCreateKeyboardEvent(null, 55, true))
      for (let down of [true, false]) { let event = $.CGEventCreateKeyboardEvent(null, item.key, down); $.CGEventSetFlags(event, item.command ? 0x100000 : item.shift ? 0x20000 : 0); post(event) }
      if (item.command) { let event = $.CGEventCreateKeyboardEvent(null, 55, false); $.CGEventSetFlags(event, 0); post(event) }
    }`
  await promisify(execFile)('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script])
}
let codes = { e: 14, f: 3, j: 38, l: 37, enter: 36 }
for (let [key, place] of [['f', 'a floating pane'], ['l', 'a split']] as const) test(`a link opened in ${place} takes the keyboard and keeps the mode`, async ({ desktop }) => {
  await launch(desktop, true)
  let heading = (await page.locator('h1').boundingBox())!
  let view = await application.evaluate(({ BaseWindow }, url) => {
    let window = BaseWindow.getAllWindows().find(window => window.isVisible())!, page = window.contentView.children.find(view => 'webContents' in view && (view as Electron.WebContentsView).webContents.getURL() === url)!
    let origin = window.getContentBounds(), bounds = page.getBounds()
    return { x: origin.x + bounds.x, y: origin.y + bounds.y }
  }, page.url())
  await quartz([{ x: view.x + heading.x + 5, y: view.y + heading.y + heading.height / 2 }, { key: codes.e, command: true }])
  await expect(overlay()).toHaveAttribute('data-mode', 'NORMAL')
  await find('journal link'); await line(4)
  await quartz([{ key: codes.enter, shift: true }]); await expect(menu()).toHaveAttribute('data-action', 'command')
  await quartz([{ key: codes[key] }]); await expect(menu()).toHaveCount(0)
  let found = () => application.context().pages().find(page => page.url() === `${origin}/next`)
  await expect.poll(() => !!found()).toBe(true)
  let opened = found()!, motions = opened.locator('[data-bmux-vim-page]')
  await expect(opened.locator('p').first()).toBeVisible()
  await expect.poll(() => application.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL())).toBe(`${origin}/next`)
  await expect(motions).toHaveAttribute('data-mode', 'NORMAL'); await expect(motions).toHaveAttribute('data-line', '0')
  await quartz([{ key: codes.j }]); await expect(motions).toHaveAttribute('data-line', '1')
  await line(4)
})

test('Enter follows a link, and the mode stays on from page to page', async ({ desktop }) => {
  await launch(desktop, true); await start(); await find('journal link')
  await page.keyboard.press('Enter'); await expect(page).toHaveURL(`${origin}/next`); await expect(menu()).toHaveCount(0)
  await expect(overlay()).toHaveAttribute('data-mode', 'NORMAL'); await line(0)
  await page.keyboard.press('j'); await line(1)
  await focus(); await press('Ctrl+O'); await expect(page).toHaveURL(`${origin}/review`)
  await expect(overlay()).toHaveAttribute('data-mode', 'NORMAL')
  await page.keyboard.press('Escape'); await expect(overlay()).toHaveCount(0)
  await page.reload(); await expect(page.locator('#comment')).toBeVisible()
  await page.waitForTimeout(1000); await expect(overlay()).toHaveCount(0)
})

test('a window opened from a link starts in the mode of its page', async ({ desktop }) => {
  await launch(desktop, true); await start(); await find('journal link')
  let rpc = (method: string, args: Record<string, unknown> = {}) => chrome.evaluate(({ method, args }) => (window as any).bmux.command({ method, args }), { method, args })
  let state = () => chrome.evaluate(() => (window as any).bmux.state()), windows = async () => (await state()).model.sessions.flatMap((session: any) => session.windows)
  let select = async (index: number) => rpc('select-window', { window: (await windows())[index].id, client: (await state()).clientId })
  let opened = () => application.context().pages().filter(page => page.url() === `${origin}/next`)
  await focus(); await page.keyboard.press('Shift+Enter'); await expect(menu()).toHaveAttribute('data-action', 'command')
  await press('Enter'); await expect.poll(async () => (await windows()).length).toBe(2)
  await select(1); await expect.poll(() => opened().length).toBe(1)
  await expect(opened()[0].locator('[data-bmux-vim-page]')).toHaveAttribute('data-mode', 'NORMAL')
  await select(0); await focus(); await press('Escape', 'Escape'); await expect(overlay()).toHaveCount(0)
  await page.locator('#target a').click({ modifiers: ['Meta'] }); await expect.poll(async () => (await windows()).length).toBe(3)
  await select(2); await expect.poll(() => opened().length).toBe(2)
  let plain = opened()[1]; await expect(plain.locator('p').first()).toBeVisible()
  await plain.waitForTimeout(1000); await expect(plain.locator('[data-bmux-vim-page]')).toHaveCount(0)
})

test('the cursor stays in a feed while it scrolls, and the next key does not jump', async ({ desktop }, info) => {
  await launch(desktop, true, '/feed', '#tabs')
  await page.locator('article p').first().click(); await page.keyboard.press('Control+e'); await expect(overlay()).toHaveAttribute('data-mode', 'NORMAL')
  // The bar is one section and the wrapper is only its button, next to the files and the feed.
  let frames = () => overlay().locator('.frame').evaluateAll(paths => paths.map(path => { let box = (path as SVGPathElement).getBBox(); return [box.x, box.y, box.width, box.height].map(Math.round) }))
  await expect.poll(async () => (await frames()).length).toBe(4)
  let { width, height } = await page.evaluate(() => ({ width: document.documentElement.clientWidth, height: innerHeight })), boxes = await frames()
  expect(boxes.filter(box => box[2] > width - 10 && box[3] < 50)).toHaveLength(1)
  expect(boxes.some(box => box[0] > 10 && box[2] > width - 100 && box[3] > height - 100)).toBe(false)
  let column = await overlay().getAttribute('data-section'), cursor = () => overlay().locator('.cursor').boundingBox(), top = () => page.evaluate(() => scrollY)
  let settled = async () => { await expect.poll(async () => { let box = await cursor(); return !!box && box.y >= 0 && box.y < height }).toBe(true); await expect(overlay()).toHaveAttribute('data-section', column!); await expect.poll(() => overlay().locator('.number').count()).toBeGreaterThan(4) }
  let place = (await page.locator('main').boundingBox())!
  await page.mouse.move(place.x + 200, 300)
  for (let distance of [900, 1700, 1300]) {
    await page.mouse.wheel(0, distance); await expect(page.locator('article')).toHaveCount(0); await expect(page.locator('article')).toHaveCount(14); await settled()
    let before = await top()
    await page.keyboard.press('h'); await settled(); expect(await top()).toBe(before)
    await page.keyboard.press('j'); await settled(); expect(Math.abs(await top() - before)).toBeLessThan(120)
  }
  // The tabs stick to the top; the line below them is the one next to them on screen.
  await page.mouse.click(place.x + 10, 55); let before = await top(); expect(before).toBeGreaterThan(1000)
  await page.keyboard.press('j'); await settled(); expect(Math.abs(await top() - before)).toBeLessThan(120)
  before = await top(); await page.keyboard.press('Control+y'); await expect.poll(top).toBe(before - 40)
  await page.screenshot({ path: info.outputPath('page-feed.png') })
})

test('moving by lines keeps the place across the page, and the column in a table', async ({ desktop }, info) => {
  await launch(desktop, true)
  await page.evaluate(() => {
    let rows = [['Path', 'Docs', 'Code'], ['/api/public/v1/*', '60 to <b>25</b>', '600'], ['/api/v2/*', '20', '21'], ['/api/recent-launches', '-', '90 (<a href="/next">#764</a>)'], ['/api/x', '', 'none'], ['/api/launch', '240', '12 in 10 min']]
    for (let index = 0; index < 80; index++) rows.push([`/${'a'.repeat(index % 9 * 2)}`, index % 3 ? `${index}` : '-', 'none'])
    document.body.innerHTML = `<h1>Limits</h1><p>${'i'.repeat(80)}</p><p>Short</p><p>${'W'.repeat(25)}</p><table>${rows.map(row => `<tr>${row.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')}</table><p>after the table</p>`
    for (let text of document.querySelectorAll('p')) text.style.fontFamily = 'Helvetica, sans-serif'
    for (let cell of document.querySelectorAll('td')) cell.style.padding = '4px 12px'
  })
  await start()
  // The number and text of the cell under the cursor.
  let cell = () => page.evaluate(() => {
    let box = document.querySelector('[data-bmux-vim-page]')?.shadowRoot?.querySelector('.cursor')?.getBoundingClientRect(), found = box && document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2)?.closest('td')
    return found ? `${found.cellIndex} ${found.textContent}` : ''
  })
  let across = async () => (await overlay().locator('.cursor').boundingBox())!.x, column = (index: number) => expect(overlay()).toHaveAttribute('data-column', String(index))
  await page.keyboard.type('j50l'); await line(1); await column(50); let place = await across()
  await page.keyboard.press('j'); await line(2); await column(4)
  await page.keyboard.press('j'); await line(3); expect(Math.abs(await across() - place)).toBeLessThan(9)
  await page.keyboard.type('2k'); await line(1); await column(50)
  await page.keyboard.type('$j'); await line(2); await column(4); await page.keyboard.press('j'); await line(3); await column(24)
  // Shorter cells and a dash hold the cursor. A row without text there gives it back to the next one.
  await find('25'); await line(5); await expect.poll(cell).toBe('1 60 to 25')
  await page.keyboard.press('j'); await line(6); await expect.poll(cell).toBe('1 20')
  await page.keyboard.press('j'); await line(7); await expect.poll(cell).toBe('1 -')
  await page.keyboard.type('jj'); await line(9); await expect.poll(cell).toBe('1 240')
  await page.keyboard.type('2k'); await line(7); await expect.poll(cell).toBe('1 -')
  await page.keyboard.type('vj'); await line(8); await page.keyboard.press('j'); await line(9); await expect.poll(cell).toBe('1 240')
  await page.keyboard.press('Escape'); await page.keyboard.type('2k0W'); await line(7); await expect.poll(cell).toBe('1 -')
  await page.screenshot({ path: info.outputPath('page-table.png') })
  await page.keyboard.press('Control+d'); await expect.poll(async () => Number(await overlay().getAttribute('data-line'))).toBeGreaterThan(9); await expect.poll(cell).toMatch(/^1 /)
  let before = Number(await overlay().getAttribute('data-line'))
  await page.mouse.move(300, 300); await page.mouse.wheel(0, 1200)
  await expect.poll(async () => Number(await overlay().getAttribute('data-line'))).toBeGreaterThan(before); await expect.poll(cell).toMatch(/^1 /)
  // The last line has nowhere to go.
  await page.keyboard.type('G03l'); await line(90); await column(3); await page.keyboard.type('jl'); await column(4)
})

for (let panel of [false, true]) test(`gg, G and Ctrl+U reach the ends of ${panel ? 'a panel' : 'a page'} with sticky bars`, async ({ desktop }) => {
  await launch(desktop, true)
  await page.evaluate(panel => {
    // The page's policy blocks style attributes in markup.
    document.body.style.margin = '0'
    document.body.innerHTML = `<div id="area"><div>Site</div>${Array.from({ length: 150 }, (_, index) => `<p>row ${index + 1}</p>`).join('')}<div>Bottom</div></div>`
    let area = document.querySelector<HTMLElement>('#area')!, [top, bottom] = area.querySelectorAll('div')
    if (panel) Object.assign(area.style, { height: '100vh', overflow: 'auto' })
    for (let bar of [top, bottom]) Object.assign(bar.style, { position: 'sticky', height: '58px', background: '#ccc' })
    top.style.top = '0'; bottom.style.bottom = '0'
  }, panel)
  let left = () => page.evaluate(panel => { let area = panel ? document.querySelector('#area')! : document.scrollingElement!; return { above: Math.round(area.scrollTop), below: Math.round(area.scrollHeight - area.clientHeight - area.scrollTop) } }, panel)
  await page.locator('p').first().click(); await page.keyboard.press('Control+e'); await expect(overlay()).toHaveCount(1)
  await page.keyboard.press('Shift+G'); await line(151); await expect.poll(async () => (await left()).below).toBeLessThanOrEqual(1); expect((await left()).above).toBeGreaterThan(1000)
  expect(await page.locator('#area > div').first().evaluate(bar => bar.getBoundingClientRect().top)).toBe(0)
  await page.keyboard.press('g'); await page.keyboard.press('g'); await expect.poll(async () => (await left()).above).toBe(0)
  // Scrolling settles a moment later and must leave the cursor there.
  await page.waitForTimeout(500); await line(0); expect((await left()).above).toBe(0)
  await page.keyboard.type('30gg'); await line(29); expect((await left()).above).toBeGreaterThan(0)
  for (let step = 0; step < 4; step++) { await page.keyboard.press('Control+u'); await page.waitForTimeout(100) }
  await line(0); expect((await left()).above).toBe(0)
})

test('a page that focuses its content or a link leaves no ring around it', async ({ desktop }) => {
  await launch(desktop, true); await start()
  let ring = (selector: string) => page.evaluate(selector => { let element = document.querySelector<HTMLElement>(selector)!; element.focus(); return getComputedStyle(element).outlineStyle }, selector)
  await page.evaluate(() => { document.querySelector('main')!.tabIndex = -1 })
  expect(await ring('#target a')).toBe('none'); expect(await ring('main')).toBe('none')
  await page.keyboard.press('Escape'); await expect(overlay()).toHaveCount(0)
  expect(await ring('main')).toBe('none'); expect(await ring('#target a')).not.toBe('none')
})

let section = (index: number) => expect(overlay()).toHaveAttribute('data-section', String(index))
let startSections = async () => {
  await page.locator('h1').click(); await page.keyboard.press('Control+e')
  await section(0)
}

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
    document.querySelector('nav p')!.innerHTML = `<button id="gear" type="button">${icon}<span>Labels</span></button>`
    document.querySelector<HTMLElement>('#gear')!.style.cssText = 'width:130px;display:flex;flex-direction:row-reverse;justify-content:space-between;border:0;padding:0;font:inherit'
    let picture = '<img alt="">'
    document.querySelector('article')!.insertAdjacentHTML('beforeend', `<a href="/picture">${picture}</a><a href="/twin">${picture}</a><p><a href="/twin">twin</a></p>`)
    for (let image of document.querySelectorAll('img')) image.style.cssText = 'display:block;width:200px;height:120px'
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
  // A picture that links somewhere is a stop, unless text links there too.
  await find('article 20'); await page.keyboard.type('j'); await expect(overlay().locator('.cursor.field')).toHaveCount(1)
  await page.keyboard.type('jyy'); await expect.poll(copied).toBe('twin\n')
  await page.keyboard.press('Control+h'); await section(1)
  await page.keyboard.type('gg$'); await expect(overlay().locator('.cursor.field')).toHaveCount(1); await page.keyboard.press('Enter'); await expect.poll(title).toBe('gear')
  await page.evaluate(() => document.querySelector('nav')!.remove())
  await expect(overlay().locator('.frame')).toHaveCount(0)
})

test('the cursor hovers links and rows like a mouse, and numbers stay beside a cropped picture', async ({ desktop }, info) => {
  await launch(desktop, true)
  await page.evaluate(() => {
    let style = new CSSStyleSheet(), main = document.querySelector('main')!, add = (html: string) => main.insertAdjacentHTML('beforeend', html)
    style.replaceSync('#target a:hover{background:gold} #row button{visibility:hidden} #row:hover button{visibility:visible} #photo{display:block;position:relative;height:120px;overflow:hidden} #photo img{position:absolute;left:-90px;width:680px;height:120px}')
    document.adoptedStyleSheets = [style]
    main.style.marginLeft = '160px'
    document.querySelector('table')!.remove()
    document.querySelector<HTMLElement>('#target a')!.title = 'Opens the journal'
    add('<p id="row">row words <button type="button">Archive</button></p><p><a id="card" href="/next">card link</a></p><p id="under">under the card</p><a id="photo" href="/photo"><img alt=""></a><button id="like" type="button" aria-label="Like"><svg width="16" height="16"></svg></button><p>last words</p>')
    document.querySelector('#row button')!.addEventListener('click', () => { document.title = 'archived' })
    // A tooltip that lies over the next line until the mouse has left its link for a moment.
    let card = document.querySelector<HTMLElement>('#card')!, tip = document.createElement('div')
    tip.setAttribute('role', 'tooltip'); tip.textContent = 'About the card'; tip.style.cssText = 'position:absolute;width:400px;height:70px;background:navy'
    card.addEventListener('mouseenter', () => { tip.style.left = `${card.offsetLeft}px`; tip.style.top = `${card.offsetTop + 24}px`; document.body.append(tip) })
    card.addEventListener('mouseleave', () => setTimeout(() => tip.remove(), 600))
  })
  let hovers = (selector: string) => expect.poll(() => page.evaluate(selector => !!document.querySelector(`${selector}:hover`), selector))
  await start()
  await find('journal link'); await hovers('#target a').toBe(true)
  await expect(overlay().locator('.tip')).toHaveText('Opens the journal')
  await page.screenshot({ path: info.outputPath('page-hover.png') })
  // The system would show the title a second time, beside the real mouse.
  await expect(page.locator('#target a')).toHaveAttribute('title', '')
  await page.keyboard.type('0'); await hovers('#target a').toBe(false); await hovers('#target').toBe(true)
  await expect(page.locator('#target a')).toHaveAttribute('title', 'Opens the journal')
  await expect(overlay().locator('.tip')).toHaveCount(0)
  // A button that shows only on hover is a place to go.
  await find('row words'); await expect(page.locator('#row button')).toBeVisible()
  await expect.poll(async () => { await page.keyboard.type('$'); return overlay().locator('.cursor').evaluate(cursor => cursor.getBoundingClientRect().left) }).toBeGreaterThan(await page.locator('#row button').evaluate(button => button.getBoundingClientRect().left))
  await page.keyboard.press('Enter'); await expect.poll(() => page.title()).toBe('archived')
  await find('card link'); await expect(page.getByRole('tooltip')).toBeVisible()
  await page.keyboard.type('jyy'); await expect.poll(copied).toBe('under the card\n')
  // The page is read again while the tooltip covers the cursor, which must not send it back to the link.
  await expect(page.getByRole('tooltip')).toHaveCount(0); await hovers('#under').toBe(true)
  // The picture is wider than its frame, which starts where the text does.
  let left = await page.locator('#under').evaluate(element => element.getBoundingClientRect().left)
  await expect.poll(() => overlay().locator('.number').evaluateAll(numbers => Math.min(...numbers.map(number => parseFloat((number as HTMLElement).style.left))))).toBeGreaterThan(left - 12)
  await page.keyboard.type('j'); await hovers('#photo').toBe(true)
  await expect.poll(() => overlay().locator('.cursor').evaluate(cursor => cursor.getBoundingClientRect().left)).toBeGreaterThanOrEqual(left)
  // The real mouse takes over until the next key.
  let words = (await page.locator('#wrapped').boundingBox())!
  await page.mouse.move(words.x + words.width / 2, words.y + words.height / 2, { steps: 4 }); await hovers('#wrapped').toBe(true)
  await page.keyboard.type('k'); await hovers('#under').toBe(true)
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await expect(overlay()).toHaveCount(0); await hovers('body').toBe(false)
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
