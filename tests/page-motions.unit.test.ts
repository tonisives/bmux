import { expect, test } from 'vitest'
import { copyLines, joinLines, renderedText } from '../src/page-vim/page-model'
import type { Fragment } from '../src/page-vim/page-model'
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
  expect(lines.map(line => line.text)).toEqual(['Vim is an editor', 'built on', 'vi', 'far'])
  expect(copyLines(lines, { line: 0, ch: 7 }, { line: 2, ch: 2 })).toBe('an editor built on\nvi')
  expect(copyLines([{ text: 'super', wrap: '' }, { text: 'califragilistic' }], { line: 0, ch: 0 }, { line: 1, ch: 4 })).toBe('supercali')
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
  expect(pageKey(key('c', { metaKey: true }), normal)).toBe('pass')
  expect(pageKey(key('Tab'), normal)).toBe('pass')
})
