import { expect, test } from 'vitest'
import { copyLines, joinLines, renderedText } from '../src/page-vim/page-model'
import type { Fragment } from '../src/page-vim/page-model'
import { beside, neighbor } from '../src/page-vim/page-sections'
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

test('direction keys find the section beside, above or below the cursor', () => {
  let area = (left: number, right: number, top: number, bottom: number) => ({ left, right, top, bottom })
  let areas = [area(0, 1200, 0, 100), area(20, 250, 120, 900), area(300, 900, 120, 4000), area(950, 1180, 120, 700), area(200, 1000, 4100, 4150), area(650, 880, 300, 800)]
  let from = (index: number, x: number, y: number) => (['left', 'down', 'up', 'right'] as const).map(direction => neighbor(areas, index, direction, { x, y }))
  expect(from(1, 30, 200)).toEqual([undefined, 4, 0, 2])
  expect(from(2, 310, 200)).toEqual([1, 4, 0, 5])
  expect(from(5, 660, 400)).toEqual([2, 4, 0, 3])
  expect(from(0, 400, 50)).toEqual([undefined, 2, undefined, undefined])
  expect(neighbor(areas, 2, 'down', { x: 310, y: 3990 }, index => index === 4)).toBeUndefined()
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
