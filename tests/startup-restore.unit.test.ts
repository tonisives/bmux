import { expect, it } from 'vitest'
import { shouldDeferStartupPane } from '../src/main/startup-restore'

let cases = [
  { headless: false, backgroundProfile: false, deferBackground: false, deferred: true },
  { headless: false, backgroundProfile: false, deferBackground: true, deferred: true },
  { headless: false, backgroundProfile: true, deferBackground: false, deferred: true },
  { headless: false, backgroundProfile: true, deferBackground: true, deferred: true },
  { headless: true, backgroundProfile: false, deferBackground: false, deferred: true },
  { headless: true, backgroundProfile: false, deferBackground: true, deferred: true },
  { headless: true, backgroundProfile: true, deferBackground: false, deferred: false },
  { headless: true, backgroundProfile: true, deferBackground: true, deferred: true },
]

it.each(cases)('initial restore: headless=$headless background profile=$backgroundProfile opt-in=$deferBackground', options => {
  expect(shouldDeferStartupPane({ ...options, lazyRestore: true })).toBe(options.deferred)
})

it.each(cases)('lazyRestore=false eagerly restores: headless=$headless background profile=$backgroundProfile opt-in=$deferBackground', options => {
  expect(shouldDeferStartupPane({ ...options, lazyRestore: false })).toBe(false)
})

it.each(cases)('keepAlive restores eagerly only on headless hosts: headless=$headless background profile=$backgroundProfile opt-in=$deferBackground', options => {
  expect(shouldDeferStartupPane({ ...options, lazyRestore: true, keepAlive: true })).toBe(!options.headless)
})
