import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, expect, it } from 'vitest'
import { normalizeUrl } from '../src/main/url'
import { webUrl } from '../src/shared/web-url'

let directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bmux-local-url-'))
let file = path.join(directory, 'page with spaces.html')
fs.writeFileSync(file, '<title>Local page</title>')
afterAll(() => fs.rmSync(directory, { recursive: true, force: true }))

it('opens existing absolute and relative file paths', () => {
  let url = pathToFileURL(file).href
  expect(normalizeUrl(file)).toBe(url)
  expect(normalizeUrl(path.relative(process.cwd(), file))).toBe(url)
  expect(normalizeUrl(path.relative(os.homedir(), file))).toBe(url)
  expect(normalizeUrl(`~/${path.relative(os.homedir(), file)}`)).toBe(url)
})

it('keeps web addresses and searches working', () => {
  expect(normalizeUrl('https://example.test/page.html')).toBe('https://example.test/page.html')
  expect(normalizeUrl('example.test/page.html')).toBe('https://example.test/page.html')
  expect(normalizeUrl('missing local page')).toBe('https://www.google.com/search?q=missing%20local%20page')
})

it.each([
  ['x.com', 'https://x.com/'],
  [' x.com/home ', 'https://x.com/home'],
  ['http://x.com', 'http://x.com/'],
  ['example.test:8443/a', 'https://example.test:8443/a'],
  ['localhost:3000', 'http://localhost:3000/'],
  ['127.0.0.1:3000/?a=1', 'http://127.0.0.1:3000/?a=1'],
  ['devbox:3000', 'http://devbox:3000/'],
  ['about:blank', 'about:blank'],
  ['two words', 'https://www.google.com/search?q=two%20words'],
])('completes %s', (typed, url) => {
  expect(webUrl(typed)).toBe(url)
  expect(normalizeUrl(typed.trim())).toBe(url)
})

it('rejects addresses a page cannot open', () => {
  expect(() => webUrl('javascript:alert(1)')).toThrow('Only http, https, file and about:blank URLs are supported')
})
