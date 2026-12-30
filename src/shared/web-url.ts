import { searchUrl } from './search-app'
import type { SearchApp } from './search-app'

// Completes a typed address: x.com becomes https://x.com/ and other text becomes a search.
export let webUrl = (input: string, searchApp: SearchApp = 'google') => {
  let value = input.trim()
  if (value === 'about:blank') return value
  if (/^(https?:|file:)/i.test(value)) return new URL(value).href
  let port = /^[^\s/:]+:\d+(?:[/?#]|$)/.test(value)
  if (!port && /^[a-z][a-z\d+.-]*:/i.test(value)) throw new Error('Only http, https, file and about:blank URLs are supported')
  if (/^(?:localhost|127\.0\.0\.1)(?:[:/?#]|$)/.test(value) || port && !value.split(':')[0].includes('.')) return new URL(`http://${value}`).href
  if (!/\s/.test(value) && value.includes('.')) return new URL(`https://${value}`).href
  return searchUrl(value, searchApp)
}
