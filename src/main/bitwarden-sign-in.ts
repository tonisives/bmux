// Each profile and proxy connection has its own Bitwarden storage. A Bitwarden
// that has never been signed in gets the accounts of the copy that synced
// last, so it starts locked instead of asking for a new sign-in.

export let bitwardenName = 'Bitwarden Password Manager'

// An empty page in Bitwarden's package. It can reach Bitwarden's storage
// without starting Bitwarden's own page code.
export let bitwardenStoragePage = 'sidepanel-disabled.html'

export type BitwardenAccounts = { ready: boolean; accounts: { signedIn: boolean; lastSync: unknown }[] | null }

// Runs in a Bitwarden page. It reports whether tokens exist, never the tokens.
// Bitwarden saves most values as { __json__: true, value: '<json>' }. A new
// Bitwarden prepares its storage first; wait up to ten seconds for it.
export let bitwardenAccountsScript = `(async () => {
  let unwrap = value => value && typeof value === 'object' && value.__json__ === true && typeof value.value === 'string' ? JSON.parse(value.value) : value
  let saved
  for (let attempt = 0; attempt < 40; attempt++) {
    saved = await chrome.storage.local.get(['stateVersion', 'global_account_accounts'])
    if (saved.stateVersion != null || saved.global_account_accounts !== undefined) break
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  if (saved.global_account_accounts === undefined) return { ready: saved.stateVersion != null, accounts: null }
  let ids = Object.keys(unwrap(saved.global_account_accounts) ?? {})
  let values = await chrome.storage.local.get(ids.flatMap(id => ['user_' + id + '_token_accessToken', 'user_' + id + '_sync_lastSync']))
  return { ready: true, accounts: ids.map(id => ({ signedIn: !!unwrap(values['user_' + id + '_token_accessToken']), lastSync: unwrap(values['user_' + id + '_sync_lastSync']) ?? null })) }
})()`

// The latest sync of a signed-in account, 0 if it never synced, or undefined
// without one.
export let bitwardenSignedInAt = ({ accounts }: BitwardenAccounts) => {
  let times = (accounts ?? []).filter(account => account.signedIn).map(account => typeof account.lastSync === 'string' ? Date.parse(account.lastSync) || 0 : 0)
  return times.length ? Math.max(...times) : undefined
}

// session_ values are encrypted with a key that only the running Bitwarden
// holds in memory, so another copy cannot read them.
export let bitwardenSignInValues = (values: Record<string, unknown>) => Object.fromEntries(Object.entries(values).filter(([key]) => !key.startsWith('session_')))

// Writes only while the target still has never been signed in.
export let bitwardenCopyScript = (values: Record<string, unknown>) => `chrome.storage.local.get('global_account_accounts').then(saved => saved.global_account_accounts === undefined && chrome.storage.local.set(${JSON.stringify(values)}).then(() => true))`

export let bitwardenSignedOutScript = `chrome.storage.local.get('global_account_accounts').then(saved => saved.global_account_accounts === undefined)`
