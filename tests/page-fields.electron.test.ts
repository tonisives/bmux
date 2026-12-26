import { expect } from '@playwright/test'
import { test, type Desktop } from './desktop-fixture'
import type { ElectronApplication, Locator, Page } from '@playwright/test'
import { build } from 'esbuild'
import fs from 'node:fs/promises'
import path from 'node:path'

let application: ElectronApplication, page: Page, fixtureScript: string
let notes = 'first line\n\n\tthird line has a tab and wraps around because it is long\nlast'
let fixture = `<!doctype html><title>Page fields fixture</title><style>body { font: 14px/20px monospace; margin: 30px; width: 520px; } h1 { font-size: 16px; margin: 0; } textarea { font: 14px/20px monospace; width: 300px; height: 90px; display: block; } input { display: block; width: 200px; } [contenteditable] { min-height: 40px; border: 1px solid #888; } output { display: none; } #code .cm-editor { height: 200px; border: 1px solid #888; }</style>
<h1>Fields</h1><textarea id="notes">${notes}</textarea><p>between fields</p><div id="react"></div><div id="draft"></div><output id="lexical-model"></output><div id="lexical"></div><p>before the code</p><div id="code"></div><p>after the code</p><script src="/fixture.js"></script>`

test.beforeAll(async () => {
  let bundle = await build({ stdin: { contents: `
    import React, { useState } from 'react'; import { createRoot } from 'react-dom/client';
    import { Editor, EditorState, ContentState } from 'draft-js';
    import { createEditor, $getRoot, $createParagraphNode, $createTextNode } from 'lexical';
    import { registerPlainText } from '@lexical/plain-text';
    import { EditorView, keymap, lineNumbers } from '@codemirror/view'; import { history, defaultKeymap, historyKeymap } from '@codemirror/commands';
    let lexicalRoot = document.querySelector('#lexical').attachShadow({ mode: 'open' });
    lexicalRoot.innerHTML = '<div id="lexical-field" contenteditable="true" role="textbox" aria-label="Lexical composer"></div>';
    let lexical = createEditor({ namespace: 'fixture', onError: error => { throw error } });
    lexical.setRootElement(lexicalRoot.querySelector('#lexical-field')); registerPlainText(lexical);
    lexical.registerUpdateListener(({ editorState }) => editorState.read(() => { document.querySelector('#lexical-model').textContent = JSON.stringify($getRoot().getTextContent()) }));
    lexical.update(() => { $getRoot().append($createParagraphNode().append($createTextNode('lexical seed'))) });
    let Form = () => { let [value, setValue] = useState('controlled value'); return React.createElement(React.Fragment, null, React.createElement('input', { id: 'controlled', value, onChange: event => setValue(event.target.value) }), React.createElement('output', { id: 'controlled-model' }, JSON.stringify(value))) };
    createRoot(document.querySelector('#react')).render(React.createElement(Form));
    let Composer = () => {
      let [state, setState] = useState(() => EditorState.createWithContent(ContentState.createFromText('draft seed\\nsecond line')));
      return React.createElement(React.Fragment, null, React.createElement(Editor, { editorState: state, onChange: setState, ariaLabel: 'Draft composer' }), React.createElement('output', { id: 'draft-model' }, JSON.stringify(state.getCurrentContent().getPlainText())));
    };
    createRoot(document.querySelector('#draft')).render(React.createElement(Composer));
    let doc = Array.from({ length: 300 }, (_, index) => index % 10 === 9 ? '' : 'line ' + (index + 1) + ' of code').join('\\n');
    let code = new EditorView({ parent: document.querySelector('#code'), doc, extensions: [lineNumbers(), history(), keymap.of([...defaultKeymap, ...historyKeymap])] });
    window.codeText = () => code.state.doc.toString();
  `, resolveDir: process.cwd(), sourcefile: 'page-fields-fixture.js' }, bundle: true, write: false, platform: 'browser', format: 'iife', define: { 'process.env.NODE_ENV': '"development"', global: 'globalThis' } })
  fixtureScript = bundle.outputFiles[0].text
})

let launch = async (desktop: Desktop) => {
  await fs.writeFile(path.join(desktop.directory, 'config.yaml'), 'keyboard:\n  shortcuts:\n    Cmd+E: vim-editor\n    Ctrl+E: vim-editor\nbrowser:\n  adblock: false\n  autoUpdateFilters: false\nlabs:\n  pageMotions: true\n')
  let origin = await desktop.serve((request, response) => {
    let script = request.url === '/fixture.js'
    response.writeHead(200, { 'Content-Type': script ? 'text/javascript' : 'text/html; charset=utf-8' })
    response.end(script ? fixtureScript : fixture)
  })
  let url = `${origin}/fields`
  application = await desktop.launch()
  await expect.poll(() => application.context().pages().some(page => page.url().endsWith('/renderer/index.html'))).toBe(true)
  let chrome = application.context().pages().find(page => page.url().endsWith('/renderer/index.html'))!
  await chrome.getByRole('button', { name: 'Address', exact: true }).click()
  let address = chrome.getByRole('textbox', { name: 'URL or search', exact: true })
  await address.pressSequentially(url); await address.press('Enter')
  await expect.poll(() => application.context().pages().some(page => page.url() === url)).toBe(true)
  page = application.context().pages().find(page => page.url() === url)!
  await expect(page.locator('#controlled')).toBeVisible(); await expect(page.locator('#code .cm-content')).toBeVisible()
}
let overlay = () => page.locator('[data-bmux-vim-page]')
let normal = () => expect(overlay()).toHaveAttribute('data-mode', 'NORMAL')
let copied = () => application.evaluate(({ clipboard }) => clipboard.readText())
// Starts Vim at the caret of a field, on its first character.
let start = async (field: Locator) => {
  await field.click(); await page.keyboard.press('Meta+ArrowUp'); await page.keyboard.press('Control+e')
  await normal(); await expect(field).not.toBeFocused()
}
let keys = async (...names: string[]) => { for (let name of names) if (/^(Escape|Enter|Control\+.)$/.test(name)) await page.keyboard.press(name); else await page.keyboard.type(name) }

test('Vim moves, copies and edits inside a field like in the rest of the page', async ({ desktop }, info) => {
  await launch(desktop)
  let field = page.locator('#notes'), value = (text: string) => expect(field).toHaveValue(text)
  await start(field)
  await expect(page.locator('[data-bmux-vim]')).toHaveCount(0); await expect(overlay().locator('.editable')).toHaveText('editable')
  await page.screenshot({ path: info.outputPath('page-field.png') })
  // An empty line is a stop, and a wrapped line is copied whole, with its tab.
  await keys('jjyy'); await expect.poll(copied).toBe('\tthird line has a tab and wraps around because it is long\n')
  await keys('gg', 'cw', 'one'); await expect(overlay()).toHaveCount(0); await expect(field).toBeFocused(); await value(notes.replace('first', 'one'))
  await keys('Escape'); await normal(); await keys('w', '.'); await value(notes.replace('first line', 'one one'))
  await keys('u'); await value(notes.replace('first', 'one')); await keys('u'); await value(notes); await keys('Control+r'); await value(notes.replace('first', 'one')); await keys('u'); await value(notes)
  await keys('G', 'dd'); await value(notes.replace('\nlast', '')); await keys('gg', 'P'); await value(`last\n${notes.replace('\nlast', '')}`); await keys('u', 'u'); await value(notes)
  await keys('ggVjc', 'top'); await value(notes.replace('first line\n', 'top')); await keys('Escape', 'u'); await value(notes)
  // A selection that starts in a field stays in it.
  await keys('GVjjd'); await value(notes.replace('\nlast', '')); await keys('u'); await value(notes)
  // Edit keys do nothing outside fields, and j leads out of them.
  await keys('G', 'j'); await expect(overlay().locator('.editable')).toHaveCount(0); await keys('dd', 'x'); await value(notes)
  await keys('k', 'Control+e'); await expect(overlay()).toHaveCount(0); await expect(field).toBeFocused()
  await keys('!'); await expect(field).toHaveValue(/!/)
})

test('Vim edits reach the models of page editors', async ({ desktop }) => {
  await launch(desktop)
  let model = (name: string, text: string) => expect(page.locator(`#${name}-model`)).toHaveText(JSON.stringify(text))
  await start(page.locator('#controlled'))
  await keys('cw', 'new', 'Escape'); await normal(); await model('controlled', 'new value'); await keys('u'); await model('controlled', 'controlled value')
  await start(page.getByRole('textbox', { name: 'Draft composer' }))
  await keys('cw', 'big', 'Escape'); await model('draft', 'big seed\nsecond line'); await keys('u'); await model('draft', 'draft seed\nsecond line')
  await keys('jdd'); await model('draft', 'draft seed'); await keys('p'); await model('draft', 'draft seed\nsecond line')
  // Text typed while the new line is still being written waits for it.
  await keys('o', 'next', 'Escape'); await model('draft', 'draft seed\nsecond line\nnext')
  await start(page.getByRole('textbox', { name: 'Lexical composer' }))
  await keys('x', 'A', ' more', 'Escape', 'o', 'next', 'Escape'); await model('lexical', 'exical seed more\nnext'); await keys('kdd'); await model('lexical', 'next')
})

test('Vim covers a long code editor that renders only the lines in view', async ({ desktop }) => {
  await launch(desktop)
  let editor = page.locator('#code .cm-content'), text = () => page.evaluate(() => (window as any).codeText() as string), original = await text()
  await start(editor)
  // The editor's own line numbers are not text.
  await keys('yy'); await expect.poll(copied).toBe('line 1 of code\n')
  await keys('G', 'kyy'); await expect.poll(copied).toBe('line 299 of code\n')
  // Fast keys wait for the lines the editor still has to render.
  await keys('gg', 'j'.repeat(60), 'yy'); await expect.poll(copied).toBe('line 61 of code\n')
  await keys('ggVG'); await keys('y'); await expect.poll(copied).toBe(original)
  await keys('jjdG'); await expect.poll(text).toBe('line 1 of code\nline 2 of code\n'); await keys('u'); await expect.poll(text).toBe(original)
  await keys('gg', 'jj', 'cw', 'row', 'Escape'); await expect.poll(text).toBe(original.replace('line 3 ', 'row 3 ')); await keys('u'); await expect.poll(text).toBe(original)
})
