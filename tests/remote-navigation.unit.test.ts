import { expect, it } from 'vitest'
import { addressView, navigationFailure } from '../remote/web/navigation'

let page = 'https://www.reddit.com/', next = 'https://x.com/'

it('keeps the requested address from Enter until the page changes', () => {
  expect(addressView(page, undefined, { pane: 'pane', url: next })).toEqual({ address: next, loading: true, leaving: true })
  expect(addressView(page, { loading: true, url: next })).toEqual({ address: next, loading: true, leaving: true })
  expect(addressView(next, { loading: true })).toEqual({ address: next, loading: true, leaving: false })
  expect(addressView(next)).toEqual({ address: next, loading: false, leaving: false })
})

it('keeps the requested address when it fails', () => {
  expect(addressView(page, { url: next, error: 'ERR_TIMED_OUT' })).toEqual({ address: next, loading: false, leaving: false })
  expect(addressView(page, undefined, { pane: 'pane', url: next, failed: true })).toEqual({ address: next, loading: false, leaving: false })
})

it('names the site that failed to load', () => {
  expect(navigationFailure(next, "ERR_TIMED_OUT (-7) loading 'https://x.com/'")).toBe('Could not load x.com (ERR_TIMED_OUT)')
  expect(navigationFailure(next, 'Remote operation failed')).toBe('Could not load x.com')
  expect(navigationFailure(next, 'CONTROL_EXPIRED')).toBe('CONTROL_EXPIRED')
})
