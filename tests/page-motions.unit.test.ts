import { expect, test } from 'vitest'
import { copyLines, joinLines, renderedText } from '../src/page-vim/page-model'
import type { Fragment } from '../src/page-vim/page-model'
import { bandsOf, beside, neighbor } from '../src/page-vim/page-sections'
import type { Region } from '../src/page-vim/page-sections'
import { pageKey } from '../src/page-vim/page-keys'

let block = {} as Element
let fragment = (text: string, left: number, top: number, extra: Partial<Fragment> = {}): Fragment => ({ text, box: { left, right: left + text.length * 10, top, bottom: top + 20 }, block, element: { closest: () => null, getRootNode: () => ({}) } as unknown as Element, space: false, hard: false, ...extra })
let key = (name: string, extra = {}) => ({ key: name, ctrlKey: false, metaKey: false, altKey: false, ...extra })

test('page text follows CSS whitespace rules and maps characters to their source', () => {
  let { parts, trailing } = renderedText('\n  alpha \n bravo  ', 'collapse')
  expect(parts).toEqual([{ text: 'alpha bravo', offsets: [3, 4, 5, 6, 7, 10, 11, 12, 13, 14, 15], space: true }])
  expect(trailing).toBe(true)
  expect(renderedText('  if (a)\n\tb', 'preserve').parts.map(part => part.text)).toEqual(['  if (a)', ' b'])
  expect(renderedText('one  two\nthree', 'preserve-breaks').parts.map(part => part.text)).toEqual(['one two', 'three'])
})

test('page lines join inline markup and keep soft wraps out of copied text', () => {
  let lines = joinLines([fragment('Vim is', 0, 0), fragment('an editor', 70, 0, { space: true }), fragment('built on', 0, 24, { space: true }), fragment('vi', 0, 48, { block: {} as Element }), fragment('far', 900, 48, { block: {} as Element })])
  expect(lines.map(line => line.text)).toEqual(['Vim is an editor', 'built on', 'vi far'])
  expect(copyLines(lines, { line: 0, ch: 7 }, { line: 2, ch: 2 })).toBe('an editor built on\nvi')
  expect(copyLines([{ text: 'super', wrap: '' }, { text: 'califragilistic' }], { line: 0, ch: 0 }, { line: 1, ch: 4 })).toBe('supercali')
})

test('every row is one line, whatever order the page wrote it in', () => {
  let title = {} as Element, text = (lines: ReturnType<typeof joinLines>) => lines.map(line => line.text)
  // A count beside the title follows the details below it in the document.
  let row = [fragment('Title', 0, 0, { block: title }), fragment('opened today', 0, 24), fragment('3', 800, 2, { block: {} as Element }), fragment('Next', 0, 48, { block: {} as Element })]
  expect(text(joinLines(row))).toEqual(['Title 3', 'opened today', 'Next'])
  // Overlapping text cannot share a row, and a stuck header keeps its place in the page.
  let layer = {} as Element
  expect(text(joinLines([fragment('under', 0, 0), fragment('over', 0, 2)]))).toEqual(['under', 'over'])
  expect(text(joinLines([fragment('stuck', 0, 48, { layer }), fragment('one', 0, 0, { block: {} as Element }), fragment('two', 300, 48, { block: {} as Element })]))).toEqual(['stuck', 'one', 'two'])
  // A new section starts a new line even on the same row.
  expect(joinLines([fragment('side', 0, 0, { section: 0 }), fragment('main', 300, 0, { section: 1 })]).map(line => [line.text, line.section])).toEqual([['side', 0], ['main', 1]])
})

let area = (left: number, right: number, top: number, bottom: number) => ({ left, right, top, bottom })
let region = (boxes: ReturnType<typeof area>[], fixed = false, parts: ReturnType<typeof area>[] = []): Region => ({ box: boxes.reduce((a, b) => area(Math.min(a.left, b.left), Math.max(a.right, b.right), Math.min(a.top, b.top), Math.max(a.bottom, b.bottom))), rows: boxes.map((box, line) => ({ ...box, line })), parts, fixed })
let rows = (left: number, right: number, top: number, bottom: number) => Array.from({ length: (bottom - top) / 20 }, (_, index) => area(left, right, top + index * 20, top + index * 20 + 16))

test('direction keys find the section beside, above or below the cursor', () => {
  // A page whose header and footer surround a navigation column and a sidebar, under a fixed bar.
  let page = region([area(0, 1200, 60, 90), ...rows(300, 900, 120, 2000), area(0, 1200, 2040, 2060)])
  let regions = [page, region(rows(20, 250, 120, 900)), region(rows(950, 1180, 120, 700)), region([area(20, 200, 10, 40)], true)]
  let from = (index: number, x: number, y: number) => (['left', 'down', 'up', 'right'] as const).map(direction => neighbor(regions, index, direction, { x, y }))
  expect(from(0, 310, 200)).toEqual([{ section: 1 }, undefined, { section: 3 }, { section: 2 }])
  // Far below the columns they are still reached sideways.
  expect(from(0, 310, 1900)).toEqual([{ section: 1 }, undefined, { section: 3 }, { section: 2 }])
  // The page runs above and below a column, so up and down reach its nearest line there.
  expect(from(1, 30, 200)).toEqual([undefined, { section: 0, line: 95 }, { section: 3 }, { section: 0 }])
  expect(from(2, 960, 200)).toEqual([{ section: 0 }, { section: 0, line: 95 }, { section: 0, line: 0 }, undefined])
  expect(from(3, 30, 20)).toEqual([undefined, { section: 1 }, undefined, undefined])
  expect(neighbor(regions, 1, 'up', { x: 30, y: 200 }, region => region.fixed)).toEqual({ section: 0, line: 0 })
})

test('section outlines follow the page and step around the columns beside them', () => {
  let page = region([area(40, 1200, 60, 90), ...rows(300, 900, 120, 2000), area(40, 1200, 2040, 2060)], false, [area(0, 1240, 50, 100), area(280, 920, 100, 2020), area(0, 1240, 2020, 2080)])
  let regions = [page, region(rows(60, 250, 120, 900), false, [area(0, 280, 100, 2020)]), region(rows(950, 1180, 120, 700), false, [area(920, 1240, 100, 720)])]
  expect(bandsOf(regions, 0)).toEqual([
    { left: 0, right: 1240, top: 50, bottom: 100, text: 40 }, { left: 280, right: 920, top: 100, bottom: 2020, text: 300 }, { left: 0, right: 1240, top: 2020, bottom: 2080, text: 40 },
  ])
  expect(bandsOf(regions, 1)).toEqual([{ left: 0, right: 280, top: 100, bottom: 2020, text: 60 }])
  // Neighbours share one edge, even where the text comes close.
  let close = [region(rows(0, 200, 0, 400)), region(rows(216, 500, 0, 400))]
  expect(bandsOf(close, 0)[0].right).toBe(208); expect(bandsOf(close, 1)[0].left).toBe(208)
})

test('only tall columns become sections', () => {
  let column = { ...area(0, 200, 0, 600), rows: 20, numeric: false }
  expect(beside(column, { ...area(220, 800, 0, 600), rows: 4, numeric: false })).toBe(true)
  // Line numbers and short rows belong to the text beside them.
  expect(beside({ ...column, numeric: true }, { ...area(220, 800, 0, 600), rows: 20, numeric: false })).toBe(false)
  expect(beside(column, { ...area(220, 800, 0, 24), rows: 1, numeric: false })).toBe(false)
})

test('page keys allow motions and copying but never edits', () => {
  let normal = { visual: false, pending: false }, visual = { visual: true, pending: false }, pending = { visual: false, pending: true }
  for (let name of ['h', 'j', '5', 'w', 'f', 'y', 'v', 'V', '*', 'n', '/', 'G', 'Escape']) expect(pageKey(key(name), normal), name).toBe('motion')
  for (let name of ['d', 'x', 'c', 'p', 'r', 'u', 'o', ':', '.', 'q']) expect(pageKey(key(name), normal), name).toBe('block')
  for (let name of ['d', 'c', 'I']) expect(pageKey(key(name), visual), name).toBe('block')
  for (let name of ['i', 'o', 'y']) expect(pageKey(key(name), visual), name).toBe('motion')
  // f and text objects take a literal next character.
  for (let name of ['d', 'i', 'p', 'z']) expect(pageKey(key(name), pending), name).toBe('motion')
  expect(pageKey(key('i'), normal)).toBe('field')
  expect(pageKey(key('Enter'), normal)).toBe('open')
  expect(pageKey(key('d', { ctrlKey: true }), normal)).toBe('scroll')
  for (let name of ['h', 'j', 'k', 'l']) expect(pageKey(key(name, { ctrlKey: true }), normal), name).toBe('section')
  expect(pageKey(key('c', { metaKey: true }), normal)).toBe('pass')
  expect(pageKey(key('Tab'), normal)).toBe('pass')
})
