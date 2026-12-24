// Loaded only with the disposable, checksum-pinned Bitwarden bundle in CI.
let runSuggestionProbe = async () => {
  let dependencies = ['logService', 'cipherService', 'autofillService', 'authService', 'environmentService', 'domainSettingsService', 'autofillSettingsService', 'i18nService', 'platformUtilsService', 'vaultSettingsService', 'fido2ActiveRequestManager', 'inlineMenuFieldQualificationService', 'themeStateService', 'totpService', 'accountService', 'generatorHistoryService', 'generatorService']
  // Logged-out Bitwarden does not create its overlay. Instantiate the official
  // class directly, without bootstrapping an account or logging into a vault.
  let services = dependencies.map(() => ({}))
  services[5] = { resolvedEnableFillAssist$: { pipe: () => ({ subscribe: () => undefined }) } }
  let original = new self.bmuxProbeOverlay(...services)
  let currentTab = { id: 101, windowId: 1, url: 'http://127.0.0.1/first' }
  let query = chrome.tabs.query, get = chrome.tabs.get
  chrome.tabs.query = (_properties, callback) => callback([currentTab])
  let waitFor = async predicate => {
    let deadline = Date.now() + 5000
    while (!predicate()) {
      if (Date.now() > deadline) throw new Error('Suggestion probe did not reach its expected state')
      await new Promise(resolve => setTimeout(resolve, 5))
    }
  }
  let create = () => {
    // A fresh real OverlayBackground instance also creates the real RxJS
    // subscriptions. Only its external dependencies and output are fixtures.
    let overlay = new original.constructor(...dependencies.map(key => original[key]))
    overlay.authService = { activeAccountStatus$: new original.credential$.constructor(2) }
    overlay.fido2ActiveRequestManager = { getActiveRequest: () => null }
    overlay.availablePasskeyAuthCredentials$ = () => new original.updateOverlayCiphers$.constructor()
    overlay.checkFocusedFieldHasValue = async () => false
    return overlay
  }
  let expectedErrors = []
  original.logService = { error: error => expectedErrors.push(error.message) }
  let onError = event => {
    if (!event.message.includes('bmux fixture lookup failed')) return
    expectedErrors.push(event.message)
    event.preventDefault()
  }
  self.addEventListener('error', onError)
  try {
    // Google is in a split next to the active tab. Its first list opens
    // after unlock with no cached items and another pane navigating.
    let google = { id: 103, windowId: 1, url: 'https://accounts.google.com/v3/signin/challenge/pwd' }
    chrome.tabs.get = async id => id === google.id ? google : currentTab
    let menu = create(), messages = []
    let state = value => new original.credential$.constructor(value)
    menu.focusedFieldData = { tabId: google.id, frameId: 0, inlineMenuFillType: 1, bmuxGoogleAccount: 'Selected@example.com' }
    menu.removePageDetails(currentTab.id)
    menu.autofillService = { enableInlineMenuAnimation$: state(false) }
    menu.themeStateService = { selectedTheme$: state('dark') }
    menu.domainSettingsService = { showFavicons$: state(false), neverDomains$: state({}) }
    menu.environmentService = { environment$: state({ getIconsUrl: () => null }) }
    menu.vaultSettingsService = { enablePasskeys$: state(false) }
    menu.getInlineMenuTranslations = () => ({})
    menu.updateInlineMenuPosition = async () => {}
    menu.getCipherViews = async tab => tab.url === google.url ? ['other', 'selected', 'last'].map(id => ({
      type: 1, id, login: { username: id + '@example.com' },
    })) : []
    menu.buildCipherData = async ({ inlineMenuCipherId }) => inlineMenuCipherId
    let port = {
      name: 'autofill-inline-menu-list-port', sender: { tab: google },
      onMessage: { addListener() {} }, onDisconnect: { addListener() {} },
      postMessage: message => messages.push(message),
    }
    await menu.handlePortOnConnect(port)
    let items = message => message.ciphers.map(id => menu.inlineMenuCiphers.get(id).id)
    let split = { opened: items(messages[0]), newLogin: messages[0].showInlineMenuAccountCreation }
    await menu.updateOverlayCiphers()
    await waitFor(() => messages.length === 2)
    split.refreshed = items(messages[1])

    let overlay = create(), calls = 0, publications = []
    overlay.getCipherViews = async () => { calls++; return [{ id: 'fixture-login' }] }
    overlay.updateInlineMenuListCiphers = async () => publications.push([...overlay.inlineMenuCiphers.values()].map(item => item.id))
    await overlay.updateOverlayCiphers()
    await waitFor(() => publications.length === 1)
    let healthy = { subscribed: overlay.updateOverlayCiphers$.observed, items: publications[0] }
    overlay.getCipherViews = async () => { calls++; throw new Error('bmux fixture lookup failed') }
    await overlay.updateOverlayCiphers()
    await waitFor(() => expectedErrors.length === 1)
    let callsAfterFailure = calls
    overlay.getCipherViews = async () => { calls++; return [{ id: 'fixture-recovered' }] }
    for (let index = 0; index < 3; index++) {
      await overlay.updateOverlayCiphers()
      await waitFor(() => publications.length === index + 2)
    }
    let afterFailure = {
      subscribed: overlay.updateOverlayCiphers$.observed,
      callsAfterFailure, callsAfterMoreUpdates: calls,
      cachedItems: overlay.inlineMenuCiphers.size, publications: publications.length,
    }
    let restarted = create(), restartedPublications = []
    restarted.getCipherViews = async () => [{ id: 'fixture-recovered' }]
    restarted.updateInlineMenuListCiphers = async () => restartedPublications.push([...restarted.inlineMenuCiphers.values()].map(item => item.id))
    await restarted.updateOverlayCiphers()
    await waitFor(() => restartedPublications.length === 1)

    // Keep the original handler and updateInlineMenuListCiphers. Hold only
    // its async item-building dependency, then switch tabs and finish newer
    // work first. The old result must be discarded before publication.
    let racing = create(), builds = [], sent = []
    let racingHandler = racing.handleOverlayCiphersUpdate.bind(racing), racingTasks = []
    racing.handleOverlayCiphersUpdate = params => {
      let task = racingHandler(params)
      racingTasks.push(task)
      return task
    }
    racing.getCipherViews = async tab => tab.id === 101 ? [] : [{ id: 'fixture-current' }]
    racing.getInlineMenuCipherData = () => new Promise(resolve => {
      builds.push({ items: [...racing.inlineMenuCiphers.values()].map(item => item.id), resolve })
    })
    racing.postMessageToPort = (_port, message) => sent.push(message.ciphers)
    await racing.updateOverlayCiphers()
    await waitFor(() => builds.length === 1)
    currentTab = { id: 102, windowId: 1, url: 'http://127.0.0.1/second' }
    await racing.updateOverlayCiphers()
    await waitFor(() => builds.length === 2)
    builds[1].resolve(builds[1].items)
    await waitFor(() => sent.length === 1)
    builds[0].resolve(builds[0].items)
    await racingTasks[0]
    let lookup = create(), pending = [], lookupSent = []
    lookup.getCipherViews = () => new Promise(resolve => pending.push(resolve))
    lookup.updateInlineMenuListCiphers = async () => lookupSent.push([...lookup.inlineMenuCiphers.values()].map(item => item.id))
    let originalHandler = lookup.handleOverlayCiphersUpdate.bind(lookup), finished = []
    lookup.handleOverlayCiphersUpdate = params => {
      let task = originalHandler(params)
      finished.push(task)
      return task
    }
    await lookup.updateOverlayCiphers()
    await waitFor(() => pending.length === 1)
    await lookup.updateOverlayCiphers()
    await waitFor(() => pending.length === 2)
    pending[1]([{ id: 'fixture-latest' }])
    await finished[1]
    pending[0]([{ id: 'fixture-obsolete' }])
    await finished[0]
    return { healthy, split, staleLookup: { sent: lookupSent, cached: [...lookup.inlineMenuCiphers.values()].map(item => item.id) }, afterFailure, reinitialized: restartedPublications[0], race: { builds: builds.map(build => build.items), sent, subscribed: racing.updateOverlayCiphers$.observed } }
  } finally {
    chrome.tabs.query = query
    chrome.tabs.get = get
    self.removeEventListener('error', onError)
  }
}
self.bmuxSuggestionProbe = runSuggestionProbe().then(result => ({ result }), error => ({ error: String(error.stack || error) }))
