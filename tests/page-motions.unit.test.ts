import { expect, test } from 'vitest'
import { controlText, copyLines, joinLines, renderedText } from '../src/page-vim/page-model'
import type { Fragment } from '../src/page-vim/page-model'
import { bandsOf, beside, neighbor } from '../src/page-vim/page-sections'
import type { Region } from '../src/page-vim/page-sections'
import { editsField, pageKey } from '../src/page-vim/page-keys'
import { difference } from '../src/page-vim/field'
import { pageMotionsKeep } from '../src/shared/keyboard'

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
  expect(from(1, 30, 200)).toEqual([undefined, { section: 0, line: 95 }, { section: 0, line: 0 }, { section: 0 }])
  expect(from(2, 960, 200)).toEqual([{ section: 0 }, { section: 0, line: 95 }, { section: 0, line: 0 }, undefined])
  expect(from(3, 30, 20)).toEqual([undefined, { section: 0 }, undefined, undefined])
  expect(neighbor(regions, 0, 'up', { x: 310, y: 200 }, region => region.fixed)).toBeUndefined()
})

test('section outlines follow the page and step around the columns beside them', () => {
  let page = region([area(40, 1200, 60, 90), ...rows(300, 900, 120, 2000), area(40, 1200, 2040, 2060)], false, [area(0, 1240, 50, 100), area(280, 920, 100, 2020), area(0, 1240, 2020, 2080)])
  let regions = [page, region(rows(60, 250, 120, 900), false, [area(0, 280, 100, 2020)]), region(rows(950, 1180, 120, 700), false, [area(920, 1240, 100, 720)])]
  let sheet = area(0, 1240, 0, 2100)
  expect(bandsOf(regions, 0, sheet)).toEqual([
    { left: 0, right: 1240, top: 0, bottom: 100, text: 40 }, { left: 280, right: 920, top: 100, bottom: 2020, text: 300 }, { left: 0, right: 1240, top: 2020, bottom: 2100, text: 40 },
  ])
  // Columns fill the space the page leaves them, however short or narrow their own box is.
  expect(bandsOf(regions, 1, sheet)).toEqual([{ left: 0, right: 280, top: 100, bottom: 2020, text: 60 }])
  expect(bandsOf(regions, 2, sheet)).toEqual([{ left: 920, right: 1240, top: 100, bottom: 2020, text: 950 }])
  // Neighbours share one edge, even where the text comes close, and reach the ends of the page.
  let close = [region(rows(0, 200, 0, 400)), region(rows(216, 500, 0, 300))], small = area(0, 900, 0, 800)
  expect(close.map((_, index) => bandsOf(close, index, small))).toEqual([[{ left: -28, right: 208, top: 0, bottom: 800, text: 0 }], [{ left: 208, right: 900, top: 0, bottom: 800, text: 216 }]])
  // Two sections above each other meet halfway.
  let stack = [region(rows(40, 500, 0, 400)), region(rows(40, 500, 440, 800))]
  expect(stack.map((_, index) => bandsOf(stack, index, small)[0]).map(({ top, bottom }) => [top, bottom])).toEqual([[0, 418], [418, 800]])
})

test('controls without text take one stop on their row and stay out of copies', () => {
  let text = (lines: ReturnType<typeof joinLines>) => lines.map(line => line.text), icon = (left: number, top = 0) => fragment(controlText, left, top, { control: true })
  let lines = joinLines([icon(0), fragment('Labels', 40, 0), icon(200), icon(210)])
  expect(text(lines)).toEqual([`${controlText} Labels ${controlText} ${controlText}`])
  expect(copyLines(lines, { line: 0, ch: 0 }, { line: 0, ch: lines[0].text.length })).toBe('Labels')
  // A button inside a field shares the field's row.
  expect(text(joinLines([fragment('Search', 0, 0, { field: {} as HTMLElement, box: { left: 0, right: 300, top: 0, bottom: 30 } }), icon(270, 5)]))).toEqual([`Search ${controlText}`])
})

test('only tall columns become sections', () => {
  let column = { ...area(0, 200, 0, 600), rows: 20, numeric: false }
  expect(beside(column, { ...area(220, 800, 0, 600), rows: 4, numeric: false })).toBe(true)
  // Line numbers and short rows belong to the text beside them.
  expect(beside({ ...column, numeric: true }, { ...area(220, 800, 0, 600), rows: 20, numeric: false })).toBe(false)
  expect(beside(column, { ...area(220, 800, 0, 24), rows: 1, numeric: false })).toBe(false)
})

test('fields take edit commands, with their counts and registers', () => {
  let field = { visual: false, prefix: '' as const, line: false, vim: true }
  for (let name of ['i', 'A', 'o', 'x', 'd', 'c', 'p', 'u', '.', '>']) expect(editsField(key(name), field), name).toBe(true)
  for (let name of ['w', 'y', 'v', '/', 'G', 'q', ':', 'Escape']) expect(editsField(key(name), field), name).toBe(false)
  expect(editsField(key('d'), { ...field, prefix: 'count' })).toBe(true)
  // The next key belongs to what came before it, as in yiw, fx and gu.
  expect(editsField(key('x'), { ...field, prefix: 'other' })).toBe(false)
  expect(editsField(key('u'), { ...field, prefix: 'g' })).toBe(true); expect(editsField(key('d'), { ...field, prefix: 'g' })).toBe(false)
  expect(editsField(key('i'), { ...field, visual: true })).toBe(false); expect(editsField(key('U'), { ...field, visual: true })).toBe(true)
  expect(editsField(key('r', { ctrlKey: true }), field)).toBe(true); expect(editsField(key('d', { ctrlKey: true }), field)).toBe(false); expect(editsField(key('x', { metaKey: true }), field)).toBe(false)
  expect(editsField(key('o'), { ...field, line: true })).toBe(false)
  // Without Vim editing only the keys that start typing work.
  expect(editsField(key('a'), { ...field, vim: false })).toBe(true); expect(editsField(key('x'), { ...field, vim: false })).toBe(false)
})

test('a field gets only the part of its text that changed', () => {
  expect(difference('one two three', 'one three')).toEqual({ from: 5, to: 9, insert: '' })
  expect(difference('one two', 'one 2 two')).toEqual({ from: 4, to: 4, insert: '2 ' })
  expect(difference('same', 'same')).toEqual({ from: 4, to: 4, insert: '' })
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
  for (let name of ['e', 'y']) expect(pageKey(key(name, { ctrlKey: true }), normal), name).toBe('nudge')
  for (let name of ['h', 'j', 'k', 'l']) expect(pageKey(key(name, { ctrlKey: true }), normal), name).toBe('section')
  expect(pageKey(key('c', { metaKey: true }), normal)).toBe('pass')
  expect(pageKey(key('Tab'), normal)).toBe('pass')
  // A shortcut set for outside text fields works beside the motions, except on their own keys.
  let kept = (name: string, modifiers = {}) => pageMotionsKeep({ key: name, control: false, meta: false, alt: false, ...modifiers })
  for (let name of ['j', 'H', '/']) expect(kept(name), name).toBe(true)
  for (let name of ['d', 'e', 'h']) expect(kept(name, { control: true }), name).toBe(true)
  for (let name of ['o', 'i']) expect(kept(name, { control: true }), name).toBe(false)
  expect(kept('z', { meta: true })).toBe(false)
})
