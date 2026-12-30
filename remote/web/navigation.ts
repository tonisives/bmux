export type PaneNavigation = { loading?: boolean; url?: string; error?: string }
export type SentAddress = { pane: string; url: string; failed?: boolean }

// The address stays on what was requested until the page itself changes.
export let addressView = (url: string, navigation?: PaneNavigation, sent?: SentAddress) => {
  let sending = !!sent && !sent.failed
  return {
    address: sent?.url ?? navigation?.url ?? url,
    loading: sending || !!navigation?.loading,
    // The page on screen is still the previous one.
    leaving: sending || !!navigation?.loading && !!navigation.url,
  }
}

export let navigationFailure = (url: string, error: string) => {
  let code = /ERR_[A-Z0-9_]+/.exec(error)?.[0]
  if (!code && error !== 'Remote operation failed') return error
  let host = url
  try { host = new URL(url).host || url } catch { /* Show the address as entered. */ }
  return `Could not load ${host}${code ? ` (${code})` : ''}`
}
